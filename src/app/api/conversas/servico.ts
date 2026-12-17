// O que as rotas de `/api/conversas` e `/api/funil` fazem, sem saber de sessão nem de HTTP: cada
// função recebe as dependências (banco da conta, provedor de WhatsApp, fila do motor, relógio) e a
// entrada ainda crua, valida com zod e devolve o status e o corpo da resposta. As rotas só ligam
// isto à sessão (`rota.ts`). Assim os testes rodam com provedor e fila simulados.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import type { IdConta } from '@shared/contratos/conta'
import type { IdUsuarioDaConta } from '@shared/contratos/usuarios-da-conta'
import { agenteAindaFalaNela } from '@shared/agente/assumir'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import { ESTAGIOS_DO_FUNIL } from '@shared/contratos/funil'
import type { ProvedorWhatsApp } from '@shared/contratos/whatsapp'
import {
  botPodeResponder,
  cursorDaCaixa,
  ErroDasAnotacoes,
  estaNoFunil,
  repositorioDeConversas,
  TAMANHO_MAXIMO_DAS_ANOTACOES,
  type Conversa,
  type Mensagem,
} from '@shared/db/repos/conversas/conversas'
import { ErroDoEnvioDoUsuario, enviarMensagemDoUsuario } from '@shared/db/repos/conversas/envio'
import { repositorioDeLeads, type Lead } from '@shared/db/repos/leads/leads'
import { repositorioDeBloqueios } from '@shared/db/repos/protecao/protecao'
import {
  descreverEspera,
  nomeDaEmpresa,
  repositorioDePassagens,
} from '@shared/db/repos/passagens/passagens'
import {
  ABAS_DA_CAIXA,
  type ErroDaApi,
  type ItemDeConversa,
  type MensagemDaTela,
  type RespostaDaConversa,
  type RespostaDaLista,
} from '@/app/(app)/conversas/tipos'
import { MAIOR_VALOR_CENTAVOS } from '@/app/(app)/conversas/formato'
import { idVendedor } from '@shared/contratos/vendedor'
import { vendedoresDaTela, type VendedorDaTela } from '@/lib/vendedores-da-tela'

export interface Dependencias {
  d1: D1Database
  contaId: IdConta
  /** Só é chamado quando há envio: a chave do provedor nunca sai do servidor. */
  provedor: () => ProvedorWhatsApp
  /** Fila de eventos do motor (`FILA_AVISOS`). */
  fila: { send(evento: EventoDoMotor): Promise<unknown> }
  agora: number
  /** Quem está na sessão (`usuarios_da_conta.id`), para os eventos que dizem quem fez. */
  usuarioId?: IdUsuarioDaConta
  /**
   * A assinatura da conta libera o bot agora (`botPodeResponder` das permissões da assinatura; o
   * motor confere o mesmo em `assinaturaPermiteOBot`). Ausente = libera. Falso nos 3 dias depois
   * do vencimento.
   */
  assinaturaLiberaOBot?: boolean
}

export interface Resultado<T> {
  status: number
  corpo: T | ErroDaApi
}

const ok = <T>(corpo: T, status = 200): Resultado<T> => ({ status, corpo })
const erro = (status: number, mensagem: string): Resultado<never> => ({
  status,
  corpo: { erro: mensagem },
})

const PEDIDO_INVALIDO = 'Não entendemos o pedido. Atualize a página e tente de novo.'
const CONVERSA_INEXISTENTE = 'Esta conversa não existe mais. Volte para a lista.'

/** Quantas conversas por página na caixa de entrada. */
export const TAMANHO_DA_PAGINA = 30
/** Quantos cartões o quadro do funil (`src/app/api/funil/quadro.ts`) carrega por estágio. */
export const CARTOES_POR_COLUNA = 30

/**
 * Os vendedores da conta, quando ela tem (ou já teve) mais de um: só aí as conversas dizem de quem
 * são. Com um vendedor só, `null`, e a tela fica sem etiqueta.
 */
async function vendedoresDasConversas(deps: Dependencias): Promise<VendedorDaTela[] | null> {
  const vendedores = await vendedoresDaTela(deps.d1, deps.contaId)
  return vendedores.length > 1 ? vendedores : null
}

