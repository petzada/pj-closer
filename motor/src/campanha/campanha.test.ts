// Motor de campanhas de ponta a ponta, com provedor, IA e relógio simulados (nunca chama API real).
import type { D1Database, Queue } from '@cloudflare/workers-types'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AbordagemPropria } from '../../../shared/contratos/abordagem'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import { modeloSimulado as modeloDoBot } from '../../../shared/agente/testes/modelo-simulado'
import { ErroDoModelo, type ModeloDeIA, type PedidoDeGeracao } from '../../../shared/contratos/ia'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import { ErroDoProvedor } from '../../../shared/contratos/whatsapp'
import { daConta, entreContas, global } from '../../../shared/db/dono'
import {
  campanhas as tabelaDeCampanhas,
  conexoes as tabelaDeConexoes,
  conexoes,
  conversas,
  estadosDeEnvioDosVendedores,
  eventosDeSaude,
  filaDeEnvio,
  leads as tabelaDeLeads,
  perfisDosVendedores,
  mensagens,
  reservas as tabelaDeReservas,
  vendedores,
} from '../../../shared/db/esquema'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import { repositorioDaMensagemNaFila } from '../../../shared/db/repos/campanhas/mensagem-na-fila'
import {
  acordarEnvio,
  ERRO_SEM_CONFIRMACAO,
  PAUSAS_QUE_O_USUARIO_DESFAZ,
  repositorioDeEnvio,
} from '../../../shared/db/repos/campanhas/envio'
import { assinar, contaPronta, criarLeads } from '../../../shared/db/repos/campanhas/testes/apoio'
import { bancoDeTeste } from '../../../shared/db/testes/isolamento'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeSaude } from '../../../shared/db/repos/saude/saude'
import { repositorioDeConversas as repositorioDeConversasDaConta } from '../../../shared/db/repos/conversas/conversas'
import { avisoDeMensagem, jidDe } from '../../../shared/db/repos/conversas/testes/apoio'
import type { Lead } from '../../../shared/db/repos/leads/leads'
import { cacheDeVerificacao } from '../../../shared/db/repos/leads/verificacoes'
import { repositorioDePerfil } from '../../../shared/db/repos/perfil/perfil'
import { excluirEmpresa } from '../../../shared/db/repos/ocultos/excluir'
import { repositorioDeOcultos } from '../../../shared/db/repos/ocultos/ocultos'
import {
  repositorioDeBloqueios,
  repositorioDeReservas,
  telefoneDeComparacao,
} from '../../../shared/db/repos/protecao/protecao'
import {
  CARENCIA_DA_CONEXAO_NOVA_MS,
  diaEmBrasilia,
  iniciadasNoDia,
  INTERVALO_MINIMO_MS,
  agendaDaContaNoDia,
  JANELA_PADRAO,
} from '../../../shared/regras'
import { br } from '../../../shared/regras/testes/apoio'
import type { Ambiente } from '../ambiente'
import { criarModuloDeAvisos } from '../avisos'
import type { DependenciasDosAvisos } from '../avisos/dependencias'
import type { MudancaDaProtecao } from '../saude/aviso-ao-usuario'
import {
  avaliarConta,
  conferirNumero,
  ESPERA_DO_NUMERO_A_CONFERIR_MS,
  tratarMudancaDeConexao,
} from '../saude/monitor'
import {
  cancelarVencidas,
  ENCERRAMENTOS_POR_VARREDURA,
  encerrarSemResposta,
  rodarCiclo,
} from './ciclo'
import { confirmarEnvioAguardando } from './confirmacao'
import {
  CARENCIA_DA_QUEDA_MS,
  MAXIMO_DE_INCERTOS_EM_SERIE,
  MAXIMO_DE_TENTATIVAS,
  NOVA_TENTATIVA_MS,
  PAUSA_DA_RESTRICAO_MS,
  PAUSA_DA_RESTRICAO_REPETIDA_MS,
  JANELA_DA_CONEXAO_FECHADA_MS,
  PRAZO_DA_CONFIRMACAO_MS,
  REVISAO_NA_CARENCIA_MS,
  processarConta,
  TETO_DO_NUMERO_A_CONFERIR_MS,
  type DependenciasDaCampanha,
} from './conta'
import { modulo } from './index'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

/** Segunda-feira, 10h em Brasília: dentro da janela padrão (segunda a sexta, 9h às 18h). */
const SEGUNDA_10H = br('2026-11-09T10:00')

function segundaAbordagem(contaId: IdConta, primeira: number, nova = false) {
  const abertura = nova ? primeira : 0
  const plano = agendaDaContaNoDia(contaId, primeira, JANELA_PADRAO, 30, nova, abertura)
  const bruto = agendaDaContaNoDia(contaId, primeira, JANELA_PADRAO, 30, nova, abertura, false)
  return Math.max(plano[1], primeira + bruto[1] - bruto[0])
}

function provedorSimulado() {
  const falhas: unknown[] = []
  const provedor = {
    enviados: [] as { instancia: string; telefone: string; texto: string; em: number }[],
    /** Toda chamada de envio, aceita ou não, com o horário. */
    tentativas: [] as { telefone: string | null; em: number }[],
    relogio: () => 0,
    /** As próximas chamadas de envio falham com estes erros, em ordem. */
    falharCom(...erros: unknown[]) {
      falhas.push(...erros)
    },
    async enviarTexto(
      instancia: string,
      envio: { para: { telefone: string } | { jid: string }; texto: string },
    ) {
      provedor.tentativas.push({
        telefone: 'telefone' in envio.para ? envio.para.telefone : null,
        em: provedor.relogio(),
      })
      const falha = falhas.shift()
      if (falha) throw falha
      if (!('telefone' in envio.para)) throw new Error('a campanha envia para o telefone')
      provedor.enviados.push({
        instancia,
        telefone: envio.para.telefone,
        texto: envio.texto,
        em: provedor.relogio(),
      })
      return { idProvedor: `MSG-${crypto.randomUUID()}` }
    },
    /** Conferências de WhatsApp pedidas (lead "não confirmado", antes da abordagem). */
    conferidos: [] as { instancia: string; numeros: string[] }[],
    /** Números que a conferência diz não terem WhatsApp. */
    semWhatsapp: new Set<string>(),
    /** As próximas conferências falham com estes erros, em ordem. */
    falhasDaConferencia: [] as unknown[],
    async verificarNumeros(instancia: string, numeros: string[]) {
      provedor.conferidos.push({ instancia, numeros: [...numeros] })
      const falha = provedor.falhasDaConferencia.shift()
      if (falha) throw falha
      return numeros.map((numero) => {
        const temWhatsApp = !provedor.semWhatsapp.has(numero)
        return { numero, temWhatsApp, jid: temWhatsApp ? `${numero}@s.whatsapp.net` : null }
      })
    },
  }
  return provedor
}

function modeloSimulado() {
  let n = 0
  const modelo = {
    id: 'haiku' as const,
    pedidos: [] as PedidoDeGeracao[],
    falhas: 0,
    async gerar(pedido: PedidoDeGeracao) {
      modelo.pedidos.push(pedido)
      if (modelo.falhas > 0) {
        modelo.falhas -= 1
        throw new ErroDoModelo('IA fora do ar', 'haiku', true, 503)
      }
      n += 1
      return {
        texto: `Olá! Aqui é a Ana, da Ana Sites. Ajudo negócios locais, ideia ${n}. Posso explicar como funciona?`,
        uso: { tokensEntrada: 100, tokensSaida: 20 },
        modeloExato: 'simulado',
        motivoDeParada: 'fim' as const,
      }
    },
  } satisfies ModeloDeIA & Record<string, unknown>
  return modelo
}

/** Conexão que mandou a primeira abordagem há meses: fora da carência e do período inicial. */
const CONEXAO_AQUECIDA = {
  inicioDaSessao: br('2026-08-03T10:00'),
  primeiraAbordagemEm: br('2026-08-03T11:00'),
}

function montar(d1: D1Database, inicio = SEGUNDA_10H, opcoes: { conexaoNova?: boolean } = {}) {
  const provedor = provedorSimulado()
  const modelo = modeloSimulado()
  const relogio = { agora: inicio }
  provedor.relogio = () => relogio.agora
  const avisos: { contaId: IdConta; mudanca: MudancaDaProtecao }[] = []
  const deps: DependenciasDaCampanha = {
    d1,
    provedor,
    modelo: () => modelo,
    relogio: () => relogio.agora,
    aleatorio: () => 0, // intervalo mínimo (4 minutos) e nenhuma espera extra na abertura
    avisar: async (contaId, mudanca) => {
      avisos.push({ contaId, mudanca })
    },
    // Ritmo de sempre: a conexão já enviava muito antes do teste. O começo de uma conexão nova
    // (carência e primeiros dias, #116) tem testes próprios, com o começo lido do banco.
    ...(opcoes.conexaoNova ? {} : { inicioDaConexao: async () => CONEXAO_AQUECIDA }),
  }
  return { deps, provedor, modelo, relogio, avisos }
}

async function campanhaCom(
  d1: D1Database,
  contaId: IdConta,
  leads: Lead[],
  dados: { nome?: string; estilo?: string; abordagemPropria?: AbordagemPropria } = {},
  agora = SEGUNDA_10H,
) {
  const { campanha } = await repositorioDeCampanhas(d1, contaId).criar(
    {
      nome: dados.nome ?? 'Campanha',
      estilo: dados.estilo ?? 'direto',
      abordagemPropria: dados.abordagemPropria ?? null,
      leadIds: leads.map((lead) => lead.id),
    },
    agora,
  )
  return campanha
}

const estadoDe = (d1: D1Database, contaId: IdConta) =>
  repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).obterEstado()
const itensDe = (d1: D1Database, contaId: IdConta) => daConta(d1, contaId).selecionar(filaDeEnvio)
const itemDoLead = async (d1: D1Database, contaId: IdConta, leadId: string, tipo = 'abordagem') =>
  (await itensDe(d1, contaId)).find((item) => item.leadId === leadId && item.tipo === tipo)

/** Avança o relógio até o próximo horário agendado da conta e roda um ciclo. */
async function proximoCiclo(
  ambiente: ReturnType<typeof montar>,
  contaId: IdConta,
): Promise<number> {
  const estado = await estadoDe(ambiente.deps.d1, contaId)
  if (estado?.proximoEnvioEm == null) throw new Error('a conta não tem próximo envio agendado')
  ambiente.relogio.agora = Math.max(ambiente.relogio.agora, estado.proximoEnvioEm)
  await rodarCiclo(ambiente.deps)
  return ambiente.relogio.agora
}

beforeEach(async () => {
  // O ciclo olha todas as contas: as dos testes anteriores saem da vez. Sem agenda não basta (a
  // conta sem agenda com pendentes volta sozinha): a pausa da administração o agendador nunca tira.
  await entreContas(bancoDeTeste(), 'teste: tirar as outras contas da vez').atualizar(
    estadosDeEnvioDosVendedores,
    { proximoEnvioEm: null, pausado: true, motivoDaPausa: 'administracao' },
    sql`1 = 1`,
  )
})

describe('abordagem', () => {
  it('com a mensagem escrita pelo usuário no modo exato, envia o texto preenchido sem chamar a IA', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead], {
      abordagemPropria: {
        modo: 'exato',
        versoes: ['{saudacao}! Tenho uma proposta para a {empresa}. Posso mandar?'],
      },
    })

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ contaId, resultado: 'enviado', tipo: 'abordagem' })
    // "Salão" é masculino: o artigo colado em {empresa} segue o gênero do nome (tema 9).
    expect(ambiente.provedor.enviados[0]!.texto).toBe(
      `Bom dia! Tenho uma proposta para o ${lead.nome}. Posso mandar?`,
    )
    expect(ambiente.modelo.pedidos).toHaveLength(0)
  })

  it('com o texto salvo pelo usuário no item, envia esse texto sem IA, também na nova tentativa', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    const item = (await itemDoLead(d1, contaId, lead.id))!
    const salvo = 'Oi! Tenho uma ideia de site para o {empresa}. Posso te mandar os detalhes?'
    expect(
      await repositorioDaMensagemNaFila(d1, contaId).salvarTexto(item.id, salvo, SEGUNDA_10H),
    ).not.toBeNull()
    // A primeira tentativa não sai (o provedor recusa): o item volta para a fila com o texto.
    ambiente.provedor.falharCom(
      new ErroDoProvedor('limite_de_taxa', 'limite de chamadas atingido', true, 429),
    )

    const [falhou] = await rodarCiclo(ambiente.deps)
    expect(falhou.resultado).toBe('falha')
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      textoDoUsuario: salvo,
    })

    await proximoCiclo(ambiente, contaId)
    const esperado = `Oi! Tenho uma ideia de site para o ${lead.nome}. Posso te mandar os detalhes?`
    expect(ambiente.provedor.enviados.map((e) => e.texto)).toEqual([esperado])
    expect(ambiente.modelo.pedidos).toHaveLength(0)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'enviado',
      texto: esperado,
    })
    // Depois de enviado, o texto não muda mais.
    expect(
      await repositorioDaMensagemNaFila(d1, contaId).salvarTexto(item.id, 'Outro', SEGUNDA_10H),
    ).toBeNull()
  })

  it('texto salvo que não passa mais nas regras cai na geração normal', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    // Gravado direto no banco: a rota recusaria o link, mas as regras podem mudar depois de salvo.
    await daConta(d1, contaId).atualizar(
      filaDeEnvio,
      {
        textoDoUsuario: 'Oi! Veja meu trabalho em www.anasites.exemplo.com.br',
        textoDoUsuarioSalvoEm: 1,
      },
      eq(filaDeEnvio.leadId, lead.id),
    )

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'enviado', tipo: 'abordagem' })
    expect(ambiente.modelo.pedidos).toHaveLength(1)
    expect(ambiente.provedor.enviados[0]!.texto).not.toContain('anasites')
  })

  it('salvar o texto depois de o motor tomar o item não grava e não muda o que sai', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    const item = (await itemDoLead(d1, contaId, lead.id))!
    // O usuário salva enquanto a IA escreve: o item já está "enviando".
    let gravado: unknown = 'não tentou'
    const gerar = ambiente.modelo.gerar.bind(ambiente.modelo)
    ambiente.modelo.gerar = async (pedido) => {
      gravado = await repositorioDaMensagemNaFila(d1, contaId).salvarTexto(
        item.id,
        'Oi! Texto que chegou tarde. Posso mandar?',
        SEGUNDA_10H,
      )
      return gerar(pedido)
    }

    await rodarCiclo(ambiente.deps)
    expect(gravado).toBeNull()
    expect(ambiente.provedor.enviados[0]!.texto).not.toContain('chegou tarde')
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'enviado',
      textoDoUsuario: null,
    })
  })

  it('descarta sem enviar o item de empresa excluída (oculta) e envia o seguinte; repetir não muda nada', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [oculto, livre] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [oculto, livre])
    await repositorioDeOcultos(d1, contaId).ocultar(
      { telefone: oculto.telefone, lugarId: null, nome: oculto.nome },
      SEGUNDA_10H,
    )

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ contaId, resultado: 'enviado', tipo: 'abordagem' })
    expect(ambiente.provedor.enviados.map((e) => e.telefone)).toEqual([livre.telefone])
    expect(await itemDoLead(d1, contaId, oculto.id)).toBeUndefined()

    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(1)
  })

  it('empresa excluída durante a geração da IA: não envia, cancela o item e solta a reserva', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    // O item já foi tomado e a conversa aberta: a exclusão chega enquanto a IA escreve.
    const gerar = ambiente.modelo.gerar.bind(ambiente.modelo)
    ambiente.modelo.gerar = async (pedido) => {
      await excluirEmpresa(d1, contaId, { leadId: lead.id }, SEGUNDA_10H)
      return gerar(pedido)
    }

    await rodarCiclo(ambiente.deps)

    expect(ambiente.modelo.pedidos).toHaveLength(1)
    expect(ambiente.provedor.tentativas).toHaveLength(0)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'conversa_encerrada',
    })
    expect(await repositorioDeReservas(d1).situacao(lead.telefone, contaId, SEGUNDA_10H)).toBe(
      'livre',
    )
  })

  it('a abordagem da IA não cita os temas proibidos do agente (RF28): o texto que cita vira a reserva', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    // O modelo simulado sempre escreve "ideia N": com o tema proibido, as duas tentativas são
    // recusadas e sai a abertura de reserva.
    await daConta(d1, contaId).atualizar(perfisDosVendedores, { temasProibidos: ['ideia'] })
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'enviado', tipo: 'abordagem' })
    expect(ambiente.modelo.pedidos.length).toBeGreaterThan(0)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect(ambiente.provedor.enviados[0]!.texto.toLowerCase()).not.toContain('ideia')
  })

  it('envia para o telefone do lead e registra tudo: conversa, lead, fila, saúde, contagem e próximo horário', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1, { classificacaoDeSite: 'so_rede_social' })
    const campanha = await campanhaCom(d1, contaId, [lead], { estilo: 'consultivo' })

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ contaId, resultado: 'enviado', tipo: 'abordagem' })

    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect(ambiente.provedor.enviados[0]).toMatchObject({ instancia, telefone: lead.telefone })
    // estilo da campanha e classificação de site do lead chegam à IA
    const sistema = ambiente.modelo.pedidos[0].sistema
    expect(sistema).toContain('Consultivo')
    expect(sistema).toMatch(/só em rede social/)

    const escopo = daConta(d1, contaId)
    const item = await itemDoLead(d1, contaId, lead.id)
    expect(item).toMatchObject({
      estado: 'enviado',
      texto: ambiente.provedor.enviados[0].texto,
      enviadoEm: SEGUNDA_10H,
      tentativas: 1,
    })
    expect(item?.idProvedor).toMatch(/^MSG-/)

    const conversa = await escopo.primeiro(conversas, eq(conversas.leadId, lead.id))
    expect(conversa).toMatchObject({
      id: item?.conversaId,
      campanhaId: campanha.id,
      origem: 'bot',
      estagio: 'abordado',
      abordadoEm: SEGUNDA_10H,
      mensagensDoBot: 1,
      retomadas: 0,
    })
    const [mensagem] = await escopo.selecionar(mensagens, eq(mensagens.conversaId, conversa!.id))
    expect(mensagem).toMatchObject({
      autor: 'bot',
      estado: 'enviada',
      idProvedor: item?.idProvedor,
      iniciadaPeloBot: true,
    })
    expect((await escopo.primeiro(tabelaDeLeads, eq(tabelaDeLeads.id, lead.id)))?.abordadoEm).toBe(
      SEGUNDA_10H,
    )
    expect(await repositorioDeReservas(d1).situacao(lead.telefone, contaId, SEGUNDA_10H)).toBe(
      'sua',
    )

    const [evento] = await escopo.selecionar(eventosDeSaude)
    expect(evento).toMatchObject({
      tipo: 'abordagem',
      conversaId: conversa!.id,
      criadoEm: SEGUNDA_10H,
      detalhe: { leadId: lead.id, campanhaId: campanha.id, envioId: item?.id },
    })
    expect(evento.conexaoId).toBeTruthy()

    expect(await estadoDe(d1, contaId)).toMatchObject({
      iniciadasNoDia: 1,
      diaDaContagem: '2026-11-09',
      ultimoEnvioEm: SEGUNDA_10H,
      faseDesde: SEGUNDA_10H,
      proximoEnvioEm: segundaAbordagem(contaId, SEGUNDA_10H),
    })
    // a 1ª retomada já fica na fila, dois dias depois, dentro da janela
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'pendente',
      naoAntesDe: br('2026-11-12T10:00'),
      conversaId: conversa!.id,
    })
  })

  it('lead da Receita: a IA recebe o nome sem "(MEI)", o primeiro nome do titular e nada de site', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await daConta(d1, contaId).atualizar(
      tabelaDeLeads,
      {
        nome: 'Maria Doces (MEI)',
        origem: 'receita',
        cnpj: '12345678000199',
        lugarId: 'receita:12345678000199',
        porte: 'mei',
        abertaEm: SEGUNDA_10H - 60 * 24 * 60 * MINUTO_MS,
        primeiroNomeTitular: 'MARIA',
        classificacaoDeSite: 'sem_site',
      },
      eq(tabelaDeLeads.id, lead.id),
    )
    await campanhaCom(d1, contaId, [lead])

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ contaId, resultado: 'enviado', tipo: 'abordagem' })
    const sistema = ambiente.modelo.pedidos[0].sistema
    expect(sistema).toContain('Nome: Maria Doces')
    expect(sistema).not.toContain('(MEI)')
    expect(sistema).toContain('Maria')
    expect(sistema).toMatch(/não sabemos se a empresa tem site/)
    expect(sistema).not.toMatch(/não tem site próprio/)
  })

  it('segue a prioridade das campanhas e, dentro da campanha, a do lead', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [a1, a2, b1] = await criarLeads(d1, contaId, 3)
    const a = await campanhaCom(d1, contaId, [a2, a1], { nome: 'A' })
    const b = await campanhaCom(d1, contaId, [b1], { nome: 'B' })
    await repositorioDeCampanhas(d1, contaId).definirPrioridade([b.id, a.id], SEGUNDA_10H)

    await rodarCiclo(ambiente.deps)
    await proximoCiclo(ambiente, contaId)
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([
      b1.telefone,
      a1.telefone,
      a2.telefone,
    ])
  })

  it('campanha pausada não fornece itens; ao retomar, volta para a fila', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [a1, b1] = await criarLeads(d1, contaId, 2)
    const campanhas = repositorioDeCampanhas(d1, contaId)
    const a = await campanhaCom(d1, contaId, [a1], { nome: 'A' })
    await campanhaCom(d1, contaId, [b1], { nome: 'B' })
    await campanhas.pausar(a.id, SEGUNDA_10H)

    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([b1.telefone])

    // só resta a campanha pausada (e a retomada futura de B): nada sai
    const [resultado] = await rodarCiclo({
      ...ambiente.deps,
      relogio: () => segundaAbordagem(contaId, SEGUNDA_10H),
    })
    expect(resultado.resultado).toBe('nada_a_enviar')
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(br('2026-11-12T10:00'))

    ambiente.relogio.agora = SEGUNDA_10H + 20 * MINUTO_MS
    await campanhas.retomar(a.id, ambiente.relogio.agora)
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([
      b1.telefone,
      a1.telefone,
    ])
  })
})

