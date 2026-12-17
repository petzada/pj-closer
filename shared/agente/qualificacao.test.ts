import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import type { PerguntaDeQualificacao } from '../contratos/agentes'
import {
  decidirResposta,
  instrucoesDaDecisao,
  MOTIVO_DA_PASSAGEM_FORA_DO_CRITERIO,
} from './decisao'
import {
  avaliarQualificacao,
  limparPerguntasDeQualificacao,
  ofereceReuniaoOuHorarios,
  pedeParaFalarComPessoa,
  podeReceberHorarios,
  problemasDasPerguntasDeQualificacao,
  respostaApareceNaConversa,
} from './qualificacao'
import { modeloSimulado } from './testes/modelo-simulado'

const PERGUNTAS: PerguntaDeQualificacao[] = [
  { pergunta: 'Quantos funcionários a empresa tem?', corte: 'pelo menos 5 funcionários' },
  { pergunta: 'Quem cuida da contabilidade hoje?', corte: null },
  { pergunta: 'Vocês pensam em trocar nos próximos 3 meses?', corte: 'pensa em trocar' },
]

const PERFIL: PerfilParaOAgente = {
  nomeDeApresentacao: 'Bia, da Contábil Exemplo',
  texto: 'Escritório de contabilidade para empresas de serviço.',
  precoAPartirDeCentavos: null,
  portfolioUrl: null,
}
const LEAD: LeadParaOAgente = {
  nome: 'Oficina Exemplo',
  categoria: 'Oficina mecânica',
  cidade: 'Campinas',
  temSite: false,
}

let seq = 0
function msg(autor: MensagemDoHistorico['autor'], texto: string): MensagemDoHistorico {
  seq += 1
  return { id: `q${seq}`, autor, tipo: 'texto', texto, criadoEm: seq * 1000 }
}

describe('configuração das perguntas', () => {
  it('limpa o JSON gravado: sem texto sai, critério vazio vira null, no máximo 4', () => {
    expect(
      limparPerguntasDeQualificacao([
        { pergunta: '  Quantos   funcionários? ', corte: '  ' },
        { pergunta: '', corte: 'x' },
        'lixo',
        { pergunta: 'A', corte: 'b' },
        { pergunta: 'C', corte: null },
        { pergunta: 'D', corte: null },
        { pergunta: 'E', corte: null },
      ]),
    ).toEqual([
      { pergunta: 'Quantos funcionários?', corte: null },
      { pergunta: 'A', corte: 'b' },
      { pergunta: 'C', corte: null },
      { pergunta: 'D', corte: null },
    ])
    expect(limparPerguntasDeQualificacao(null)).toEqual([])
  })

  it('exige de 3 a 4 perguntas, sem repetição e com ao menos um critério', () => {
    expect(problemasDasPerguntasDeQualificacao(PERGUNTAS)).toEqual([])
    expect(problemasDasPerguntasDeQualificacao(PERGUNTAS.slice(0, 2))).toHaveLength(1)
    expect(
      problemasDasPerguntasDeQualificacao([...PERGUNTAS, PERGUNTAS[0], PERGUNTAS[1]]),
    ).toContain('Cadastre de 3 a 4 perguntas de qualificação.')
    expect(
      problemasDasPerguntasDeQualificacao([PERGUNTAS[0], PERGUNTAS[1], PERGUNTAS[0]]),
    ).toContain('A pergunta 3 repete outra.')
    expect(
      problemasDasPerguntasDeQualificacao(PERGUNTAS.map((p) => ({ ...p, corte: null }))),
    ).toContain('Informe o critério de corte de ao menos uma pergunta.')
  })
})

describe('avaliarQualificacao', () => {
  it('todas respondidas e dentro do critério: qualificado e pode receber horários', () => {
    const estado = avaliarQualificacao(PERGUNTAS, [
      { resposta: '12', veredito: 'passou' },
      { resposta: 'um contador autônomo', veredito: 'pendente' },
      { resposta: 'sim, este mês', veredito: 'passou' },
    ])
    expect(estado.situacao).toBe('qualificado')
    expect(estado.respostas[1].veredito).toBe('passou')
    expect(podeReceberHorarios(estado)).toBe(true)
  })

  it('uma resposta fora do critério basta, mesmo com outras pendentes', () => {
    const estado = avaliarQualificacao(PERGUNTAS, [{ resposta: 'só eu', veredito: 'nao_passou' }])
    expect(estado).toMatchObject({ situacao: 'fora_do_criterio', cortadaNa: 0, proximaPergunta: 1 })
    expect(podeReceberHorarios(estado)).toBe(false)
  })

  it('veredito sem resposta não conta; pergunta sem critério nunca corta', () => {
    const estado = avaliarQualificacao(PERGUNTAS, [
      { resposta: null, veredito: 'passou' },
      { resposta: 'ninguém', veredito: 'nao_passou' },
    ])
    expect(estado).toMatchObject({ situacao: 'em_andamento', proximaPergunta: 0, cortadaNa: null })
    expect(podeReceberHorarios(estado)).toBe(false)
  })

  it('sem perguntas configuradas: segue o comportamento herdado', () => {
    expect(podeReceberHorarios(avaliarQualificacao([]))).toBe(true)
  })
})