function paraItem(
  conversa: Conversa,
  lead: Lead | null,
  vendedores: VendedorDaTela[] | null,
): ItemDeConversa {
  const vendedor = vendedores?.find((v) => v.id === conversa.vendedorId)
  return {
    vendedor: vendedor
      ? { id: vendedor.id, nome: vendedor.nome, removidoEm: vendedor.removidoEm }
      : null,
    id: conversa.id,
    empresa: nomeDaEmpresa(conversa, lead),
    telefone: conversa.telefone,
    cidade: lead?.cidade ?? null,
    origem: conversa.origem,
    estagio: conversa.estagio,
    falando: conversa.falando,
    pausadoAte: conversa.falando === 'usuario' ? conversa.pausadoAte : null,
    precisaDoUsuario: conversa.precisaDoUsuario && conversa.encerradaEm === null,
    naoLidas: conversa.naoLidas,
    ultimaMensagemEm: conversa.ultimaMensagemEm,
    previa: conversa.ultimaMensagemPrevia,
    encerrada: conversa.encerradaEm !== null,
    valorDaVendaCentavos: conversa.valorDaVendaCentavos,
  }
}

function paraMensagem(mensagem: Mensagem, vendedores: VendedorDaTela[] | null): MensagemDaTela {
  const pelo = mensagem.recebidaPeloVendedorId
  return {
    id: mensagem.id,
    autor: mensagem.autor,
    tipo: mensagem.tipo,
    estado: mensagem.estado,
    texto: mensagem.texto,
    transcricao: mensagem.transcricao,
    horario: mensagem.horarioProvedor ?? mensagem.criadoEm,
    chegouPeloVendedor: pelo
      ? (vendedores?.find((v) => v.id === pelo)?.nome ?? 'outro vendedor')
      : null,
  }
}

async function paraItens(
  deps: Dependencias,
  lista: Conversa[],
  /** Já lidos por quem chama; sem eles, lê aqui. */
  vendedoresLidos?: VendedorDaTela[] | null,
): Promise<ItemDeConversa[]> {
  if (lista.length === 0) return []
  const ids = lista.map((c) => c.leadId).filter((id): id is string => id !== null)
  const [leads, vendedores] = await Promise.all([
    ids.length ? repositorioDeLeads(deps.d1, deps.contaId).obterVarios(ids) : [],
    vendedoresLidos === undefined ? vendedoresDasConversas(deps) : vendedoresLidos,
  ])
  const porId = new Map(leads.map((lead) => [lead.id, lead]))
  return lista.map((c) => paraItem(c, c.leadId ? (porId.get(c.leadId) ?? null) : null, vendedores))
}

async function paraItemUnico(deps: Dependencias, conversa: Conversa): Promise<ItemDeConversa> {
  return (await paraItens(deps, [conversa]))[0]
}

// ---------------------------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------------------------

const filtroDaLista = z.object({
  aba: z.enum(ABAS_DA_CAIXA).default('abordadas'),
  estagio: z.enum(ESTAGIOS_DO_FUNIL).optional(),
  precisa: z.enum(['1']).optional(),
  /** Só as conversas deste vendedor (conferido contra a conta). Ausente: todos. */
  vendedor: z.string().min(1).max(64).optional(),
  antesDe: z.coerce.number().int().positive().optional(),
  depoisDe: z.string().min(1).max(100).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(TAMANHO_DA_PAGINA),
})

/**
 * Caixa de entrada, paginada pela última mensagem. A página seguinte começa no cursor composto
 * (`antesDe` = horário e `depoisDe` = id da última conversa da página anterior), que não pula
 * conversa com o mesmo horário. Só com `antesDe`, vale o corte pelo horário.
 */
