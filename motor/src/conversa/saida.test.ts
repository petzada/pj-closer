// Saída e supressão global (RF31, E5.5): o "não quero" do lead encerra tudo e, dali em diante,
// nenhuma retomada nem abordagem nova sai para ele, de conta nenhuma. Campanha e conversa de
// verdade, com provedor, IA e fila simulados (nenhuma API real).
import type { D1Database, Queue } from '@cloudflare/workers-types'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { modeloSimulado } from '../../../shared/agente/testes/modelo-simulado'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import type { ModeloDeIA, PedidoDeGeracao } from '../../../shared/contratos/ia'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { daConta, entreContas } from '../../../shared/db/dono'
import {
  conversas,
  estadosDeEnvioDosVendedores,
  filaDeEnvio,
  leads,
} from '../../../shared/db/esquema'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import { repositorioDeEnvio } from '../../../shared/db/repos/campanhas/envio'
import { contaPronta, criarLeads } from '../../../shared/db/repos/campanhas/testes/apoio'
import { avisoDeMensagem, jidDe } from '../../../shared/db/repos/conversas/testes/apoio'
import type { Lead } from '../../../shared/db/repos/leads/leads'
import { repositorioDeBloqueios } from '../../../shared/db/repos/protecao/protecao'
import { bancoDeTeste } from '../../../shared/db/testes/isolamento'
import { br } from '../../../shared/regras/testes/apoio'
import type { Ambiente } from '../ambiente'
import { criarModuloDeAvisos } from '../avisos'
import type { DependenciasDosAvisos } from '../avisos/dependencias'
import { rodarCiclo } from '../campanha/ciclo'
import type { DependenciasDaCampanha } from '../campanha/conta'

/** Segunda-feira, 10h em Brasília: dentro da janela padrão. */
const SEGUNDA_10H = br('2026-11-09T10:00')
/** A 1ª retomada sairia dois dias depois da abordagem. */
const DIA_DA_RETOMADA = br('2026-11-11T11:00')

/** O que a campanha envia, por telefone. */
function campanhaSimulada(d1: D1Database) {
  const relogio = { agora: SEGUNDA_10H }
  const enviados: { telefone: string; texto: string }[] = []
  const pedidos: PedidoDeGeracao[] = []
  const modelo: ModeloDeIA = {
    id: 'haiku',
    async gerar(pedido) {
      pedidos.push(pedido)
      return {
        texto:
          'Olá! Aqui é a Ana, da Ana Sites. Atendo salões de Campinas. Posso explicar como funciona?',
        uso: { tokensEntrada: 100, tokensSaida: 20 },
        modeloExato: 'simulado',
        motivoDeParada: 'fim',
      }
    },
  }
  const deps: DependenciasDaCampanha = {
    d1,
    provedor: {
      async enviarTexto(_instancia, envio) {
        if ('telefone' in envio.para)
          enviados.push({ telefone: envio.para.telefone, texto: envio.texto })
        return { idProvedor: `MSG-${crypto.randomUUID()}` }
      },
      async verificarNumeros(_instancia, numeros) {
        return numeros.map((numero) => ({
          numero,
          temWhatsApp: true,
          jid: `${numero}@s.whatsapp.net`,
        }))
      },
    },
    modelo: () => modelo,
    relogio: () => relogio.agora,
    aleatorio: () => 0,
    // A conexão já enviava muito antes do teste: fora da carência dos primeiros dias.
    inicioDaConexao: async () => ({
      inicioDaSessao: br('2026-08-03T10:00'),
      primeiraAbordagemEm: br('2026-08-03T11:00'),
    }),
  }
  return { deps, relogio, enviados, pedidos }
}

async function campanhaCom(d1: D1Database, contaId: IdConta, alvos: Lead[], agora: number) {
  await repositorioDeCampanhas(d1, contaId).criar(
    { nome: 'Campanha', estilo: 'direto', abordagemPropria: null, leadIds: alvos.map((l) => l.id) },
    agora,
  )
}

