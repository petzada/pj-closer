import { describe, expect, it } from 'vitest'
import type { ProximoEnvio } from '../contratos/campanha'
import { DIA_MS, MINUTO_MS } from '../contratos/tempo'
import { INTERVALO_MAXIMO_MS, INTERVALO_MINIMO_MS } from './agenda'
import { CARENCIA_DA_CONEXAO_NOVA_MS } from './inicio'
import { JANELA_PADRAO } from './janela'
import {
  proximoEnvioDaCampanha,
  CARENCIA_DA_QUEDA_MS,
  proximoEnvioDoVendedor,
  type EstadoParaOProximoEnvio,
} from './proximo-envio'
import { br } from './testes/apoio'

// 2026-11-10 é terça-feira; 14 é sábado. Janela padrão: segunda a sexta, 9h às 18h.
const AGORA = br('2026-11-10T14:00')

function estado(extra: Partial<EstadoParaOProximoEnvio> = {}): EstadoParaOProximoEnvio {
  return {
    agora: AGORA,
    vendedorId: 'vendedor-1',
    conexao: { estado: 'conectada', conectadaEm: AGORA - 30 * DIA_MS },
    // Número antigo: fora da carência e do período inicial.
    inicio: { inicioDaSessao: AGORA - 30 * DIA_MS, primeiraAbordagemEm: AGORA - 29 * DIA_MS },
    pausa: null,
    janela: JANELA_PADRAO,
    saude: null,
    contagem: { iniciadasNoDia: 5, diaDaContagem: '2026-11-10' },
    ultimoEnvioEm: AGORA - 5 * MINUTO_MS,
    recentes: [],
    pendenteEm: 0,
    agendadoEm: null,
    ...extra,
  }
}

