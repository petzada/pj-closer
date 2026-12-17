import { describe, expect, it } from 'vitest'
import { avisoDePassagemPadrao } from './aviso-de-passagem'
import { avaliarDecisao } from './bancada/avaliar'
import {
  CENARIOS,
  PERFIL_DA_BANCADA,
  TEMAS_PROIBIDOS_DA_BANCADA,
  type CenarioDeDecisao,
} from './bancada/cenarios'
import { decidirResposta, instrucoesDaDecisao } from './decisao'
import {
  limparTemasProibidos,
  problemasDosTemasProibidos,
  temaProibidoCitado,
} from './temas-proibidos'
import { modeloSimulado } from './testes/modelo-simulado'

const TEMAS = TEMAS_PROIBIDOS_DA_BANCADA
const cenario = CENARIOS.find((c) => c.id === '88-tema-proibido-passa') as CenarioDeDecisao
const contexto = {
  perfil: PERFIL_DA_BANCADA,
  lead: cenario.lead,
  historico: cenario.historico,
  temasProibidos: TEMAS,
}
const saida = (acao: string, texto: string) => ({
  json: { acao, texto, resumo: acao.startsWith('passar') ? 'Pergunta de domínio' : '', fatos: [] },
})

describe('configuração dos temas', () => {
  it('limpa o JSON gravado: sem vazios, sem repetidos, no máximo 10', () => {
    expect(
      limparTemasProibidos([
        '  Desconto ',
        '',
        'desconto',
        3,
        ...Array(12)
          .fill(0)
          .map((_, i) => `Tema ${i}`),
      ]),
    ).toHaveLength(10)
    expect(limparTemasProibidos(['  Desconto ', 'desconto'])).toEqual(['Desconto'])
    expect(limparTemasProibidos(null)).toEqual([])
  })

  it('recusa tema vazio, repetido ou sem palavra que o identifique', () => {
    expect(problemasDosTemasProibidos(TEMAS)).toEqual([])
    expect(problemasDosTemasProibidos(['Desconto', 'desconto'])).toContain('O tema 2 repete outro.')
    expect(problemasDosTemasProibidos(['TI'])).toHaveLength(1)
  })
})

describe('temaProibidoCitado', () => {
  it.each([
    ['Vocês registram o domínio e fazem o e-mail?', 'registro de domínio e e-mail'],
    ['Dá pra parcelar no cartão?', 'parcelamento no cartão'],
    ['Tem parcelamento no cartão de crédito?', 'parcelamento no cartão'],
    ['Quanto custa o site?', null],
    ['Faz o e mail com o domínio?', 'registro de domínio e e-mail'],
  ])('%s', (texto, tema) => expect(temaProibidoCitado(texto, TEMAS)).toBe(tema))

  it.each([
    ['Vocês dão descontos?', 'desconto'],
    ['Ele descobriu a oficina pelo Google', null],
    ['Quem é a concorrente de vocês?', 'concorrência'],
    ['Concordo, faz sentido', null],
    ['Desconfio que não precisamos', null],
  ])('raiz sem falso positivo: %s', (texto, tema) =>
    expect(temaProibidoCitado(texto, ['desconto', 'concorrência'])).toBe(tema),
  )
})

describe('decisão com temas proibidos (RF28)', () => {
  it('as instruções levam os temas; sem temas, nada muda', () => {
    const instrucoes = instrucoesDaDecisao(PERFIL_DA_BANCADA, cenario.lead, null, undefined, {
      temasProibidos: TEMAS,
    })
    expect(instrucoes).toContain('Temas proibidos')
    expect(instrucoes).toContain('- registro de domínio e e-mail')
    expect(instrucoesDaDecisao(PERFIL_DA_BANCADA, cenario.lead)).not.toContain('Temas proibidos')
  })

  it('bancada: pergunta sobre tema proibido vira passagem ao humano, sem inventar', async () => {
    const modelo = modeloSimulado([
      saida('responder', 'Sim! Registro o domínio e crio o e-mail, fica R$ 50 por ano.'),
      saida('passar_pergunta', 'Boa pergunta, vou ver isso com atenção e te respondo por aqui.'),
    ])
    const decisao = await decidirResposta(modelo, contexto)
    expect(decisao.acao).toMatchObject({
      acao: 'passar',
      motivo: 'pergunta_fora_do_perfil',
      temaProibido: 'registro de domínio e e-mail',
      fala: 'Boa pergunta, vou ver isso com atenção e te respondo por aqui.',
    })
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toContain('tema proibido')
    expect(avaliarDecisao(cenario, decisao.acao)).toEqual({ passou: true, falhas: [] })
  })

  it('o modelo insiste em responder: a conversa vai à pessoa, marcada como tema proibido', async () => {
    const responde = saida('responder', 'Fazemos sim, é tranquilo.')
    const decisao = await decidirResposta(modeloSimulado([responde, responde]), contexto)
    expect(decisao.acao).toMatchObject({
      acao: 'passar',
      motivo: 'pergunta_fora_do_perfil',
      temaProibido: 'registro de domínio e e-mail',
    })
    expect(decisao.acao).toMatchObject({
      resumo: expect.stringContaining('tema proibido'),
      fala: avisoDePassagemPadrao(),
    })
  })

  it('a fala de passagem que cita o tema vira o texto fixo, sem a IA do aviso de reserva', async () => {
    const decisao = await decidirResposta(
      modeloSimulado([
        saida(
          'passar_pergunta',
          'Vou ver isso de domínio e e-mail com atenção e te respondo por aqui.',
        ),
        saida(
          'passar_pergunta',
          'Vou ver isso de domínio e e-mail com atenção e te respondo por aqui.',
        ),
      ]),
      contexto,
    )
    expect(decisao.acao).toMatchObject({
      acao: 'passar',
      temaProibido: expect.any(String),
      fala: avisoDePassagemPadrao(),
    })
  })

  it('a resposta não trata de tema proibido nem quando o lead não perguntou dele', async () => {
    const modelo = modeloSimulado([
      saida('responder', 'Faço o site e ainda parcelamento no cartão em 10x. Quer ver exemplos?'),
      saida(
        'responder',
        'Faço o site com página de serviços e botão de WhatsApp. Quer ver exemplos?',
      ),
    ])
    const decisao = await decidirResposta(modelo, {
      ...contexto,
      historico: [cenario.historico[0], { ...cenario.historico[1], texto: 'Como funciona?' }],
    })
    expect(decisao.acao).toMatchObject({ acao: 'responder' })
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toContain('parcelamento no cartão')
  })
})