describe('oferta da conta (#154)', () => {
  const doCiclo = async (ambiente: ReturnType<typeof montar>, contaId: IdConta) =>
    (await rodarCiclo(ambiente.deps)).find((resultado) => resultado.contaId === contaId)

  it('conta com a trilha escolhida aborda sem esperar avaliação da oferta (#210)', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).salvarTrilha(
      'marketing',
      SEGUNDA_10H,
    )
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])

    expect(await doCiclo(ambiente, contaId)).toMatchObject({ resultado: 'enviado' })
    expect(ambiente.provedor.enviados).toHaveLength(1)
  })
})

describe('agenda morta (#121)', () => {
  it('conta fica sem agenda, a fila é preenchida sem acordar a conta e o agendador a pega sozinho', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const leads = await criarLeads(d1, contaId, 2)
    const campanha = await campanhaCom(d1, contaId, leads)
    await repositorioDeCampanhas(d1, contaId).pausar(campanha.id, SEGUNDA_10H)

    // Só há itens de campanha pausada: o ciclo fica sem nada a enviar e a conta, sem agenda.
    const [vazio] = await rodarCiclo(ambiente.deps)
    expect(vazio.resultado).toBe('nada_a_enviar')
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBeNull()
    ambiente.relogio.agora = SEGUNDA_10H + MINUTO_MS
    expect(await rodarCiclo(ambiente.deps)).toEqual([])

    // A fila volta a ter pendentes de campanha ativa sem `acordarEnvio` (o que se perdia).
    await daConta(d1, contaId).atualizar(tabelaDeCampanhas, { estado: 'ativa', pausadaEm: null })
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBeNull()

    ambiente.relogio.agora = SEGUNDA_10H + 2 * MINUTO_MS
    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ contaId, resultado: 'enviado', tipo: 'abordagem' })
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(
      segundaAbordagem(contaId, ambiente.relogio.agora),
    )

    // e segue no ritmo normal até esvaziar a fila
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(2)
  })

  it('conta parada com pendentes e agenda nula (o estado de produção) volta a enviar', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 3))
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(null, SEGUNDA_10H)

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ contaId, resultado: 'enviado' })
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).not.toBeNull()
  })

  it('sem agenda e sem pendente de campanha ativa, ou com pausa que não é do agendador: fica parada', async () => {
    const vazia = await contaPronta()
    const soPausada = await contaPronta()
    const pausadaPeloUsuario = await contaPronta()
    const ambiente = montar(vazia.d1)

    await acordarEnvio(vazia.d1, vazia.contaId, vendedorPrincipalDa(vazia.contaId), SEGUNDA_10H)
    const pausada = await campanhaCom(
      soPausada.d1,
      soPausada.contaId,
      await criarLeads(soPausada.d1, soPausada.contaId, 1),
    )
    await repositorioDeCampanhas(soPausada.d1, soPausada.contaId).pausar(pausada.id, SEGUNDA_10H)
    await campanhaCom(
      pausadaPeloUsuario.d1,
      pausadaPeloUsuario.contaId,
      await criarLeads(pausadaPeloUsuario.d1, pausadaPeloUsuario.contaId, 1),
    )
    await repositorioDeEnvio(
      pausadaPeloUsuario.d1,
      pausadaPeloUsuario.contaId,
      vendedorPrincipalDa(pausadaPeloUsuario.contaId),
    ).pausar('usuario', SEGUNDA_10H)
    for (const { d1, contaId } of [vazia, soPausada, pausadaPeloUsuario]) {
      await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(null, SEGUNDA_10H)
    }

    expect(await rodarCiclo(ambiente.deps)).toEqual([])
    expect(ambiente.provedor.enviados).toHaveLength(0)
  })
})

describe('ritmo', () => {
  it('respeita o limite diário da rampa e continua no dia seguinte', async () => {
    const limite = 30
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 4))
    // O dia já começa com o limite quase cheio: simular cada ciclo do zero até o limite só gastava
    // tempo (cada ciclo é um envio de ponta a ponta no banco) e a regra testada é a mesma.
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      iniciadasNoDia: limite - 2,
      diaDaContagem: '2026-11-09',
    })

    await rodarCiclo(ambiente.deps)
    for (let i = 0; i < 4; i++) await proximoCiclo(ambiente, contaId)

    const dias = ambiente.provedor.enviados.map((envio) => diaEmBrasilia(envio.em))
    // fase 1: o limite da fase em mensagens iniciadas por dia; a terceira já fica para terça
    expect(dias).toEqual(['2026-11-09', '2026-11-09', '2026-11-10', '2026-11-10'])
    expect(ambiente.provedor.enviados[2].em).toBe(br('2026-11-10T09:00'))
    expect(await estadoDe(d1, contaId)).toMatchObject({
      iniciadasNoDia: 2,
      diaDaContagem: '2026-11-10',
    })
  })

  it('usa o limite reduzido depois de uma pausa e o limite da fase seguinte', async () => {
    const reduzida = await contaPronta()
    const fase3 = await contaPronta()
    const ambiente = montar(reduzida.d1)
    for (const { d1, contaId } of [reduzida, fase3]) {
      await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 4))
    }
    await daConta(reduzida.d1, reduzida.contaId).atualizar(estadosDeEnvioDosVendedores, {
      limiteReduzido: 3,
    })
    const efetivo = agendaDaContaNoDia(
      fase3.contaId,
      SEGUNDA_10H,
      JANELA_PADRAO,
      40,
      false,
      0,
    ).length
    await daConta(fase3.d1, fase3.contaId).atualizar(estadosDeEnvioDosVendedores, {
      limitePorSaude: 40,
      iniciadasNoDia: efetivo - 3,
      diaDaContagem: '2026-11-09',
    })

    for (const c of [reduzida, fase3]) {
      const a = montar(c.d1)
      for (let i = 0; i < 4; i++) {
        const estado = await estadoDe(c.d1, c.contaId)
        a.relogio.agora = estado?.proximoEnvioEm ?? SEGUNDA_10H
        if (diaEmBrasilia(a.relogio.agora) !== '2026-11-09') break
        await processarConta({ ...a.deps, provedor: ambiente.provedor }, c.contaId)
      }
    }
    expect((await estadoDe(reduzida.d1, reduzida.contaId))?.iniciadasNoDia).toBe(3)
    expect((await estadoDe(fase3.d1, fase3.contaId))?.iniciadasNoDia).toBe(efetivo)
    expect(ambiente.provedor.enviados).toHaveLength(6)
  })

  it('fora da janela não envia e agenda para a próxima abertura', async () => {
    const { d1, contaId } = await contaPronta()
    const noite = br('2026-11-09T20:30')
    const ambiente = montar(d1, noite)
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1), {}, noite)

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado.resultado).toBe('fora_de_hora')
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(br('2026-11-10T09:00'))

    // sábado e domingo ficam fora da janela padrão: vai para segunda
    const sabado = br('2026-11-14T10:00')
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(sabado, sabado)
    ambiente.relogio.agora = sabado
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(br('2026-11-16T09:00'))

    expect(await proximoCiclo(ambiente, contaId)).toBe(br('2026-11-16T09:00'))
    expect(ambiente.provedor.enviados).toHaveLength(1)
  })

  it('espera o intervalo aleatório entre duas mensagens, mesmo se a conta for chamada antes', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    ambiente.deps.aleatorio = () => 0.5
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 2))

    await rodarCiclo(ambiente.deps)
    const proximo = (await estadoDe(d1, contaId))!.proximoEnvioEm!
    expect(proximo - SEGUNDA_10H).toBeGreaterThanOrEqual(4 * MINUTO_MS)
    expect(proximo - SEGUNDA_10H).toBeLessThanOrEqual(20 * MINUTO_MS)

    // o gatilho do minuto seguinte não acha a conta vencida
    ambiente.relogio.agora = SEGUNDA_10H + MINUTO_MS
    expect(await rodarCiclo(ambiente.deps)).toEqual([])

    // alguém adianta o horário: o intervalo mínimo continua valendo
    ambiente.relogio.agora = SEGUNDA_10H + 2 * MINUTO_MS
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(
      ambiente.relogio.agora,
      ambiente.relogio.agora,
    )
    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado.resultado).toBe('fora_de_hora')
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect((await estadoDe(d1, contaId))!.proximoEnvioEm!).toBeGreaterThanOrEqual(
      SEGUNDA_10H + 4 * MINUTO_MS,
    )

    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(2)
  })

  it('dois ciclos sobrepostos enviam uma mensagem só', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 3))

    const ciclos = await Promise.all([
      rodarCiclo(ambiente.deps),
      rodarCiclo(ambiente.deps),
      rodarCiclo(ambiente.deps),
    ])
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect(ciclos.flat().filter((r) => r.resultado === 'enviado')).toHaveLength(1)
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
    expect((await itensDe(d1, contaId)).filter((item) => item.estado === 'enviado')).toHaveLength(1)
  })

  it('atende várias contas no mesmo ciclo, e o erro de uma não impede as outras', async () => {
    const contas = await Promise.all([contaPronta(), contaPronta(), contaPronta()])
    const ambiente = montar(contas[0].d1)
    for (const { d1, contaId } of contas) {
      await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))
    }
    // janela inválida na segunda conta: o ciclo dela lança erro
    await daConta(contas[1].d1, contas[1].contaId).atualizar(vendedores, { janelaDias: [] })

    const resultados = await rodarCiclo(ambiente.deps)
    expect(resultados.map((r) => r.resultado).sort()).toEqual(['enviado', 'enviado', 'erro'])
    expect(ambiente.provedor.enviados).toHaveLength(2)
  })
})

describe('começo de uma conexão nova (#116)', () => {
  // Linha do tempo do bloqueio em produção: conectou, 2 min 23 s depois saiu a primeira abordagem
  // e a segunda, 19 minutos depois da primeira, voltou com o erro 463.
  const CONECTOU = SEGUNDA_10H
  const HORA = 60 * MINUTO_MS
  const LOGO_DEPOIS = CONECTOU + 2 * MINUTO_MS + 23_000
  const FIM_DA_CARENCIA = CONECTOU + CARENCIA_DA_CONEXAO_NOVA_MS
  const erro463 = () =>
    new ErroDoProvedor(
      'restricao_de_envio',
      'WhatsMiau (enviar texto): o WhatsApp recusou o envio (erro 463) [500]',
      false,
      500,
    )

  it('não aborda logo depois de conectar: espera a carência, mesmo se a conta for acordada', async () => {
    const { d1, contaId } = await contaPronta({ agora: CONECTOU })
    const ambiente = montar(d1, LOGO_DEPOIS, { conexaoNova: true })
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 3), {}, LOGO_DEPOIS)

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ contaId, resultado: 'fora_de_hora' })
    expect(ambiente.provedor.tentativas).toEqual([])
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(FIM_DA_CARENCIA)

    // acordada no meio da carência (campanha nova, leads novos): continua esperando. A tela que
    // sincroniza a conexão regrava `conectada_em`, e isso não recomeça a carência.
    ambiente.relogio.agora = CONECTOU + 30 * MINUTO_MS
    await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).registrarEstado(
      { estado: 'conectada' },
      ambiente.relogio.agora,
    )
    await acordarEnvio(d1, contaId, vendedorPrincipalDa(contaId), ambiente.relogio.agora)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(ambiente.relogio.agora)
    const [acordada] = await rodarCiclo(ambiente.deps)
    expect(acordada).toMatchObject({ contaId, resultado: 'fora_de_hora' })
    expect(ambiente.provedor.tentativas).toEqual([])
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(FIM_DA_CARENCIA)

    // no fim da carência a primeira sai, e a seguinte só 10 minutos depois
    expect(await proximoCiclo(ambiente, contaId)).toBe(FIM_DA_CARENCIA)
    expect(ambiente.provedor.enviados.map((envio) => envio.em)).toEqual([FIM_DA_CARENCIA])
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(
      segundaAbordagem(contaId, FIM_DA_CARENCIA, true),
    )
  })

  it('QR lido horas depois de preparar a conexão: a carência conta da leitura, não da criação', async () => {
    const { d1, contaId } = await contaPronta({ agora: CONECTOU })
    await daConta(d1, contaId).atualizar(tabelaDeConexoes, { criadoEm: CONECTOU - 3 * HORA })
    const ambiente = montar(d1, LOGO_DEPOIS, { conexaoNova: true })
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 2), {}, LOGO_DEPOIS)

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ contaId, resultado: 'fora_de_hora' })
    expect(ambiente.provedor.tentativas).toEqual([])
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(FIM_DA_CARENCIA)
  })

  it('primeiro dia cumpre a agenda efetiva com até seis abordagens por hora', async () => {
    const { d1, contaId } = await contaPronta({ agora: CONECTOU })
    const ambiente = montar(d1, FIM_DA_CARENCIA, { conexaoNova: true })
    const agenda = agendaDaContaNoDia(
      contaId,
      FIM_DA_CARENCIA,
      JANELA_PADRAO,
      30,
      true,
      FIM_DA_CARENCIA,
    )
    await campanhaCom(
      d1,
      contaId,
      await criarLeads(d1, contaId, agenda.length + 1),
      {},
      FIM_DA_CARENCIA,
    )
    await rodarCiclo(ambiente.deps)
    for (let i = 0; i < agenda.length; i++) await proximoCiclo(ambiente, contaId)
    const horarios = ambiente.provedor.enviados.map((e) => e.em)
    expect(horarios.slice(0, -1)).toEqual(agenda)
    expect(diaEmBrasilia(horarios.at(-1)!)).toBe('2026-11-10')
    for (const t of horarios)
      expect(horarios.filter((h) => h >= t && h < t + HORA).length).toBeLessThanOrEqual(6)
  }, 20000)

  it('depois de 3 dias a conexão volta ao ritmo de sempre (6 minutos no mínimo)', async () => {
    const { d1, contaId } = await contaPronta({ agora: CONECTOU })
    const ambiente = montar(d1, FIM_DA_CARENCIA, { conexaoNova: true })
    const leads = await criarLeads(d1, contaId, 3)
    await campanhaCom(d1, contaId, leads.slice(0, 1), {}, FIM_DA_CARENCIA)
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)

    // quinta-feira, 3 dias depois da primeira abordagem desta conexão
    const depois = FIM_DA_CARENCIA + 3 * 24 * HORA
    ambiente.relogio.agora = depois
    await campanhaCom(d1, contaId, leads.slice(1), { nome: 'Outra' }, depois)
    await acordarEnvio(d1, contaId, vendedorPrincipalDa(contaId), depois)
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados.at(-1)?.em).toBe(depois)
    // O intervalo mínimo de sempre ou a vez seguinte da agenda do dia, o que vier depois.
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(
      Math.max(depois + INTERVALO_MINIMO_MS, segundaAbordagem(contaId, depois)),
    )
  })

  it('registra o bloqueio com o retrato da conexão e, na volta, segue o intervalo do período inicial', async () => {
    const { d1, contaId } = await contaPronta({ agora: CONECTOU })
    const ambiente = montar(d1, FIM_DA_CARENCIA, { conexaoNova: true })
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 4), {}, FIM_DA_CARENCIA)
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {})

    await rodarCiclo(ambiente.deps)
    ambiente.provedor.falharCom(erro463())
    const bloqueioEm = await proximoCiclo(ambiente, contaId)
    expect(bloqueioEm).toBe(segundaAbordagem(contaId, FIM_DA_CARENCIA, true))

    const [restricao] = await daConta(d1, contaId).selecionar(
      eventosDeSaude,
      eq(eventosDeSaude.tipo, 'restricao'),
    )
    expect(restricao.detalhe).toMatchObject({
      abordagensDaSessao: 1,
      primeiraAbordagemEm: FIM_DA_CARENCIA,
      periodoDaConexao: 'periodo_inicial',
      idadeDaConexaoMs: bloqueioEm - CONECTOU,
    })
    // sem telefone no registro
    expect(JSON.stringify(restricao.detalhe)).not.toMatch(/55119\d{8}/)
    expect(erros).toHaveBeenCalledWith(
      'campanha: número bloqueado pelo WhatsApp',
      expect.objectContaining({
        evento: 'numero_bloqueado',
        bloqueio: 'restricao',
        contaId,
        abordagensDaSessao: 1,
        periodoDaConexao: 'periodo_inicial',
      }),
    )
    erros.mockRestore()

    // 6 horas depois sai o envio de teste; a abordagem seguinte espera os 10 minutos do período
    // inicial (em produção saiu 8 minutos depois do envio de teste)
    const teste = await proximoCiclo(ambiente, contaId)
    expect(teste).toBe(bloqueioEm + PAUSA_DA_RESTRICAO_MS)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBeGreaterThanOrEqual(
      teste + 8 * MINUTO_MS,
    )
  })
})

