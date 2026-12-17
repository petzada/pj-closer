// Revisão das conversas reais de 12 a 30/11/2026 (decisão do fundador, 30/11/2026): robô do outro
// lado, atendente de IA, outro canal, técnicas de venda nas instruções e o acompanhamento. Os textos
// são de mensagens reais, com nomes, números e links trocados.
import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import { problemasDoAcompanhamento, gerarAcompanhamento } from './acompanhamento'
import { decidirResposta, decisaoSemModelo, instrucoesDaDecisao } from './decisao'
import {
  atendenteVirtualJaRespondido,
  automaticaIndicaOutroCanal,
  eAtendenteVirtual,
  eMensagemAutomatica,
  indicaOutroCanal,
  pareceRespostaAutomatica,
  soRespostaAutomatica,
  temFormatoDeModelo,
} from './resposta-automatica'
import { modeloSimulado } from './testes/modelo-simulado'
import { horarioDoAcompanhamento, terminaEmPergunta } from '../regras/acompanhamento'

const S = 1000
const MIN = 60 * S
const HORA = 60 * MIN

const PERFIL: PerfilParaOAgente = {
  nomeDeApresentacao: 'Ana, da Ana Sites',
  texto: 'Ana cria sites e sistemas de agendamento para salões.',
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: 'https://anasites.exemplo.com.br',
}
const LEAD: LeadParaOAgente = {
  nome: 'Salão Bela',
  categoria: 'Salão de beleza',
  cidade: 'Campinas',
  temSite: false,
}

let seq = 0
/** Mensagem no instante `em` (ms desde a abordagem, que é o instante 0). */
function msg(
  autor: MensagemDoHistorico['autor'],
  texto: string | null,
  em: number,
  id?: string,
): MensagemDoHistorico {
  seq += 1
  return { id: id ?? `m${seq}`, autor, tipo: 'texto', texto, criadoEm: 1_000_000 + em }
}
const abordagem = () => msg('bot', 'Oi! Aqui é a Ana, crio sites para salões.', 0)

// Modelos que escapavam da regra fixa e foram respondidos, passados ao usuário ou viraram falso
// interessado depois de 23/11/2026.
const NOVAS_AUTOMATICAS = [
  'Oi, Lucas, tudo bem? Sou a Gran, assistente virtual da Gran Arthurium.',
  'Olá! Tudo bem? 😊 Para agilizar seu atendimento, por gentileza informe: • Serviço desejado',
  'Digite o *número do serviço* que deseja agendar',
  'Oie! Nossa agenda está on-line no App. Da uma olhadinha lá 👊🏾 exemplo.booksy.com',
  'Olá! Agradecemos o seu contato. Este canal é dedicado exclusivamente ao atendimento aos nossos clientes.',
  'O seu atendimento será iniciado agora',
  'Bom dia! Sou Gabriella. Outro atendente foi chamado para ajudar e vai te atender em breve.',
  '‎Tamara festa é eventos gradece seu contato. Como podemos ajudar?',
  'Nossos horários de funcionamento: segunda a sexta das 9h às 18h',
  'Olá! Nosso expediente é de quarta à domingo, de 18h30 às 23h45. 🔥🍔',
  'Devido inatividade do agente, estamos finalizando o atendimento. 🙏',
  '⚠️Atendimento por ordem de chegada ⚠️',
  'O CMA não responde mensagens por esse aplicativo. Favor ligar no 3336-0000.',
  'Prezado(a), informamos que nosso número de WhatsApp foi alterado.',
  'Por aqui *não respondemos mensagens enviadas*.',
  'Isabella secretária da Dra Juliana, serei responsável pelo seu atendimento. Assim que possível estarei respondendo.',
]

// Pessoas nas conversas reais: continuam humanas pelo texto, a qualquer hora.
const PESSOAS = [
  'Olá tudo bem',
  'Pode sim',
  'Como funciona?',
  'Já temos site, obrigada',
  'Sim, já aparecemos.',
  'Grande parte dos clientes agendado por WhatsApp',
  'Nos usamos o App Barber para agendamentos online',
  'Me fale os valores',
  'Bom dia, sou eu mesma, a dona. Pode falar',
  'Hoje o pessoal marca pelo Instagram e às vezes se perde no meio das mensagens',
]

describe('robô do outro lado: famílias novas da regra fixa', () => {
  it.each(NOVAS_AUTOMATICAS)('automática: %s', (texto) => {
    expect(pareceRespostaAutomatica(texto)).toBe(true)
  })

  it.each(PESSOAS)('pessoa: %s', (texto) => {
    expect(pareceRespostaAutomatica(texto)).toBe(false)
  })
})

