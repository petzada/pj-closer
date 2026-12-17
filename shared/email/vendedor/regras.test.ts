import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../../contratos/tempo'
import { idVendedor } from '../../contratos/vendedor'
import {
  emHorarioComercial,
  motivoDoVendedorParado,
  proximoPasso,
  semanaDoResumo,
  vezDoResumo,
  vezDoVendedorParado,
  type SituacaoDoVendedor,
} from './regras'

/** Instante a partir da hora de Brasília (UTC-3). */
const brasilia = (dia: string, hora: number) =>
  Date.parse(`${dia}T00:00:00.000Z`) + (hora + 3) * HORA_MS

const PAGO = brasilia('2026-12-11', 10)

function vendedor(parcial: Partial<SituacaoDoVendedor> = {}): SituacaoDoVendedor {
  return {
    vendedorId: idVendedor('v1'),
    nome: 'Meu vendedor',
    conexao: 'conectada',
    conectadaEm: PAGO,
    pausado: false,
    naFila: 40,
    naFilaPausada: 0,
    ultimoEnvioEm: PAGO + 2 * DIA_MS,
    diasDeEnvio: [1, 2, 3, 4, 5],
    ...parcial,
  }
}

describe('horário dos e-mails do vendedor', () => {
  it('só de segunda a sexta, das 9h às 18h de Brasília', () => {
    expect(emHorarioComercial(brasilia('2026-12-14', 9))).toBe(true) // segunda, 9h
    expect(emHorarioComercial(brasilia('2026-12-14', 8.99))).toBe(false)
    expect(emHorarioComercial(brasilia('2026-12-18', 17.99))).toBe(true) // sexta
    expect(emHorarioComercial(brasilia('2026-12-18', 18))).toBe(false)
    expect(emHorarioComercial(brasilia('2026-12-19', 11))).toBe(false) // sábado
  })
})

describe('vendedor parado', () => {
  const agora = PAGO + 3 * DIA_MS + HORA_MS

  it('desconectado ou bloqueado conta na hora; fila vazia também', () => {
    expect(motivoDoVendedorParado(vendedor({ conexao: null }), PAGO, agora)).toBe('desconectado')
    expect(motivoDoVendedorParado(vendedor({ conexao: 'desconectada' }), PAGO, agora)).toBe(
      'desconectado',
    )
    expect(motivoDoVendedorParado(vendedor({ conexao: 'banida' }), PAGO, agora)).toBe('bloqueado')
    expect(motivoDoVendedorParado(vendedor({ naFila: 0 }), PAGO, agora)).toBe('fila_vazia')
  })

  it('empresas esperando em campanha pausada pelo cliente: não é fila vazia, mas o número conta', () => {
    const pausouAsCampanhas = vendedor({ naFila: 0, naFilaPausada: 12, ultimoEnvioEm: null })
    expect(motivoDoVendedorParado(pausouAsCampanhas, PAGO, agora)).toBeNull()
    expect(
      motivoDoVendedorParado({ ...pausouAsCampanhas, conexao: 'desconectada' }, PAGO, agora),
    ).toBe('desconectado')
  })

  it('pausa e falta de envio só depois de 48 h sem mensagem (do último envio ou da conexão)', () => {
    const enviouHa47h = vendedor({ ultimoEnvioEm: agora - 47 * HORA_MS, pausado: true })
    expect(motivoDoVendedorParado(enviouHa47h, PAGO, agora)).toBeNull()
    const enviouHa48h = vendedor({ ultimoEnvioEm: agora - 48 * HORA_MS, pausado: true })
    expect(motivoDoVendedorParado(enviouHa48h, PAGO, agora)).toBe('pausado')
    // Conectou há pouco e nunca enviou: ainda dentro da carência.
    const conectouOntem = vendedor({ ultimoEnvioEm: null, conectadaEm: agora - DIA_MS })
    expect(motivoDoVendedorParado(conectouOntem, PAGO, agora)).toBeNull()
  })

  it('a falta de envio conta só os dias em que ele envia: o fim de semana não é parada', () => {
    const quinta = brasilia('2026-12-10', 9)
    const enviouSexta = vendedor({ ultimoEnvioEm: brasilia('2026-12-11', 17) })
    const segunda = brasilia('2026-12-14', 9)
    expect(motivoDoVendedorParado(enviouSexta, quinta, segunda)).toBeNull()
    // Sexta (7 h), segunda (24 h) e terça até as 17h: 48 h de dias de envio.
    const terca = brasilia('2026-12-15', 17)
    expect(motivoDoVendedorParado(enviouSexta, quinta, terca - 1)).toBeNull()
    expect(motivoDoVendedorParado(enviouSexta, quinta, terca)).toBe('sem_envio')
    // Quem envia também no sábado parou antes.
    const comSabado = { ...enviouSexta, diasDeEnvio: [1, 2, 3, 4, 5, 6] }
    expect(motivoDoVendedorParado(comSabado, quinta, brasilia('2026-12-14', 17))).toBe('sem_envio')
  })

  it('a vez vai do 4º ao 6º dia do primeiro pagamento (contas antigas nunca entram)', () => {
    expect(vezDoVendedorParado(PAGO, PAGO + 3 * DIA_MS - 1)).toBe(false)
    expect(vezDoVendedorParado(PAGO, PAGO + 3 * DIA_MS)).toBe(true)
    expect(vezDoVendedorParado(PAGO, PAGO + 6 * DIA_MS - 1)).toBe(true)
    expect(vezDoVendedorParado(PAGO, PAGO + 6 * DIA_MS)).toBe(false)
  })
})

