import { describe, expect, it } from 'vitest'
import type { PerfilParaOAgente } from '../contratos/agente'
import type { AbordagemPropria } from '../contratos/abordagem'
import { gerarMensagemPropria } from './mensagem-propria'
import {
  limparAbordagemPropria,
  preencherMensagem,
  problemasDaAbordagemPropria,
  problemasDaVersao,
  saudacaoDaHora,
  variaveisDoTexto,
} from './modelo-de-mensagem'
import type { LeadDoAgente } from './receita'
import { modeloSimulado } from './testes/modelo-simulado'

const PERFIL: PerfilParaOAgente = {
  nomeDeApresentacao: 'Ana, da Ana Sites',
  texto: 'Ana cria sites para salões.',
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: null,
}
const LEAD: LeadDoAgente = {
  nome: 'Salão Bela',
  categoria: 'Salão de beleza',
  cidade: 'Campinas',
  temSite: false,
}
const SEM_CIDADE: LeadDoAgente = { ...LEAD, cidade: null }
// 14h em Brasília (17h UTC)
const TARDE = Date.UTC(2026, 10, 30, 17, 0)

const TEXTO =
  '{saudacao}! Aqui é a Ana. Faço sites para {nicho} em {cidade} a partir de R$ 800. Posso mostrar como ficaria o do {empresa}?'

describe('modelo de mensagem', () => {
  it('acha as variáveis sem diferenciar maiúsculas, acentos e espaços', () => {
    expect(variaveisDoTexto('{Saudação}, { empresa } e {CIDADE} e {empresa}')).toEqual([
      'saudacao',
      'empresa',
      'cidade',
    ])
  })

  it('saúda conforme a hora de Brasília', () => {
    expect(saudacaoDaHora(Date.UTC(2026, 10, 30, 12))).toBe('Bom dia') // 9h
    expect(saudacaoDaHora(TARDE)).toBe('Boa tarde')
    expect(saudacaoDaHora(Date.UTC(2026, 10, 30, 22))).toBe('Boa noite') // 19h
  })

  it('preenche as variáveis e devolve null quando falta um valor', () => {
    const valores = {
      saudacao: 'Boa tarde',
      empresa: 'Salão Bela',
      nicho: 'salão de beleza',
      cidade: 'Campinas',
    }
    expect(preencherMensagem(TEXTO, valores)).toBe(
      'Boa tarde! Aqui é a Ana. Faço sites para salão de beleza em Campinas a partir de R$ 800. Posso mostrar como ficaria o do Salão Bela?',
    )
    expect(preencherMensagem(TEXTO, { ...valores, cidade: null })).toBeNull()
  })

  it('aceita preço e texto sem o nome de quem fala, mas recusa link, tamanho e as regras fixas', () => {
    expect(problemasDaVersao(TEXTO)).toEqual([])
    expect(problemasDaVersao('Oi, {empresa}! Quer um site?')).toEqual([])
    expect(problemasDaVersao(`${TEXTO} Veja anasites.exemplo.com.br`)).toEqual([
      expect.stringMatching(/link/),
    ])
    expect(problemasDaVersao('a'.repeat(601))).toEqual([expect.stringMatching(/600/)])
    expect(problemasDaVersao('Oi! Sou o assistente virtual da Ana.')).not.toEqual([])
    expect(problemasDaVersao('Oi! Garanto mais clientes para vocês.')).not.toEqual([])
    expect(problemasDaVersao('Oi! Já sou cliente de vocês.')).not.toEqual([])
    expect(problemasDaVersao('Oi {nome}!')).toEqual([expect.stringMatching(/\{nome\}/)])
    expect(problemasDaVersao('   ')).toEqual(['A mensagem está vazia.'])
  })

  it('confere a abordagem inteira, com o número da versão', () => {
    expect(problemasDaAbordagemPropria({ modo: 'variar', versoes: [] })).toEqual([
      'Escreva a sua mensagem.',
    ])
    expect(
      problemasDaAbordagemPropria({ modo: 'exato', versoes: [TEXTO, 'Veja www.ana.com'] }),
    ).toEqual([expect.stringMatching(/^Versão 2: /)])
    expect(problemasDaAbordagemPropria({ modo: 'exato', versoes: ['a', 'b', 'c', 'd'] })).toEqual([
      expect.stringMatching(/no máximo 3/),
    ])
  })

  it('limpa versões vazias e repetidas', () => {
    expect(limparAbordagemPropria({ modo: 'variar', versoes: [' a ', '', 'a', 'b'] })).toEqual({
      modo: 'variar',
      versoes: ['a', 'b'],
    })
  })
})