describe('robô do outro lado: sinais que dependem do tempo', () => {
  const persona = 'Olá, tudo bem? Me chamo Ana Dias. Como posso te ajudar?'

  it('apresentação com nome e "como posso ajudar" em segundos é modelo; minutos depois, pessoa', () => {
    const rapido = [abordagem(), msg('lead', persona, 7 * S)]
    expect(eMensagemAutomatica(rapido, 1)).toBe(true)
    expect(soRespostaAutomatica(rapido)).toBe(true)
    const devagar = [abordagem(), msg('lead', persona, 10 * MIN)]
    expect(eMensagemAutomatica(devagar, 1)).toBe(false)
    expect(soRespostaAutomatica(devagar)).toBe(false)
  })

  it('"Como posso te ajudar?" sozinho: modelo em 9 s, pessoa em 5 minutos', () => {
    expect(
      eMensagemAutomatica(
        [abordagem(), msg('lead', 'Olá, tudo bem?! 😁Como posso te ajudar?😊', 9 * S)],
        1,
      ),
    ).toBe(true)
    expect(
      eMensagemAutomatica([abordagem(), msg('lead', 'Como posso te ajudar?', 5 * MIN)], 1),
    ).toBe(false)
  })

  it('texto formatado (negrito, lista, emojis) em segundos é modelo; o mesmo meia hora depois, não', () => {
    const catalogo =
      '🌸 Cantinho das Flores 🌿\n*Orquídeas* 🌺\n*Cestas de café da manhã* ☕\n*Buquê de flores* 💐'
    expect(temFormatoDeModelo(catalogo)).toBe(true)
    expect(eMensagemAutomatica([abordagem(), msg('lead', catalogo, 10 * S)], 1)).toBe(true)
    expect(eMensagemAutomatica([abordagem(), msg('lead', catalogo, 30 * MIN)], 1)).toBe(false)
    expect(temFormatoDeModelo('Hoje o pessoal marca pelo Instagram, às vezes se perde.')).toBe(
      false,
    )
  })

  it('a saudação padrão do WhatsApp Business vale a qualquer hora (chegou 9 h depois em produção)', () => {
    const padrao = [
      abordagem(),
      msg('lead', '‎EVA Clínica agradece seu contato. Como podemos ajudar?', 9 * HORA),
    ]
    expect(soRespostaAutomatica(padrao)).toBe(true)
    const ausencia = [
      abordagem(),
      msg(
        'lead',
        'Agradecemos sua mensagem. Não estamos disponíveis no momento, mas responderemos assim que possível.',
        5 * HORA,
      ),
    ]
    expect(soRespostaAutomatica(ausencia)).toBe(true)
    // Outro modelo pronto (não o padrão do aplicativo) segue com a janela de 1 hora.
    expect(
      soRespostaAutomatica([abordagem(), msg('lead', 'Seja bem-vindo à Barbearia!', 2 * HORA)]),
    ).toBe(false)
  })

  it('a mesma mensagem de novo (depois da retomada) é modelo, mesmo sem sinal no texto', () => {
    const texto =
      'Olá Maravicherry🌸 A partir de agora, todos os nossos atendimentos são na unidade nova.'
    const historico = [
      abordagem(),
      msg('lead', texto, 10 * MIN),
      msg('bot', 'Oi! Passando para lembrar da Ana.', 48 * HORA),
      msg('lead', texto, 48 * HORA + 10 * S),
    ]
    expect(eMensagemAutomatica(historico, 3)).toBe(true)
  })

  it('quem já escreveu como gente não é calado depois', () => {
    const historico = [
      abordagem(),
      msg('lead', 'Bom dia, sou a dona', 20 * MIN),
      msg('bot', 'Bom dia! Como vocês marcam horário hoje?', 21 * MIN),
      msg('lead', 'Olá, tudo bem? Me chamo Ana Dias. Como posso te ajudar?', 21 * MIN + 7 * S),
    ]
    expect(soRespostaAutomatica(historico)).toBe(false)
  })
})

describe('outro canal indicado pela automática', () => {
  it.each([
    'Boa tarde! 💜 Agradecemos a sua mensagem. Para seguirmos com o atendimento, pedimos que nos chame pelo nosso número 34 3211-0000.',
    'Prezado(a), informamos que nosso número de WhatsApp foi alterado. Entre em contato pelo novo número.',
    'Este canal é dedicado exclusivamente ao atendimento aos nossos clientes. Caso queira apresentar uma proposta, envie para o e-mail.',
    'O CMA não responde mensagens por esse aplicativo. Favor ligar no 3336-0000.',
  ])('indica: %s', (texto) => {
    expect(indicaOutroCanal(texto)).toBe(true)
  })

  it.each(['Bom dia', 'Pode me ligar?', 'Já temos site, obrigada', 'Me manda mais detalhes'])(
    'não indica: %s',
    (texto) => {
      expect(indicaOutroCanal(texto)).toBe(false)
    },
  )

  it('leva automática com o número novo: vai à pessoa responsável', () => {
    const historico = [
      abordagem(),
      msg(
        'lead',
        'Boa tarde! Agradecemos a sua mensagem. Para seguirmos com o atendimento, pedimos que nos chame pelo nosso número 34 3211-0000.',
        9 * S,
      ),
    ]
    expect(automaticaIndicaOutroCanal(historico)).toBe(true)
    expect(
      automaticaIndicaOutroCanal([
        abordagem(),
        msg('lead', 'Pode me ligar no meu número?', 5 * MIN),
      ]),
    ).toBe(false)
  })
})