/** O lead escreve no WhatsApp da conta; a conversa decide, com cada evento entregue duas vezes. */
async function leadEscreve(
  d1: D1Database,
  instancia: string,
  telefone: string,
  texto: string,
  agora: number,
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
  // Se fosse consultado, o modelo continuaria a conversa.
  const modelo = modeloSimulado([
    { json: { acao: 'responder', texto: 'Entendo! Posso mostrar um exemplo?', resumo: '' } },
  ])
  const avisos = criarModuloDeAvisos({
    provedor: () => ({
      async enviarPresenca() {},
      async enviarTexto(_instancia: string, envio: { texto: string }) {
        enviados.push(envio.texto)
        return { idProvedor: `RESPOSTA-${crypto.randomUUID()}` }
      },
    }),
    modelo: () => modelo,
    transcrever: async () => '',
    aleatorio: () => 0.5,
  } as unknown as DependenciasDosAvisos)
  const contexto = { ambiente, execucao: createExecutionContext(), agora }
  const resposta = await avisos.aviso!(
    'whatsmiau',
    new Request('https://motor.teste/avisos/whatsmiau/segredo', {
      method: 'POST',
      body: JSON.stringify(
        avisoDeMensagem({
          instancia,
          id: `LEAD-${crypto.randomUUID()}`,
          remoteJid: jidDe(telefone),
          conteudo: { conversation: texto },
          horario: agora,
        }),
      ),
    }),
    contexto,
  )
  expect(resposta.status).toBe(200)
  while (fila.length) {
    const evento = fila.shift()!
    if (evento.tipo !== 'aviso.recebido' && evento.tipo !== 'conversa.responder') continue
    await avisos.evento!(evento, contexto)
    await avisos.evento!(evento, contexto)
  }
  return { enviados, chamadasDaIA: modelo.pedidos.length }
}

const itensDoLead = async (d1: D1Database, contaId: IdConta, leadId: string) =>
  (await daConta(d1, contaId).selecionar(filaDeEnvio)).filter((item) => item.leadId === leadId)

beforeEach(async () => {
  // O ciclo olha todas as contas do banco de teste: as de antes saem da vez.
  await entreContas(bancoDeTeste(), 'teste: tirar as outras contas da vez').atualizar(
    estadosDeEnvioDosVendedores,
    { proximoEnvioEm: null, pausado: true, motivoDaPausa: 'administracao' },
    sql`1 = 1`,
  )
})

describe('saída e supressão global (RF31)', () => {
  it('depois do "não", nenhuma retomada nem nova abordagem de nenhuma conta', async () => {
    // Conta A aborda o lead.
    const a = await contaPronta({ agora: SEGUNDA_10H })
    const campanha = campanhaSimulada(a.d1)
    const [lead] = await criarLeads(a.d1, a.contaId, 1)
    await campanhaCom(a.d1, a.contaId, [lead], SEGUNDA_10H)
    await rodarCiclo(campanha.deps)
    expect(campanha.enviados.map((e) => e.telefone)).toEqual([lead.telefone])

    // O lead diz que não quer: a conversa encerra sem a IA, sem despedida, e o número entra na
    // supressão global.
    const resposta = await leadEscreve(
      a.d1,
      a.instancia,
      lead.telefone,
      'Não quero mais receber mensagens',
      SEGUNDA_10H + 60 * 60_000,
    )
    expect(resposta).toEqual({ enviados: [], chamadasDaIA: 0 })
    const conversa = await daConta(a.d1, a.contaId).primeiro(
      conversas,
      eq(conversas.leadId, lead.id),
    )
    expect(conversa).toMatchObject({ motivoDoEncerramento: 'recusa' })
    expect(conversa?.encerradaEm).not.toBeNull()
    expect(await repositorioDeBloqueios(a.d1).estaBloqueado(lead.telefone)).toBe(true)

    // Conta B tem a mesma empresa (o mesmo telefone) e cria uma campanha com ela, com outra
    // empresa de controle.
    const b = await contaPronta({ agora: SEGUNDA_10H })
    const [mesma, controle] = await criarLeads(b.d1, b.contaId, 2, { prefixo: 'Barbearia' })
    await daConta(b.d1, b.contaId).atualizar(
      leads,
      { telefone: lead.telefone },
      eq(leads.id, mesma.id),
    )
    await campanhaCom(b.d1, b.contaId, [mesma, controle], DIA_DA_RETOMADA)

    // No dia da retomada, as duas contas rodam.
    campanha.relogio.agora = DIA_DA_RETOMADA
    for (const contaId of [a.contaId, b.contaId])
      await repositorioDeEnvio(a.d1, contaId, vendedorPrincipalDa(contaId)).agendar(
        DIA_DA_RETOMADA,
        DIA_DA_RETOMADA,
      )
    for (let i = 0; i < 3; i += 1) {
      await rodarCiclo(campanha.deps)
      campanha.relogio.agora += 10 * 60_000
    }

    // Para o lead, só a abordagem de segunda: nem a retomada de A, nem a abordagem de B.
    expect(campanha.enviados.filter((e) => e.telefone === lead.telefone)).toHaveLength(1)
    // A campanha de B andou: a empresa de controle foi abordada.
    expect(campanha.enviados.map((e) => e.telefone)).toContain(controle.telefone)
    expect(
      (await itensDoLead(a.d1, a.contaId, lead.id)).filter((i) => i.tipo !== 'abordagem'),
    ).toEqual([expect.objectContaining({ estado: 'cancelado' })])
    // Em B a empresa suprimida nem entra na fila (ou, se entrasse, sairia cancelada).
    expect(
      (await itensDoLead(b.d1, b.contaId, mesma.id)).filter((i) => i.estado !== 'cancelado'),
    ).toEqual([])
  })
})
