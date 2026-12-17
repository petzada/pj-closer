import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import { avisoDePassagemPadrao, gerarAvisoDePassagem, problemasDoAviso } from './aviso-de-passagem'
import { prometePrazo } from './regras'
import { modeloSimulado } from './testes/modelo-simulado'

const PERFIL: PerfilParaOAgente = {
  nomeDeApresentacao: 'Ana, da Ana Sites',
  texto: 'Ana cria sites e sistemas de agendamento para salões. Tom leve e próximo.',
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: 'https://anasites.exemplo.com.br',
}
const LEAD: LeadParaOAgente = {
  nome: 'Salão Bela',
  categoria: 'Salão de beleza',
  cidade: 'Campinas',
  temSite: false,
}
const HISTORICO: MensagemDoHistorico[] = [
  { id: '1', autor: 'bot', tipo: 'texto', texto: 'Oi! Aqui é a Ana.', criadoEm: 1 },
  { id: '2', autor: 'lead', tipo: 'texto', texto: 'Me manda uma proposta?', criadoEm: 2 },
]
const BOA = 'Que ótimo! Vou preparar isso com atenção e continuo a conversa com você por aqui.'

describe('prometePrazo', () => {
  it('pega promessas de prazo e deixa passar o aviso sem prazo', () => {
    for (const texto of [
      'A Ana responde em instantes.',
      'Ela fala com você em 10 minutos.',
      'Já já ela te chama.',
      'A Ana te responde ainda hoje.',
      'Amanhã ela te liga.',
      'Em breve ela fala com você.',
      'Daqui a pouco ela aparece.',
      'Dentro de algumas horas ela responde.',
    ]) {
      expect(prometePrazo(texto), texto).toBe(true)
    }
    expect(prometePrazo(BOA)).toBe(false)
  })
})

describe('problemasDoAviso', () => {
  it('aceita um aviso curto em primeira pessoa', () => {
    expect(problemasDoAviso(BOA, PERFIL)).toEqual([])
  })

  it('recusa prazo, link, preço, terceira pessoa e texto longo', () => {
    expect(problemasDoAviso(`${BOA} Ela responde em instantes.`, PERFIL)).toContain('promete prazo')
    expect(problemasDoAviso(`${BOA} anasites.exemplo.com.br`, PERFIL)).toContain(
      'tem link ou endereço de site',
    )
    expect(problemasDoAviso(`${BOA} A partir de R$ 800.`, PERFIL)).toContain('informa preço')
    expect(problemasDoAviso('Já chamei a Ana para continuar por aqui.', PERFIL)).toEqual([
      expect.stringMatching(/terceira pessoa/),
      expect.stringMatching(/citou o próprio nome/),
    ])
    expect(problemasDoAviso(`${BOA} ${'x'.repeat(250)}`, PERFIL)).toContain(
      'passou do tamanho máximo',
    )
  })

  it('o texto de reserva passa nas regras', () => {
    expect(problemasDoAviso(avisoDePassagemPadrao(), PERFIL)).toEqual([])
  })

  it('travas da conversa: saudação no começo em qualquer dia e gerundismo', () => {
    const hoje = Date.UTC(2026, 11, 8, 15, 0)
    const historico: MensagemDoHistorico[] = [
      { id: '1', autor: 'bot', tipo: 'texto', texto: 'Oi! Aqui é a Ana.', criadoEm: hoje },
      { id: '2', autor: 'lead', tipo: 'texto', texto: 'Oi, como funciona?', criadoEm: hoje + 1 },
      { id: '3', autor: 'bot', tipo: 'texto', texto: 'Monto o site.', criadoEm: hoje + 2 },
      { id: '4', autor: 'lead', tipo: 'texto', texto: 'Quero proposta', criadoEm: hoje + 3 },
    ]
    expect(problemasDoAviso(`Olá, tudo bem? ${BOA}`, PERFIL, { lead: LEAD, historico })).toEqual([
      expect.stringMatching(/saudação na passagem/),
    ])
    // Limite: sem troca no mesmo dia (conversa de ontem), a saudação continua recusada.
    const ontem = historico.map((m) => ({ ...m, criadoEm: m.criadoEm - 86_400_000 }))
    expect(
      problemasDoAviso(`Bom dia! ${BOA}`, PERFIL, { lead: LEAD, historico: ontem.slice(0, 2) }),
    ).toEqual([expect.stringMatching(/saudação na passagem/)])
    expect(problemasDoAviso('Vou estar vendo isso por aqui.', PERFIL)).toEqual([
      expect.stringMatching(/gerundismo/),
    ])
  })
})

describe('gerarAvisoDePassagem', () => {
  it('devolve o texto do modelo, com motivo, perfil e final da conversa nas instruções', async () => {
    const modelo = modeloSimulado([BOA])
    const aviso = await gerarAvisoDePassagem(modelo, {
      perfil: PERFIL,
      lead: LEAD,
      motivo: 'interesse',
      historico: HISTORICO,
    })
    expect(aviso).toMatchObject({ texto: BOA, origem: 'modelo', problemas: [] })
    const sistema = modelo.pedidos[0].sistema
    expect(sistema).toMatch(/demonstrou interesse/)
    expect(sistema).toContain('Tom leve e próximo')
    expect(sistema).toContain('Lead: Me manda uma proposta?')
    expect(sistema).toMatch(/Não diga QUANDO vai responder/)
  })

  it('reserva da passagem: lê a conversa inteira, não só as últimas mensagens', async () => {
    const longa: MensagemDoHistorico[] = Array.from({ length: 12 }, (_, i) => ({
      id: `h${i}`,
      autor: i % 2 ? 'lead' : 'bot',
      tipo: 'texto',
      texto: `mensagem número ${i}`,
      criadoEm: i,
    }))
    const modelo = modeloSimulado([BOA])
    await gerarAvisoDePassagem(modelo, {
      perfil: PERFIL,
      lead: LEAD,
      motivo: 'interesse',
      historico: longa,
    })
    expect(modelo.pedidos[0].sistema).toContain('Você: mensagem número 0')
    expect(modelo.pedidos[0].sistema).toContain('Lead: mensagem número 11')
  })

  it('funciona sem histórico', async () => {
    const modelo = modeloSimulado([BOA])
    await gerarAvisoDePassagem(modelo, { perfil: PERFIL, lead: LEAD, motivo: 'imagem' })
    expect(modelo.pedidos[0].sistema).not.toMatch(/A conversa até aqui/)
  })

  it('se falhar duas vezes, usa o texto de reserva', async () => {
    const modelo = modeloSimulado([
      'A Ana te responde em 5 minutos!',
      { texto: 'Já chamei a A', motivoDeParada: 'limite_de_tokens' },
    ])
    const aviso = await gerarAvisoDePassagem(modelo, {
      perfil: PERFIL,
      lead: LEAD,
      motivo: 'pergunta_fora_do_perfil',
    })
    expect(modelo.pedidos[1].mensagens[0].texto).toMatch(/recusada por: .*promete prazo/)
    expect(aviso.origem).toBe('modelo_padrao')
    expect(aviso.texto).toBe(avisoDePassagemPadrao())
    expect(aviso.problemas).toEqual([
      expect.stringMatching(/citou o próprio nome/),
      'promete prazo',
      expect.stringMatching(/parou antes do fim/),
    ])
  })
})