describe('atendente de IA: uma mensagem só', () => {
  const ia1 =
    'Olá! Eu sou a Manu, assistente virtual da Vivace Eventos. Agradeço muito por entrar em contato e pela oferta de ajuda com o site.'
  const ia2 =
    'Entendi! No momento não tenho essa informação, mas posso registrar seu contato para a equipe avaliar a proposta com calma.'

  it('a IA responde de novo em segundos depois da nossa resposta: espera, sem modelo', () => {
    const historico = [
      abordagem(),
      msg('lead', ia1, 50 * S),
      msg('bot', 'Obrigado, Manu! Com quem posso falar sobre o site?', 90 * S, 'resposta:x1'),
      msg('lead', ia2, 110 * S),
    ]
    expect(eAtendenteVirtual(historico)).toBe(true)
    expect(atendenteVirtualJaRespondido(historico)).toBe(true)
    expect(decisaoSemModelo({ perfil: PERFIL, lead: LEAD, historico })).toMatchObject({
      acao: 'aguardar',
    })
  })

  it('a pessoa que entra depois da IA não é calada', () => {
    const curta = [
      abordagem(),
      msg('lead', ia1, 50 * S),
      msg('bot', 'Obrigado, Manu! Com quem posso falar sobre o site?', 90 * S, 'resposta:x2'),
      msg('lead', 'oi, sou a dona, pode falar', 110 * S),
    ]
    expect(atendenteVirtualJaRespondido(curta)).toBe(false)
    const depois = [
      abordagem(),
      msg('lead', ia1, 50 * S),
      msg('bot', 'Obrigado, Manu! Com quem posso falar sobre o site?', 90 * S, 'resposta:x3'),
      msg('lead', ia2, 40 * MIN),
    ]
    expect(atendenteVirtualJaRespondido(depois)).toBe(false)
    // A saudação da IA, depois uma pessoa (o bot respondeu à pessoa): quem escreve rápido depois
    // é ela, não a IA.
    const pessoa = [
      abordagem(),
      msg('lead', ia1, 10 * S),
      msg('lead', 'Bom dia, sou a dona do salão', 20 * MIN),
      msg('bot', 'Bom dia! Como as clientes marcam horário hoje?', 21 * MIN, 'resposta:x4'),
      msg(
        'lead',
        'Hoje é tudo pelo WhatsApp e pelo Instagram, e às vezes a gente perde horário no meio das mensagens',
        22 * MIN,
      ),
    ]
    expect(atendenteVirtualJaRespondido(pessoa)).toBe(false)
  })

  it('o interesse que a IA mostra não chama o usuário: o bot espera', async () => {
    const historico = [
      abordagem(),
      msg('lead', ia1, 50 * S),
      msg('bot', 'Obrigado, Manu! Posso deixar uma proposta?', 90 * S, 'resposta:x5'),
      msg(
        'lead',
        'Achamos a ideia do site simples bem interessante! Pode deixar a proposta com escopo e valores por aqui.',
        100 * S,
      ),
    ]
    // A regra sem modelo pega antes; sem ela, a decisão do modelo também vira espera.
    expect(decisaoSemModelo({ perfil: PERFIL, lead: LEAD, historico })).toMatchObject({
      acao: 'aguardar',
    })
  })
})

describe('"parece automática" fora da janela', () => {
  it('o lead nunca escreveu como gente: o bot espera em silêncio, sem passagem', async () => {
    // Caso real: a mesma boas-vindas duas vezes, 66 minutos depois da abordagem.
    const boasVindas =
      'Oi! 🐼✨ A Lanchonete Exemplo preparou sabores incríveis só pra você. Confira o cardápio.'
    const historico = [
      abordagem(),
      msg('lead', boasVindas, 66 * MIN),
      msg('lead', boasVindas, 66 * MIN + S),
    ]
    const modelo = modeloSimulado([
      { json: { acao: 'aguardar', texto: '', resumo: 'boas-vindas' } },
    ])
    const decisao = await decidirResposta(modelo, { perfil: PERFIL, lead: LEAD, historico })
    expect(decisao.acao.acao).toBe('aguardar')
  })

  it('a leva parece de gente: continua indo ao usuário', async () => {
    const historico = [abordagem(), msg('lead', 'Olá tudo bem', 286 * S + 2 * HORA)]
    const modelo = modeloSimulado([{ json: { acao: 'aguardar', texto: '', resumo: 'saudação' } }])
    const decisao = await decidirResposta(modelo, { perfil: PERFIL, lead: LEAD, historico })
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'possivel_mensagem_automatica' })
  })
})