describe('ofereceReuniaoOuHorarios', () => {
  it.each([
    'Posso marcar uma reunião rápida com você?',
    'Tenho horário livre amanhã às 14h, pode ser?',
    'Qual horário fica melhor pra você?',
    'Qual o melhor dia pra conversarmos?',
    'Que tal quinta, 10:30?',
    'Posso te ligar amanhã?',
    'Te ligo às 15 horas, pode ser?',
    'Consigo 10 horas amanhã, fica bom?',
    'Qual dia é bom pra você?',
    'Pode ser segunda ou terça?',
    'Vamos agendar com o Carlos?',
    'Topa um papo rápido?',
    'Podemos conversar amanhã?',
  ])('oferece: %s', (texto) => expect(ofereceReuniaoOuHorarios(texto)).toBe(true))

  it.each([
    'Quantos funcionários a empresa tem hoje?',
    'Como é o dia a dia da contabilidade de vocês?',
    'Vocês atendem 24h?',
    'Vocês atendem 24 horas?',
    'Qual o horário de funcionamento de vocês?',
    'Vocês abrem das 8:00 às 18:00?',
    'Quem cuida do agendamento com os clientes hoje?',
  ])('não oferece: %s', (texto) => expect(ofereceReuniaoOuHorarios(texto)).toBe(false))
})

describe('conferência da resposta citada', () => {
  it('resposta que não aparece no que o lead escreveu não qualifica nem corta', () => {
    const lead = ['Somos 12 aqui', 'Um contador autônomo cuida', 'Sim, queremos trocar']
    expect(respostaApareceNaConversa('12 funcionários', lead)).toBe(true)
    expect(respostaApareceNaConversa('Contador autônomo', lead)).toBe(true)
    expect(respostaApareceNaConversa('sim', lead)).toBe(true)
    expect(respostaApareceNaConversa('só eu', lead)).toBe(false)
    const estado = avaliarQualificacao(
      PERGUNTAS,
      [
        { resposta: 'só eu', veredito: 'nao_passou' },
        { resposta: 'contador autônomo', veredito: 'passou' },
      ],
      lead,
    )
    expect(estado).toMatchObject({ situacao: 'em_andamento', cortadaNa: null, proximaPergunta: 0 })
  })
})

describe('pedeParaFalarComPessoa', () => {
  it('pedido direto ou aceite da oferta de resposta pessoal', () => {
    expect(pedeParaFalarComPessoa(['Quero falar com alguém, por favor'])).toBe(true)
    expect(pedeParaFalarComPessoa(['prefiro pessoalmente'])).toBe(true)
    expect(
      pedeParaFalarComPessoa(['Sim, pode ser'], 'Se preferir, te respondo pessoalmente.'),
    ).toBe(true)
    expect(pedeParaFalarComPessoa(['Sim, pode ser'], 'Quantos funcionários vocês têm?')).toBe(false)
    expect(pedeParaFalarComPessoa(['Pode marcar a reunião'])).toBe(false)
  })
})

