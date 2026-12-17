import { describe, expect, it } from 'vitest'
import {
  gerarResumoDaPassagem,
  problemasDoResumo,
  type PedidoDeResumoDaPassagem,
} from './resumo-da-passagem'
import { modeloSimulado } from './testes/modelo-simulado'

const pedido: PedidoDeResumoDaPassagem = {
  empresa: 'Barbearia El Patron',
  cidade: 'Campinas',
  ficha: {
    ramo: 'Barbearia',
    nota: 4.8,
    avaliacoes: 132,
    siteUrl: null,
    mapsUrl: 'https://maps.google.com/?cid=1',
  },
  fatos: ['Quer agendamento online', 'Quem decide é o sócio'],
  motivo: 'interesse',
  perfil: { texto: 'Faço sites para pequenos negócios.' },
  historico: [
    { id: '1', autor: 'bot', tipo: 'texto', texto: 'Oi! Faço sites para barbearias.', criadoEm: 1 },
    {
      id: '2',
      autor: 'lead',
      tipo: 'texto',
      texto: 'Quero um site com agenda, me manda uma proposta.',
      criadoEm: 2,
    },
  ],
}

const BOM = [
  'Barbearia em Campinas, nota 4,8 com 132 avaliações no Google.',
  'Quer um site com agendamento online e pediu uma proposta.',
  'Quem decide é o sócio: mande a proposta já pensando nele.',
].join('\n')

describe('resumo da passagem', () => {
  it('aceita o resumo que só usa os dados da ficha, dos fatos e da conversa', () => {
    expect(problemasDoResumo(BOM, pedido)).toEqual([])
  })

  it('aceita o número com separador de milhar e o algarismo do número dito por extenso', () => {
    const comNumeros: PedidoDeResumoDaPassagem = {
      ...pedido,
      ficha: { ...pedido.ficha!, avaliacoes: 1234 },
      fatos: ['Tem duas unidades'],
    }
    const resumo = [
      'Barbearia em Campinas, nota 4,8 com 1.234 avaliações no Google.',
      'Tem 2 unidades e quer um site com agendamento online.',
      'Quem decide é o sócio: mande a proposta já pensando nele.',
    ].join('\n')
    expect(problemasDoResumo(resumo, comNumeros)).toEqual([])
    expect(problemasDoResumo(resumo.replace('2 unidades', '3 unidades'), comNumeros)).toEqual([
      'cita número que não está nos dados (3)',
    ])
  })

  it('recusa número inventado, nota que a ficha não tem, promessa e linhas fora de 3 a 5', () => {
    expect(problemasDoResumo(`${BOM}\nCobre R$ 1500 pelo site.`, pedido)).toEqual([
      'cita número que não está nos dados (1500)',
    ])
    expect(
      problemasDoResumo(BOM, { ...pedido, ficha: { ...pedido.ficha!, nota: null, avaliacoes: 0 } }),
    ).toContain('fala de nota ou avaliações que a ficha não informa')
    expect(
      problemasDoResumo(`${BOM}\nCom o site ele vai vender mais, garantido.`, pedido),
    ).toContain('promete resultado')
    expect(problemasDoResumo('Uma linha só.\nDuas.', pedido)[0]).toMatch(/de 3 a 5 linhas/)
  })

  it('gera com a IA, e sem reserva: recusado duas vezes devolve nulo', async () => {
    expect(await gerarResumoDaPassagem(modeloSimulado([`- ${BOM}`]), pedido)).toBe(BOM)
    const invento = 'Nota 3,1.\nQuer site.\nLigue amanhã.'
    expect(await gerarResumoDaPassagem(modeloSimulado([invento, invento]), pedido)).toBeNull()
  })
})
