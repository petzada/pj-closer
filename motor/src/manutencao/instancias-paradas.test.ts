// Instâncias paradas no WhatsMiau (decisão do fundador, 27/11/2026): quem cancelou e não usa há 3
// dias e conexão fora do ar há 7 dias saem do provedor. D1 em memória e provedor simulado.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { IdConta } from '../../../shared/contratos/conta'
import { DIA_MS, HORA_MS } from '../../../shared/contratos/tempo'
import type {
  EstadoDaConexao,
  EstadoNoProvedor,
  SituacaoDaConexao,
} from '../../../shared/contratos/whatsapp'
import { daConta } from '../../../shared/db/dono'
import {
  assinaturas,
  campanhas,
  contas,
  conversas,
  filaDeEnvio,
  leads,
  mensagens,
} from '../../../shared/db/esquema'
import { conexoes } from '../../../shared/db/esquema'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import {
  apagarContasDeTeste,
  bancoDeTeste,
  criarContaDeTeste,
} from '../../../shared/db/testes/isolamento'
import { rotinaDeManutencao } from '.'
import { removerInstanciasParadas } from './instancias-paradas'
import { criarOrcamento } from './orcamento'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

const AGORA = Date.UTC(2026, 11, 10, 15)
const semLimite = () => criarOrcamento({ tempoMs: 60_000, lotes: 10_000 })

class ProvedorSimulado {
  removidas: string[] = []
  consultadas: string[] = []
  estados = new Map<string, EstadoNoProvedor>()
  falhar = false
  async removerConexao(instancia: string) {
    if (this.falhar) throw new Error('WhatsMiau fora')
    this.removidas.push(instancia)
  }
  async estadoDaConexao(instancia: string): Promise<SituacaoDaConexao> {
    this.consultadas.push(instancia)
    if (this.falhar) throw new Error('WhatsMiau fora')
    return { estado: this.estados.get(instancia) ?? 'desconectada', numero: '5511999990000' }
  }
}

let sequencia = 0

async function assinante(
  d1: D1Database,
  opcoes: {
    canceladaHa?: number
    estado?: 'ativa' | 'em_tentativa' | 'vencida_leitura'
    meio?: 'cartao' | 'isenta'
  } = {},
): Promise<IdConta> {
  const contaId = await criarContaDeTeste(d1, 'parada')
  await daConta(d1, contaId).inserir(assinaturas, {
    id: crypto.randomUUID(),
    estado: opcoes.estado ?? 'ativa',
    meio: opcoes.meio ?? 'cartao',
    precoCentavos: 14_700,
    iniciadaEm: AGORA - 20 * DIA_MS,
    periodoAte: AGORA + 10 * DIA_MS,
    canceladaEm: opcoes.canceladaHa === undefined ? null : AGORA - opcoes.canceladaHa,
    criadoEm: AGORA - 20 * DIA_MS,
    atualizadoEm: AGORA - 20 * DIA_MS,
  })
  return contaId
}

/** Conexão viva com o último sinal (criação, mudança) há `mexidaHa`. */
async function conexao(
  d1: D1Database,
  contaId: IdConta,
  estado: EstadoDaConexao,
  mexidaHa: number,
): Promise<string> {
  sequencia += 1
  const instancia = `pj-closer-parada-${sequencia}`
  const quando = AGORA - mexidaHa
  await daConta(d1, contaId).inserir(conexoes, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: crypto.randomUUID(),
    instancia,
    estado,
    conectadaEm: estado === 'conectada' ? quando : null,
    desconectadaEm: estado === 'desconectada' ? quando : null,
    criadoEm: quando,
    atualizadoEm: quando,
  })
  return instancia
}

async function campanha(d1: D1Database, contaId: IdConta, criadaHa = 20 * DIA_MS) {
  const id = crypto.randomUUID()
  await daConta(d1, contaId).inserir(campanhas, {
    vendedorId: vendedorPrincipalDa(contaId),
    id,
    nome: 'Campanha',
    estilo: 'direto',
    criadoEm: AGORA - criadaHa,
    atualizadoEm: AGORA - criadaHa,
  })
  return id
}

