// Tratadores das rotas de `/api/numero`: situação, conexão (criar, reconectar, trocar), QR code e
// pausa manual dos envios. As rotas só conferem a sessão e chamam estes; os testes chamam direto,
// com o provedor simulado.
import { z } from 'zod'
import { RITMOS_DE_ENVIO } from '@shared/contratos/campanha'
import { ErroDoProvedor } from '@shared/contratos/whatsapp'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { PAUSAS_QUE_O_USUARIO_DESFAZ, repositorioDeEnvio } from '@shared/db/repos/campanhas/envio'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { normalizarCelular } from '@shared/regras/telefone'
import { nomeDeInstancia } from '@shared/whatsapp/whatsmiau'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'
import type { Dependencias } from '../../onboarding/_lib/dependencias'
import { erro, ERRO_DO_WHATSAPP, lerCorpo } from '../../onboarding/_lib/http'
import { lerSituacaoDoNumero, tirarPausaDaQueda } from './situacao'
import { TEXTOS_DA_PAUSA } from './textos'
import { vendedorPrincipalDa, type IdVendedor } from '@shared/contratos/vendedor'
import { desfazerNumeroRepetido } from '@shared/vendedores/numero-repetido'
import { situacaoDoVendedor } from '@shared/vendedores/vigencia'

function registrarFalha(onde: string, falha: unknown): void {
  // O motivo técnico fica no registro do Worker; a tela recebe só a saída possível.
  console.error(`numero: ${onde}:`, (falha as Error)?.message ?? falha)
}

/**
 * O provedor não criou a conexão do número (falta de conexão livre no plano do WhatsMiau, ou outra
 * recusa). O pagamento nunca trava por isso (`SEM_LIMITE_DE_CONEXOES`): a tela mostra este texto e
 * um botão que abre o chat de suporte, sem prometer prazo. O fundador libera no provedor, sem deploy.
 */
export const SEM_CONEXAO_DISPONIVEL =
  'Não foi possível conectar o seu número agora. Fale com o suporte pelo chat que a gente resolve para você.'

/** Corpo de erro com a marca `contato`: a tela troca o "tentar de novo" pelo botão do suporte. */
export interface CorpoSemConexao {
  erro: string
  contato: true
}

function semConexaoDisponivel(onde: string, falha: ErroDoProvedor): Response {
  // Marca fácil de achar nos registros do Worker para saber que é hora de contratar mais conexões.
  console.error(
    `ALERTA numero: conexão não criada no provedor (${falha.codigo}) ao ${onde}:`,
    falha.message,
  )
  return Response.json({ erro: SEM_CONEXAO_DISPONIVEL, contato: true } satisfies CorpoSemConexao, {
    status: 503,
  })
}

export const SEM_ASSINATURA_PARA_CONECTAR =
  'Para conectar um número, você precisa de uma assinatura ativa.'

/**
 * A conexão do número só existe para quem pagou (ou para a conta isenta). As rotas já conferem
 * isso na guarda (`comPagante`); a conferência se repete aqui, no ponto em que a conexão é criada
 * no provedor, para não depender só de quem chama. Devolve a recusa (402 com `destino`), ou `null`.
 */
export async function recusaSemAssinatura(deps: Dependencias): Promise<Response | null> {
  const resumo = await repositorioDeAssinaturas(deps.d1, deps.contaId).resumo(deps.agora)
  if (resumo.permissoes.podeIniciarEnvios) return null
  return Response.json(
    { erro: SEM_ASSINATURA_PARA_CONECTAR, destino: ROTA_DE_ASSINATURA },
    { status: 402, headers: { 'Cache-Control': 'no-store' } },
  )
}

/** O vendedor das rotas do número: o do pedido (já conferido) ou o principal. */
function vendedorDe(deps: Dependencias): IdVendedor {
  return deps.vendedorId ?? vendedorPrincipalDa(deps.contaId)
}

export const VENDEDOR_SEM_VAGA_PARA_CONECTAR =
  'Este vendedor não pode conectar um número agora. Confira a assinatura dele em Conta.'

/**
 * O vendedor adicional só conecta com a vaga em vigor (ou ainda em criação, que conecta antes de
 * ativar). O principal segue só a assinatura (`recusaSemAssinatura`). Devolve a recusa, ou `null`.
 */
async function recusaDoVendedor(deps: Dependencias): Promise<Response | null> {
  const situacao = await situacaoDoVendedor(deps.d1, deps.contaId, vendedorDe(deps), deps.agora, {
    paraConectar: true,
  })
  if (situacao.pode) return null
  return erro(409, VENDEDOR_SEM_VAGA_PARA_CONECTAR)
}

export const NUMERO_DE_OUTRO_VENDEDOR =
  'Este número já está conectado em outro vendedor desta conta. Conecte um número diferente.'

/** GET /api/numero: como o número está agora (confere com o provedor antes de responder). */
export async function obterSituacao(_: Request, deps: Dependencias): Promise<Response> {
  return Response.json(await lerSituacaoDoNumero(deps, { sincronizar: true }))
}

