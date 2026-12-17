import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import type { PerguntaDeQualificacao } from '../contratos/agentes'
import { decidirResposta, instrucoesDaDecisao } from './decisao'
import {
  avaliarQualificacao,
  limparPerguntasDeQualificacao,
  ofereceReuniaoOuHorarios,
  podeReceberHorarios,
  problemasDasPerguntasDeQualificacao,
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
  ])('oferece: %s', (texto) => expect(ofereceReuniaoOuHorarios(texto)).toBe(true))

  it.each([
    'Quantos funcionários a empresa tem hoje?',
    'Como é o dia a dia da contabilidade de vocês?',
    'Vocês atendem 24h?',
  ])('não oferece: %s', (texto) => expect(ofereceReuniaoOuHorarios(texto)).toBe(false))
})

describe('decisão com qualificação (RF27)', () => {
  const abertura = msg('bot', 'Oi! Aqui é a Bia. Posso te contar como ajudo oficinas?')
  const pedeReuniao = msg('lead', 'Somos só eu na oficina. Mas pode marcar uma reunião sim')
  const historico = [abertura, pedeReuniao]
  const contexto = { perfil: PERFIL, lead: LEAD, historico, perguntasDeQualificacao: PERGUNTAS }
  const fora = [{ resposta: 'só eu', veredito: 'nao_passou' }]

  it('as instruções e o esquema levam as perguntas e o critério', () => {
    const instrucoes = instrucoesDaDecisao(PERFIL, LEAD, null, undefined, {
      perguntasDeQualificacao: PERGUNTAS,
    })
    expect(instrucoes).toContain('1. Quantos funcionários a empresa tem?')
    expect(instrucoes).toContain('(critério de corte: pelo menos 5 funcionários)')
    expect(instrucoes).toContain('"qualificacao"')
    expect(instrucoesDaDecisao(PERFIL, LEAD)).not.toContain('Qualificação (antes')
  })

  it('lead fora do critério não recebe horários: a resposta com horário é recusada e ele é encerrado', async () => {
    const modelo = modeloSimulado([
      {
        json: {
          acao: 'responder',
          texto: 'Ótimo! Tenho horário amanhã às 14h ou às 16h, qual fica melhor?',
          resumo: '',
          fatos: [],
          qualificacao: fora,
        },
      },
      {
        json: {
          acao: 'encerrar',
          texto: 'Entendi, obrigada pelo retorno! Se algo mudar, é só chamar.',
          resumo: '',
          fatos: [],
          qualificacao: fora,
        },
      },
    ])
    const decisao = await decidirResposta(modelo, contexto)
    expect(decisao.acao).toEqual({
      acao: 'encerrar_por_recusa',
      despedida: 'Entendi, obrigada pelo retorno! Se algo mudar, é só chamar.',
    })
    expect(decisao.qualificacao?.situacao).toBe('fora_do_criterio')
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toContain('fora do critério de corte')
    expect(JSON.stringify(modelo.pedidos[0].esquemaJson)).toContain('qualificacao')
  })

  it('lead fora do critério não vira interessado: insistindo, vai à pessoa sem horários', async () => {
    const interesse = {
      json: {
        acao: 'passar_interesse',
        texto: '',
        resumo: 'Quer reunião',
        fatos: [],
        qualificacao: fora,
      },
    }
    const decisao = await decidirResposta(modeloSimulado([interesse, interesse]), contexto)
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'pergunta_fora_do_perfil' })
    expect(decisao.acao).not.toHaveProperty('fala')
  })

  it('qualificação incompleta: o pedido de reunião vira a próxima pergunta', async () => {
    const parcial = [{ resposta: '12', veredito: 'passou' }]
    const modelo = modeloSimulado([
      {
        json: {
          acao: 'passar_interesse',
          texto: '',
          resumo: 'Quer reunião',
          fatos: [],
          qualificacao: parcial,
        },
      },
      {
        json: {
          acao: 'responder',
          texto: 'Combinado! Antes, quem cuida da contabilidade de vocês hoje?',
          resumo: '',
          fatos: [],
          qualificacao: parcial,
        },
      },
    ])
    const decisao = await decidirResposta(modelo, contexto)
    expect(decisao.acao).toEqual({
      acao: 'responder',
      texto: 'Combinado! Antes, quem cuida da contabilidade de vocês hoje?',
    })
    expect(decisao.qualificacao).toMatchObject({ situacao: 'em_andamento', proximaPergunta: 1 })
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toContain('pergunta de qualificação 2')
  })

  it('qualificado: o interesse segue para a pessoa', async () => {
    const decisao = await decidirResposta(
      modeloSimulado([
        {
          json: {
            acao: 'passar_interesse',
            texto: '',
            resumo: 'Quer reunião',
            fatos: [],
            qualificacao: [
              { resposta: '12', veredito: 'passou' },
              { resposta: 'contador autônomo', veredito: 'passou' },
              { resposta: 'sim', veredito: 'passou' },
            ],
          },
        },
      ]),
      contexto,
    )
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'interesse' })
    expect(decisao.qualificacao?.situacao).toBe('qualificado')
  })
})