describe('proximoEnvioDoVendedor', () => {
  it('sem espera: sai depois do intervalo desde a última mensagem, nunca no passado', () => {
    const ultimo = AGORA - 5 * MINUTO_MS
    const { estimadoEm, motivo } = proximoEnvioDoVendedor(estado({ agendadoEm: AGORA - DIA_MS }))
    expect(motivo).toBeNull()
    expect(estimadoEm).toBeGreaterThanOrEqual(ultimo + INTERVALO_MINIMO_MS)
    expect(estimadoEm).toBeLessThanOrEqual(ultimo + INTERVALO_MAXIMO_MS)
    // Intervalo já vencido e nada agendado: agora mesmo, não antes.
    const vencido = proximoEnvioDoVendedor(estado({ ultimoEnvioEm: AGORA - 2 * 60 * MINUTO_MS }))
    expect(vencido).toEqual({ estimadoEm: AGORA, motivo: null })
  })

  it('o próximo ciclo gravado pelo motor e o item pendente seguram a estimativa', () => {
    const daqui = AGORA + 40 * MINUTO_MS
    expect(proximoEnvioDoVendedor(estado({ agendadoEm: daqui })).estimadoEm).toBe(daqui)
    expect(proximoEnvioDoVendedor(estado({ pendenteEm: daqui })).estimadoEm).toBe(daqui)
  })

  it('sem número: nunca conectou', () => {
    const esperado: ProximoEnvio = { estimadoEm: null, motivo: 'sem_numero' }
    expect(proximoEnvioDoVendedor(estado({ conexao: null, inicio: null }))).toEqual(esperado)
    expect(
      proximoEnvioDoVendedor(estado({ conexao: { estado: 'aguardando_qr', conectadaEm: null } })),
    ).toEqual(esperado)
  })

  it('desconectado: o número caiu, mesmo com pausa do usuário', () => {
    expect(
      proximoEnvioDoVendedor(
        estado({
          conexao: { estado: 'desconectada', conectadaEm: AGORA - DIA_MS },
          pausa: 'usuario',
        }),
      ),
    ).toEqual({ estimadoEm: null, motivo: 'desconectado' })
  })

  it('queda de segundos (carência do motor): a estimativa segue normal', () => {
    const conectado = proximoEnvioDoVendedor(estado())
    const queda = (desconectadaEm: number) =>
      proximoEnvioDoVendedor(
        estado({
          conexao: { estado: 'desconectada', conectadaEm: AGORA - DIA_MS, desconectadaEm },
        }),
      )
    expect(queda(AGORA - 30_000)).toEqual(conectado)
    // Limite: passada a carência, o motor pausa, e a tela diz desconectado.
    expect(queda(AGORA - CARENCIA_DA_QUEDA_MS)).toEqual({
      estimadoEm: null,
      motivo: 'desconectado',
    })
  })

  it('envios pausados: diz o motivo da pausa, sem hora', () => {
    expect(proximoEnvioDoVendedor(estado({ pausa: 'recusas' }))).toEqual({
      estimadoEm: null,
      motivo: 'envios_pausados',
      motivoDaPausa: 'recusas',
    })
  })

  it('aquecimento: número recém-conectado espera a carência', () => {
    const inicioDaSessao = AGORA - 10 * MINUTO_MS
    const r = proximoEnvioDoVendedor(
      estado({
        conexao: { estado: 'conectada', conectadaEm: inicioDaSessao },
        inicio: { inicioDaSessao, primeiraAbordagemEm: null },
        contagem: { iniciadasNoDia: 0, diaDaContagem: null },
        ultimoEnvioEm: null,
      }),
    )
    expect(r.motivo).toBe('aquecimento')
    expect(r.estimadoEm).toBeGreaterThanOrEqual(inicioDaSessao + CARENCIA_DA_CONEXAO_NOVA_MS)
  })

  it('limite do dia: atingido exatamente vai para o próximo dia de envio; um a menos, não', () => {
    const saude = { limitePorSaude: 30, limiteReduzido: 5 }
    const cheio = proximoEnvioDoVendedor(
      estado({ saude, contagem: { iniciadasNoDia: 5, diaDaContagem: '2026-11-10' } }),
    )
    expect(cheio.motivo).toBe('limite_do_dia')
    expect(cheio.estimadoEm).toBeGreaterThanOrEqual(br('2026-11-11T09:00'))
    expect(cheio.estimadoEm).toBeLessThan(br('2026-11-11T10:00'))
    const quase = proximoEnvioDoVendedor(
      estado({ saude, contagem: { iniciadasNoDia: 4, diaDaContagem: '2026-11-10' } }),
    )
    expect(quase.motivo).toBeNull()
  })

  it('fora do horário: depois do fim, no último minuto da janela e em dia sem envio', () => {
    for (const agora of [br('2026-11-10T20:00'), br('2026-11-10T17:59:30')]) {
      const r = proximoEnvioDoVendedor(estado({ agora }))
      expect(r.motivo).toBe('fora_do_horario')
      expect(r.estimadoEm).toBeGreaterThanOrEqual(br('2026-11-11T09:00'))
    }
    // Um minuto antes da margem a janela ainda está aberta.
    expect(proximoEnvioDoVendedor(estado({ agora: br('2026-11-10T17:58:59') })).motivo).toBeNull()
    // Sábado: a agenda do dia é vazia, então não é limite do dia, é janela (volta na segunda).
    const sabado = proximoEnvioDoVendedor(
      estado({ agora: br('2026-11-14T10:00'), ultimoEnvioEm: null }),
    )
    expect(sabado.motivo).toBe('fora_do_horario')
    expect(sabado.estimadoEm).toBeGreaterThanOrEqual(br('2026-11-16T09:00'))
  })
})

describe('proximoEnvioDaCampanha', () => {
  const doVendedor: ProximoEnvio = { estimadoEm: AGORA, motivo: null }
  const semHora = (motivo: ProximoEnvio['motivo']): ProximoEnvio => ({ estimadoEm: null, motivo })

  it('pausada, sem fila e fora de foco têm o motivo dela; em foco herda o do vendedor', () => {
    const c = { estado: 'ativa' as const, emFoco: true, naFila: 3 }
    expect(proximoEnvioDaCampanha({ ...c, estado: 'pausada', naFila: 0 }, doVendedor)).toEqual(
      semHora('campanha_pausada'),
    )
    expect(proximoEnvioDaCampanha({ ...c, naFila: 0 }, doVendedor)).toEqual(semHora('sem_fila'))
    expect(proximoEnvioDaCampanha({ ...c, estado: 'concluida' }, doVendedor)).toEqual(
      semHora('sem_fila'),
    )
    expect(proximoEnvioDaCampanha({ ...c, emFoco: false }, doVendedor)).toEqual(
      semHora('fora_de_foco'),
    )
    expect(proximoEnvioDaCampanha(c, doVendedor)).toBe(doVendedor)
  })
})