describe('número novo lido na mesma conexão (#160)', () => {
  const HORA = 60 * MINUTO_MS
  const ANTES = SEGUNDA_10H - 30 * 24 * HORA
  const QUEDA_401 = '401: sessão encerrada'
  const NUMERO_NOVO = '5511977776666'

  /** Conta que envia há um mês pela mesma conexão, com o número já conferido pelo monitor. */
  async function contaAquecida() {
    const { d1, contaId } = await contaPronta({ agora: ANTES })
    const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
    const conexao = await conexoes.obterAtiva()
    if (!conexao) throw new Error('a conexão devia existir')
    expect(conexao.numeroAConferirDesde).toBeNull()
    expect(await conferirNumero(d1, contaId, ANTES)).toBe('primeiro_numero')
    await repositorioDeSaude(d1, contaId, vendedorPrincipalDa(contaId)).registrarEvento({
      id: `abordagem-antiga-${conexao.id}`,
      tipo: 'abordagem',
      conexaoId: conexao.id,
      criadoEm: ANTES + HORA,
    })
    // o começo da conexão é lido do banco, como em produção
    const ambiente = montar(d1, SEGUNDA_10H, { conexaoNova: true })
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 3), {}, SEGUNDA_10H)
    const evento = (estado: 'conectada' | 'desconectada', motivo: string | null = null) => ({
      tipo: 'conexao.mudou' as const,
      contaId,
      conexaoId: conexao.id,
      estado,
      motivo,
    })
    return { d1, contaId, conexoes, ambiente, evento }
  }

  /**
   * Queda 401, QR code novo pela tela (que marca o número a conferir), a sincronização da tela que
   * regrava "desconectada" sem motivo e a leitura do QR, gravada sem o número (como a tela grava:
   * o número só vem no aviso do provedor). Devolve o horário da leitura.
   */
  async function pareamentoNovo(c: Awaited<ReturnType<typeof contaAquecida>>) {
    const t = SEGUNDA_10H
    await c.conexoes.registrarEstado({ estado: 'desconectada', motivo: QUEDA_401 }, t)
    expect(await tratarMudancaDeConexao(c.d1, c.evento('desconectada', QUEDA_401), t)).toBe('queda')
    await c.conexoes.registrarEstado({ estado: 'aguardando_qr' }, t + MINUTO_MS)
    await c.conexoes.marcarNumeroAConferir(t + MINUTO_MS)
    await c.conexoes.registrarEstado({ estado: 'desconectada' }, t + 2 * MINUTO_MS)
    const leu = t + 10 * MINUTO_MS
    await c.conexoes.registrarEstado({ estado: 'conectada' }, leu)
    // a espera conta da volta, não de quando o QR apareceu
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBe(leu)
    c.ambiente.relogio.agora = leu
    return leu
  }

  it('corrida: não inicia nada até conferir o número; com o número novo, vale a carência', async () => {
    const c = await contaAquecida()
    const leu = await pareamentoNovo(c)

    const [segurada] = await rodarCiclo(c.ambiente.deps)
    expect(segurada).toMatchObject({ contaId: c.contaId, resultado: 'conferindo_numero' })
    expect(c.ambiente.provedor.tentativas).toEqual([])
    expect((await estadoDe(c.d1, c.contaId))?.proximoEnvioEm).toBe(leu + REVISAO_NA_CARENCIA_MS)

    // o aviso do provedor chega com o número novo e o monitor confere na hora
    const aviso = leu + 30_000
    await c.conexoes.registrarEstado({ estado: 'conectada', numero: NUMERO_NOVO }, aviso)
    expect(await tratarMudancaDeConexao(c.d1, c.evento('conectada'), aviso)).toBe('conectada')
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBeNull()

    // a sessão do número novo começa na conferência: nada sai antes da carência
    c.ambiente.relogio.agora = leu + REVISAO_NA_CARENCIA_MS
    const [depois] = await rodarCiclo(c.ambiente.deps)
    expect(depois).toMatchObject({ contaId: c.contaId, resultado: 'fora_de_hora' })
    expect(c.ambiente.provedor.tentativas).toEqual([])
    expect((await estadoDe(c.d1, c.contaId))?.proximoEnvioEm).toBe(
      aviso + CARENCIA_DA_CONEXAO_NOVA_MS,
    )
  })

  it('aviso perdido: a rotina de saúde confere o número gravado e libera a conta', async () => {
    const c = await contaAquecida()
    const leu = await pareamentoNovo(c)
    // o aviso gravou o número, mas o evento da fila se perdeu: ninguém conferiu
    await c.conexoes.registrarEstado({ estado: 'conectada', numero: NUMERO_NOVO }, leu)
    expect((await rodarCiclo(c.ambiente.deps))[0]).toMatchObject({
      resultado: 'conferindo_numero',
    })

    const rotina = leu + 2 * MINUTO_MS
    await avaliarConta(c.d1, c.contaId, rotina)
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBeNull()
    c.ambiente.relogio.agora = rotina
    expect((await rodarCiclo(c.ambiente.deps))[0]).toMatchObject({ resultado: 'fora_de_hora' })
    expect(c.ambiente.provedor.tentativas).toEqual([])
    expect((await estadoDe(c.d1, c.contaId))?.proximoEnvioEm).toBe(
      rotina + CARENCIA_DA_CONEXAO_NOVA_MS,
    )
  })

  it('sem o número no aviso, a rotina libera depois da espera: a conta não fica presa', async () => {
    const c = await contaAquecida()
    const leu = await pareamentoNovo(c)

    // antes da espera a rotina não libera: o aviso com o número pode estar a caminho
    const cedo = leu + ESPERA_DO_NUMERO_A_CONFERIR_MS - 1
    await avaliarConta(c.d1, c.contaId, cedo)
    c.ambiente.relogio.agora = cedo
    expect((await rodarCiclo(c.ambiente.deps))[0]).toMatchObject({
      resultado: 'conferindo_numero',
    })

    const rotina = leu + ESPERA_DO_NUMERO_A_CONFERIR_MS
    await avaliarConta(c.d1, c.contaId, rotina)
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBeNull()
    // no próximo ciclo (um minuto depois do que segurou) sai, no ritmo de sempre
    expect(await proximoCiclo(c.ambiente, c.contaId)).toBe(cedo + REVISAO_NA_CARENCIA_MS)
    expect(c.ambiente.provedor.enviados).toHaveLength(1)
  })

  it('falha aberta: marca mais velha que o teto não segura e sai, mesmo sem o monitor', async () => {
    const c = await contaAquecida()
    const leu = await pareamentoNovo(c)
    c.ambiente.relogio.agora = leu + TETO_DO_NUMERO_A_CONFERIR_MS
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await rodarCiclo(c.ambiente.deps))[0]).toMatchObject({ resultado: 'enviado' })
    erros.mockRestore()
    // a marca vencida sai: uma queda comum depois não volta a segurar a conta
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBeNull()
  })

  it('a queda 401 marca só a conexão que já conectou e ainda está fora do ar', async () => {
    const c = await contaAquecida()
    const t = SEGUNDA_10H
    // repetida (ou atrasada) com a conexão já conectada: não marca
    await tratarMudancaDeConexao(c.d1, c.evento('desconectada', QUEDA_401), t)
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBeNull()
    // com a conexão fora do ar: marca
    await c.conexoes.registrarEstado({ estado: 'desconectada', motivo: QUEDA_401 }, t)
    await tratarMudancaDeConexao(c.d1, c.evento('desconectada', QUEDA_401), t + 1_000)
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBe(t + 1_000)

    // conexão recém-criada, que nunca conectou: não marca
    const nova = await contaPronta({ agora: ANTES })
    const conexoesDaNova = repositorioDeConexoes(
      nova.d1,
      nova.contaId,
      vendedorPrincipalDa(nova.contaId),
    )
    await daConta(nova.d1, nova.contaId).atualizar(tabelaDeConexoes, {
      estado: 'desconectada',
      conectadaEm: null,
    })
    await conexoesDaNova.marcarNumeroAConferir(t)
    expect((await conexoesDaNova.obterAtiva())?.numeroAConferirDesde).toBeNull()
  })

  it('a liberação não apaga uma marca mais nova que a lida', async () => {
    const c = await contaAquecida()
    const conexao = await c.conexoes.obterAtiva()
    if (!conexao) throw new Error('a conexão devia existir')
    await c.conexoes.marcarNumeroAConferir(SEGUNDA_10H + MINUTO_MS)
    await c.conexoes.liberarNumeroAConferir(conexao.id, SEGUNDA_10H)
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBe(SEGUNDA_10H + MINUTO_MS)
    await c.conexoes.liberarNumeroAConferir(conexao.id, SEGUNDA_10H + MINUTO_MS)
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBeNull()
  })

  it('queda comum (sem 401) que volta sozinha não segura a conta', async () => {
    const c = await contaAquecida()
    const t = SEGUNDA_10H
    const motivo = '428: conexão encerrada pelo servidor'
    await c.conexoes.registrarEstado({ estado: 'desconectada', motivo }, t)
    await tratarMudancaDeConexao(c.d1, c.evento('desconectada', motivo), t)
    await c.conexoes.registrarEstado({ estado: 'conectada' }, t + 5_000)
    await tratarMudancaDeConexao(c.d1, c.evento('conectada'), t + 5_000)
    expect((await c.conexoes.obterAtiva())?.numeroAConferirDesde).toBeNull()
    c.ambiente.relogio.agora = t + MINUTO_MS
    expect((await rodarCiclo(c.ambiente.deps))[0]).toMatchObject({ resultado: 'enviado' })
  })
})

describe('proteção do lead', () => {
  it('lead no bloqueio global é descartado sem contar no limite, e o próximo sai no mesmo ciclo', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [bloqueado, livre] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [bloqueado, livre])
    await repositorioDeBloqueios(d1).bloquear(bloqueado.telefone, 'recusa', null, SEGUNDA_10H)

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'enviado', descartados: 1 })
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([livre.telefone])
    expect(await itemDoLead(d1, contaId, bloqueado.id)).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'bloqueado',
    })
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
  })

  it('lead reservado por outra conta é descartado sem contar no limite', async () => {
    const { d1, contaId } = await contaPronta()
    const outra = await contaPronta()
    const ambiente = montar(d1)
    const [reservado] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [reservado])
    await repositorioDeReservas(d1).reservar(reservado.telefone, outra.contaId, SEGUNDA_10H)

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'nada_a_enviar', descartados: 1 })
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect(ambiente.modelo.pedidos).toHaveLength(0)
    expect(await itemDoLead(d1, contaId, reservado.id)).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'reservado',
    })
    expect(await estadoDe(d1, contaId)).toMatchObject({ iniciadasNoDia: 0, proximoEnvioEm: null })
    expect(
      await repositorioDeReservas(d1).situacao(reservado.telefone, outra.contaId, SEGUNDA_10H),
    ).toBe('sua')
  })

  it('uma conversa por empresa: a segunda campanha não aborda de novo quem já tem conversa', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [primeiro, segundo] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [primeiro], { nome: 'Primeira' })
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)

    // o lead abordado (em qualquer estágio, até encerrado) não entra na segunda campanha
    await daConta(d1, contaId).atualizar(
      conversas,
      { encerradaEm: SEGUNDA_10H, motivoDoEncerramento: 'sem_resposta' },
      eq(conversas.leadId, primeiro.id),
    )
    await expect(
      repositorioDeCampanhas(d1, contaId).criar(
        { nome: 'Segunda', estilo: 'direto', leadIds: [primeiro.id] },
        SEGUNDA_10H,
      ),
    ).rejects.toThrow(/não foi abordada/)

    // quem escreveu antes por conta própria (conversa externa com mensagem) também não
    const repo = repositorioDeConversasDaConta(d1, contaId)
    const externa = await repo.abrirConversaExterna(
      { telefone: segundo.telefone, jid: null },
      SEGUNDA_10H,
    )
    await repo.registrarRecebida(
      externa.id,
      {
        idProvedor: 'EXT-1',
        tipo: 'texto',
        texto: 'oi',
        midia: null,
        horarioProvedor: SEGUNDA_10H,
      },
      SEGUNDA_10H,
    )
    await expect(
      repositorioDeCampanhas(d1, contaId).criar(
        { nome: 'Terceira', estilo: 'direto', leadIds: [segundo.id] },
        SEGUNDA_10H,
      ),
    ).rejects.toThrow(/não foi abordada/)
  })

  it('o motor confere de novo: lead que passou a ter conversa depois de entrar na fila é descartado', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    const repo = repositorioDeConversasDaConta(d1, contaId)
    const externa = await repo.abrirConversaExterna(
      { telefone: lead.telefone, jid: null },
      SEGUNDA_10H,
    )
    await repo.registrarRecebida(
      externa.id,
      {
        idProvedor: 'EXT-2',
        tipo: 'texto',
        texto: 'oi',
        midia: null,
        horarioProvedor: SEGUNDA_10H,
      },
      SEGUNDA_10H,
    )

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'nada_a_enviar', descartados: 1 })
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'conversa_encerrada',
    })
  })
})

describe('WhatsApp não confirmado: conferência antes da abordagem', () => {
  const naoConfirmar = (d1: D1Database, contaId: IdConta, ...leads: Lead[]) =>
    Promise.all(
      leads.map((lead) =>
        daConta(d1, contaId).atualizar(
          tabelaDeLeads,
          { whatsapp: 'nao_confirmado' },
          eq(tabelaDeLeads.id, lead.id),
        ),
      ),
    )
  const leadDe = (d1: D1Database, contaId: IdConta, id: string) =>
    daConta(d1, contaId).primeiro(tabelaDeLeads, eq(tabelaDeLeads.id, id))

  it('lead confirmado na busca não é conferido de novo', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.conferidos).toEqual([])
    expect(ambiente.provedor.enviados).toHaveLength(1)
  })

  it('confere pelo provedor imediatamente antes de abordar; com WhatsApp, confirma o lead e envia', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await naoConfirmar(d1, contaId, lead)
    await campanhaCom(d1, contaId, [lead])

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'enviado', leadId: lead.id })
    expect(ambiente.provedor.conferidos).toEqual([{ instancia, numeros: [lead.telefone] }])
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([lead.telefone])
    expect((await leadDe(d1, contaId, lead.id))?.whatsapp).toBe('confirmado')
    // o resultado positivo vale para todas as contas por 30 dias
    expect(
      (await cacheDeVerificacao(d1).validas([lead.telefone], SEGUNDA_10H)).get(lead.telefone),
    ).toMatchObject({ temWhatsapp: true })
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
  })

  it('sem WhatsApp na conferência: o lead é descartado sem contar no limite e o próximo sai no mesmo ciclo', async () => {
    const erros = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const informes = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const { d1, contaId } = await contaPronta()
      const ambiente = montar(d1)
      const [semZap, bom] = await criarLeads(d1, contaId, 2)
      await naoConfirmar(d1, contaId, semZap, bom)
      await campanhaCom(d1, contaId, [semZap, bom])
      ambiente.provedor.semWhatsapp.add(semZap.telefone)

      const [resultado] = await rodarCiclo(ambiente.deps)
      expect(resultado).toMatchObject({ resultado: 'enviado', leadId: bom.id, descartados: 1 })
      expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([bom.telefone])
      // descartado (issue #279): o lead some, com o item da fila
      expect(await leadDe(d1, contaId, semZap.id)).toBeNull()
      expect(await itemDoLead(d1, contaId, semZap.id)).toBeUndefined()
      // só a mensagem que saiu conta no limite do dia
      expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
      const escopo = daConta(d1, contaId)
      expect(await escopo.contar(eventosDeSaude)).toBe(1)
      // nada foi escrito pela IA, reservado ou aberto para quem não tem WhatsApp
      expect(ambiente.modelo.pedidos).toHaveLength(1)
      expect(await escopo.primeiro(conversas, eq(conversas.leadId, semZap.id))).toBeNull()
      expect(await repositorioDeReservas(d1).situacao(semZap.telefone, contaId, SEGUNDA_10H)).toBe(
        'livre',
      )
      // o negativo de um número só não vai para o cache
      expect((await cacheDeVerificacao(d1).validas([semZap.telefone], SEGUNDA_10H)).size).toBe(0)
    } finally {
      erros.mockRestore()
      informes.mockRestore()
    }
  })

  it('conferência que falha não aborda nem descarta: o item volta para a fila e é tentado de novo', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await naoConfirmar(d1, contaId, lead)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falhasDaConferencia.push(
      new ErroDoProvedor('indisponivel', 'provedor fora do ar', true, 503),
    )

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'falha' })
    expect(ambiente.provedor.enviados).toEqual([])
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({ estado: 'pendente' })
    expect((await leadDe(d1, contaId, lead.id))?.whatsapp).toBe('nao_confirmado')
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(0)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(SEGUNDA_10H + NOVA_TENTATIVA_MS)

    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.conferidos).toHaveLength(2)
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([lead.telefone])
  })

  it('conexão que cai na conferência espera um minuto sem gastar o item; caindo de novo, pausa', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await naoConfirmar(d1, contaId, lead)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falhasDaConferencia.push(
      new ErroDoProvedor('conexao_fechada', 'conexão fechada', false),
      new ErroDoProvedor('conexao_fechada', 'conexão fechada', false),
    )
    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'aguardando_conexao' })
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: false,
      proximoEnvioEm: SEGUNDA_10H + REVISAO_NA_CARENCIA_MS,
    })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      tentativas: 0,
    })

    await proximoCiclo(ambiente, contaId)
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'conexao_caiu',
    })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      tentativas: 0,
    })
    expect(ambiente.provedor.enviados).toEqual([])
  })

  const daReceita = (d1: D1Database, contaId: IdConta, lead: Lead, whatsapp: Lead['whatsapp']) =>
    daConta(d1, contaId).atualizar(
      tabelaDeLeads,
      {
        whatsapp,
        origem: 'receita',
        cnpj: '12345678000190',
        lugarId: 'receita:12345678000190',
        porte: 'mei',
      },
      eq(tabelaDeLeads.id, lead.id),
    )

  it('lead sem WhatsApp na conferência é apagado, da Receita ou do Google (R8.6, issue #279)', async () => {
    const erros = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const informes = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const { d1, contaId } = await contaPronta()
      const ambiente = montar(d1)
      const [receita, google, bom] = await criarLeads(d1, contaId, 3)
      await daReceita(d1, contaId, receita, 'nao_confirmado')
      await naoConfirmar(d1, contaId, google, bom)
      await campanhaCom(d1, contaId, [receita, google, bom])
      ambiente.provedor.semWhatsapp.add(receita.telefone)
      ambiente.provedor.semWhatsapp.add(google.telefone)

      const [resultado] = await rodarCiclo(ambiente.deps)
      expect(resultado).toMatchObject({ resultado: 'enviado', leadId: bom.id, descartados: 2 })
      expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([bom.telefone])
      // o da Receita some, com o item da fila; nada de conversa nem reserva
      expect(await leadDe(d1, contaId, receita.id)).toBeNull()
      expect(await itemDoLead(d1, contaId, receita.id)).toBeUndefined()
      expect(
        await daConta(d1, contaId).primeiro(conversas, eq(conversas.leadId, receita.id)),
      ).toBeNull()
      expect(await repositorioDeReservas(d1).situacao(receita.telefone, contaId, SEGUNDA_10H)).toBe(
        'livre',
      )
      // o do Google também
      expect(await leadDe(d1, contaId, google.id)).toBeNull()
      expect(await itemDoLead(d1, contaId, google.id)).toBeUndefined()
      expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
    } finally {
      erros.mockRestore()
      informes.mockRestore()
    }
  })

  it('lead da Receita já marcado sem WhatsApp (conferência repetida) é apagado sem conferir de novo', async () => {
    const informes = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const { d1, contaId } = await contaPronta()
      const ambiente = montar(d1)
      const [lead] = await criarLeads(d1, contaId, 1)
      await campanhaCom(d1, contaId, [lead])
      await daReceita(d1, contaId, lead, 'sem_whatsapp')

      await rodarCiclo(ambiente.deps)
      expect(ambiente.provedor.conferidos).toEqual([])
      expect(ambiente.provedor.enviados).toEqual([])
      expect(await leadDe(d1, contaId, lead.id)).toBeNull()
      expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(0)
      // de novo: nada para fazer e nada falha
      await expect(rodarCiclo(ambiente.deps)).resolves.toBeDefined()
    } finally {
      informes.mockRestore()
    }
  })

  it('lead do Google já marcado sem WhatsApp nunca é abordado, mesmo se cair na fila: é apagado', async () => {
    const informes = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const { d1, contaId } = await contaPronta()
      const ambiente = montar(d1)
      const [lead] = await criarLeads(d1, contaId, 1)
      await campanhaCom(d1, contaId, [lead])
      await daConta(d1, contaId).atualizar(
        tabelaDeLeads,
        { whatsapp: 'sem_whatsapp' },
        eq(tabelaDeLeads.id, lead.id),
      )
      await rodarCiclo(ambiente.deps)
      expect(ambiente.provedor.enviados).toEqual([])
      expect(ambiente.provedor.conferidos).toEqual([])
      expect(await leadDe(d1, contaId, lead.id)).toBeNull()
      expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(0)
    } finally {
      informes.mockRestore()
    }
  })
})