/**
 * Nome da conexão no provedor. A primeira da conta usa o nome padrão; as seguintes (troca de
 * número ou outro vendedor) ganham um sufixo, porque o nome é único na plataforma e a conexão
 * antiga fica no histórico com o nome dela. `conexoesAnteriores` conta a conta inteira.
 */
export function instanciaDaVez(contaId: string, conexoesAnteriores: number): string {
  if (conexoesAnteriores === 0) return nomeDeInstancia(contaId)
  return nomeDeInstancia(`${contaId.slice(0, 24)}-${conexoesAnteriores + 1}`)
}

const esquemaDaConexao = z.object({
  /** Larga o número atual (mesmo conectado) e começa a conexão de outro. */
  trocar: z.boolean().optional(),
})

/**
 * POST /api/numero/conexao: garante que a conta tem uma conexão pronta para ler o QR code.
 * Pode ser repetida. Número banido, ou `trocar: true`, encerra a conexão atual e cria outra;
 * empresas, conversas e campanhas não são tocadas.
 */
export async function prepararConexao(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaConexao)
  if (!corpo.ok) return corpo.resposta

  // Primeiro o que se resolve no onboarding; depois a assinatura (a mesma ordem da guarda).
  const semAssinatura = await recusaSemAssinatura(deps)
  if (semAssinatura) return semAssinatura
  const semVaga = await recusaDoVendedor(deps)
  if (semVaga) return semVaga

  const conexoes = repositorioDeConexoes(deps.d1, deps.contaId, vendedorDe(deps))
  let conexao = await conexoes.obterAtiva()

  try {
    const provedor = deps.provedor()
    // A troca só larga uma conexão que já teve número: repetir o pedido (toque duplo, nova
    // tentativa depois de uma falha) não descarta a conexão nova que acabou de ser criada.
    const trocar = corpo.dados.trocar === true && conexao?.conectadaEm != null
    if (conexao && (conexao.estado === 'banida' || trocar)) {
      await provedor.removerConexao(conexao.instancia)
      await conexoes.marcarRemovida(conexao.id, deps.agora)
      conexao = null
    }
    if (!conexao) {
      // O nome conta o histórico da conta inteira: dois vendedores nunca geram o mesmo nome.
      const anteriores = (await conexoes.historicoDaConta()).length
      conexao = await conexoes.registrar(
        { instancia: instanciaDaVez(deps.contaId, anteriores) },
        deps.agora,
      )
    }
    if (conexao.estado !== 'conectada') {
      // Sinal de uso: a rotina de conexões paradas não remove a instância durante a leitura do QR.
      await conexoes.marcarPedidoDeConexao(deps.agora)
      await provedor.criarConexao({
        instancia: conexao.instancia,
        urlDeAvisos: deps.urlDeAvisos(),
      })
    }
  } catch (falha) {
    if (!(falha instanceof ErroDoProvedor)) throw falha
    return semConexaoDisponivel('preparar a conexão', falha)
  }
  return Response.json(await lerSituacaoDoNumero(deps, { sincronizar: true }))
}

export type RespostaDoQr =
  | { estado: 'conectado'; numero: string | null }
  /** O número lido é o WhatsApp pessoal do usuário: a conexão foi desfeita. */
  /** `imagem` vazia: o WhatsApp está terminando de conectar; é só esperar. */
  | {
      estado: 'aguardando_qr'
      imagem: string | null
      /** Código de pareamento, quando o pedido levou `?numero=` e o provedor acabou de gerar um. */
      codigo?: string | null
      /** O provedor recebeu o número e não gerou o código. */
      falhaDoCodigo?: 'numero_invalido' | 'indisponivel'
    }