async function envio(
  d1: D1Database,
  contaId: IdConta,
  dados: { estado: 'pendente' | 'enviado'; enviadoHa?: number; vezEm?: number },
) {
  const campanhaId = await campanha(d1, contaId)
  const leadId = crypto.randomUUID()
  sequencia += 1
  await daConta(d1, contaId).inserir(leads, {
    id: leadId,
    lugarId: `lugar-${leadId}`,
    nome: 'Empresa',
    telefone: `55119${String(80_000_000 + sequencia)}`,
    criadoEm: AGORA - 20 * DIA_MS,
  })
  await daConta(d1, contaId).inserir(filaDeEnvio, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: crypto.randomUUID(),
    campanhaId,
    leadId,
    estado: dados.estado,
    enviadoEm: dados.enviadoHa === undefined ? null : AGORA - dados.enviadoHa,
    naoAntesDe: dados.vezEm ?? null,
    criadoEm: AGORA - 20 * DIA_MS,
  })
}

async function mensagemRecebida(d1: D1Database, contaId: IdConta, ha: number) {
  const conversaId = crypto.randomUUID()
  await daConta(d1, contaId).inserir(conversas, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: conversaId,
    criadoEm: AGORA - 20 * DIA_MS,
    atualizadoEm: AGORA - ha,
  })
  await daConta(d1, contaId).inserir(mensagens, {
    id: crypto.randomUUID(),
    conversaId,
    autor: 'lead',
    estado: 'recebida',
    texto: 'Oi',
    criadoEm: AGORA - ha,
  })
}

async function viva(d1: D1Database, contaId: IdConta) {
  return repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva()
}