describe('falhas', () => {
  it('número inválido é descarte definitivo: não conta, solta a reserva e segue para o próximo', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [invalido, bom] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [invalido, bom])
    ambiente.provedor.falharCom(new ErroDoProvedor('numero_invalido', 'número sem WhatsApp', false))

    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([bom.telefone])
    expect(await itemDoLead(d1, contaId, invalido.id)).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'sem_whatsapp',
      erro: 'número sem WhatsApp',
    })
    expect(await repositorioDeReservas(d1).situacao(invalido.telefone, contaId, SEGUNDA_10H)).toBe(
      'livre',
    )
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
    const escopo = daConta(d1, contaId)
    expect(await escopo.contar(eventosDeSaude)).toBe(1)
    expect(await itemDoLead(d1, contaId, invalido.id, 'retomada_1')).toBeUndefined()
    expect(
      (await escopo.primeiro(tabelaDeLeads, eq(tabelaDeLeads.id, invalido.id)))?.abordadoEm,
    ).toBeNull()
  })

  it('recusa passageira certa (limite de chamadas) fica registrada, não conta como abordagem e é tentada de novo', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    // HTTP 429: o provedor respondeu que NÃO enviou. Não é resultado incerto.
    ambiente.provedor.falharCom(
      new ErroDoProvedor('limite_de_taxa', 'limite de chamadas atingido', true, 429),
    )

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado.resultado).toBe('falha')
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      erro: 'limite de chamadas atingido',
      tentativas: 1,
    })
    expect(await estadoDe(d1, contaId)).toMatchObject({
      iniciadasNoDia: 0,
      ultimoEnvioEm: null,
      proximoEnvioEm: SEGUNDA_10H + NOVA_TENTATIVA_MS,
    })
    const escopo = daConta(d1, contaId)
    expect(await escopo.contar(eventosDeSaude)).toBe(0)
    // a mensagem que não saiu não fica na conversa
    expect(await escopo.contar(mensagens)).toBe(0)

    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({ estado: 'enviado', erro: null })
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
  })

  it('falha definitiva (ou tentativas esgotadas) marca o item como falho e solta a reserva', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [recusado, insistente] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [recusado, insistente])
    ambiente.provedor.falharCom(new ErroDoProvedor('nao_autorizado', 'chave recusada', false, 401))

    await rodarCiclo(ambiente.deps)
    expect(await itemDoLead(d1, contaId, recusado.id)).toMatchObject({
      estado: 'falhou',
      erro: 'chave recusada',
    })
    expect(await repositorioDeReservas(d1).situacao(recusado.telefone, contaId, SEGUNDA_10H)).toBe(
      'livre',
    )

    // a IA fora do ar por três ciclos seguidos: o item falha na terceira tentativa
    ambiente.modelo.falhas = MAXIMO_DE_TENTATIVAS
    for (let i = 0; i < MAXIMO_DE_TENTATIVAS; i++) await proximoCiclo(ambiente, contaId)
    expect(await itemDoLead(d1, contaId, insistente.id)).toMatchObject({
      estado: 'falhou',
      erro: 'IA fora do ar',
      tentativas: MAXIMO_DE_TENTATIVAS,
    })
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(0)
  })
})

describe('falha passageira em ciclos diferentes', () => {
  it('no máximo uma tentativa por item por ciclo, a seguinte só depois do intervalo, e a contagem vale entre ciclos', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    const fora = () => new ErroDoProvedor('limite_de_taxa', 'limite de chamadas', true, 429)
    ambiente.provedor.falharCom(fora(), fora(), fora())

    const [primeiro] = await rodarCiclo(ambiente.deps)
    expect(primeiro.resultado).toBe('falha')
    expect(ambiente.provedor.tentativas).toHaveLength(1)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      tentativas: 1,
      naoAntesDe: SEGUNDA_10H + NOVA_TENTATIVA_MS,
    })

    // A conta acordada de novo no mesmo minuto não tenta o item outra vez.
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: SEGUNDA_10H,
    })
    const [mesmoMinuto] = await rodarCiclo(ambiente.deps)
    expect(mesmoMinuto.resultado).toBe('nada_a_enviar')
    expect(ambiente.provedor.tentativas).toHaveLength(1)

    await proximoCiclo(ambiente, contaId)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      tentativas: 2,
    })
    await proximoCiclo(ambiente, contaId)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'falhou',
      tentativas: MAXIMO_DE_TENTATIVAS,
    })

    // Três chamadas, cada uma num ciclo, separadas pelo menos pela espera da nova tentativa.
    const horarios = ambiente.provedor.tentativas.map((t) => t.em)
    expect(horarios).toHaveLength(MAXIMO_DE_TENTATIVAS)
    for (let i = 1; i < horarios.length; i++) {
      expect(horarios[i] - horarios[i - 1]).toBeGreaterThanOrEqual(NOVA_TENTATIVA_MS)
    }
    expect(NOVA_TENTATIVA_MS).toBeGreaterThanOrEqual(INTERVALO_MINIMO_MS)
  })
})

/** Saudação automática do WhatsApp Business (caso real de 18/11/2026). */
const SAUDACAO_AUTOMATICA =
  'Olá! Seja bem vindo (a) ao Salão Exemplo ✨️ Você está na lista de espera, aguarde um momento e logo será atendido (a) 😊'

/**
 * Entrega ao módulo de avisos (com provedor e IA simulados) um aviso do WhatsApp sobre a conversa
 * com o lead: o eco de um envio (`fromMe`) ou uma mensagem do lead. Devolve o que o bot enviou em
 * resposta e quantas vezes a IA foi chamada.
 */
async function avisoDoWhatsapp(
  d1: D1Database,
  aviso: { instancia: string; telefone: string; texto: string; id: string; fromMe: boolean },
  agora: number,
  respostasDaIA: Parameters<typeof modeloDoBot>[0] = [],
) {
  const fila: EventoDoMotor[] = []
  const ambiente = {
    ...env,
    DB: d1,
    FILA_AVISOS: {
      async send(evento: EventoDoMotor) {
        fila.push(evento)
      },
    } as unknown as Queue<EventoDoMotor>,
  } as Ambiente
  const enviados: string[] = []
  const modelo = modeloDoBot(respostasDaIA)
  const avisos = criarModuloDeAvisos({
    provedor: () => ({
      async enviarPresenca() {},
      async enviarTexto(_instancia: string, envio: { texto: string }) {
        enviados.push(envio.texto)
        return { idProvedor: `RESPOSTA-${crypto.randomUUID()}` }
      },
    }),
    modelo: () => modelo,
    transcrever: () => {
      throw new Error('não há áudio neste teste')
    },
    aleatorio: () => 0.5,
  } as unknown as DependenciasDosAvisos)
  const contexto = { ambiente, execucao: createExecutionContext(), agora }
  const resposta = await avisos.aviso!(
    'whatsmiau',
    new Request('https://motor.teste/avisos/whatsmiau/segredo', {
      method: 'POST',
      body: JSON.stringify(
        avisoDeMensagem({
          instancia: aviso.instancia,
          id: aviso.id,
          remoteJid: jidDe(aviso.telefone),
          fromMe: aviso.fromMe,
          conteudo: { conversation: aviso.texto },
          horario: agora,
        }),
      ),
    }),
    contexto,
  )
  expect(resposta.status).toBe(200)
  // a fila entrega "pelo menos uma vez": cada evento é tratado duas vezes
  while (fila.length) {
    const evento = fila.shift()!
    if (evento.tipo !== 'aviso.recebido' && evento.tipo !== 'conversa.responder') continue
    await avisos.evento!(evento, contexto)
    await avisos.evento!(evento, contexto)
  }
  return { enviados, chamadasDaIA: modelo.pedidos.length }
}

const ecoDoWhatsapp = (
  d1: D1Database,
  eco: { instancia: string; telefone: string; texto: string; id: string },
  agora: number,
) => avisoDoWhatsapp(d1, { ...eco, fromMe: true }, agora)