describe('resumo semanal', () => {
  it('cobre a semana anterior, de segunda a domingo, em Brasília', () => {
    const semana = semanaDoResumo(brasilia('2026-12-22', 15)) // terça
    expect(semana.segunda).toBe('2026-12-21')
    expect(semana.de).toBe(brasilia('2026-12-14', 0))
    expect(semana.ate).toBe(brasilia('2026-12-21', 0))
    // Segunda logo depois da meia-noite ainda é a mesma semana do envio.
    expect(semanaDoResumo(brasilia('2026-12-21', 0)).segunda).toBe('2026-12-21')
    expect(semanaDoResumo(brasilia('2026-12-20', 23.9)).segunda).toBe('2026-12-14')
  })

  it('a vez é segunda e terça em horário comercial, a partir da primeira segunda marcada', () => {
    expect(vezDoResumo(brasilia('2026-12-21', 10))?.segunda).toBe('2026-12-21')
    expect(vezDoResumo(brasilia('2026-12-22', 17))?.segunda).toBe('2026-12-21')
    expect(vezDoResumo(brasilia('2026-12-23', 10))).toBeNull() // quarta
    expect(vezDoResumo(brasilia('2026-12-21', 7))).toBeNull() // antes das 9h
    // O deploy no meio da semana anterior não manda resumo nenhum.
    expect(vezDoResumo(brasilia('2026-12-15', 10))).toBeNull()
  })

  it('o próximo passo: número e pausa antes das conversas esperando; fila vazia depois', () => {
    const fila = vendedor({ naFila: 0 })
    const caiu = vendedor({ vendedorId: idVendedor('v2'), conexao: 'desconectada' })
    expect(proximoPasso([fila, caiu], 3)).toMatchObject({ tipo: 'desconectado', vendedor: caiu })
    expect(proximoPasso([fila], 3)).toEqual({ tipo: 'esperando_resposta', conversas: 3 })
    expect(proximoPasso([fila], 0)).toMatchObject({ tipo: 'fila_vazia', vendedor: fila })
    expect(proximoPasso([vendedor({ pausado: true })], 2)).toMatchObject({ tipo: 'pausado' })
    expect(proximoPasso([vendedor()], 0)).toEqual({ tipo: 'nada' })
    // Campanhas pausadas pelo cliente, no lugar da fila vazia; o número caído vem antes.
    const pausou = vendedor({ naFila: 0, naFilaPausada: 5 })
    expect(proximoPasso([pausou], 0)).toMatchObject({
      tipo: 'campanhas_pausadas',
      vendedor: pausou,
    })
    expect(proximoPasso([pausou, caiu], 0)).toMatchObject({ tipo: 'desconectado', vendedor: caiu })
  })
})