export async function listarConversas(
  deps: Dependencias,
  parametros: Record<string, string | undefined>,
): Promise<Resultado<RespostaDaLista>> {
  const filtro = filtroDaLista.safeParse(parametros)
  if (!filtro.success) return erro(400, PEDIDO_INVALIDO)
  const { aba, estagio, precisa, vendedor, antesDe, depoisDe, limite } = filtro.data
  const comCursor = antesDe !== undefined && depoisDe !== undefined

  const repo = repositorioDeConversas(deps.d1, deps.contaId)
  const vendedores = await vendedoresDasConversas(deps)
  // O vendedor do filtro vem do pedido: só vale se for desta conta. Desconhecido: sem filtro.
  const doFiltro = vendedor ? vendedores?.find((v) => v.id === vendedor) : undefined
  const vendedorId = doFiltro ? idVendedor(doFiltro.id) : undefined
  const [linhas, precisaDeVoce, precisaNaConta] = await Promise.all([
    repo.listar({
      vendedorId,
      // "Outras conversas": quem o bot não abordou e ainda não foi posto no fluxo.
      noFunil: aba !== 'outras',
      // Fora do fluxo não há estágio nem passagem: os filtros não se aplicam.
      estagio: aba === 'outras' ? undefined : estagio,
      precisaDoUsuario: aba === 'abordadas' && precisa ? true : undefined,
      ...(comCursor ? { depoisDe: { horario: antesDe, id: depoisDe } } : { antesDe }),
      // Uma a mais para saber se há próxima página.
      limite: limite + 1,
    }),
    repo.contarPrecisaDeVoce(vendedorId),
    vendedorId ? repo.contarPrecisaDeVoce() : null,
  ])
  const pagina = linhas.slice(0, limite)
  const ultima = linhas.length > limite ? pagina[pagina.length - 1] : undefined
  const cursor = ultima ? cursorDaCaixa(ultima) : null
  return ok({
    conversas: await paraItens(deps, pagina, vendedores),
    proxima: cursor ? { antesDe: cursor.horario, depoisDe: cursor.id } : null,
    precisaDeVoce,
    precisaEmOutros: precisaNaConta === null ? 0 : Math.max(0, precisaNaConta - precisaDeVoce),
  })
}

/**
 * O bot se calou nesta conversa por causa da assinatura? Não há nada gravado para isso: sai do que
 * a assinatura libera e da conversa. Vale quando a assinatura não libera o bot, a conversa está com
 * ele (não foi assumida, passada nem encerrada) e a última mensagem é da empresa, sem resposta.
 */
export function botCalouPorAssinatura(
  deps: Pick<Dependencias, 'assinaturaLiberaOBot'>,
  conversa: Conversa,
  mensagens: readonly Pick<Mensagem, 'autor'>[],
): boolean {
  if (deps.assinaturaLiberaOBot !== false) return false
  if (!botPodeResponder(conversa)) return false
  // Os avisos automáticos da plataforma não contam como resposta nem como mensagem da empresa.
  const ultima = mensagens.findLast((m) => m.autor !== 'sistema')
  return ultima?.autor === 'lead'
}

/**
 * Conversa aberta: os dados dela, as mensagens, a passagem (se o bot passou), a ficha da empresa, o
 * resumo escrito na passagem e os fatos que a empresa contou.
 */
export async function abrirConversa(
  deps: Dependencias,
  conversaId: string,
): Promise<Resultado<RespostaDaConversa>> {
  const repo = repositorioDeConversas(deps.d1, deps.contaId)
  const conversa = await repo.obter(conversaId)
  if (!conversa) return erro(404, CONVERSA_INEXISTENTE)

  const vendedores = await vendedoresDasConversas(deps)
  const passagens = repositorioDePassagens(deps.d1, deps.contaId)
  const [mensagens, [item], fichaEResumo, passagem] = await Promise.all([
    repo.mensagensDaConversa(conversaId),
    paraItens(deps, [conversa], vendedores),
    // Ficha da empresa e resumo escrito na passagem (tema 8): valem em qualquer situação da conversa.
    passagens.fichaEResumo(conversaId),
    // O resumo só interessa enquanto a conversa está com o usuário.
    conversa.falando === 'usuario' && conversa.encerradaEm === null
      ? passagens.daConversa(conversaId)
      : null,
  ])
  return ok({
    conversa: item,
    mensagens: mensagens.map((m) => paraMensagem(m, vendedores)),
    passagem: passagem
      ? {
          motivo: passagem.motivo,
          resumo: passagem.resumo,
          ha: descreverEspera(deps.agora - passagem.criadoEm),
        }
      : null,
    ficha: fichaEResumo?.ficha ?? null,
    resumoDoLead: fichaEResumo?.resumoDoLead ?? null,
    // O que a empresa contou (tema 5): já veio na linha da conversa, sem outra leitura.
    fatosDoLead: (conversa.fatosDoLead ?? []).filter((fato) => fato.trim().length > 0),
    anotacoes: conversa.anotacoes,
    limiteDasAnotacoes: TAMANHO_MAXIMO_DAS_ANOTACOES,
    botCaladoPorAssinatura: botCalouPorAssinatura(deps, conversa, mensagens),
    // Com mais de um vendedor, quem envia é o número do vendedor da conversa, não o da pílula.
    ...(vendedores
      ? { numeroDoVendedor: vendedores.find((v) => v.id === item.vendedor?.id)?.numero ?? null }
      : {}),
  })
}