describe('envio de resultado incerto (o provedor não respondeu)', () => {
  const semResposta = () =>
    new ErroDoProvedor('indisponivel', 'WhatsMiau (enviarTexto): sem resposta', true)

  it('não reenvia: a pendente fica, o envio conta no limite e no intervalo na hora, e o item aguarda', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead, outro] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [lead, outro])
    ambiente.provedor.falharCom(semResposta())

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado.resultado).toBe('envio_incerto')
    const escopo = daConta(d1, contaId)
    const item = await itemDoLead(d1, contaId, lead.id)
    expect(item).toMatchObject({ estado: 'enviando', pegoEm: SEGUNDA_10H, tentativas: 1 })
    expect(item?.texto).toBeTruthy()
    expect(item?.conversaId).toBeTruthy()
    // a mensagem pendente NÃO é descartada: é ela que reconhece o eco
    expect(await escopo.selecionar(mensagens)).toMatchObject([
      { estado: 'pendente', autor: 'bot', iniciadaPeloBot: true, texto: item?.texto },
    ])
    // conta no ritmo como se tivesse saído
    expect(await estadoDe(d1, contaId)).toMatchObject({
      iniciadasNoDia: 1,
      ultimoEnvioEm: SEGUNDA_10H,
      proximoEnvioEm: segundaAbordagem(contaId, SEGUNDA_10H),
    })
    // ainda não é abordagem confirmada
    expect(await escopo.contar(eventosDeSaude)).toBe(0)
    expect(
      (await escopo.primeiro(tabelaDeLeads, eq(tabelaDeLeads.id, lead.id)))?.abordadoEm,
    ).toBeNull()

    // Enquanto aguarda, a conta não inicia outro envio (nem repete este).
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.tentativas).toHaveLength(1)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(
      SEGUNDA_10H + PRAZO_DA_CONFIRMACAO_MS,
    )
    expect(await itemDoLead(d1, contaId, outro.id)).toMatchObject({ estado: 'pendente' })
  })

  it('o eco confirma: abordado, saúde e retomada agendada, sem pausar o bot nem contar de novo', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)
    const texto = (await itemDoLead(d1, contaId, lead.id))!.texto!

    await ecoDoWhatsapp(
      d1,
      { instancia, telefone: lead.telefone, texto, id: 'ECO-INCERTO' },
      SEGUNDA_10H + 30_000,
    )

    const escopo = daConta(d1, contaId)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'enviado',
      idProvedor: 'ECO-INCERTO',
      enviadoEm: SEGUNDA_10H,
      erro: null,
    })
    const conversa = await escopo.primeiro(conversas, eq(conversas.leadId, lead.id))
    // não virou "mensagem do aparelho": o bot segue falando, sem pausa de 24 horas
    expect(conversa).toMatchObject({
      estagio: 'abordado',
      falando: 'bot',
      pausadoAte: null,
      mensagensDoBot: 1,
    })
    expect(conversa?.abordadoEm).not.toBeNull()
    expect(await escopo.selecionar(mensagens)).toMatchObject([
      { estado: 'enviada', autor: 'bot', idProvedor: 'ECO-INCERTO' },
    ])
    expect(
      (await escopo.primeiro(tabelaDeLeads, eq(tabelaDeLeads.id, lead.id)))?.abordadoEm,
    ).not.toBeNull()
    // uma abordagem na saúde (o aviso foi tratado duas vezes) e a 1ª retomada dois dias depois
    const saude = await escopo.selecionar(eventosDeSaude)
    expect(saude.map((e) => e.tipo)).toEqual(['abordagem'])
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'pendente',
      naoAntesDe: br('2026-11-12T10:00'),
      conversaId: conversa!.id,
    })
    // a contagem do dia foi feita na hora do envio e não muda com o eco
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
    expect(ambiente.provedor.tentativas).toHaveLength(1)
  })

  it('sem eco até o prazo: o item vira falha, não é reenviado, e a fila segue; o eco atrasado ainda conclui', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead, outro] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [lead, outro])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)
    const texto = (await itemDoLead(d1, contaId, lead.id))!.texto!

    await proximoCiclo(ambiente, contaId) // ainda aguardando
    ambiente.relogio.agora = Math.max(
      segundaAbordagem(contaId, SEGUNDA_10H),
      SEGUNDA_10H + PRAZO_DA_CONFIRMACAO_MS + MINUTO_MS,
    )
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: ambiente.relogio.agora,
    })
    const [resultado] = await rodarCiclo(ambiente.deps)

    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'falhou',
      erro: ERRO_SEM_CONFIRMACAO,
    })
    const escopo = daConta(d1, contaId)
    const conversa = await escopo.primeiro(conversas, eq(conversas.leadId, lead.id))
    expect(
      await escopo.selecionar(mensagens, eq(mensagens.conversaId, conversa!.id)),
    ).toMatchObject([{ estado: 'falhou' }])
    // nunca reenviado: uma chamada só para este telefone
    expect(ambiente.provedor.tentativas.filter((t) => t.telefone === lead.telefone)).toHaveLength(1)
    // a mensagem pode ter saído: a conta segura o lead (reserva) e nunca o aborda de novo
    expect(await repositorioDeReservas(d1).situacao(lead.telefone, contaId, SEGUNDA_10H)).toBe(
      'sua',
    )
    // a fila segue no mesmo ciclo, e o envio incerto continua contado no dia
    expect(resultado).toMatchObject({ resultado: 'enviado', leadId: outro.id })
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(2)

    // O provedor voltou e entregou o que tinha ficado parado: o eco chega uma hora depois.
    await ecoDoWhatsapp(
      d1,
      { instancia, telefone: lead.telefone, texto, id: 'ECO-ATRASADO' },
      SEGUNDA_10H + 60 * MINUTO_MS,
    )
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'enviado',
      idProvedor: 'ECO-ATRASADO',
      enviadoEm: SEGUNDA_10H,
    })
    expect(await escopo.primeiro(conversas, eq(conversas.leadId, lead.id))).toMatchObject({
      estagio: 'abordado',
      falando: 'bot',
      pausadoAte: null,
    })
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'pendente',
    })
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(2)
  })

  it('erro desconhecido na chamada também é incerto: conta e aguarda, em vez de falhar sem contar', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(new Error('resposta cortada no meio'))

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado.resultado).toBe('envio_incerto')
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({ estado: 'enviando' })
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
  })

  it('eco que chega enquanto o provedor demora: o envio é registrado como aceito, uma vez só', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    const repo = repositorioDeConversasDaConta(d1, contaId)
    ambiente.provedor.enviarTexto = async (_instancia, envio) => {
      // o WhatsApp entregou e avisou antes de a chamada do provedor estourar o tempo
      const [pendente] = await daConta(d1, contaId).selecionar(mensagens)
      await repo.casarEcoPendente(pendente.conversaId, envio.texto, 'ECO-ADIANTADO', SEGUNDA_10H)
      throw semResposta()
    }

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado.resultado).toBe('enviado')
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'enviado',
      idProvedor: 'ECO-ADIANTADO',
    })
    const escopo = daConta(d1, contaId)
    expect((await escopo.selecionar(eventosDeSaude)).map((e) => e.tipo)).toEqual(['abordagem'])
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'pendente',
    })
  })

  it('retomada de resultado incerto: o eco conta a retomada na conversa e agenda a seguinte', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps) // abordagem aceita

    ambiente.relogio.agora = br('2026-11-12T10:00')
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: ambiente.relogio.agora,
    })
    ambiente.provedor.falharCom(semResposta())
    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado.resultado).toBe('envio_incerto')
    const retomada = (await itemDoLead(d1, contaId, lead.id, 'retomada_1'))!
    expect(retomada).toMatchObject({ estado: 'enviando' })

    await ecoDoWhatsapp(
      d1,
      { instancia, telefone: lead.telefone, texto: retomada.texto!, id: 'ECO-RETOMADA' },
      ambiente.relogio.agora + 20_000,
    )
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'enviado',
    })
    expect(
      await daConta(d1, contaId).primeiro(conversas, eq(conversas.leadId, lead.id)),
    ).toMatchObject({ retomadas: 1, mensagensDoBot: 2, falando: 'bot' })
    // cadência da fase A (RF19): a 1ª retomada agenda a 2ª, quatro dias depois (segunda)
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_2')).toMatchObject({
      estado: 'pendente',
      naoAntesDe: br('2026-11-16T10:00'),
    })
  })

  it('confirmação repetida não conclui duas vezes (uma abordagem na saúde, uma retomada)', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    const item = (await itemDoLead(d1, contaId, lead.id))!
    expect(await envio.itemAguardando(item.conversaId!)).toMatchObject({ id: item.id })

    // o repositório, chamado duas vezes com o MESMO item (dois avisos tratados em paralelo)
    const confirmacao = {
      item,
      conexaoId: null,
      idProvedor: 'ECO-2X',
      enviadoEm: SEGUNDA_10H,
      proximaRetomada: { tipo: 'retomada_1' as const, naoAntesDe: br('2026-11-12T10:00') },
    }
    expect(await envio.concluirAguardando(confirmacao)).toBe(true)
    expect(await envio.concluirAguardando(confirmacao)).toBe(false)
    // e o caminho inteiro, de novo: já não há o que concluir
    expect(
      await confirmarEnvioAguardando(d1, contaId, item.conversaId!, 'ECO-2X', SEGUNDA_10H),
    ).toBe(false)

    const escopo = daConta(d1, contaId)
    expect((await escopo.selecionar(eventosDeSaude)).map((e) => e.tipo)).toEqual(['abordagem'])
    const itens = await itensDe(d1, contaId)
    expect(itens.filter((i) => i.tipo === 'retomada_1')).toHaveLength(1)
    expect(itens.find((i) => i.id === item.id)).toMatchObject({ estado: 'enviado' })
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)
  })

  it('o lead responde antes do eco: a resposta confirma o envio, o bot responde e não há retomada', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)
    const texto = (await itemDoLead(d1, contaId, lead.id))!.texto!

    const resposta = await avisoDoWhatsapp(
      d1,
      {
        instancia,
        telefone: lead.telefone,
        texto: 'oi, quanto custa?',
        id: 'LEAD-ANTES',
        fromMe: false,
      },
      SEGUNDA_10H + 10_000,
      [{ json: { acao: 'responder', texto: 'Oi! A partir de R$ 900.', resumo: '' } }],
    )
    expect(resposta.enviados).toEqual(['Oi! A partir de R$ 900.'])

    const escopo = daConta(d1, contaId)
    const conversa = (await escopo.primeiro(conversas, eq(conversas.leadId, lead.id)))!
    expect(conversa).toMatchObject({
      estagio: 'respondeu',
      abordadoEm: SEGUNDA_10H,
      falando: 'bot',
      mensagensDoBot: 2,
    })
    expect(conversa.respondeuEm).not.toBeNull()
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'enviado',
      enviadoEm: SEGUNDA_10H,
    })
    // a abordagem fica ANTES da resposta do lead no histórico
    const historico = await repositorioDeConversasDaConta(d1, contaId).historico(conversa.id)
    expect(historico.map((m) => m.autor)).toEqual(['bot', 'lead', 'bot'])
    expect((await escopo.selecionar(eventosDeSaude)).map((e) => e.tipo).sort()).toEqual([
      'abordagem',
      'resposta',
    ])

    // O eco chega depois: só grava o identificador. Não duplica, não desfaz, não pausa o bot.
    await ecoDoWhatsapp(
      d1,
      { instancia, telefone: lead.telefone, texto, id: 'ECO-DEPOIS' },
      SEGUNDA_10H + 40_000,
    )
    expect(await escopo.primeiro(conversas, eq(conversas.id, conversa.id))).toMatchObject({
      falando: 'bot',
      pausadoAte: null,
      mensagensDoBot: 2,
      estagio: 'respondeu',
    })
    const mensagensDaConversa = await escopo.selecionar(
      mensagens,
      eq(mensagens.conversaId, conversa.id),
    )
    expect(mensagensDaConversa).toHaveLength(3)
    expect(mensagensDaConversa.find((m) => m.iniciadaPeloBot)).toMatchObject({
      estado: 'enviada',
      idProvedor: 'ECO-DEPOIS',
    })
    expect((await escopo.selecionar(eventosDeSaude)).map((e) => e.tipo).sort()).toEqual([
      'abordagem',
      'resposta',
    ])
    expect((await estadoDe(d1, contaId))?.iniciadasNoDia).toBe(1)

    // quem já respondeu não ganha retomada na fila, e a confirmação não acorda a conta
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toBeUndefined()
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(
      segundaAbordagem(contaId, SEGUNDA_10H),
    )
    ambiente.relogio.agora = br('2026-11-12T10:00')
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: ambiente.relogio.agora,
    })
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.tentativas).toHaveLength(1)
  })

  it('resposta automática antes do eco: confirma o envio, mas não conta como resposta e a 1ª retomada fica agendada', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)

    const resposta = await avisoDoWhatsapp(
      d1,
      {
        instancia,
        telefone: lead.telefone,
        texto: SAUDACAO_AUTOMATICA,
        id: 'AUTO-ANTES',
        fromMe: false,
      },
      SEGUNDA_10H + 5_000,
    )
    // o bot fica quieto e não gasta IA
    expect(resposta).toEqual({ enviados: [], chamadasDaIA: 0 })

    const escopo = daConta(d1, contaId)
    const conversa = (await escopo.primeiro(conversas, eq(conversas.leadId, lead.id)))!
    expect(conversa).toMatchObject({
      estagio: 'abordado',
      abordadoEm: SEGUNDA_10H,
      respondeuEm: null,
      encerradaEm: null,
      falando: 'bot',
    })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({ estado: 'enviado' })
    const historico = await repositorioDeConversasDaConta(d1, contaId).historico(conversa.id)
    expect(historico.map((m) => m.autor)).toEqual(['bot', 'lead'])
    expect((await escopo.selecionar(eventosDeSaude)).map((e) => e.tipo).sort()).toEqual([
      'abordagem',
      'resposta',
    ])
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'pendente',
      naoAntesDe: br('2026-11-12T10:00'),
      conversaId: conversa.id,
    })
  })

  it('o horário do envio incerto é o instante em que o provedor foi chamado, não o da falha', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.enviarTexto = async () => {
      // o tempo limite só estoura 20 segundos depois da chamada
      ambiente.relogio.agora += 20_000
      throw semResposta()
    }
    await rodarCiclo(ambiente.deps)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'enviando',
      pegoEm: SEGUNDA_10H,
    })
    expect((await estadoDe(d1, contaId))?.ultimoEnvioEm).toBe(SEGUNDA_10H)
  })

  it('envio que já venceu como falha NÃO é confirmado pela mensagem do contato dias depois', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)
    ambiente.relogio.agora = SEGUNDA_10H + PRAZO_DA_CONFIRMACAO_MS + MINUTO_MS
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: ambiente.relogio.agora,
    })
    await rodarCiclo(ambiente.deps)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({ estado: 'falhou' })

    // três dias depois o contato escreve por conta própria: não prova que a abordagem chegou
    const resposta = await avisoDoWhatsapp(
      d1,
      {
        instancia,
        telefone: lead.telefone,
        texto: 'oi, vocês fazem site?',
        id: 'LEAD-DIAS',
        fromMe: false,
      },
      br('2026-11-12T10:00'),
      [{ json: { acao: 'responder', texto: 'Fazemos sim!', resumo: '' } }],
    )
    // como na main para conversa sem abordagem: a mensagem fica na caixa e o bot não responde
    expect(resposta).toEqual({ enviados: [], chamadasDaIA: 0 })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'falhou',
      erro: ERRO_SEM_CONFIRMACAO,
    })
    const escopo = daConta(d1, contaId)
    const conversa = (await escopo.primeiro(conversas, eq(conversas.leadId, lead.id)))!
    expect(conversa).toMatchObject({ abordadoEm: null, respondeuEm: null, mensagensDoBot: 0 })
    expect(
      (await escopo.selecionar(mensagens, eq(mensagens.conversaId, conversa.id)))
        .map((m) => `${m.autor}:${m.estado}`)
        .sort(),
    ).toEqual(['bot:falhou', 'lead:recebida'])
    expect(await escopo.contar(eventosDeSaude)).toBe(0)
  })

  it('envio ainda marcado em espera, mas já fora do prazo, também não é confirmado pela resposta', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)

    // o ciclo da conta ainda não rodou para vencer o item (conta pausada, por exemplo)
    const resposta = await avisoDoWhatsapp(
      d1,
      { instancia, telefone: lead.telefone, texto: 'oi?', id: 'LEAD-TARDE', fromMe: false },
      SEGUNDA_10H + PRAZO_DA_CONFIRMACAO_MS + MINUTO_MS,
    )
    expect(resposta).toEqual({ enviados: [], chamadasDaIA: 0 })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({ estado: 'enviando' })
    expect(
      await daConta(d1, contaId).primeiro(conversas, eq(conversas.leadId, lead.id)),
    ).toMatchObject({ abordadoEm: null })
  })

  it('retomada em espera: a resposta do lead não a confirma (não infla retomadas nem mensagens do bot)', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps) // abordagem aceita
    ambiente.relogio.agora = br('2026-11-12T10:00')
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: ambiente.relogio.agora,
    })
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'enviando',
    })

    // o lead responde (talvez à abordagem): o bot responde, mas a retomada segue sem prova
    const resposta = await avisoDoWhatsapp(
      d1,
      {
        instancia,
        telefone: lead.telefone,
        texto: 'oi, pode falar',
        id: 'LEAD-RET',
        fromMe: false,
      },
      ambiente.relogio.agora + 30_000,
      [{ json: { acao: 'responder', texto: 'Oi! Posso te mostrar um exemplo?', resumo: '' } }],
    )
    expect(resposta.enviados).toEqual(['Oi! Posso te mostrar um exemplo?'])
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'enviando',
    })
    expect(
      await daConta(d1, contaId).primeiro(conversas, eq(conversas.leadId, lead.id)),
    ).toMatchObject({ retomadas: 0, mensagensDoBot: 2, estagio: 'respondeu' })
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_2')).toBeUndefined()

    // sem eco, ela vence como falha, como qualquer envio incerto
    ambiente.relogio.agora += PRAZO_DA_CONFIRMACAO_MS + MINUTO_MS
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: ambiente.relogio.agora,
    })
    await rodarCiclo(ambiente.deps)
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'falhou',
      erro: ERRO_SEM_CONFIRMACAO,
    })
    expect(
      await daConta(d1, contaId).primeiro(conversas, eq(conversas.leadId, lead.id)),
    ).toMatchObject({ retomadas: 0, mensagensDoBot: 2 })
  })

  it('o lead responde "pare" antes do eco: o envio é confirmado e a conversa encerra (supressão global, RF31)', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)
    const texto = (await itemDoLead(d1, contaId, lead.id))!.texto!

    const resposta = await avisoDoWhatsapp(
      d1,
      { instancia, telefone: lead.telefone, texto: 'Pare', id: 'LEAD-PARE', fromMe: false },
      SEGUNDA_10H + 10_000,
    )
    expect(resposta).toEqual({ enviados: [], chamadasDaIA: 0 })
    const escopo = daConta(d1, contaId)
    const conversa = (await escopo.primeiro(conversas, eq(conversas.leadId, lead.id)))!
    expect(conversa).toMatchObject({ abordadoEm: SEGUNDA_10H, motivoDoEncerramento: 'recusa' })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({ estado: 'enviado' })
    expect((await escopo.selecionar(eventosDeSaude)).map((e) => e.tipo).sort()).toEqual([
      'abordagem',
      'recusa',
      'resposta',
    ])
    // O "pare" do próprio lead entra na supressão global (RF31, E5.5).
    expect(await repositorioDeBloqueios(d1).estaBloqueado(lead.telefone)).toBe(true)

    await ecoDoWhatsapp(
      d1,
      { instancia, telefone: lead.telefone, texto, id: 'ECO-POS-PARE' },
      SEGUNDA_10H + 40_000,
    )
    expect(await escopo.primeiro(conversas, eq(conversas.id, conversa.id))).toMatchObject({
      motivoDoEncerramento: 'recusa',
      pausadoAte: null,
      mensagensDoBot: 1,
    })
    expect(await escopo.contar(mensagens, eq(mensagens.conversaId, conversa.id))).toBe(2)
  })

  it('o lead cujo envio venceu sem confirmação não é abordado de novo, nem por outra campanha', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(semResposta())
    await rodarCiclo(ambiente.deps)
    ambiente.relogio.agora = SEGUNDA_10H + PRAZO_DA_CONFIRMACAO_MS + MINUTO_MS
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: ambiente.relogio.agora,
    })
    await rodarCiclo(ambiente.deps)
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({ estado: 'falhou' })

    // a camada de dados nem aceita o lead numa campanha nova: ele já está na fila desta conta
    await expect(
      campanhaCom(d1, contaId, [lead], { nome: 'Outra campanha' }, ambiente.relogio.agora),
    ).rejects.toThrow('ainda não foi abordada nem está em outra campanha')
    // e, acordada de novo, a conta não tem nada dele para enviar
    await acordarEnvio(d1, contaId, vendedorPrincipalDa(contaId), ambiente.relogio.agora)
    ambiente.relogio.agora += 20 * MINUTO_MS
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      proximoEnvioEm: ambiente.relogio.agora,
    })
    await rodarCiclo(ambiente.deps)

    expect(ambiente.provedor.tentativas.filter((t) => t.telefone === lead.telefone)).toHaveLength(1)
    expect(
      (await itensDe(d1, contaId)).filter((i) => i.leadId === lead.id && i.estado === 'pendente'),
    ).toHaveLength(0)
  })

  it('envios incertos em série: depois de 3 sem confirmação a conta para até um eco ou o dia seguinte', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const leads = await criarLeads(d1, contaId, MAXIMO_DE_INCERTOS_EM_SERIE + 2)
    await campanhaCom(d1, contaId, leads)
    const rodarEm = async (instante: number) => {
      ambiente.relogio.agora = instante
      await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
        proximoEnvioEm: instante,
      })
      const [resultado] = await rodarCiclo(ambiente.deps)
      return resultado.resultado
    }
    const passo = PRAZO_DA_CONFIRMACAO_MS + 30 * MINUTO_MS

    // três envios seguidos sem resposta do provedor, cada um vencendo sem eco
    for (let i = 0; i < MAXIMO_DE_INCERTOS_EM_SERIE; i += 1) {
      ambiente.provedor.falharCom(semResposta())
      expect(await rodarEm(SEGUNDA_10H + i * passo)).toBe('envio_incerto')
    }
    const parada = SEGUNDA_10H + MAXIMO_DE_INCERTOS_EM_SERIE * passo
    expect(await rodarEm(parada)).toBe('incertos_em_serie')
    expect(ambiente.provedor.tentativas).toHaveLength(MAXIMO_DE_INCERTOS_EM_SERIE)
    // confere de novo dali a uma hora, sem enviar
    expect(await rodarEm(parada + 60 * MINUTO_MS)).toBe('incertos_em_serie')
    expect(ambiente.provedor.tentativas).toHaveLength(MAXIMO_DE_INCERTOS_EM_SERIE)

    // o eco atrasado do último envio chega: a série acabou e os envios voltam
    const ultimo = (await itensDe(d1, contaId))
      .filter((i) => i.estado === 'falhou')
      .sort((a, b) => (b.pegoEm ?? 0) - (a.pegoEm ?? 0))[0]
    const leadDoUltimo = leads.find((l) => l.id === ultimo.leadId)!
    await ecoDoWhatsapp(
      d1,
      { instancia, telefone: leadDoUltimo.telefone, texto: ultimo.texto!, id: 'ECO-DA-SERIE' },
      parada + 90 * MINUTO_MS,
    )
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(parada + 90 * MINUTO_MS)
    expect(await rodarEm(parada + 95 * MINUTO_MS)).toBe('enviado')
  })

  it('envios incertos em série: no dia seguinte a conta volta a tentar', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const leads = await criarLeads(d1, contaId, MAXIMO_DE_INCERTOS_EM_SERIE + 1)
    await campanhaCom(d1, contaId, leads)
    const rodarEm = async (instante: number) => {
      ambiente.relogio.agora = instante
      await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
        proximoEnvioEm: instante,
      })
      const [resultado] = await rodarCiclo(ambiente.deps)
      return resultado.resultado
    }
    const passo = PRAZO_DA_CONFIRMACAO_MS + 30 * MINUTO_MS
    for (let i = 0; i < MAXIMO_DE_INCERTOS_EM_SERIE; i += 1) {
      ambiente.provedor.falharCom(semResposta())
      await rodarEm(SEGUNDA_10H + i * passo)
    }
    expect(await rodarEm(SEGUNDA_10H + MAXIMO_DE_INCERTOS_EM_SERIE * passo)).toBe(
      'incertos_em_serie',
    )
    expect(await rodarEm(br('2026-11-10T10:00'))).toBe('enviado')
  })
})