describe('decisão com qualificação (RF27)', () => {
  const abertura = msg('bot', 'Oi! Aqui é a Bia. Posso te contar como ajudo oficinas?')
  const pedeReuniao = msg('lead', 'Somos só eu na oficina. Mas pode marcar uma reunião sim')
  const historico = [abertura, pedeReuniao]
  const contexto = { perfil: PERFIL, lead: LEAD, historico, perguntasDeQualificacao: PERGUNTAS }
  const fora = [{ resposta: 'só eu', veredito: 'nao_passou' }]
  const saida = (acao: string, texto: string, qualificacao: unknown[]) => ({
    json: {
      acao,
      texto,
      resumo: acao.startsWith('passar') ? 'Quer reunião' : '',
      fatos: [],
      qualificacao,
    },
  })

  it('as instruções e o esquema levam as perguntas, o critério e a precedência do bloco', () => {
    const instrucoes = instrucoesDaDecisao(PERFIL, LEAD, null, undefined, {
      perguntasDeQualificacao: PERGUNTAS,
    })
    expect(instrucoes).toContain('1. Quantos funcionários a empresa tem?')
    expect(instrucoes).toContain('(critério de corte: pelo menos 5 funcionários)')
    expect(instrucoes).toContain('Este bloco prevalece sobre as regras acima')
    expect(instrucoes).toContain('"qualificacao"')
    expect(instrucoesDaDecisao(PERFIL, LEAD)).not.toContain('Qualificação (antes')
  })

  it('lead fora do critério não recebe horários: a resposta com horário vira passagem à pessoa', async () => {
    const modelo = modeloSimulado([
      saida('responder', 'Ótimo! Tenho horário amanhã às 14h ou às 16h, qual fica melhor?', fora),
    ])
    const decisao = await decidirResposta(modelo, contexto)
    expect(decisao.acao).toEqual({
      acao: 'passar',
      motivo: MOTIVO_DA_PASSAGEM_FORA_DO_CRITERIO,
      resumo: expect.stringContaining('fora do critério de corte da qualificação, na pergunta 1'),
    })
    expect(decisao.acao).not.toHaveProperty('fala')
    expect(decisao.qualificacao?.situacao).toBe('fora_do_criterio')
    expect(JSON.stringify(modelo.pedidos[0].esquemaJson)).toContain('qualificacao')
  })

  it('lead fora do critério: o interesse vira a mesma passagem, com a fala, sem "Não soube responder" nem recusa', async () => {
    for (const acao of ['passar_interesse', 'passar_pergunta', 'encerrar']) {
      const decisao = await decidirResposta(
        modeloSimulado([
          saida(acao, 'Entendi, vou ver isso com calma e te respondo por aqui.', fora),
        ]),
        contexto,
      )
      expect(decisao.acao).toMatchObject({
        acao: 'passar',
        motivo: MOTIVO_DA_PASSAGEM_FORA_DO_CRITERIO,
      })
      expect(decisao.acao).not.toMatchObject({ motivo: 'pergunta_fora_do_perfil' })
      expect(decisao.acao).not.toMatchObject({ motivo: 'interesse' })
    }
  })

  it('lead fora do critério que recusa por escrito sai como recusa (RF31)', async () => {
    const recusa = msg('lead', 'Não tenho interesse, obrigado')
    const decisao = await decidirResposta(modeloSimulado([saida('encerrar', '', fora)]), {
      ...contexto,
      historico: [abertura, msg('lead', 'Só eu'), msg('bot', 'Entendi!'), recusa],
    })
    expect(decisao.acao).toMatchObject({ acao: 'encerrar_por_recusa' })
  })

  it('qualificação incompleta: o pedido de reunião vira a próxima pergunta', async () => {
    const parcial = [{ resposta: 'só eu', veredito: 'pendente' }]
    const modelo = modeloSimulado([
      saida('passar_interesse', '', parcial),
      saida('responder', 'Combinado! Antes, quem cuida da contabilidade de vocês hoje?', parcial),
    ])
    const decisao = await decidirResposta(modelo, contexto)
    expect(decisao.acao).toEqual({
      acao: 'responder',
      texto: 'Combinado! Antes, quem cuida da contabilidade de vocês hoje?',
    })
    expect(decisao.qualificacao).toMatchObject({ situacao: 'em_andamento', proximaPergunta: 1 })
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toContain('pergunta de qualificação 2')
  })

  it('qualificação incompleta e insistência: vai à pessoa sem "Não soube responder"', async () => {
    const interesse = saida('passar_interesse', '', [])
    const decisao = await decidirResposta(modeloSimulado([interesse, interesse]), contexto)
    expect(decisao.acao).toMatchObject({
      acao: 'passar',
      motivo: MOTIVO_DA_PASSAGEM_FORA_DO_CRITERIO,
    })
  })

  it('"quero falar com alguém" passa à pessoa mesmo sem qualificar', async () => {
    const decisao = await decidirResposta(modeloSimulado([saida('passar_interesse', '', [])]), {
      ...contexto,
      historico: [abertura, msg('lead', 'Quero falar com alguém da empresa')],
    })
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'interesse' })
  })

  it('qualificado: o interesse segue para a pessoa', async () => {
    const decisao = await decidirResposta(
      modeloSimulado([
        saida('passar_interesse', '', [
          { resposta: 'Somos 12', veredito: 'passou' },
          { resposta: 'contador autônomo', veredito: 'passou' },
          { resposta: 'sim', veredito: 'passou' },
        ]),
      ]),
      {
        ...contexto,
        historico: [
          abertura,
          msg('lead', 'Somos 12. Um contador autônomo cuida. Sim, queremos trocar, pode marcar'),
        ],
      },
    )
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'interesse' })
    expect(decisao.qualificacao?.situacao).toBe('qualificado')
  })
})