// ---------------------------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------------------------

const novaMensagem = z.object(
  {
    texto: z
      .string({ error: 'Escreva a mensagem antes de enviar.' })
      .trim()
      .min(1, 'Escreva a mensagem antes de enviar.')
      .max(4000, 'A mensagem ficou longa demais. Divida em duas.'),
  },
  { error: 'Escreva a mensagem antes de enviar.' },
)

const ERROS_DO_ENVIO: Record<ErroDoEnvioDoUsuario['codigo'], { status: number; mensagem: string }> =
  {
    conversa_inexistente: { status: 404, mensagem: CONVERSA_INEXISTENTE },
    sem_conexao: {
      status: 409,
      mensagem: 'Seu número não está conectado. Conecte o número em "Número" para responder.',
    },
    sem_destino: {
      status: 409,
      mensagem: 'Não temos o contato desta conversa. Responda pelo seu WhatsApp.',
    },
    vendedor_parado: {
      status: 409,
      mensagem:
        'O vendedor desta conversa está parado, então ela fica só para leitura. Se ele ainda puder voltar, a página dele mostra como.',
    },
    provedor: {
      status: 502,
      mensagem: 'O WhatsApp não aceitou a mensagem agora. Tente enviar de novo em instantes.',
    },
  }

/** Resposta ao usuário que tenta escrever a quem está na lista global de bloqueios. */
export const CONTATO_BLOQUEADO = 'Este contato pediu para não receber mensagens.'

/**
 * O usuário responde pela caixa de entrada: assume a conversa e o bot se cala nela. Número na lista
 * global de bloqueios (pediu para não ser abordado, recusou ou foi removido pela página pública)
 * não recebe nada, nem pela mão do usuário.
 */
export async function enviarMensagem(
  deps: Dependencias,
  conversaId: string,
  corpo: unknown,
): Promise<Resultado<{ mensagem: MensagemDaTela }>> {
  const entrada = novaMensagem.safeParse(corpo)
  if (!entrada.success) return erro(400, entrada.error.issues[0]?.message ?? PEDIDO_INVALIDO)
  const conversa = await repositorioDeConversas(deps.d1, deps.contaId).obter(conversaId)
  if (!conversa) return erro(404, CONVERSA_INEXISTENTE)
  if (conversa.telefone && (await repositorioDeBloqueios(deps.d1).estaBloqueado(conversa.telefone)))
    return erro(409, CONTATO_BLOQUEADO)
  try {
    const mensagem = await enviarMensagemDoUsuario(
      deps.d1,
      deps.provedor(),
      deps.contaId,
      { conversaId, texto: entrada.data.texto },
      deps.agora,
    )
    return ok({ mensagem: paraMensagem(mensagem, null) }, 201)
  } catch (falha) {
    if (falha instanceof ErroDoEnvioDoUsuario) {
      const { status, mensagem } = ERROS_DO_ENVIO[falha.codigo]
      return erro(status, mensagem)
    }
    throw falha
  }
}