describe('restrição do WhatsApp (erro 463)', () => {
  const erro463 = () =>
    new ErroDoProvedor(
      'restricao_de_envio',
      'WhatsMiau (enviar texto): o WhatsApp recusou o envio (erro 463) [500]',
      false,
      500,
    )
  const HORA = 60 * MINUTO_MS

  it('na primeira ocorrência pausa a conta, preserva a empresa e não tenta de novo no ciclo', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [primeiro, segundo] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [primeiro, segundo])
    ambiente.provedor.falharCom(erro463())

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'pausada', motivo: 'restricao_do_whatsapp' })
    // uma chamada só: nem repetição, nem a empresa seguinte
    expect(ambiente.provedor.tentativas).toHaveLength(1)
    expect(ambiente.provedor.enviados).toEqual([])

    // a empresa não foi gasta: volta para a fila sem contar tentativa nem abordagem do dia
    for (const lead of [primeiro, segundo]) {
      expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
        estado: 'pendente',
        tentativas: 0,
      })
    }
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'restricao_do_whatsapp',
      pausadoEm: SEGUNDA_10H,
      proximoEnvioEm: SEGUNDA_10H + PAUSA_DA_RESTRICAO_MS,
      iniciadasNoDia: 0,
      ultimoEnvioEm: null,
    })

    // conversa e mensagem num estado coerente para o próximo envio
    const escopo = daConta(d1, contaId)
    expect(await escopo.contar(mensagens)).toBe(0)
    const conversa = await escopo.primeiro(conversas, eq(conversas.leadId, primeiro.id))
    expect(conversa).toMatchObject({ estagio: 'na_fila', abordadoEm: null, encerradaEm: null })
    expect(
      (await escopo.primeiro(tabelaDeLeads, eq(tabelaDeLeads.id, primeiro.id)))?.abordadoEm,
    ).toBeNull()
    expect(await repositorioDeReservas(d1).situacao(primeiro.telefone, contaId, SEGUNDA_10H)).toBe(
      'livre',
    )

    // evento de saúde e aviso ao usuário
    const eventos = await escopo.selecionar(eventosDeSaude)
    expect(eventos.map((e) => e.tipo)).toEqual(['restricao'])
    expect(eventos[0].detalhe).toMatchObject({
      origem: 'campanha',
      leadId: primeiro.id,
      reincidente: false,
      fimPrevisto: SEGUNDA_10H + PAUSA_DA_RESTRICAO_MS,
    })
    expect(ambiente.avisos).toEqual([
      { contaId, mudanca: { tipo: 'restricao', repetida: false, horas: 6 } },
    ])

    // acordada antes do prazo (leads novos, campanha nova): continua parada, sem chamar o provedor
    ambiente.relogio.agora = SEGUNDA_10H + HORA
    await acordarEnvio(d1, contaId, vendedorPrincipalDa(contaId), ambiente.relogio.agora)
    const [acordada] = await rodarCiclo(ambiente.deps)
    expect(acordada).toMatchObject({ resultado: 'pausada', motivo: 'restricao_do_whatsapp' })
    expect(ambiente.provedor.tentativas).toHaveLength(1)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(SEGUNDA_10H + PAUSA_DA_RESTRICAO_MS)
  })

  it('depois de 6 horas sai um único envio de teste; se passa, segue no ritmo normal da rampa', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [primeiro, segundo] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [primeiro, segundo])
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      faseDaRampa: 2,
      faseDesde: 1,
    })
    ambiente.provedor.falharCom(erro463())
    await rodarCiclo(ambiente.deps)

    const teste = await proximoCiclo(ambiente, contaId)
    expect(teste).toBe(SEGUNDA_10H + PAUSA_DA_RESTRICAO_MS)
    expect(ambiente.provedor.enviados.map((e) => e.telefone)).toEqual([primeiro.telefone])
    expect(await itemDoLead(d1, contaId, primeiro.id)).toMatchObject({
      estado: 'enviado',
      tentativas: 1,
    })
    const estado = await estadoDe(d1, contaId)
    expect(estado).toMatchObject({
      pausado: false,
      motivoDaPausa: null,
      faseDaRampa: 2,
      faseDesde: 1,
      iniciadasNoDia: 1,
    })
    // um envio só neste ciclo; o seguinte espera o intervalo normal
    expect(estado?.proximoEnvioEm).toBeGreaterThanOrEqual(teste + INTERVALO_MINIMO_MS)
    expect(
      (await daConta(d1, contaId).selecionar(eventosDeSaude)).filter((e) => e.tipo === 'retomada'),
    ).toHaveLength(1)

    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados.map((e) => e.telefone)).toEqual([
      primeiro.telefone,
      segundo.telefone,
    ])
  })

  it('se o envio de teste também volta com 463, pausa de novo por 24 horas', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(erro463(), erro463())
    await rodarCiclo(ambiente.deps)

    const teste = await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.tentativas).toHaveLength(2)
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'restricao_do_whatsapp',
      pausadoEm: teste,
      proximoEnvioEm: teste + PAUSA_DA_RESTRICAO_REPETIDA_MS,
    })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      tentativas: 0,
    })
    expect(ambiente.avisos.map((a) => a.mudanca)).toEqual([
      { tipo: 'restricao', repetida: false, horas: 6 },
      { tipo: 'restricao', repetida: true, horas: 24 },
    ])

    // passado o novo prazo (terça, 16h, dentro da janela), o teste passa
    const depois = await proximoCiclo(ambiente, contaId)
    expect(depois).toBe(teste + PAUSA_DA_RESTRICAO_REPETIDA_MS)
    expect(ambiente.provedor.enviados.map((e) => e.telefone)).toEqual([lead.telefone])
    expect((await estadoDe(d1, contaId))?.pausado).toBe(false)
  })

  it('o usuário pode retomar antes do prazo pelo botão', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(erro463())
    await rodarCiclo(ambiente.deps)

    ambiente.relogio.agora = SEGUNDA_10H + HORA
    expect(
      await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).retomar(
        ambiente.relogio.agora,
        PAUSAS_QUE_O_USUARIO_DESFAZ,
      ),
    ).toBe(true)
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados.map((e) => e.telefone)).toEqual([lead.telefone])
  })

  it('a pausa do usuário e a de proteção não são afetadas', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))
    ambiente.provedor.falharCom(erro463())
    await rodarCiclo(ambiente.deps)

    // pausar pelo botão troca a restrição pela pausa do usuário, que não sai sozinha no prazo
    expect(await envio.pausar('usuario', SEGUNDA_10H + HORA)).toBe(true)
    ambiente.relogio.agora = SEGUNDA_10H + PAUSA_DA_RESTRICAO_MS + MINUTO_MS
    expect(await rodarCiclo(ambiente.deps)).toEqual([])
    expect(ambiente.provedor.tentativas).toHaveLength(1)
    expect(await estadoDe(d1, contaId)).toMatchObject({ pausado: true, motivoDaPausa: 'usuario' })

    // uma restrição nunca passa por cima de pausa do usuário nem de proteção
    const detalhe = {
      origem: 'campanha' as const,
      envioId: 'x',
      leadId: 'y',
      tipo: 'abordagem' as const,
      reincidente: false,
      duracaoMs: PAUSA_DA_RESTRICAO_MS,
      fimPrevisto: ambiente.relogio.agora + PAUSA_DA_RESTRICAO_MS,
      erro: '463',
    }
    expect(
      await envio.pausarPorRestricao(
        { id: `restricao:${crypto.randomUUID()}`, conexaoId: null, detalhe },
        ambiente.relogio.agora,
      ),
    ).toBe(false)
    expect((await estadoDe(d1, contaId))?.motivoDaPausa).toBe('usuario')

    const protegida = await contaPronta()
    const envioProtegido = repositorioDeEnvio(
      protegida.d1,
      protegida.contaId,
      vendedorPrincipalDa(protegida.contaId),
    )
    await envioProtegido.pausar('recusas', SEGUNDA_10H)
    expect(
      await envioProtegido.pausarPorRestricao(
        { id: `restricao:${crypto.randomUUID()}`, conexaoId: null, detalhe },
        SEGUNDA_10H,
      ),
    ).toBe(false)
    expect(await envioProtegido.pausar('usuario', SEGUNDA_10H)).toBe(false)
    expect((await estadoDe(protegida.d1, protegida.contaId))?.motivoDaPausa).toBe('recusas')
  })
})

describe('pausas', () => {
  it('conexão caída pausa a conta com o motivo; quando o número volta, os envios voltam sozinhos', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))
    // caiu antes da carência: não é oscilação
    await conexoes.registrarEstado(
      { estado: 'desconectada', motivo: 'sessão encerrada' },
      SEGUNDA_10H - CARENCIA_DA_QUEDA_MS,
    )

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'pausada', motivo: 'conexao_caiu' })
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'conexao_caiu',
      pausadoEm: SEGUNDA_10H,
    })

    // segue caída: continua pausada, com a data da primeira pausa
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect((await estadoDe(d1, contaId))?.pausadoEm).toBe(SEGUNDA_10H)

    await conexoes.registrarEstado({ estado: 'conectada' }, ambiente.relogio.agora)
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect(await estadoDe(d1, contaId)).toMatchObject({ pausado: false, motivoDaPausa: null })
  })

  it('provedor avisa no envio que a conexão fechou: espera um minuto sem pausar nem gastar o item', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(new ErroDoProvedor('conexao_fechada', 'conexão fechada', false))

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'aguardando_conexao' })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      tentativas: 0,
    })
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: false,
      iniciadasNoDia: 0,
      proximoEnvioEm: SEGUNDA_10H + REVISAO_NA_CARENCIA_MS,
    })

    // a sessão reabriu: o mesmo item sai no ciclo seguinte
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([lead.telefone])
    expect((await estadoDe(d1, contaId))?.pausado).toBe(false)
  })

  it('provedor avisa no envio que a conexão fechou duas vezes seguidas: pausa', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    ambiente.provedor.falharCom(
      new ErroDoProvedor('conexao_fechada', 'conexão fechada', false),
      new ErroDoProvedor('conexao_fechada', 'conexão fechada', false),
    )

    await rodarCiclo(ambiente.deps)
    const agora = await proximoCiclo(ambiente, contaId)
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'conexao_caiu',
      pausadoEm: agora,
      iniciadasNoDia: 0,
    })
    expect(await itemDoLead(d1, contaId, lead.id)).toMatchObject({
      estado: 'pendente',
      tentativas: 0,
    })
    expect(ambiente.provedor.tentativas).toHaveLength(2)
  })

  it('conexão fechada no envio de novo minutos depois (ciclo atrasado) ainda pausa; muito tempo depois, só espera', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    const fechada = () => new ErroDoProvedor('conexao_fechada', 'conexão fechada', false)
    ambiente.provedor.falharCom(fechada(), fechada(), fechada())

    await rodarCiclo(ambiente.deps)
    // o gatilho atrasou: a conta só volta 5 minutos depois, e o provedor segue fechado
    ambiente.relogio.agora = SEGUNDA_10H + 5 * MINUTO_MS
    const [segundo] = await rodarCiclo(ambiente.deps)
    expect(segundo).toMatchObject({ resultado: 'pausada', motivo: 'conexao_caiu' })

    // o número volta e a pausa sai; uma recusa isolada bem depois não pausa de novo na hora
    const depois = SEGUNDA_10H + 5 * MINUTO_MS + JANELA_DA_CONEXAO_FECHADA_MS
    ambiente.relogio.agora = depois
    const [terceiro] = await rodarCiclo(ambiente.deps)
    expect(terceiro).toMatchObject({ resultado: 'aguardando_conexao' })
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: false,
      proximoEnvioEm: depois + REVISAO_NA_CARENCIA_MS,
    })
  })

  it('oscilação curta da conexão (cai e volta dentro da carência) não pausa a conta nem corta o limite', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    const antes = await estadoDe(d1, contaId)
    await conexoes.registrarEstado({ estado: 'desconectada', motivo: null }, SEGUNDA_10H - 5_000)

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'aguardando_conexao' })
    expect(ambiente.provedor.tentativas).toEqual([])
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: false,
      motivoDaPausa: null,
      proximoEnvioEm: SEGUNDA_10H + REVISAO_NA_CARENCIA_MS,
    })

    // a sessão reabre segundos depois
    await conexoes.registrarEstado({ estado: 'conectada' }, SEGUNDA_10H + 5_000)
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados.map((envio) => envio.telefone)).toEqual([lead.telefone])
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: false,
      motivoDaPausa: null,
      pausadoEm: null,
      limiteReduzido: antes?.limiteReduzido ?? null,
      faseDaRampa: antes?.faseDaRampa,
    })
  })

  it('queda longa (o número segue fora depois da carência) pausa a conta', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))
    await conexoes.registrarEstado({ estado: 'desconectada', motivo: null }, SEGUNDA_10H)

    // dentro da carência: só espera, conferindo a cada minuto
    const [primeiro] = await rodarCiclo(ambiente.deps)
    expect(primeiro).toMatchObject({ resultado: 'aguardando_conexao' })
    while (ambiente.relogio.agora + REVISAO_NA_CARENCIA_MS < SEGUNDA_10H + CARENCIA_DA_QUEDA_MS) {
      await proximoCiclo(ambiente, contaId)
      expect((await estadoDe(d1, contaId))?.pausado).toBe(false)
    }
    expect(ambiente.relogio.agora).toBe(SEGUNDA_10H + CARENCIA_DA_QUEDA_MS - REVISAO_NA_CARENCIA_MS)

    const agora = await proximoCiclo(ambiente, contaId)
    expect(agora).toBe(SEGUNDA_10H + CARENCIA_DA_QUEDA_MS)
    expect(await estadoDe(d1, contaId)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'conexao_caiu',
      pausadoEm: agora,
    })
    expect(ambiente.provedor.tentativas).toEqual([])
  })

  it('aguardando QR code não tem carência: pausa na hora', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))
    await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).registrarEstado(
      { estado: 'aguardando_qr' },
      SEGUNDA_10H,
    )

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'pausada', motivo: 'conexao_caiu' })
  })

  it('assinatura: cliente sem assinatura ativa não envia; o fundador sempre envia', async () => {
    const cliente = await contaPronta({ papel: 'cliente' })
    const fundador = await contaPronta({ papel: 'fundador' })
    const ambiente = montar(cliente.d1)
    for (const { d1, contaId } of [cliente, fundador]) {
      await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))
    }

    const resultados = await rodarCiclo(ambiente.deps)
    expect(resultados.find((r) => r.contaId === cliente.contaId)).toMatchObject({
      resultado: 'pausada',
      motivo: 'assinatura',
    })
    expect(resultados.find((r) => r.contaId === fundador.contaId)?.resultado).toBe('enviado')
    expect(await estadoDe(cliente.d1, cliente.contaId)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'assinatura',
    })

    await assinar(cliente.d1, cliente.contaId, 'ativa')
    await proximoCiclo(ambiente, cliente.contaId)
    expect(ambiente.provedor.enviados).toHaveLength(2)
    expect((await estadoDe(cliente.d1, cliente.contaId))?.pausado).toBe(false)
  })

  it('conta pausada pelo usuário ou pelo monitor de saúde não envia nem é despausada pelo agendador', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))
    await envio.pausar('recusas', SEGUNDA_10H)

    expect(await rodarCiclo(ambiente.deps)).toEqual([])
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect(await estadoDe(d1, contaId)).toMatchObject({ pausado: true, motivoDaPausa: 'recusas' })

    await envio.retomar(SEGUNDA_10H + MINUTO_MS)
    ambiente.relogio.agora = SEGUNDA_10H + MINUTO_MS
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)
  })
})

