// Lead importado de planilha no agente (melhorias do feedback, tema 7): a origem do número é a lista
// de contatos do próprio usuário (nunca o Google) e não sabemos nada do site da empresa.
import { describe, expect, it } from 'vitest'
import type { MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import { decidirResposta, instrucoesDaDecisao, problemasDaRespostaNaConversa } from './decisao'
import {
  gerarPrimeiraMensagem,
  primeiraMensagemPadrao,
  problemasDaPrimeiraMensagem,
} from './primeira-mensagem'
import { ORIGEM_DO_NUMERO_DA_PLANILHA, type LeadDoAgente } from './receita'
import { gerarRetomada, problemasDaRetomada, retomadaPadrao } from './retomada'
import { modeloSimulado } from './testes/modelo-simulado'

const PERFIL: PerfilParaOAgente = {
  nomeDeApresentacao: 'Ana, da Ana Sites',
  texto: 'Ana cria sites e sistemas de agendamento para salões.',
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: 'https://anasites.exemplo.com.br',
}

const AGORA = Date.UTC(2026, 11, 8, 15, 0)

/** Como o motor monta: a coluna nasce `sem_site`, que no lead de planilha não vale. */
const DA_PLANILHA: LeadDoAgente = {
  nome: 'Salão Bela',
  categoria: null,
  cidade: 'Campinas',
  temSite: false,
  classificacaoDeSite: 'sem_site',
  nichoDaBusca: 'Salão de beleza',
  origem: 'planilha',
}

let seq = 0
function msg(autor: MensagemDoHistorico['autor'], texto: string): MensagemDoHistorico {
  seq += 1
  return { id: `p${seq}`, autor, tipo: 'texto', texto, criadoEm: AGORA - (10 - seq) * 60_000 }
}

const ABERTURA = msg(
  'bot',
  'Olá, tudo bem? Aqui é a Ana, da Ana Sites. Crio sites e agendamento online para salões de Campinas. Posso contar como funciona?',
)

describe('conversa com o lead de planilha', () => {
  it('as instruções dão a lista de contatos como origem e não sabem do site', () => {
    const instrucoes = instrucoesDaDecisao(PERFIL, DA_PLANILHA, null, AGORA)
    expect(instrucoes).toContain(`o número estava ${ORIGEM_DO_NUMERO_DA_PLANILHA}`)
    expect(instrucoes).not.toContain('encontrou a empresa no Google Maps')
    expect(instrucoes).not.toContain('não encontramos site')
    expect(instrucoes).toContain('não sabemos se a empresa tem site')
  })

  it('à pergunta sobre a origem, recusa o Google e aceita a lista de contatos', async () => {
    const historico = [ABERTURA, msg('lead', 'De onde vc pegou meu número?')]
    const errada =
      'Encontrei vocês no Google Maps. Crio sites e agendamento online para salões. Faz sentido conversarmos?'
    const certa = `O seu número estava ${ORIGEM_DO_NUMERO_DA_PLANILHA}. Crio sites e agendamento online para salões. Faz sentido conversarmos?`
    const contexto = { perfil: PERFIL, lead: DA_PLANILHA, historico }
    expect(problemasDaRespostaNaConversa(errada, contexto)).toContain(
      'disse que encontrou a empresa na internet, mas o número veio da lista de contatos do usuário',
    )
    expect(problemasDaRespostaNaConversa('Seu número aparece no Google.', contexto)).toContain(
      'disse que o número veio do Google, mas veio da lista de contatos do usuário',
    )
    expect(problemasDaRespostaNaConversa(certa, contexto)).toEqual([])

    const modelo = modeloSimulado([
      { json: { acao: 'responder', texto: errada, resumo: '' } },
      { json: { acao: 'responder', texto: certa, resumo: '' } },
    ])
    const decisao = await decidirResposta(modelo, { ...contexto, agora: AGORA })
    expect(decisao.acao).toEqual({ acao: 'responder', texto: certa })
  })

  it('não fala em falta de site', () => {
    const contexto = {
      perfil: PERFIL,
      lead: DA_PLANILHA,
      historico: [ABERTURA, msg('lead', 'Oi, pode falar')],
    }
    expect(
      problemasDaRespostaNaConversa(
        'Como vocês ainda não têm site, posso montar um com agendamento. Faz sentido?',
        contexto,
      ),
    ).toContain('falou de site ausente com lead de planilha')
  })
})

describe('abertura e retomada do lead de planilha', () => {
  it('a primeira mensagem não usa a falta de site, e a reserva é neutra', async () => {
    const comFaltaDeSite =
      'Olá, tudo bem? Aqui é a Ana, da Ana Sites. Crio sites para salões de Campinas, e o Salão Bela ainda não tem um site próprio. Posso contar como funciona?'
    expect(problemasDaPrimeiraMensagem(comFaltaDeSite, PERFIL, DA_PLANILHA)).toContain(
      'fala em falta de site para um lead de planilha',
    )
    const reserva = primeiraMensagemPadrao(PERFIL, DA_PLANILHA)
    expect(reserva.replace(PERFIL.nomeDeApresentacao, '')).not.toMatch(/site/i)
    expect(problemasDaPrimeiraMensagem(reserva, PERFIL, DA_PLANILHA)).toEqual([])

    const modelo = modeloSimulado([reserva])
    await gerarPrimeiraMensagem(modelo, { perfil: PERFIL, lead: DA_PLANILHA, estilo: 'direto' })
    const sistema = modelo.pedidos[0].sistema
    expect(sistema).not.toContain('Não encontramos site')
    expect(sistema).toContain('Não sabemos se a empresa tem site')
  })

  it('a retomada não fala do site, e a reserva é neutra', async () => {
    const pedido = {
      perfil: PERFIL,
      lead: DA_PLANILHA,
      numero: 1 as const,
      estilo: 'direto',
      mensagensAnteriores: [ABERTURA.texto as string],
    }
    expect(
      problemasDaRetomada('Oi! Vocês ainda não têm site, posso ajudar com isso?', pedido),
    ).toContain('fala em falta de site para um lead de planilha')
    const reserva = retomadaPadrao(PERFIL, DA_PLANILHA)
    expect(reserva.replace(PERFIL.nomeDeApresentacao, '')).not.toMatch(/site/i)
    expect(problemasDaRetomada(reserva, pedido)).toEqual([])

    const modelo = modeloSimulado([reserva])
    await gerarRetomada(modelo, pedido)
    expect(modelo.pedidos[0].sistema).not.toContain('Não encontramos site')
  })
})