export async function marcarComoLida(
  deps: Dependencias,
  conversaId: string,
): Promise<Resultado<{ ok: true }>> {
  const repo = repositorioDeConversas(deps.d1, deps.contaId)
  if (!(await repo.obter(conversaId))) return erro(404, CONVERSA_INEXISTENTE)
  await repo.marcarLida(conversaId)
  return ok({ ok: true })
}

/**
 * Botão "Assumir conversa" (RF70): o agente para nesta conversa (e a pausa de 24 horas sai) até
 * ela ser devolvida. O motor
 * fica sabendo pela fila (`conversa.assumida`): a passagem aberta vira assumida e a resposta
 * esperando aprovação não sai. Assumir o que já é do usuário não muda nada.
 */
export async function assumirConversa(
  deps: Dependencias,
  conversaId: string,
): Promise<Resultado<{ conversa: ItemDeConversa }>> {
  const repo = repositorioDeConversas(deps.d1, deps.contaId)
  const conversa = await repo.obter(conversaId)
  if (!conversa) return erro(404, CONVERSA_INEXISTENTE)
  if (conversa.encerradaEm !== null)
    return erro(409, 'Esta conversa já foi encerrada. O PJ Closer não responde mais nela.')
  // O mesmo critério do "assumo" pelo WhatsApp: inclui a pausa de 24 horas, que sai também.
  if (!agenteAindaFalaNela(conversa)) return ok({ conversa: await paraItemUnico(deps, conversa) })

  await repo.assumir(conversaId, deps.agora)
  if (deps.usuarioId) {
    try {
      await deps.fila.send({
        tipo: 'conversa.assumida',
        contaId: deps.contaId,
        conversaId,
        usuarioId: deps.usuarioId,
        origem: 'painel',
      })
    } catch (falha) {
      // O agente já parou (a conversa é do usuário); o motor acerta a passagem pela conversa.
      console.error('Falha ao publicar conversa.assumida', falha)
    }
  }
  const assumida = await repo.obter(conversaId)
  return ok({ conversa: await paraItemUnico(deps, assumida ?? conversa) })
}

/** Botão "devolver ao bot": o bot volta a responder e o motor fica sabendo pela fila. */
export async function devolverAoBot(
  deps: Dependencias,
  conversaId: string,
): Promise<Resultado<{ conversa: ItemDeConversa }>> {
  const repo = repositorioDeConversas(deps.d1, deps.contaId)
  const conversa = await repo.obter(conversaId)
  if (!conversa) return erro(404, CONVERSA_INEXISTENTE)
  if (!estaNoFunil(conversa))
    return erro(
      409,
      'O PJ Closer não abordou esta empresa. Coloque a conversa no fluxo antes de devolver ao PJ Closer.',
    )
  if (conversa.encerradaEm !== null)
    return erro(409, 'Esta conversa já foi encerrada. O PJ Closer não responde mais nela.')

  const devolvida = await repo.devolverAoBot(conversaId, deps.agora)
  if (!devolvida) return erro(409, 'Não deu para devolver esta conversa. Atualize a página.')
  try {
    await deps.fila.send({
      tipo: 'passagem.devolvida',
      contaId: deps.contaId,
      conversaId,
    })
  } catch (falha) {
    // A conversa já voltou para o bot; o motor acerta a passagem pela conversa.
    console.error('Falha ao publicar passagem.devolvida', falha)
  }
  return ok({ conversa: await paraItemUnico(deps, devolvida) })
}

const fechamento = z.object(
  {
    valorCentavos: z
      .number({ error: 'Informe o valor em reais, só com números.' })
      .int('Informe o valor em reais, só com números.')
      .min(0, 'O valor não pode ser negativo.')
      .max(MAIOR_VALOR_CENTAVOS, 'Esse valor é alto demais. Confira os números.')
      .nullish(),
  },
  { error: PEDIDO_INVALIDO },
)