describe('retomadas', () => {
  it('cadência da fase A: duas retomadas nos dias certos, contando no limite, e depois encerra', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const escopo = daConta(d1, contaId)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead], { estilo: 'formal' })

    await rodarCiclo(ambiente.deps)
    // sem mais nada a enviar hoje: a conta dorme até a 1ª retomada
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect((await estadoDe(d1, contaId))?.proximoEnvioEm).toBe(br('2026-11-12T10:00'))

    // 1ª retomada: três dias depois (RF19)
    expect(await proximoCiclo(ambiente, contaId)).toBe(br('2026-11-12T10:00'))
    expect(ambiente.provedor.enviados).toHaveLength(2)
    expect(ambiente.provedor.enviados[1].telefone).toBe(lead.telefone)
    expect(ambiente.modelo.pedidos.at(-1)?.sistema).toMatch(/RETOMADA/)
    expect(ambiente.modelo.pedidos.at(-1)?.sistema).toContain(ambiente.provedor.enviados[0].texto)
    // a retomada conta no limite do dia (08/12/2026)
    expect(iniciadasNoDia((await estadoDe(d1, contaId))!, br('2026-11-12T10:00'))).toBe(1)
    // e entra nos horários recentes que o teto de 6 por hora confere
    expect((await estadoDe(d1, contaId))?.abordagensRecentes).toEqual([
      SEGUNDA_10H,
      br('2026-11-12T10:00'),
    ])
    const conversa = async () => (await escopo.primeiro(conversas, eq(conversas.leadId, lead.id)))!
    expect(await conversa()).toMatchObject({ retomadas: 1, mensagensDoBot: 2, estagio: 'abordado' })
    // só a abordagem é evento de saúde
    expect(await escopo.contar(eventosDeSaude)).toBe(1)

    // a 2ª retomada entra na fila para quatro dias depois da 1ª (segunda, 7º dia)
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_2')).toMatchObject({
      estado: 'pendente',
      naoAntesDe: br('2026-11-16T10:00'),
    })
    // três dias depois da 1ª, a conversa não encerra: a 2ª ainda vem (a varredura com o relógio
    // dela; o do ciclo segue a agenda)
    await encerrarSemResposta({ ...ambiente.deps, relogio: () => br('2026-11-15T10:30') })
    expect(await conversa()).toMatchObject({ encerradaEm: null })

    // 2ª retomada
    for (let i = 0; i < 5 && ambiente.provedor.enviados.length < 3; i++) {
      await proximoCiclo(ambiente, contaId)
    }
    expect(ambiente.provedor.enviados).toHaveLength(3)
    expect(ambiente.provedor.enviados[2].em).toBe(br('2026-11-16T10:00'))
    expect(ambiente.provedor.enviados[2].telefone).toBe(lead.telefone)
    expect(await conversa()).toMatchObject({ retomadas: 2, mensagensDoBot: 3 })
    // depois da 2ª, nada mais entra na fila
    expect((await itensDe(d1, contaId)).map((item) => item.estado)).toEqual([
      'enviado',
      'enviado',
      'enviado',
    ])

    // encerramento: três dias depois da 2ª retomada (10º dia), não antes
    ambiente.relogio.agora = br('2026-11-19T09:59')
    await encerrarSemResposta(ambiente.deps)
    expect(await conversa()).toMatchObject({ encerradaEm: null })
    const reservasDoLead = () =>
      global(d1).contar(
        tabelaDeReservas,
        eq(tabelaDeReservas.telefone, telefoneDeComparacao(lead.telefone)),
      )
    ambiente.relogio.agora = br('2026-11-19T10:30')
    // a varredura é de todas as contas: outras contas do banco de teste também podem encerrar
    expect(await encerrarSemResposta(ambiente.deps)).toBeGreaterThanOrEqual(1)
    expect(await conversa()).toMatchObject({
      encerradaEm: ambiente.relogio.agora,
      motivoDoEncerramento: 'sem_resposta',
    })
    // no 10º dia a reserva de 7 dias já venceu: com a conversa encerrada, ela é solta
    expect(await reservasDoLead()).toBe(0)
  })

  it('2ª retomada que venceu sem sair: a conversa encerra depois do prazo dela', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps)
    await proximoCiclo(ambiente, contaId)
    expect(await proximoCiclo(ambiente, contaId)).toBe(br('2026-11-12T10:00'))
    expect(ambiente.provedor.enviados).toHaveLength(2)

    // a 2ª retomada (segunda, 10h) não sai: a varredura das vencidas a cancela
    await daConta(d1, contaId).atualizar(
      filaDeEnvio,
      { estado: 'cancelado', motivoDoCancelamento: 'vencida' },
      and(eq(filaDeEnvio.leadId, lead.id), eq(filaDeEnvio.tipo, 'retomada_2')),
    )
    const conversa = async () =>
      (await daConta(d1, contaId).primeiro(conversas, eq(conversas.leadId, lead.id)))!
    // antes de a 2ª vencer, a conversa segue aberta
    ambiente.relogio.agora = br('2026-11-18T10:30')
    await encerrarSemResposta(ambiente.deps)
    expect(await conversa()).toMatchObject({ encerradaEm: null })
    // vencida (três dias depois do horário dela), a cadência acabou: encerra por silêncio
    ambiente.relogio.agora = br('2026-11-19T10:30')
    expect(await encerrarSemResposta(ambiente.deps)).toBeGreaterThanOrEqual(1)
    expect(await conversa()).toMatchObject({
      encerradaEm: ambiente.relogio.agora,
      motivoDoEncerramento: 'sem_resposta',
    })
    expect(ambiente.provedor.enviados).toHaveLength(2)
  })

  it('lead que respondeu, conversa encerrada ou assumida pela pessoa não recebe retomada', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const escopo = daConta(d1, contaId)
    const [respondeu, encerrada, assumida] = await criarLeads(d1, contaId, 3)
    await campanhaCom(d1, contaId, [respondeu, encerrada, assumida])
    await rodarCiclo(ambiente.deps)
    await proximoCiclo(ambiente, contaId)
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(3)

    const naConversaDe = (lead: Lead, valores: Partial<typeof conversas.$inferInsert>) =>
      escopo.atualizar(conversas, valores, eq(conversas.leadId, lead.id))
    await naConversaDe(respondeu, {
      respondeuEm: SEGUNDA_10H + 60 * MINUTO_MS,
      estagio: 'respondeu',
    })
    await naConversaDe(encerrada, { encerradaEm: SEGUNDA_10H, motivoDoEncerramento: 'recusa' })
    await naConversaDe(assumida, { falando: 'usuario' })

    ambiente.relogio.agora = br('2026-11-12T11:00')
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(
      ambiente.relogio.agora,
      ambiente.relogio.agora,
    )
    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'nada_a_enviar', descartados: 3 })
    expect(ambiente.provedor.enviados).toHaveLength(3)
    const motivo = async (lead: Lead) =>
      (await itemDoLead(d1, contaId, lead.id, 'retomada_1'))?.motivoDoCancelamento
    expect(await motivo(respondeu)).toBe('lead_respondeu')
    expect(await motivo(encerrada)).toBe('conversa_encerrada')
    expect(await motivo(assumida)).toBe('usuario_assumiu')
    // nada saiu na quarta: a contagem continua sendo a de segunda, e não há mais nada agendado
    expect(await estadoDe(d1, contaId)).toMatchObject({
      iniciadasNoDia: 3,
      diaDaContagem: '2026-11-09',
      proximoEnvioEm: null,
    })
  })

  it('resposta automática de atendimento não conta como resposta: retomadas no prazo e encerramento por silêncio', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const escopo = daConta(d1, contaId)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    const automatica = (id: string, agora: number) =>
      avisoDoWhatsapp(
        d1,
        { instancia, telefone: lead.telefone, texto: SAUDACAO_AUTOMATICA, id, fromMe: false },
        agora,
      )
    const conversa = async () => (await escopo.primeiro(conversas, eq(conversas.leadId, lead.id)))!
    const semResposta = {
      respondeuEm: null,
      estagio: 'abordado',
      encerradaEm: null,
      falando: 'bot',
      precisaDoUsuario: false,
    }

    await rodarCiclo(ambiente.deps)
    expect(await automatica('AUTO-1', SEGUNDA_10H + 60_000)).toEqual({
      enviados: [],
      chamadasDaIA: 0,
    })
    // a mensagem fica na caixa de entrada, mas o lead não "respondeu"
    expect(await conversa()).toMatchObject({ ...semResposta, naoLidas: 1 })
    expect(await escopo.contar(mensagens, eq(mensagens.autor, 'lead'))).toBe(1)

    // 1ª retomada no prazo normal; a empresa responde de novo com a automática
    await proximoCiclo(ambiente, contaId)
    const primeira = await proximoCiclo(ambiente, contaId)
    expect(primeira).toBe(br('2026-11-12T10:00'))
    expect(ambiente.provedor.enviados).toHaveLength(2)
    expect(await automatica('AUTO-2', primeira + 30_000)).toEqual({ enviados: [], chamadasDaIA: 0 })
    expect(await conversa()).toMatchObject({ ...semResposta, retomadas: 1 })

    // 2ª retomada no prazo (segunda); a automática de novo não conta
    for (let i = 0; i < 5 && ambiente.provedor.enviados.length < 3; i++) {
      await proximoCiclo(ambiente, contaId)
    }
    expect(ambiente.provedor.enviados).toHaveLength(3)
    const segunda = ambiente.provedor.enviados[2].em
    expect(segunda).toBe(br('2026-11-16T10:00'))
    expect(await automatica('AUTO-3', segunda + 30_000)).toEqual({ enviados: [], chamadasDaIA: 0 })
    expect(await conversa()).toMatchObject({ ...semResposta, retomadas: 2 })

    // depois de três dias, o encerramento por silêncio; com a reserva de 7 dias vencida, ela é
    // solta
    ambiente.relogio.agora = br('2026-11-19T10:30')
    expect(await encerrarSemResposta(ambiente.deps)).toBeGreaterThanOrEqual(1)
    expect(ambiente.provedor.enviados).toHaveLength(3)
    expect(await conversa()).toMatchObject({ motivoDoEncerramento: 'sem_resposta' })
    expect(
      await global(d1).contar(
        tabelaDeReservas,
        eq(tabelaDeReservas.telefone, telefoneDeComparacao(lead.telefone)),
      ),
    ).toBe(0)
    // na saúde, só as abordagens: nenhuma resposta
    expect((await escopo.selecionar(eventosDeSaude)).map((e) => e.tipo).sort()).toEqual([
      'abordagem',
      'resposta',
    ])
  })

  it('depois da automática, uma pessoa escreve: conta como resposta, com o horário dela, e a retomada é descartada', async () => {
    const { d1, contaId, instancia } = await contaPronta()
    const ambiente = montar(d1)
    const escopo = daConta(d1, contaId)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps)
    await avisoDoWhatsapp(
      d1,
      {
        instancia,
        telefone: lead.telefone,
        texto: SAUDACAO_AUTOMATICA,
        id: 'AUTO',
        fromMe: false,
      },
      SEGUNDA_10H + 60_000,
    )
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'pendente',
    })

    const humana = SEGUNDA_10H + 2 * 60 * MINUTO_MS
    const resposta = await avisoDoWhatsapp(
      d1,
      { instancia, telefone: lead.telefone, texto: 'Oi, quem fala?', id: 'HUMANA', fromMe: false },
      humana,
      [{ json: { acao: 'responder', texto: 'Oi! Aqui é o Fulano.', resumo: '' } }],
    )
    expect(resposta).toEqual({ enviados: ['Oi! Aqui é o Fulano.'], chamadasDaIA: 1 })
    expect((await escopo.primeiro(conversas, eq(conversas.leadId, lead.id)))!).toMatchObject({
      respondeuEm: humana,
      estagio: 'respondeu',
    })
    expect((await escopo.selecionar(eventosDeSaude)).map((e) => e.tipo).sort()).toEqual([
      'abordagem',
      'resposta',
    ])

    // a retomada que estava na fila não sai: o lead respondeu
    ambiente.relogio.agora = br('2026-11-12T11:00')
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(
      ambiente.relogio.agora,
      ambiente.relogio.agora,
    )
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect((await itemDoLead(d1, contaId, lead.id, 'retomada_1'))?.motivoDoCancelamento).toBe(
      'lead_respondeu',
    )
  })

  it('retomada vencida sai antes de abordagem nova e conta no limite diário', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [antigo, novo1, novo2] = await criarLeads(d1, contaId, 3)
    await campanhaCom(d1, contaId, [antigo], { nome: 'Antiga' })
    await rodarCiclo(ambiente.deps)

    const quinta = br('2026-11-12T10:00')
    ambiente.relogio.agora = quinta
    await campanhaCom(d1, contaId, [novo1, novo2], { nome: 'Nova' }, quinta)
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, { limiteReduzido: 2 })

    await rodarCiclo(ambiente.deps)
    await proximoCiclo(ambiente, contaId)
    await proximoCiclo(ambiente, contaId)
    const daQuinta = ambiente.provedor.enviados.filter((envio) => envio.em >= quinta)
    expect(daQuinta.map((envio) => [envio.telefone, diaEmBrasilia(envio.em)])).toEqual([
      [antigo.telefone, '2026-11-12'], // retomada, já no limite
      [novo1.telefone, '2026-11-12'],
      [novo2.telefone, '2026-11-13'], // o limite de 2 foi com a retomada e a 1ª abordagem
    ])
    expect(iniciadasNoDia((await estadoDe(d1, contaId))!, br('2026-11-13T12:00'))).toBe(1)
    expect(
      await daConta(d1, contaId).contar(
        filaDeEnvio,
        and(eq(filaDeEnvio.tipo, 'retomada_1'), eq(filaDeEnvio.estado, 'enviado')),
      ),
    ).toBe(1)
  })
})

describe('retomadas intercaladas e com teto por dia (decisão de 30/11/2026)', () => {
  it('retomada e abordagem se alternam; com o teto cheio, a retomada espera o dia seguinte', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [antigo1, antigo2, novo1, novo2] = await criarLeads(d1, contaId, 4)
    await campanhaCom(d1, contaId, [antigo1, antigo2], { nome: 'Antiga' })
    await rodarCiclo(ambiente.deps)
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(2)

    const quinta = br('2026-11-12T10:00')
    ambiente.relogio.agora = quinta
    await campanhaCom(d1, contaId, [novo1, novo2], { nome: 'Nova' }, quinta)
    // Limite de 5 mensagens: o teto de retomadas é 1 (um terço, para baixo).
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, { limiteReduzido: 5 })

    await rodarCiclo(ambiente.deps)
    await proximoCiclo(ambiente, contaId)
    await proximoCiclo(ambiente, contaId)
    const daQuinta = ambiente.provedor.enviados.filter((envio) => envio.em >= quinta)
    expect(daQuinta.map((envio) => envio.telefone)).toEqual([
      antigo1.telefone, // retomada
      novo1.telefone, // abordagem: a vez alterna
      novo2.telefone, // abordagem: o teto de 1 retomada no dia já foi
    ])
    expect(await itemDoLead(d1, contaId, antigo2.id, 'retomada_1')).toMatchObject({
      estado: 'pendente',
    })
    // Teto de retomadas cheio e só retomada na fila: ela sai na sexta, mesmo com vaga no limite.
    for (let i = 0; i < 3 && ambiente.provedor.enviados.length < 6; i++) {
      await proximoCiclo(ambiente, contaId)
    }
    const ultimo = ambiente.provedor.enviados.at(-1)
    expect(ultimo?.telefone).toBe(antigo2.telefone)
    expect(diaEmBrasilia(ultimo!.em)).toBe('2026-11-13')
  })
})

describe('retomada vencida (decisão de 07/12/2026)', () => {
  /** Cancela até esvaziar (a varredura é de todas as contas do banco de teste) e soma por conta. */
  async function cancelarTudo(deps: DependenciasDaCampanha) {
    const total: Record<string, number> = {}
    for (;;) {
      const lote = await cancelarVencidas(deps)
      if (Object.keys(lote).length === 0) return total
      for (const [conta, n] of Object.entries(lote)) total[conta] = (total[conta] ?? 0) + n
    }
  }

  it('3 dias depois do horário agendado a retomada é cancelada como vencida, uma vez só; a abordagem nunca', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [abordado, naFila] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [abordado])
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    // Abordagem pendente com horário bem antigo: não vence.
    await campanhaCom(d1, contaId, [naFila], { nome: 'Outra' })
    await daConta(d1, contaId).atualizar(
      filaDeEnvio,
      { naoAntesDe: SEGUNDA_10H - 30 * DIA_MS },
      eq(filaDeEnvio.leadId, naFila.id),
    )

    const prazo =
      (await itemDoLead(d1, contaId, abordado.id, 'retomada_1'))!.naoAntesDe! + 3 * DIA_MS
    ambiente.relogio.agora = prazo - 1
    expect((await cancelarTudo(ambiente.deps))[contaId]).toBeUndefined()
    expect(await itemDoLead(d1, contaId, abordado.id, 'retomada_1')).toMatchObject({
      estado: 'pendente',
    })

    // Exatamente 3 dias, mas já tomada pelo ciclo (`enviando`): a varredura não mexe nela.
    ambiente.relogio.agora = prazo
    const daRetomada = and(eq(filaDeEnvio.leadId, abordado.id), eq(filaDeEnvio.tipo, 'retomada_1'))!
    await daConta(d1, contaId).atualizar(filaDeEnvio, { estado: 'enviando' }, daRetomada)
    expect((await cancelarTudo(ambiente.deps))[contaId]).toBeUndefined()
    await daConta(d1, contaId).atualizar(filaDeEnvio, { estado: 'pendente' }, daRetomada)

    // Exatamente 3 dias e pendente: vencida.
    expect((await cancelarTudo(ambiente.deps))[contaId]).toBe(1)
    expect(await itemDoLead(d1, contaId, abordado.id, 'retomada_1')).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'vencida',
    })
    // Repetir não cancela de novo, e a abordagem segue na fila.
    expect((await cancelarTudo(ambiente.deps))[contaId]).toBeUndefined()
    expect(await itemDoLead(d1, contaId, naFila.id)).toMatchObject({ estado: 'pendente' })
  })

  it('o ciclo descarta a retomada vencida que a varredura ainda não pegou, sem enviar', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps)
    // Agendada para sexta, 10h; segunda, 10h, ela completa 3 dias sem sair.
    await daConta(d1, contaId).atualizar(
      filaDeEnvio,
      { naoAntesDe: br('2026-11-13T10:00') },
      eq(filaDeEnvio.tipo, 'retomada_1'),
    )
    ambiente.relogio.agora = br('2026-11-16T10:00')
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(
      ambiente.relogio.agora,
      ambiente.relogio.agora,
    )
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect(await itemDoLead(d1, contaId, lead.id, 'retomada_1')).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'vencida',
    })
  })
})