describe('gerarMensagemPropria', () => {
  const pedido = (abordagem: AbordagemPropria, lead: LeadDoAgente = LEAD) => ({
    perfil: PERFIL,
    lead,
    abordagem,
    estilo: 'direto',
    agora: TARDE,
    sortear: () => 0,
  })

  it('no modo exato, envia o texto preenchido sem chamar a IA', async () => {
    const modelo = modeloSimulado([])
    const gerada = await gerarMensagemPropria(modelo, pedido({ modo: 'exato', versoes: [TEXTO] }))
    expect(gerada).toMatchObject({
      origem: 'propria_literal',
      texto:
        'Boa tarde! Aqui é a Ana. Faço sites para salão de beleza em Campinas a partir de R$ 800. Posso mostrar como ficaria o do Salão Bela?',
    })
    expect(modelo.pedidos).toHaveLength(0)
  })

  it('acerta o artigo antes de {empresa} pelo gênero do nome (tema 9, item 3)', async () => {
    const abordagem: AbordagemPropria = {
      modo: 'exato',
      versoes: ['Oi! Falo com a {empresa}? Pensei num site para a {empresa}.'],
    }
    const texto = async (lead: LeadDoAgente) =>
      (await gerarMensagemPropria(modeloSimulado([]), pedido(abordagem, lead))).texto
    expect(await texto(LEAD)).toBe(
      'Oi! Falo com o responsável do Salão Bela? Pensei num site para o Salão Bela.',
    )
    expect(await texto({ ...LEAD, nome: 'Barbearia do Zé' })).toBe(
      'Oi! Falo com o responsável da Barbearia do Zé? Pensei num site para a Barbearia do Zé.',
    )
    // Gênero desconhecido: "empresa" como apoio, que nunca erra.
    expect(await texto({ ...LEAD, nome: 'Bella Hair' })).toBe(
      'Oi! Falo com o responsável da empresa Bella Hair? Pensei num site para a empresa Bella Hair.',
    )
    // O gênero gravado na busca vale mais que a regra.
    expect(await texto({ ...LEAD, nome: 'Bella Hair', generoDoNome: 'o' })).toBe(
      'Oi! Falo com o responsável do Bella Hair? Pensei num site para o Bella Hair.',
    )
  })

  it('sorteia entre as versões que servem para a empresa', async () => {
    const abordagem: AbordagemPropria = {
      modo: 'exato',
      versoes: ['Oi, {empresa}, em {cidade}!', 'Olá, {empresa}!', 'Oi de novo, {empresa}!'],
    }
    const ultima = await gerarMensagemPropria(modeloSimulado([]), {
      ...pedido(abordagem, SEM_CIDADE),
      sortear: () => 0.99,
    })
    expect(ultima.texto).toBe('Oi de novo, Salão Bela!')
    const primeira = await gerarMensagemPropria(modeloSimulado([]), pedido(abordagem, SEM_CIDADE))
    expect(primeira.texto).toBe('Olá, Salão Bela!')
  })

  it('em MEI da Receita com o nome do titular, a {empresa} vira só o primeiro nome', async () => {
    const mei: LeadDoAgente = {
      ...LEAD,
      nome: 'MARIA APARECIDA DA SILVA (MEI)',
      origem: 'receita',
      primeiroNomeTitular: 'MARIA',
    }
    const gerada = await gerarMensagemPropria(
      modeloSimulado([]),
      pedido({ modo: 'exato', versoes: ['Oi, {empresa}! Tudo bem?'] }, mei),
    )
    expect(gerada.texto).toBe('Oi, Maria! Tudo bem?')
  })

  // Sorteios em ordem: a versão, a saudação, o jeito de chamar e o "tudo bem?".
  const sequencia = (...valores: number[]) => {
    let i = 0
    return () => valores[Math.min(i++, valores.length - 1)]!
  }

  it('no modo variar, troca só a abertura, sem IA, e o resto sai idêntico', async () => {
    const modelo = modeloSimulado([])
    const gerada = await gerarMensagemPropria(modelo, {
      ...pedido({ modo: 'variar', versoes: [TEXTO] }),
      sortear: sequencia(0, 0.5, 0.9),
    })
    expect(gerada).toMatchObject({
      origem: 'propria',
      texto:
        'Oi! Aqui é a Ana. Faço sites para salão de beleza em Campinas a partir de R$ 800. Posso mostrar como ficaria o do Salão Bela?',
    })
    expect(modelo.pedidos).toHaveLength(0)
  })

  it('no modo variar, a abertura terminada em vírgula troca o jeito de chamar e mantém o resto', async () => {
    const gerada = await gerarMensagemPropria(modeloSimulado([]), {
      ...pedido({
        modo: 'variar',
        versoes: ['Oi, {empresa}, aqui é a Ana e faço sites. Posso mostrar?'],
      }),
      sortear: sequencia(0, 0.99, 0.99),
    })
    expect(gerada.texto).toBe(
      'Olá, pessoal do Salão Bela, aqui é a Ana e faço sites. Posso mostrar?',
    )
  })

  it('no modo variar, texto sem saudação no começo sai literal', async () => {
    const gerada = await gerarMensagemPropria(
      modeloSimulado([]),
      pedido({
        modo: 'variar',
        versoes: ['Aqui é a Ana. Faço sites para o {empresa}. Posso mostrar?'],
      }),
    )
    expect(gerada).toMatchObject({
      origem: 'propria_literal',
      texto: 'Aqui é a Ana. Faço sites para o Salão Bela. Posso mostrar?',
    })
  })

  it('sem versão que sirva para a empresa, a IA escreve no estilo da campanha', async () => {
    const daIA =
      'Oi, pessoal do Salão Bela! Aqui é a Ana, da Ana Sites. Crio sites para salões. Posso explicar como funciona?'
    const modelo = modeloSimulado([daIA])
    const gerada = await gerarMensagemPropria(
      modelo,
      pedido({ modo: 'exato', versoes: [TEXTO] }, SEM_CIDADE),
    )
    expect(gerada).toMatchObject({ origem: 'modelo', texto: daIA })
  })
})