/** GET /api/numero/qr: o QR code da vez, ou o aviso de que o número já conectou. */
export async function obterQr(requisicao: Request, deps: Dependencias): Promise<Response> {
  // `?numero=`: conexão por código, para quem está só com o celular do próprio número. O código é
  // gerado para um número certo, então ele vai junto no pedido (e em todos os seguintes).
  const informado = new URL(requisicao.url).searchParams.get('numero')
  const numero = informado === null ? null : normalizarCelular(informado)
  if (informado !== null && !numero) {
    return erro(
      400,
      'Por código, só celular com DDD e os nove dígitos. Para outro tipo de número, conecte lendo o QR code.',
    )
  }

  // O QR code também (re)cria a conexão no provedor: vale a mesma exigência.
  const semAssinatura = await recusaSemAssinatura(deps)
  if (semAssinatura) return semAssinatura
  const semVaga = await recusaDoVendedor(deps)
  if (semVaga) return semVaga

  const conexoes = repositorioDeConexoes(deps.d1, deps.contaId, vendedorDe(deps))
  const conexao = await conexoes.obterAtiva()
  if (!conexao || conexao.estado === 'banida') {
    return erro(409, 'Comece a conexão do número antes de pedir o QR code.')
  }

  try {
    const provedor = deps.provedor()
    let situacao = await provedor.estadoDaConexao(conexao.instancia)
    if (situacao.estado === 'inexistente') {
      // A conexão sumiu do provedor (expirou ou foi apagada lá): recria com o mesmo nome.
      try {
        await provedor.criarConexao({
          instancia: conexao.instancia,
          urlDeAvisos: deps.urlDeAvisos(),
        })
      } catch (falha) {
        if (falha instanceof ErroDoProvedor) return semConexaoDisponivel('recriar a conexão', falha)
        throw falha
      }
    }
    if (situacao.estado !== 'conectada') {
      const qr = await provedor.obterQr(conexao.instancia, numero ? { numero } : undefined)
      const doCodigo =
        qr && numero ? { codigo: qr.codigo ?? null, falhaDoCodigo: qr.falhaDoCodigo } : {}
      // O provedor ainda está gerando o QR code: a tela espera e pede de novo.
      if (qr && !qr.imagem && !qr.codigo) {
        return Response.json({
          estado: 'aguardando_qr',
          imagem: null,
          ...doCodigo,
        } satisfies RespostaDoQr)
      }
      if (qr) {
        await conexoes.registrarEstado({ estado: 'aguardando_qr' }, deps.agora)
        // Pareamento novo numa conexão que já conectou: o número que voltar pode ser outro (#160).
        await conexoes.marcarNumeroAConferir(deps.agora)
        return Response.json({
          estado: 'aguardando_qr',
          imagem: qr.imagem,
          ...doCodigo,
        } satisfies RespostaDoQr)
      }
      // Sem QR: o provedor diz que a conexão já abriu.
      situacao = await provedor.estadoDaConexao(conexao.instancia)
    }
    if (situacao.estado === 'conectada') {
      const depois = await conexoes.registrarEstado(situacao, deps.agora)
      // Seção 16: o mesmo número em dois vendedores da conta é recusado na conferência.
      if (
        depois &&
        (await desfazerNumeroRepetido(
          deps.d1,
          depois,
          (instancia) => provedor.removerConexao(instancia),
          deps.agora,
        ))
      )
        return erro(409, NUMERO_DE_OUTRO_VENDEDOR)
      if (depois?.estado === 'conectada')
        await tirarPausaDaQueda(deps.d1, deps.contaId, vendedorDe(deps), deps.agora)
      return Response.json({
        estado: 'conectado',
        numero: depois?.numero ?? situacao.numero,
      } satisfies RespostaDoQr)
    }
    return Response.json({ estado: 'aguardando_qr', imagem: null } satisfies RespostaDoQr)
  } catch (falha) {
    if (!(falha instanceof ErroDoProvedor)) throw falha
    registrarFalha('obter o QR code', falha)
    return erro(503, ERRO_DO_WHATSAPP)
  }
}

const esquemaDosEnvios = z.object({
  acao: z.enum(['pausar', 'retomar'], { error: 'Escolha entre pausar e retomar os envios.' }),
})

/** POST /api/numero/envios: pausa manual dos envios e a volta dela. */
export async function pausarOuRetomarEnvios(
  requisicao: Request,
  deps: Dependencias,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDosEnvios)
  if (!corpo.ok) return corpo.resposta

  const envio = repositorioDeEnvio(deps.d1, deps.contaId, vendedorDe(deps))
  if (corpo.dados.acao === 'pausar') {
    // Já pausado (por você ou pela proteção): continua pausado, com o motivo que já tinha.
    await envio.pausar('usuario', deps.agora)
  } else {
    // A pausa do usuário e a da restrição do WhatsApp (tentar antes do prazo, a tela avisa o risco).
    const retomou = await envio.retomar(deps.agora, PAUSAS_QUE_O_USUARIO_DESFAZ)
    const estado = retomou ? null : await envio.obterEstado()
    if (
      estado?.pausado &&
      estado.motivoDaPausa &&
      !TEXTOS_DA_PAUSA[estado.motivoDaPausa].usuarioPodeRetomar
    ) {
      // Pausa de proteção (recusas, silêncio, queda, assinatura, administração) não sai pelo botão.
      const texto = TEXTOS_DA_PAUSA[estado.motivoDaPausa]
      return erro(409, `${texto.titulo}. ${texto.explicacao}`)
    }
    // Pausa antiga sem motivo gravado: trata como pausa do usuário.
    if (estado?.pausado) await envio.retomar(deps.agora)
  }
  return Response.json(await lerSituacaoDoNumero(deps, { sincronizar: false }))
}

const esquemaDoRitmo = z.object({
  ritmo: z.enum(RITMOS_DE_ENVIO, { error: 'Escolha um dos ritmos de envio.' }),
})

/** POST /api/numero/ritmo: o ritmo de envio do vendedor (Automático, Equilibrado ou Cuidadoso). */
export async function definirRitmoDeEnvio(
  requisicao: Request,
  deps: Dependencias,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoRitmo)
  if (!corpo.ok) return corpo.resposta
  await repositorioDeEnvio(deps.d1, deps.contaId, vendedorDe(deps)).definirRitmo(
    corpo.dados.ritmo,
    deps.agora,
  )
  return Response.json(await lerSituacaoDoNumero(deps, { sincronizar: false }))
}