describe('retomada sem chance e acompanhamento (decisões de 30/11/2026)', () => {
  async function mensagemNa(
    d1: D1Database,
    contaId: IdConta,
    lead: Lead,
    dados: { autor: 'lead' | 'bot' | 'usuario_aparelho'; texto: string; em: number; id?: string },
  ) {
    const escopo = daConta(d1, contaId)
    const conversa = (await escopo.primeiro(conversas, eq(conversas.leadId, lead.id)))!
    await escopo.inserir(mensagens, {
      id: dados.id ?? crypto.randomUUID(),
      conversaId: conversa.id,
      autor: dados.autor,
      tipo: 'texto',
      estado: dados.autor === 'lead' ? 'recebida' : 'enviada',
      texto: dados.texto,
      criadoEm: dados.em,
    })
    await escopo.atualizar(conversas, { ultimaMensagemEm: dados.em }, eq(conversas.id, conversa.id))
    return conversa
  }

  it('não retoma quem a pessoa já atendeu, quem indicou outro canal ou o atendente que já repassou', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [assumiu, outroCanal, repassou, comum] = await criarLeads(d1, contaId, 4)
    await campanhaCom(d1, contaId, [assumiu, outroCanal, repassou, comum])
    await rodarCiclo(ambiente.deps)
    await proximoCiclo(ambiente, contaId)
    await proximoCiclo(ambiente, contaId)
    await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(4)

    const depois = SEGUNDA_10H + 60 * MINUTO_MS
    await mensagemNa(d1, contaId, assumiu, {
      autor: 'usuario_aparelho',
      texto: 'Oi! Aqui é a Ana mesmo.',
      em: depois,
    })
    await mensagemNa(d1, contaId, outroCanal, {
      autor: 'lead',
      texto: 'Pedimos que nos chame pelo nosso número 11 3000-0000.',
      em: depois,
    })
    const conversaQueRepassou = await mensagemNa(d1, contaId, repassou, {
      autor: 'lead',
      texto: 'Vou deixar sua mensagem com a responsável para avaliação.',
      em: depois,
    })
    await mensagemNa(d1, contaId, comum, {
      autor: 'lead',
      texto: 'Barbearia X agradece seu contato. Como podemos ajudar?',
      em: depois,
    })

    ambiente.relogio.agora = br('2026-11-12T11:00')
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(
      ambiente.relogio.agora,
      ambiente.relogio.agora,
    )
    for (let i = 0; i < 4; i += 1) await rodarCiclo(ambiente.deps)
    const motivo = async (lead: Lead) =>
      (await itemDoLead(d1, contaId, lead.id, 'retomada_1'))?.motivoDoCancelamento
    expect(await motivo(assumiu)).toBe('usuario_assumiu')
    expect(await motivo(outroCanal)).toBe('outro_canal')
    expect(await motivo(repassou)).toBe('empresa_repassou')
    // a retomada depois de uma automática comum continua
    expect(await itemDoLead(d1, contaId, comum.id, 'retomada_1')).toMatchObject({
      estado: 'enviado',
    })
    expect(ambiente.provedor.enviados.map((e) => e.telefone)).toEqual([
      assumiu.telefone,
      outroCanal.telefone,
      repassou.telefone,
      comum.telefone,
      comum.telefone,
    ])
    // o atendente que repassou: a conversa encerra por silêncio (reabre se uma pessoa escrever)
    expect(
      await daConta(d1, contaId).primeiro(conversas, eq(conversas.id, conversaQueRepassou.id)),
    ).toMatchObject({ motivoDoEncerramento: 'sem_resposta' })
  })

  it('acompanhamento: um dia útil depois da pergunta sem resposta, conta no limite, e encerra 3 dias depois', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const escopo = daConta(d1, contaId)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    const gerar = ambiente.modelo.gerar
    ambiente.modelo.gerar = async (pedido: PedidoDeGeracao) =>
      /acompanhamento/.test(pedido.sistema)
        ? (ambiente.modelo.pedidos.push(pedido),
          {
            texto:
              'Com tudo pelo WhatsApp, um link de agenda evita o vai e vem. Quer ver um exemplo?',
            uso: { tokensEntrada: 100, tokensSaida: 20 },
            modeloExato: 'simulado',
            motivoDeParada: 'fim' as const,
          })
        : gerar(pedido)

    // o lead respondeu como gente e o bot fez uma pergunta, sem resposta
    const conversa = await mensagemNa(d1, contaId, lead, {
      autor: 'lead',
      texto: 'Oi, a gente marca tudo pelo WhatsApp',
      em: SEGUNDA_10H + 30 * MINUTO_MS,
    })
    await escopo.atualizar(
      conversas,
      { respondeuEm: SEGUNDA_10H + 30 * MINUTO_MS, estagio: 'respondeu' },
      eq(conversas.id, conversa.id),
    )
    const perguntaEm = SEGUNDA_10H + 31 * MINUTO_MS
    await mensagemNa(d1, contaId, lead, {
      autor: 'bot',
      texto: 'Entendi! E quando chega muita mensagem, algum horário acaba se perdendo?',
      em: perguntaEm,
      id: 'resposta:x',
    })
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    await envio.agendarAcompanhamento({
      campanhaId: conversa.campanhaId!,
      leadId: lead.id,
      conversaId: conversa.id,
      naoAntesDe: br('2026-11-10T10:31'),
      agora: perguntaEm,
    })

    // antes de um dia: nada sai
    ambiente.relogio.agora = br('2026-11-10T10:00')
    await envio.agendar(ambiente.relogio.agora, ambiente.relogio.agora)
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)

    // um dia depois: sai na vez da conta (conta no limite, como a abordagem), ainda na terça
    ambiente.relogio.agora = br('2026-11-10T10:40')
    await envio.agendar(ambiente.relogio.agora, ambiente.relogio.agora)
    await rodarCiclo(ambiente.deps)
    for (let i = 0; i < 5 && ambiente.provedor.enviados.length < 2; i += 1)
      await proximoCiclo(ambiente, contaId)
    expect(ambiente.provedor.enviados).toHaveLength(2)
    expect(diaEmBrasilia(ambiente.provedor.enviados[1].em)).toBe('2026-11-10')
    expect(ambiente.modelo.pedidos.at(-1)?.sistema).toMatch(/acompanhamento/)
    expect(ambiente.modelo.pedidos.at(-1)?.sistema).toContain('a gente marca tudo pelo WhatsApp')
    expect(await itemDoLead(d1, contaId, lead.id, 'acompanhamento')).toMatchObject({
      estado: 'enviado',
    })
    // conta no limite do dia e não vira retomada
    expect(iniciadasNoDia((await estadoDe(d1, contaId))!, ambiente.relogio.agora)).toBe(1)
    expect(await escopo.primeiro(conversas, eq(conversas.id, conversa.id))).toMatchObject({
      retomadas: 0,
      encerradaEm: null,
    })

    // sem resposta: encerra três dias depois do acompanhamento
    ambiente.relogio.agora = br('2026-11-13T11:00')
    await encerrarSemResposta(ambiente.deps)
    const { encerrarAposAcompanhamento } = await import('./ciclo')
    expect(await encerrarAposAcompanhamento(ambiente.deps)).toBeGreaterThanOrEqual(1)
    expect(await escopo.primeiro(conversas, eq(conversas.id, conversa.id))).toMatchObject({
      motivoDoEncerramento: 'sem_resposta',
    })
  })

  it('acompanhamento descartado quando o lead respondeu depois da pergunta', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const escopo = daConta(d1, contaId)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps)
    const conversa = await mensagemNa(d1, contaId, lead, {
      autor: 'bot',
      texto: 'Como vocês marcam horário hoje?',
      em: SEGUNDA_10H + 31 * MINUTO_MS,
      id: 'resposta:y',
    })
    await escopo.atualizar(
      conversas,
      { respondeuEm: SEGUNDA_10H + 30 * MINUTO_MS, estagio: 'respondeu' },
      eq(conversas.id, conversa.id),
    )
    await mensagemNa(d1, contaId, lead, {
      autor: 'lead',
      texto: 'Pelo WhatsApp mesmo',
      em: SEGUNDA_10H + 40 * MINUTO_MS,
    })
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    await envio.agendarAcompanhamento({
      campanhaId: conversa.campanhaId!,
      leadId: lead.id,
      conversaId: conversa.id,
      naoAntesDe: br('2026-11-10T10:31'),
      agora: SEGUNDA_10H,
    })
    ambiente.relogio.agora = br('2026-11-10T11:00')
    await envio.agendar(ambiente.relogio.agora, ambiente.relogio.agora)
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(1)
    expect(await itemDoLead(d1, contaId, lead.id, 'acompanhamento')).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'lead_respondeu',
    })
  })
})

describe('retomadas com o limite do dia cheio', () => {
  it('nem a retomada vencida sai; as duas ficam para os dias seguintes', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [antigo, novo] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [antigo], { nome: 'Antiga' })
    await rodarCiclo(ambiente.deps)

    const quinta = br('2026-11-12T10:00')
    ambiente.relogio.agora = quinta
    await campanhaCom(d1, contaId, [novo], { nome: 'Nova' }, quinta)
    // o limite de quinta já acabou
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, {
      limiteReduzido: 1,
      iniciadasNoDia: 1,
      diaDaContagem: '2026-11-12',
    })

    await rodarCiclo(ambiente.deps)
    await proximoCiclo(ambiente, contaId)
    await proximoCiclo(ambiente, contaId)
    const daQuinta = ambiente.provedor.enviados.filter((envio) => envio.em >= quinta)
    // A retomada também conta no limite (08/12/2026): com o limite de 1, uma mensagem por dia.
    expect(daQuinta.map((envio) => [envio.telefone, diaEmBrasilia(envio.em)])).toEqual([
      [antigo.telefone, '2026-11-13'],
      [novo.telefone, '2026-11-16'],
    ])
  })
})

describe('conta que nunca conectou um número', () => {
  it('a campanha montada antes do pagamento não vira pausa de "número caiu"', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    await daConta(d1, contaId).apagar(conexoes)
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))
    // Pausa errada gravada antes da correção: sai no primeiro ciclo.
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).pausar(
      'conexao_caiu',
      SEGUNDA_10H,
    )

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'sem_numero' })
    expect(ambiente.provedor.enviados).toHaveLength(0)
    const estado = await estadoDe(d1, contaId)
    expect(estado).toMatchObject({ pausado: false, motivoDaPausa: null })
    expect(estado?.proximoEnvioEm).toBeGreaterThan(SEGUNDA_10H)
  })
})

describe('conta com número conectado e sem o contato', () => {
  it('não envia até o principal dizer onde avisar e os dias e o horário (#595)', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    await daConta(d1, contaId).atualizar(vendedores, { contatoConfirmadoEm: null })
    await campanhaCom(d1, contaId, await criarLeads(d1, contaId, 1))

    const [resultado] = await rodarCiclo(ambiente.deps)
    expect(resultado).toMatchObject({ resultado: 'sem_contato' })
    expect(ambiente.provedor.enviados).toHaveLength(0)
    expect(await estadoDe(d1, contaId)).toMatchObject({ pausado: false })
  })
})

describe('campanhas em foco (4.3)', () => {
  it('alterna A, B, A, B entre as duas em foco e, quando A esvazia, a primeira da fila entra', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [a1, a2, b1, b2, b3, b4, c1, c2] = await criarLeads(d1, contaId, 8)
    const a = await campanhaCom(d1, contaId, [a1, a2], { nome: 'A' })
    const b = await campanhaCom(d1, contaId, [b1, b2, b3, b4], { nome: 'B' })
    const c = await campanhaCom(d1, contaId, [c1, c2], { nome: 'C' })
    const campanhas = repositorioDeCampanhas(d1, contaId)
    expect((await campanhas.listar()).map((x) => [x.nome, x.emFoco])).toEqual([
      ['A', true],
      ['B', true],
      ['C', false],
    ])

    await rodarCiclo(ambiente.deps)
    for (let i = 0; i < 4; i++) await proximoCiclo(ambiente, contaId)
    // A esvaziou e C entrou sozinha: a tela avisa
    expect(await campanhas.obter(c.id)).toMatchObject({ emFoco: true })
    expect((await campanhas.obter(c.id))?.focoAutomaticoEm).not.toBeNull()
    expect((await campanhas.obter(a.id))?.emFoco).toBe(false)
    for (let i = 0; i < 3; i++) await proximoCiclo(ambiente, contaId)
    const nomes = new Map([
      [a.id, 'A'],
      [b.id, 'B'],
      [c.id, 'C'],
    ])
    const ordem = (await itensDe(d1, contaId))
      .filter((item) => item.tipo === 'abordagem' && item.estado === 'enviado')
      .sort((x, y) => x.enviadoEm! - y.enviadoEm!)
      .map((item) => nomes.get(item.campanhaId))
    expect(ordem).toEqual(['A', 'B', 'A', 'B', 'C', 'B', 'C', 'B'])
  })

  it('pôr em foco com as duas vagas ocupadas pede quem sai; pausar libera a vaga', async () => {
    const { d1, contaId } = await contaPronta()
    const [a1, b1, c1] = await criarLeads(d1, contaId, 3)
    const a = await campanhaCom(d1, contaId, [a1], { nome: 'A' })
    const b = await campanhaCom(d1, contaId, [b1], { nome: 'B' })
    const c = await campanhaCom(d1, contaId, [c1], { nome: 'C' })
    const campanhas = repositorioDeCampanhas(d1, contaId)
    expect(await campanhas.focar(c.id, null, SEGUNDA_10H)).toBe('escolha_quem_sai')
    expect(await campanhas.focar(c.id, a.id, SEGUNDA_10H)).toBe('ok')
    const emFoco = async () => (await campanhas.listar()).filter((x) => x.emFoco).map((x) => x.nome)
    expect(await emFoco()).toEqual(['B', 'C'])
    await campanhas.pausar(b.id, SEGUNDA_10H)
    expect(await emFoco()).toEqual(['A', 'C'])
    // quem volta da pausa espera na fila
    await campanhas.retomar(b.id, SEGUNDA_10H)
    expect(await emFoco()).toEqual(['A', 'C'])
  })
})

describe('módulo', () => {
  it('a rotina roda sem contas vencidas, sem chamar provedor nem IA', async () => {
    const { env } = await import('cloudflare:workers')
    const { createExecutionContext } = await import('cloudflare:test')
    await expect(
      modulo.rotina!({ ambiente: env, execucao: createExecutionContext(), agora: Date.now() }),
    ).resolves.toBeUndefined()
  })
})

describe('2ª retomada da cadência (RF19)', () => {
  /** Roda ciclos até a quantidade de envios chegar a `total` (ou o teto de voltas). */
  async function ate(ambiente: ReturnType<typeof montar>, contaId: IdConta, total: number) {
    for (let i = 0; i < 20 && ambiente.provedor.enviados.length < total; i++) {
      await proximoCiclo(ambiente, contaId)
    }
    expect(ambiente.provedor.enviados).toHaveLength(total)
  }

  it('resposta, bloqueio ou conversa assumida entre a 1ª e a 2ª: a 2ª não sai', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const escopo = daConta(d1, contaId)
    const [respondeu, bloqueado, assumida] = await criarLeads(d1, contaId, 3)
    await campanhaCom(d1, contaId, [respondeu, bloqueado, assumida])
    await rodarCiclo(ambiente.deps)
    await ate(ambiente, contaId, 6) // três aberturas e três 1ªs retomadas

    const naConversaDe = (lead: Lead, valores: Partial<typeof conversas.$inferInsert>) =>
      escopo.atualizar(conversas, valores, eq(conversas.leadId, lead.id))
    await naConversaDe(respondeu, { respondeuEm: br('2026-11-13T10:00'), estagio: 'respondeu' })
    await repositorioDeBloqueios(d1).bloquear(
      bloqueado.telefone,
      'recusa',
      null,
      br('2026-11-13T10:00'),
    )
    await naConversaDe(assumida, { falando: 'usuario' })

    ambiente.relogio.agora = br('2026-11-17T11:00')
    await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).agendar(
      ambiente.relogio.agora,
      ambiente.relogio.agora,
    )
    await rodarCiclo(ambiente.deps)
    expect(ambiente.provedor.enviados).toHaveLength(6)
    const motivo = async (lead: Lead) =>
      (await itemDoLead(d1, contaId, lead.id, 'retomada_2'))?.motivoDoCancelamento
    expect(await motivo(respondeu)).toBe('lead_respondeu')
    expect(await motivo(bloqueado)).toBe('bloqueado')
    expect(await motivo(assumida)).toBe('usuario_assumiu')
  })

  it('o teto de retomadas do dia vale para a 2ª: a outra espera o dia seguinte', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [primeiro, segundo] = await criarLeads(d1, contaId, 2)
    await campanhaCom(d1, contaId, [primeiro, segundo])
    await rodarCiclo(ambiente.deps)
    await ate(ambiente, contaId, 4) // duas aberturas e duas 1ªs retomadas
    // Limite de 3 mensagens: o teto de retomadas é 1 (um terço, para baixo).
    await daConta(d1, contaId).atualizar(estadosDeEnvioDosVendedores, { limiteReduzido: 3 })

    await ate(ambiente, contaId, 6)
    const segundas = ambiente.provedor.enviados.slice(4)
    expect(segundas.map((e) => e.telefone).sort()).toEqual(
      [primeiro.telefone, segundo.telefone].sort(),
    )
    expect(diaEmBrasilia(segundas[1]!.em)).not.toBe(diaEmBrasilia(segundas[0]!.em))
  })

  it('conversa de antes da cadência nova (1ª enviada, sem item da 2ª) encerra quando a 2ª teria vencido', async () => {
    const { d1, contaId } = await contaPronta()
    const ambiente = montar(d1)
    const [lead] = await criarLeads(d1, contaId, 1)
    await campanhaCom(d1, contaId, [lead])
    await rodarCiclo(ambiente.deps)
    await ate(ambiente, contaId, 2)
    expect(ambiente.provedor.enviados[1]!.em).toBe(br('2026-11-12T10:00'))
    await daConta(d1, contaId).apagar(
      filaDeEnvio,
      and(eq(filaDeEnvio.leadId, lead.id), eq(filaDeEnvio.tipo, 'retomada_2')),
    )
    const conversa = async () =>
      (await daConta(d1, contaId).primeiro(conversas, eq(conversas.leadId, lead.id)))!

    // A 2ª teria saído segunda (16), às 10h, e venceria três dias depois.
    await encerrarSemResposta({ ...ambiente.deps, relogio: () => br('2026-11-19T09:59') })
    expect(await conversa()).toMatchObject({ encerradaEm: null })
    const agora = br('2026-11-19T10:30')
    expect(
      await encerrarSemResposta({ ...ambiente.deps, relogio: () => agora }),
    ).toBeGreaterThanOrEqual(1)
    expect(await conversa()).toMatchObject({
      encerradaEm: agora,
      motivoDoEncerramento: 'sem_resposta',
    })
  })

  it.each([
    ['em horários diferentes', 1],
    ['todas no mesmo horário', 0],
  ])(
    'mais de uma página de 1ªs retomadas esperando a 2ª (%s): a conversa vencida atrás delas encerra',
    async (_caso, passo) => {
      const { d1, contaId } = await contaPronta()
      const ambiente = montar(d1)
      const escopo = daConta(d1, contaId)
      const AGORA = br('2026-11-26T11:00')
      const total = ENCERRAMENTOS_POR_VARREDURA + 1
      const leadsDaConta = await criarLeads(d1, contaId, total + 1)
      const campanha = await campanhaCom(d1, contaId, leadsDaConta)
      const vendedorId = vendedorPrincipalDa(contaId)
      await escopo.apagar(filaDeEnvio)

      const conversaDe = async (lead: Lead) => {
        const id = crypto.randomUUID()
        await escopo.inserir(conversas, {
          id,
          vendedorId,
          leadId: lead.id,
          campanhaId: campanha.id,
          telefone: lead.telefone,
          estagio: 'abordado',
          criadoEm: AGORA - 12 * DIA_MS,
          atualizadoEm: AGORA - 12 * DIA_MS,
        })
        return id
      }
      const item = (
        lead: Lead,
        conversaId: string,
        tipo: 'abordagem' | 'retomada_1' | 'retomada_2',
        dados: { enviadoEm?: number; naoAntesDe?: number },
      ) =>
        escopo.inserir(filaDeEnvio, {
          id: crypto.randomUUID(),
          vendedorId,
          campanhaId: campanha.id,
          leadId: lead.id,
          conversaId,
          tipo,
          estado: dados.enviadoEm === undefined ? 'pendente' : 'enviado',
          enviadoEm: dados.enviadoEm ?? null,
          naoAntesDe: dados.naoAntesDe ?? null,
          criadoEm: AGORA - 12 * DIA_MS,
        })

      // 51 conversas com a 1ª retomada há quatro dias e a 2ª ainda na fila (não venceu).
      const esperando = leadsDaConta.slice(0, total)
      for (const [i, lead] of esperando.entries()) {
        const conversaId = await conversaDe(lead)
        await item(lead, conversaId, 'abordagem', { enviadoEm: AGORA - 7 * DIA_MS + i })
        await item(lead, conversaId, 'retomada_1', { enviadoEm: AGORA - 4 * DIA_MS + i * passo })
        await item(lead, conversaId, 'retomada_2', { naoAntesDe: AGORA })
      }
      // Uma conversa com a 2ª retomada há mais de três dias: vem depois de todas na ordem da varredura.
      const vencida = leadsDaConta[total]!
      const conversaVencida = await conversaDe(vencida)
      await item(vencida, conversaVencida, 'abordagem', { enviadoEm: AGORA - 10 * DIA_MS })
      await item(vencida, conversaVencida, 'retomada_1', { enviadoEm: AGORA - 7 * DIA_MS })
      await item(vencida, conversaVencida, 'retomada_2', {
        enviadoEm: AGORA - 3 * DIA_MS - HORA_MS,
      })

      expect(
        await encerrarSemResposta({ ...ambiente.deps, relogio: () => AGORA }),
      ).toBeGreaterThanOrEqual(1)
      expect(await escopo.primeiro(conversas, eq(conversas.id, conversaVencida))).toMatchObject({
        motivoDoEncerramento: 'sem_resposta',
      })
      // As que esperam a 2ª seguem abertas.
      expect(
        await escopo.contar(
          conversas,
          and(eq(conversas.campanhaId, campanha.id), isNull(conversas.encerradaEm)),
        ),
      ).toBe(total)
      // A varredura olha todas as contas do banco do arquivo: fecha as conversas deste caso para
      // não ocuparem as páginas do seguinte.
      await escopo.atualizar(conversas, { encerradaEm: AGORA }, isNull(conversas.encerradaEm))
    },
  )
})