describe('instâncias paradas', () => {
  const d1 = bancoDeTeste()
  let provedor: ProvedorSimulado
  const rodar = () => removerInstanciasParadas(d1, AGORA, semLimite(), () => provedor)

  beforeEach(async () => {
    await apagarContasDeTeste(d1)
    provedor = new ProvedorSimulado()
  })

  describe('quem cancelou', () => {
    it('cancelou há 3 dias e não usa há 3 dias: a instância sai do provedor', async () => {
      const contaId = await assinante(d1, { canceladaHa: 4 * DIA_MS })
      const instancia = await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      await envio(d1, contaId, { estado: 'enviado', enviadoHa: 4 * DIA_MS })

      const r = await rodar()

      expect(r).toMatchObject({ deQuemCancelou: 1, foraDoAr: 0, falhas: 0 })
      expect(provedor.removidas).toEqual([instancia])
      expect(await viva(d1, contaId)).toBeNull()
    })

    it('em nova tentativa também conta como período pago', async () => {
      const contaId = await assinante(d1, { canceladaHa: 4 * DIA_MS, estado: 'em_tentativa' })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      expect((await rodar()).deQuemCancelou).toBe(1)
    })

    it('cancelou há menos de 3 dias: fica', async () => {
      const contaId = await assinante(d1, { canceladaHa: 2 * DIA_MS })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      expect((await rodar()).deQuemCancelou).toBe(0)
      expect(await viva(d1, contaId)).not.toBeNull()
    })

    it('envio feito nos últimos 3 dias: fica', async () => {
      const contaId = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      await envio(d1, contaId, { estado: 'enviado', enviadoHa: 2 * DIA_MS })
      expect((await rodar()).deQuemCancelou).toBe(0)
      expect(provedor.removidas).toEqual([])
    })

    it('mensagem numa conversa nos últimos 3 dias: fica', async () => {
      const contaId = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      await mensagemRecebida(d1, contaId, DIA_MS)
      expect((await rodar()).deQuemCancelou).toBe(0)
    })

    it('campanha criada nos últimos 3 dias: fica', async () => {
      const contaId = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      await campanha(d1, contaId, DIA_MS)
      expect((await rodar()).deQuemCancelou).toBe(0)
    })

    it('conectou de novo nos últimos 3 dias: fica', async () => {
      const contaId = await assinante(d1, { canceladaHa: 10 * DIA_MS })
      await conexao(d1, contaId, 'conectada', 2 * HORA_MS)
      expect((await rodar()).deQuemCancelou).toBe(0)
    })

    it('retomada com a vez nos próximos dias, com o número conectado: fica', async () => {
      const contaId = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      await envio(d1, contaId, { estado: 'pendente', vezEm: AGORA + DIA_MS })
      expect((await rodar()).deQuemCancelou).toBe(0)
    })

    it('envio pendente parado (sem vez marcada ou vez longe) não segura a instância', async () => {
      const semVez = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, semVez, 'conectada', 10 * DIA_MS)
      await envio(d1, semVez, { estado: 'pendente' })
      const vezAntiga = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, vezAntiga, 'conectada', 10 * DIA_MS)
      await envio(d1, vezAntiga, { estado: 'pendente', vezEm: AGORA - 5 * DIA_MS })
      const vezLonge = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, vezLonge, 'conectada', 10 * DIA_MS)
      await envio(d1, vezLonge, { estado: 'pendente', vezEm: AGORA + 10 * DIA_MS })
      expect((await rodar()).deQuemCancelou).toBe(3)
    })

    it('queda e volta rápida no provedor não contam como uso', async () => {
      const contaId = await assinante(d1, { canceladaHa: 10 * DIA_MS })
      const instancia = await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      // O WhatsMiau derruba e reabre a sessão: os avisos regravam a conexão, sem o usuário.
      const conexoesDaConta = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
      await conexoesDaConta.registrarEstado({ estado: 'desconectada' }, AGORA - 2 * HORA_MS)
      await conexoesDaConta.registrarEstado(
        { estado: 'conectada', horario: AGORA - HORA_MS },
        AGORA - HORA_MS,
      )
      expect((await rodar()).deQuemCancelou).toBe(1)
      expect(provedor.removidas).toEqual([instancia])
    })

    it('a conta aberta no app nos últimos 3 dias segura a instância', async () => {
      const contaId = await assinante(d1, { canceladaHa: 10 * DIA_MS })
      await conexao(d1, contaId, 'desconectada', 10 * DIA_MS)
      await daConta(d1, contaId).atualizar(
        contas,
        { ultimoAcessoEm: AGORA - DIA_MS },
        eq(contas.contaId, contaId),
      )
      expect((await rodar()).deQuemCancelou).toBe(0)
    })

    it('envio pendente com o número fora do ar não segura a instância', async () => {
      const contaId = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, contaId, 'desconectada', 4 * DIA_MS)
      await envio(d1, contaId, { estado: 'pendente' })
      expect((await rodar()).deQuemCancelou).toBe(1)
    })

    it('campanha com estado ativa sozinha não segura a instância', async () => {
      const contaId = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      await campanha(d1, contaId)
      expect((await rodar()).deQuemCancelou).toBe(1)
    })

    it('o uso de outra conta não segura a instância de quem cancelou', async () => {
      const parada = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      const instancia = await conexao(d1, parada, 'conectada', 10 * DIA_MS)
      const outra = await assinante(d1)
      await conexao(d1, outra, 'conectada', 10 * DIA_MS)
      await envio(d1, outra, { estado: 'enviado', enviadoHa: HORA_MS })
      await envio(d1, outra, { estado: 'pendente' })
      await mensagemRecebida(d1, outra, HORA_MS)
      await campanha(d1, outra, HORA_MS)
      expect((await rodar()).deQuemCancelou).toBe(1)
      expect(provedor.removidas).toEqual([instancia])
    })

    it('não cancelou, isenta, fundador ou trial em vigor: fica', async () => {
      const pagante = await assinante(d1)
      await conexao(d1, pagante, 'conectada', 10 * DIA_MS)
      const isenta = await assinante(d1, { canceladaHa: 5 * DIA_MS, meio: 'isenta' })
      await conexao(d1, isenta, 'conectada', 10 * DIA_MS)
      const fundador = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, fundador, 'conectada', 10 * DIA_MS)
      await daConta(d1, fundador).atualizar(
        contas,
        { papel: 'fundador' },
        eq(contas.contaId, fundador),
      )
      const emTrial = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, emTrial, 'conectada', 10 * DIA_MS)
      await daConta(d1, emTrial).atualizar(
        contas,
        { trialAte: AGORA + DIA_MS },
        eq(contas.contaId, emTrial),
      )

      expect((await rodar()).deQuemCancelou).toBe(0)
      expect(provedor.removidas).toEqual([])
    })

    it('depois do período pago vale a regra do vencimento, não esta', async () => {
      const contaId = await assinante(d1, { canceladaHa: 5 * DIA_MS, estado: 'vencida_leitura' })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      expect((await rodar()).deQuemCancelou).toBe(0)
    })

    it('WhatsMiau fora: a conexão continua viva para a próxima execução', async () => {
      const contaId = await assinante(d1, { canceladaHa: 5 * DIA_MS })
      await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
      provedor.falhar = true
      expect(await rodar()).toMatchObject({ deQuemCancelou: 0, falhas: 1 })
      expect(await viva(d1, contaId)).not.toBeNull()
    })
  })

  describe('fora do ar há 7 dias', () => {
    it('desconectada há 7 dias, de quem paga: sai do provedor', async () => {
      const contaId = await assinante(d1)
      const instancia = await conexao(d1, contaId, 'desconectada', 8 * DIA_MS)
      const r = await rodar()
      expect(r).toMatchObject({ foraDoAr: 1, deQuemCancelou: 0 })
      expect(provedor.consultadas).toEqual([instancia])
      expect(provedor.removidas).toEqual([instancia])
      expect(await viva(d1, contaId)).toBeNull()
    })

    it('esperando o QR code, criada ou banida há 7 dias também sai', async () => {
      for (const estado of ['aguardando_qr', 'criada', 'banida'] as const) {
        const contaId = await assinante(d1)
        await conexao(d1, contaId, estado, 8 * DIA_MS)
      }
      expect((await rodar()).foraDoAr).toBe(3)
    })

    it('fora do ar há menos de 7 dias, ou conectada: fica', async () => {
      const recente = await assinante(d1)
      await conexao(d1, recente, 'desconectada', 6 * DIA_MS)
      const conectada = await assinante(d1)
      await conexao(d1, conectada, 'conectada', 30 * DIA_MS)
      expect((await rodar()).foraDoAr).toBe(0)
      expect(provedor.consultadas).toEqual([])
    })

    it('aberta no provedor: acerta o estado e a instância fica', async () => {
      const contaId = await assinante(d1)
      const instancia = await conexao(d1, contaId, 'desconectada', 8 * DIA_MS)
      provedor.estados.set(instancia, 'conectada')
      const r = await rodar()
      expect(r).toMatchObject({ foraDoAr: 0, abertasNoProvedor: 1 })
      expect(provedor.removidas).toEqual([])
      expect((await viva(d1, contaId))?.estado).toBe('conectada')
    })

    it('conectando no provedor (QR code que ninguém leu) há 7 dias: sai', async () => {
      const contaId = await assinante(d1)
      const instancia = await conexao(d1, contaId, 'aguardando_qr', 8 * DIA_MS)
      provedor.estados.set(instancia, 'conectando')
      expect((await rodar()).foraDoAr).toBe(1)
      expect(provedor.removidas).toEqual([instancia])
      expect(await viva(d1, contaId)).toBeNull()
    })

    it('pedido de conexão em /numero conta como uso e segura a instância', async () => {
      const contaId = await assinante(d1)
      await conexao(d1, contaId, 'aguardando_qr', 8 * DIA_MS)
      await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).marcarPedidoDeConexao(
        AGORA - HORA_MS,
      )
      expect((await rodar()).foraDoAr).toBe(0)
    })

    it('WhatsMiau fora na consulta: conta a falha e não remove', async () => {
      const contaId = await assinante(d1)
      await conexao(d1, contaId, 'desconectada', 8 * DIA_MS)
      provedor.falhar = true
      expect(await rodar()).toMatchObject({ foraDoAr: 0, falhas: 1 })
      expect(await viva(d1, contaId)).not.toBeNull()
    })

    it('sem provedor configurado: não quebra a rotina', async () => {
      const contaId = await assinante(d1)
      await conexao(d1, contaId, 'desconectada', 8 * DIA_MS)
      const r = await removerInstanciasParadas(d1, AGORA, semLimite(), () => {
        throw new Error('WHATSMIAU_API_KEY não configurada.')
      })
      expect(r).toMatchObject({ foraDoAr: 0, falhas: 1 })
    })

    it('sem nada parado, o provedor nem nasce', async () => {
      const contaId = await assinante(d1)
      await conexao(d1, contaId, 'conectada', DIA_MS)
      const r = await removerInstanciasParadas(d1, AGORA, semLimite(), () => {
        throw new Error('não devia criar o provedor')
      })
      expect(r).toMatchObject({ foraDoAr: 0, deQuemCancelou: 0, falhas: 0 })
    })
  })

  it('na rotina, roda antes das tarefas que gastam o orçamento inteiro', async () => {
    // Em produção o expurgo dos leads gastava os 20 s de toda execução e esta tarefa nunca rodava.
    const contaId = await assinante(d1, { canceladaHa: 10 * DIA_MS })
    const instancia = await conexao(d1, contaId, 'conectada', 10 * DIA_MS)
    const resumo = await rotinaDeManutencao(
      d1,
      AGORA,
      criarOrcamento({ tempoMs: 60_000, lotes: 2 }),
      undefined,
      () => provedor,
    )
    expect(resumo.instanciasParadas).toMatchObject({ deQuemCancelou: 1 })
    expect(provedor.removidas).toEqual([instancia])
  })
})