/** Só conversa do funil (que o bot abordou, ou posta no fluxo) tem resultado para marcar. */
async function conversaDoFunil(
  deps: Dependencias,
  conversaId: string,
): Promise<Conversa | Resultado<never>> {
  const conversa = await repositorioDeConversas(deps.d1, deps.contaId).obter(conversaId)
  if (!conversa) return erro(404, CONVERSA_INEXISTENTE)
  if (!estaNoFunil(conversa))
    return erro(409, 'Coloque esta conversa no fluxo antes de marcar o resultado.')
  return conversa
}

/**
 * Botão "Colocar no fluxo" da tela "Outras conversas": a conversa passa a aparecer na caixa de
 * entrada e no quadro, no estágio "respondeu", com o usuário falando (o bot continua calado).
 */
export async function colocarNoFluxo(
  deps: Dependencias,
  conversaId: string,
): Promise<Resultado<{ conversa: ItemDeConversa }>> {
  const repo = repositorioDeConversas(deps.d1, deps.contaId)
  const conversa = await repo.obter(conversaId)
  if (!conversa) return erro(404, CONVERSA_INEXISTENTE)
  // Repetir o pedido (dois toques, duas abas) não é erro: ela já está no fluxo.
  if (estaNoFunil(conversa)) return ok({ conversa: await paraItemUnico(deps, conversa) })
  if (conversa.encerradaEm !== null)
    return erro(409, 'Esta conversa já foi encerrada e não entra mais no fluxo.')

  const posta =
    (await repo.colocarNoFluxo(conversaId, deps.agora)) ?? (await repo.obter(conversaId))
  if (!posta || !estaNoFunil(posta))
    return erro(409, 'Não deu para colocar esta conversa no fluxo. Atualize a página.')
  return ok({ conversa: await paraItemUnico(deps, posta) })
}

const novasAnotacoes = z.object(
  { texto: z.string({ error: PEDIDO_INVALIDO }).max(20_000, PEDIDO_INVALIDO) },
  { error: PEDIDO_INVALIDO },
)

/** Salva as anotações do usuário sobre a empresa (texto vazio apaga). O bot lê e respeita. */
export async function salvarAnotacoes(
  deps: Dependencias,
  conversaId: string,
  corpo: unknown,
): Promise<Resultado<{ anotacoes: string }>> {
  const entrada = novasAnotacoes.safeParse(corpo)
  if (!entrada.success) return erro(400, PEDIDO_INVALIDO)
  const repo = repositorioDeConversas(deps.d1, deps.contaId)
  try {
    if (!(await repo.salvarAnotacoes(conversaId, entrada.data.texto, deps.agora)))
      return erro(404, CONVERSA_INEXISTENTE)
  } catch (falha) {
    if (falha instanceof ErroDasAnotacoes) return erro(400, falha.message)
    throw falha
  }
  return ok({ anotacoes: (await repo.lerAnotacoes(conversaId)) ?? '' })
}

/** Venda fechada, com o valor opcional (em centavos). */
export async function marcarFechado(
  deps: Dependencias,
  conversaId: string,
  corpo: unknown,
): Promise<Resultado<{ conversa: ItemDeConversa }>> {
  const entrada = fechamento.safeParse(corpo ?? {})
  if (!entrada.success) return erro(400, entrada.error.issues[0]?.message ?? PEDIDO_INVALIDO)
  const conversa = await conversaDoFunil(deps, conversaId)
  if ('status' in conversa) return conversa

  const fechada = await repositorioDeConversas(deps.d1, deps.contaId).marcarFechado(
    conversaId,
    entrada.data.valorCentavos ?? null,
    deps.agora,
  )
  if (!fechada) return erro(404, CONVERSA_INEXISTENTE)
  return ok({ conversa: await paraItemUnico(deps, fechada) })
}

export async function marcarPerdido(
  deps: Dependencias,
  conversaId: string,
): Promise<Resultado<{ conversa: ItemDeConversa }>> {
  const conversa = await conversaDoFunil(deps, conversaId)
  if ('status' in conversa) return conversa

  const perdida = await repositorioDeConversas(deps.d1, deps.contaId).marcarPerdido(
    conversaId,
    deps.agora,
  )
  if (!perdida) return erro(404, CONVERSA_INEXISTENTE)
  return ok({ conversa: await paraItemUnico(deps, perdida) })
}