describe('técnicas de venda nas instruções da decisão', () => {
  const instrucoes = instrucoesDaDecisao(PERFIL, LEAD)

  it('descoberta curta, próximo passo concreto e ensinar sem inventar', () => {
    expect(instrucoes).toContain('no máximo duas perguntas')
    expect(instrucoes).toContain('Próximo passo concreto')
    expect(instrucoes).toContain('Nada de números, pesquisas ou casos inventados')
    expect(instrucoes).toContain('nada de urgência, escassez')
  })

  it('objeção em LAER, adiamento com interesse e contato de quem decide passam', () => {
    expect(instrucoes).toContain('reconheça com as palavras dele')
    expect(instrucoes).toContain('adiamento com interesse')
    expect(instrucoes).toContain('cartão de contato')
    expect(instrucoes).toContain('Não devolva com outra pergunta de descoberta')
  })
})

describe('acompanhamento de quem parou depois de uma pergunta', () => {
  it('sai um dia depois, na janela de envio da conta', () => {
    const janela = { dias: [1, 2, 3, 4, 5, 6], inicioMinutos: 9 * 60, fimMinutos: 18 * 60 }
    // sexta, 27/11/2026, 15:00 em Brasília (18:00 UTC)
    const pergunta = Date.UTC(2026, 10, 27, 18, 0)
    const quando = horarioDoAcompanhamento(janela, pergunta)
    expect(quando).toBeGreaterThanOrEqual(pergunta + 24 * HORA)
    // sábado 15:00 está dentro da janela
    expect(quando).toBe(Date.UTC(2026, 10, 28, 18, 0))
    // pergunta no sábado à tarde: domingo fora da janela, vai para segunda às 9h
    const sabado = Date.UTC(2026, 10, 28, 18, 0)
    expect(horarioDoAcompanhamento(janela, sabado)).toBe(Date.UTC(2026, 10, 30, 12, 0))
  })

  it('só depois de pergunta', () => {
    expect(terminaEmPergunta('Como vocês marcam horário hoje?')).toBe(true)
    expect(terminaEmPergunta('Faz sentido? 😊')).toBe(true)
    expect(terminaEmPergunta('Combinado, obrigado!')).toBe(false)
    expect(terminaEmPergunta(null)).toBe(false)
  })

  it('confere as regras do texto e as travas da conversa', () => {
    const historico = [abordagem(), msg('lead', 'Marcamos pelo WhatsApp', 5 * MIN)]
    const pedido = { perfil: PERFIL, lead: LEAD, historico }
    expect(problemasDoAcompanhamento('Você não respondeu minha mensagem?', pedido)).toContain(
      'cobra resposta',
    )
    expect(problemasDoAcompanhamento('Veja em https://exemplo.com', pedido)).toContain(
      'tem link ou endereço de site',
    )
    expect(
      problemasDoAcompanhamento(
        'Com a marcação pelo WhatsApp, um link de agenda evita o vai e vem. Quer ver um exemplo?',
        pedido,
      ),
    ).toEqual([])
    // Travas do tema 4: nome do próprio assinante, saudação no meio da conversa de hoje, gerundismo.
    const conversaDeHoje = [...historico, msg('bot', 'E como vocês confirmam?', 6 * MIN)]
    const travas = problemasDoAcompanhamento(
      'Bom dia! Aqui é a Ana, vou estar mandando um exemplo de agenda pelo WhatsApp.',
      { ...pedido, historico: conversaDeHoje, agora: 2 * HORA },
    )
    expect(travas.some((p) => p.startsWith('citou o próprio nome'))).toBe(true)
    expect(travas.some((p) => p.startsWith('abriu com saudação'))).toBe(true)
    expect(travas.some((p) => p.startsWith('gerundismo'))).toBe(true)
  })

  it('texto fora das regras duas vezes: nada sai', async () => {
    const modelo = modeloSimulado(['Viu minha mensagem? Estou aguardando.', 'Você não respondeu.'])
    const historico = [abordagem(), msg('lead', 'Marcamos pelo WhatsApp', 5 * MIN)]
    const gerado = await gerarAcompanhamento(modelo, { perfil: PERFIL, lead: LEAD, historico })
    expect(gerado.texto).toBeNull()
  })
})
