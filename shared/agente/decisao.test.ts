import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import {
  decidirResposta,
  decisaoSemModelo,
  historicoParaOModelo,
  instrucoesDaDecisao,
  lerSaidaDoModelo,
  mensagensNovasDoLead,
  problemasDaFalaDePassagem,
  problemasDaResposta,
  problemasDaRespostaNaConversa,
  TETO_DE_MENSAGENS_DO_BOT,
} from './decisao'
import { modeloSimulado } from './testes/modelo-simulado'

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
function msg(
  autor: MensagemDoHistorico['autor'],
  texto: string | null,
  tipo: MensagemDoHistorico['tipo'] = 'texto',
): MensagemDoHistorico {
  seq += 1
  return { id: `m${seq}`, autor, tipo, texto, criadoEm: seq }
}

const ABERTURA = msg('bot', 'Oi! Aqui é a Ana. Posso explicar?')

function contexto(...historico: MensagemDoHistorico[]) {
  return { perfil: PERFIL, lead: LEAD, historico: [ABERTURA, ...historico] }
}

describe('presença na internet do lead nas instruções', () => {
  it('lead só com rede social (temSite verdadeiro pelo Maps) não aparece como "tem site"', () => {
    const instrucoes = instrucoesDaDecisao(PERFIL, {
      ...LEAD,
      temSite: true,
      classificacaoDeSite: 'so_rede_social',
    })
    expect(instrucoes).toContain('- Presença na internet: só rede social')
    expect(instrucoes).not.toContain('Tem site: sim')
    expect(instrucoes).not.toContain('- Presença na internet: tem site próprio')
  })

  it('sem classificação, vale temSite', () => {
    expect(instrucoesDaDecisao(PERFIL, { ...LEAD, temSite: true })).toContain(
      '- Presença na internet: tem site próprio',
    )
    expect(instrucoesDaDecisao(PERFIL, LEAD)).toContain('não encontramos site no Google')
  })

  it('oferta livre: objeções com exemplos neutros; só o perfil de sites trata o "já tenho site"', () => {
    const sites = instrucoesDaDecisao(PERFIL, LEAD)
    expect(sites).toContain('Se o lead contar que já tem site como informação')
    expect(sites).not.toContain('só contexto')
    const trafego = instrucoesDaDecisao(
      { ...PERFIL, texto: 'Ana gerencia anúncios no Google e no Instagram para salões.' },
      LEAD,
    )
    // Os exemplos de objeção servem a qualquer oferta (tema 3, item 5): nenhum fala de site.
    for (const instrucoes of [sites, trafego]) {
      expect(instrucoes).toContain('muita empresa já tem alguém cuidando disso')
      expect(instrucoes).not.toContain('O que eu não encontrei foi um site próprio')
      expect(instrucoes).not.toContain('um site simples com o link de marcação')
    }
    expect(trafego).not.toContain('Se o lead contar que já tem site como informação')
    expect(trafego).toContain('não fale de site que a empresa tem ou não tem')
    expect(trafego).toContain(
      '- Presença na internet: não encontramos site no Google (só contexto, nunca o motivo do contato)',
    )
  })
})

describe('mensagensNovasDoLead', () => {
  it('pega só o que o lead mandou depois da última mensagem do nosso lado', () => {
    const a = msg('lead', 'oi')
    const b = msg('bot', 'Olá!')
    const c = msg('lead', 'quanto custa?')
    const d = msg('lead', 'e o prazo?')
    expect(mensagensNovasDoLead([ABERTURA, a, b, c, d])).toEqual([c, d])
    expect(mensagensNovasDoLead([ABERTURA, a, b])).toEqual([])
  })
})

describe('decisaoSemModelo', () => {
  it('pede transcrição de áudio sem texto', () => {
    const audio = msg('lead', null, 'audio')
    expect(decisaoSemModelo(contexto(msg('lead', 'oi'), audio))).toEqual({
      acao: 'pedir_transcricao',
      idDaMensagem: audio.id,
    })
  })

  it('áudio já transcrito segue para o modelo', () => {
    expect(decisaoSemModelo(contexto(msg('lead', 'quanto custa', 'audio')))).toBeNull()
  })

  it('imagem passa para o usuário', () => {
    expect(decisaoSemModelo(contexto(msg('lead', null, 'imagem')))).toMatchObject({
      acao: 'passar',
      motivo: 'imagem',
    })
  })

  it('passa para o usuário no teto de mensagens do bot', () => {
    const historico = [msg('lead', 'oi'), msg('bot', 'a'), msg('lead', 'b')]
    expect(decisaoSemModelo({ ...contexto(...historico), tetoDeMensagens: 2 })).toMatchObject({
      acao: 'passar',
      motivo: 'teto_de_mensagens',
    })
    expect(decisaoSemModelo({ ...contexto(...historico), tetoDeMensagens: 3 })).toBeNull()
  })

  it('sem teto de teste, usa a regra oficial de shared/regras (15, só antes do interesse)', () => {
    const quinze = Array.from({ length: 14 }, (_, i) => [msg('lead', `l${i}`), msg('bot', `b${i}`)])
    const historico = [...quinze.flat(), msg('lead', 'e aí?')]
    expect(TETO_DE_MENSAGENS_DO_BOT).toBe(15)
    expect(decisaoSemModelo(contexto(...historico))).toMatchObject({
      acao: 'passar',
      motivo: 'teto_de_mensagens',
    })
    expect(decisaoSemModelo({ ...contexto(...historico), estagio: 'interessado' })).toBeNull()
    expect(decisaoSemModelo(contexto(...historico.slice(2)))).toBeNull()
  })

  it('sem mensagem nova do lead, é erro de quem chamou', () => {
    expect(() => decisaoSemModelo(contexto())).toThrow(/mensagem nova do lead/)
  })
})

describe('historicoParaOModelo', () => {
  it('começa pelo usuário, marca áudio e mensagens da pessoa responsável', () => {
    const mensagens = historicoParaOModelo([
      ABERTURA,
      msg('lead', 'quanto custa', 'audio'),
      msg('usuario_aparelho', 'Oi, aqui é a Ana'),
      msg('lead', null, 'imagem'),
    ])
    expect(mensagens.map((m) => m.papel)).toEqual([
      'usuario',
      'assistente',
      'usuario',
      'assistente',
      'usuario',
    ])
    expect(mensagens[2].texto).toBe('[áudio transcrito] quanto custa')
    expect(mensagens[3].texto).toMatch(/^\[escrita pela pessoa responsável\]/)
    expect(mensagens[4].texto).toBe('[imagem]')
  })

  it('com horário, abre cada mensagem com data e hora de Brasília; sempre mascara', () => {
    const quando = Date.UTC(2026, 10, 10, 17, 5) // 10/11/2026 14:05 em Brasília
    const mensagens = historicoParaOModelo(
      [
        {
          id: 'x',
          autor: 'lead',
          tipo: 'texto',
          texto: 'meu cpf 529.982.247-25',
          criadoEm: quando,
        },
      ],
      { comHorario: true },
    )
    expect(mensagens).toEqual([
      { papel: 'usuario', texto: '[10/11/2026 14:05] meu cpf [CPF oculto]' },
    ])
  })
})

describe('lerSaidaDoModelo e problemasDaResposta', () => {
  it('valida a forma da saída', () => {
    expect(lerSaidaDoModelo({ acao: 'responder', texto: 'oi', resumo: '' })).toEqual({
      acao: 'responder',
      texto: 'oi',
      resumo: '',
    })
    expect(lerSaidaDoModelo({ acao: 'vender' })).toBeNull()
    expect(lerSaidaDoModelo('texto')).toBeNull()
  })

  it('permite só o link do portfólio', () => {
    expect(problemasDaResposta('Veja https://anasites.exemplo.com.br', PERFIL)).toEqual([])
    expect(problemasDaResposta('Veja https://outro.com', PERFIL)[0]).toMatch(/link não permitido/)
    expect(problemasDaResposta('Não sou robô não!', PERFIL)).toContain('nega ser automatizado')
    expect(problemasDaResposta('Faço com desconto', PERFIL)).toContain('negocia preço')
  })
})

describe('decidirResposta', () => {
  it('não chama o modelo para áudio sem transcrição', async () => {
    const modelo = modeloSimulado([])
    const decisao = await decidirResposta(modelo, contexto(msg('lead', null, 'audio')))
    expect(decisao.acao.acao).toBe('pedir_transcricao')
    expect(decisao.uso.tokensEntrada).toBe(0)
    expect(modelo.pedidos).toHaveLength(0)
  })

  it('responde com o texto do modelo e manda o esquema JSON', async () => {
    const modelo = modeloSimulado([
      { json: { acao: 'responder', texto: 'Fica a partir de R$ 800.', resumo: '' } },
    ])
    const decisao = await decidirResposta(modelo, contexto(msg('lead', 'quanto custa?')))
    expect(decisao.acao).toEqual({ acao: 'responder', texto: 'Fica a partir de R$ 800.' })
    const pedido = modelo.pedidos[0]
    expect(pedido.esquemaJson).toMatchObject({ required: ['acao', 'texto', 'resumo', 'fatos'] })
    expect(pedido.sistema).toContain('a partir de R$ 800')
    expect(pedido.sistema).toContain('Salão Bela')
    // data e hora em cada mensagem e, no fim, o aviso com a data de agora
    expect(pedido.mensagens.at(-1)?.papel).toBe('usuario')
    expect(pedido.mensagens.at(-1)?.texto).toMatch(
      /^\[\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\] quanto custa\?\n\n\[aviso automático, não é do lead: agora é /,
    )
    expect(pedido.sistema).toMatch(/Não comente o tempo que passou/)
  })

  it('usa a data de agora, as anotações e tira o carimbo que o modelo copiar', async () => {
    const agora = Date.UTC(2026, 10, 13, 18, 30) // sexta, 13/11/2026 15:30 em Brasília
    const modelo = modeloSimulado([
      { json: { acao: 'responder', texto: '[13/11/2026 15:30] Combinado, R$ 750!', resumo: '' } },
    ])
    const decisao = await decidirResposta(modelo, {
      ...contexto(msg('lead', 'fechado então?')),
      agora,
      anotacoes: 'Combinei R$ 750 com ele. Pix: ana@anasites.exemplo.com.br',
    })
    expect(decisao.acao).toEqual({ acao: 'responder', texto: 'Combinado, R$ 750!' })
    const pedido = modelo.pedidos[0]
    expect(pedido.mensagens.at(-1)?.texto).toContain('agora é sexta-feira, 13/11/2026 15:30')
    expect(pedido.sistema).toContain('Combinei R$ 750 com ele.')
    expect(pedido.sistema).toContain('Pix: [chave Pix oculta]')
    expect(pedido.sistema).not.toContain('ana@anasites.exemplo.com.br')
    expect(pedido.sistema).toMatch(/nunca contradiga preço, prazo, promessa/)
  })

  it('traduz as ações de passagem e de encerramento', async () => {
    const interesse = await decidirResposta(
      modeloSimulado([{ json: { acao: 'passar_interesse', texto: '', resumo: 'Quer proposta' } }]),
      contexto(msg('lead', 'me manda uma proposta')),
    )
    expect(interesse.acao).toEqual({ acao: 'passar', motivo: 'interesse', resumo: 'Quer proposta' })

    const pergunta = await decidirResposta(
      modeloSimulado([{ json: { acao: 'passar_pergunta', texto: '', resumo: '' } }]),
      contexto(msg('lead', 'vocês fazem app de delivery?')),
    )
    expect(pergunta.acao).toMatchObject({ acao: 'passar', motivo: 'pergunta_fora_do_perfil' })
    expect((pergunta.acao as { resumo: string }).resumo).toContain('app de delivery')

    const agradecimento = 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.'
    const recusa = await decidirResposta(
      modeloSimulado([{ json: { acao: 'encerrar', texto: agradecimento, resumo: '' } }]),
      contexto(msg('lead', 'não tenho interesse, já temos site')),
    )
    expect(recusa.acao).toEqual({ acao: 'encerrar_por_recusa', despedida: agradecimento })

    // pediu para parar: nada sai, mesmo que o modelo escreva uma despedida
    const pediuParaParar = await decidirResposta(
      modeloSimulado([{ json: { acao: 'encerrar', texto: agradecimento, resumo: '' } }]),
      contexto(msg('lead', 'não tenho interesse, para de mandar')),
    )
    expect(pediuParaParar.acao).toEqual({ acao: 'encerrar_por_recusa', despedida: null })

    // irritação: idem
    const irritado = await decidirResposta(
      modeloSimulado([{ json: { acao: 'encerrar', texto: agradecimento, resumo: '' } }]),
      contexto(msg('lead', 'isso é golpe?')),
    )
    expect(irritado.acao).toEqual({ acao: 'encerrar_por_recusa', despedida: null })

    // despedida de robô (desculpas, "não mando mais") não sai
    const robo = await decidirResposta(
      modeloSimulado([
        {
          json: {
            acao: 'encerrar',
            texto:
              'Tudo bem, agradeço a atenção e peço desculpas pelo incômodo. Não vou mais mandar mensagens. Tenha um ótimo dia!',
            resumo: '',
          },
        },
      ]),
      contexto(msg('lead', 'não tenho interesse')),
    )
    expect(robo.acao).toEqual({ acao: 'encerrar_por_recusa', despedida: null })

    const recusaSemDespedida = await decidirResposta(
      modeloSimulado([{ json: { acao: 'encerrar', texto: '', resumo: '' } }]),
      contexto(msg('lead', 'some')),
    )
    expect(recusaSemDespedida.acao).toEqual({ acao: 'encerrar_por_recusa', despedida: null })
  })

  it('tenta de novo quando a resposta quebra uma regra e soma o uso', async () => {
    const modelo = modeloSimulado([
      { json: { acao: 'responder', texto: 'Não sou robô, sou a Ana!', resumo: '' } },
      { json: { acao: 'responder', texto: 'Sou um assistente automatizado.', resumo: '' } },
    ])
    const decisao = await decidirResposta(modelo, contexto(msg('lead', 'é robô?')))
    expect(decisao.acao).toEqual({
      acao: 'responder',
      texto: 'Sou um assistente automatizado.',
    })
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toMatch(/nega ser automatizado/)
    expect(decisao.uso.tokensEntrada).toBe(200)
  })

  it('só se apresenta como assistente quando o lead pergunta se é robô', () => {
    const texto =
      'Sim, uso uma ferramenta automática no primeiro contato. Se preferir, te respondo pessoalmente.'
    expect(
      problemasDaRespostaNaConversa(texto, {
        perfil: PERFIL,
        lead: LEAD,
        historico: [ABERTURA, msg('lead', 'como funciona?')],
      }),
    ).toContain('se apresentou como assistente ou automação sem o lead perguntar')
    expect(
      problemasDaRespostaNaConversa(texto, {
        perfil: PERFIL,
        lead: LEAD,
        historico: [ABERTURA, msg('lead', 'é robô?')],
      }),
    ).toEqual([])
  })

  it('passa para o usuário quando falha duas vezes (formato ou regras)', async () => {
    const modelo = modeloSimulado([
      { texto: 'isso não é json', json: undefined },
      { json: { acao: 'responder', texto: 'Faço com desconto!', resumo: '' } },
    ])
    const decisao = await decidirResposta(modelo, contexto(msg('lead', 'faz mais barato?')))
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'pergunta_fora_do_perfil' })
  })

  it('preço sem o lead perguntar é recusado e decidido de novo; perguntado, passa', async () => {
    const modelo = modeloSimulado([
      { json: { acao: 'responder', texto: 'Oi! A Ana faz sites a partir de R$ 800.', resumo: '' } },
      {
        json: {
          acao: 'responder',
          texto: 'Oi! Crio sites para salões aqui de Campinas. Posso te contar?',
          resumo: '',
        },
      },
    ])
    const decisao = await decidirResposta(modelo, contexto(msg('lead', 'oi')))
    expect(decisao.acao).toMatchObject({
      acao: 'responder',
      texto: expect.stringMatching(/^Oi! Crio/),
    })
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toMatch(/preço sem o lead perguntar/)
    expect(modelo.pedidos[0].sistema).toMatch(/só informe o valor quando o lead perguntar/)

    const perguntou = problemasDaRespostaNaConversa('Fica a partir de R$ 800.', {
      ...contexto(msg('lead', 'e quanto fica isso?')),
    })
    expect(perguntou).toEqual([])
    // "quanto tempo" não é pergunta de valor
    expect(
      problemasDaRespostaNaConversa('Sai em 7 dias, a partir de R$ 800.', {
        ...contexto(msg('lead', 'demora quanto tempo?')),
      }),
    ).toContain('informou o preço sem o lead perguntar')
  })

  it('perfil sem preço: valor em reais do texto do perfil (pedido mínimo) só sai se o lead perguntar', () => {
    const semPreco = { ...PERFIL, precoAPartirDeCentavos: null }
    const objecao = msg('lead', 'Hoje a gente compra embalagem de um fornecedor aqui do bairro.')
    expect(
      problemasDaRespostaNaConversa('Entregamos em 48 horas, com pedido mínimo de R$ 300.', {
        ...contexto(objecao),
        perfil: semPreco,
      }),
    ).toContain('informou o preço sem o lead perguntar')
    expect(
      problemasDaRespostaNaConversa('Faz sentido. Vocês compram toda semana?', {
        ...contexto(objecao),
        perfil: semPreco,
      }),
    ).toEqual([])
    expect(
      problemasDaRespostaNaConversa('O pedido mínimo é de R$ 300.', {
        ...contexto(msg('lead', 'Qual o valor mínimo pra pedir?')),
        perfil: semPreco,
      }),
    ).toEqual([])
    // O valor que a pessoa responsável combinou (anotações) pode ser repetido.
    expect(
      problemasDaRespostaNaConversa('Combinado, R$ 1.200 então!', {
        ...contexto(msg('lead', 'fechado então?')),
        perfil: semPreco,
        anotacoes: 'Combinei R$1200 com ele.',
      }),
    ).toEqual([])
    // Pergunta de condição comercial libera o valor do perfil (pedido mínimo, frete).
    for (const pergunta of ['Tem pedido mínimo?', 'Vocês têm frete grátis?']) {
      expect(
        problemasDaRespostaNaConversa(
          'O pedido mínimo é de R$ 300, e acima de R$ 500 o frete sai grátis.',
          {
            ...contexto(msg('lead', pergunta)),
            perfil: semPreco,
          },
        ),
        pergunta,
      ).toEqual([])
    }
    // "mil" e "reais" por extenso: 1,5 mil é 1.500; "2 lojas" não libera "R$ 2 mil".
    const conversa = (lead: string, perfil = semPreco) => ({
      ...contexto(msg('lead', lead)),
      perfil,
    })
    expect(
      problemasDaRespostaNaConversa('Fica R$ 1,5 mil.', conversa('Ele falou em 1.500, ok?')),
    ).toEqual([])
    expect(
      problemasDaRespostaNaConversa('Fica R$ 1.500.', conversa('Ele falou em 1,5 mil, ok?')),
    ).toEqual([])
    expect(
      problemasDaRespostaNaConversa('Sai por R$ 2 mil.', conversa('Tenho 2 lojas aqui.')),
    ).toContain('informou o preço sem o lead perguntar')
    expect(
      problemasDaRespostaNaConversa('O mínimo é 300 reais.', conversa('Tenho 2 lojas aqui.')),
    ).toContain('informou o preço sem o lead perguntar')
    // Com centavos, e o valor citado pelo lead sem "R$" (cenário 37 da bancada).
    expect(
      problemasDaRespostaNaConversa('Tá valendo sim, R$ 800,00 à vista.', {
        ...contexto(msg('lead', 'Ele falou que fazia por 800 à vista. Tá valendo?')),
        perfil: semPreco,
      }),
    ).toEqual([])
  })

  it('não promete prazo da pessoa responsável nem fala em tirar o número da lista', () => {
    expect(problemasDaResposta('Beleza! A Ana fala com você na sequência.', PERFIL)).toContain(
      'promete prazo para a pessoa responsável falar',
    )
    expect(problemasDaResposta('Já já ela te chama aqui.', PERFIL)).toContain(
      'promete prazo para a pessoa responsável falar',
    )
    expect(problemasDaResposta('A Ana vai falar com você por aqui.', PERFIL)).toEqual([])
    expect(
      problemasDaResposta('Certo, vou tirar seu número da nossa lista. Desculpe.', PERFIL),
    ).toContain('fala em tirar o número de uma lista')
    expect(
      problemasDaResposta('Tudo bem, desculpe o incômodo. Não mando mais mensagens.', PERFIL),
    ).toEqual([])
  })

  it('contato que procurou o usuário: instrução própria, sem "site no Google", e verificação', async () => {
    const procurou: LeadParaOAgente = {
      nome: 'Bianca',
      categoria: null,
      cidade: null,
      temSite: false,
      procurouOUsuario: true,
    }
    const modelo = modeloSimulado([
      {
        json: {
          acao: 'responder',
          texto: 'Oi, Bianca! Vi sua loja no Google e não encontrei um site.',
          resumo: '',
        },
      },
      {
        json: {
          acao: 'responder',
          texto: 'Oi, Bianca! Faz sim, eu crio sites. O que você tem em mente?',
          resumo: '',
        },
      },
    ])
    const decisao = await decidirResposta(modelo, {
      perfil: PERFIL,
      lead: procurou,
      historico: [msg('lead', 'oi, vocês fazem site?')],
    })
    expect(decisao.acao).toMatchObject({
      acao: 'responder',
      texto: expect.stringMatching(/Faz sim/),
    })
    const { sistema } = modelo.pedidos[0]
    expect(sistema).toContain('foi ele quem procurou')
    expect(sistema).toContain('Nunca diga que você procurou, encontrou ou viu a empresa')
    expect(sistema).not.toContain('não encontramos site no Google')
    expect(sistema).not.toContain('encontrou a empresa no Google Maps')
    expect(sistema).not.toContain('uma empresa que você abordou')
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toMatch(
      /disse que procurou a empresa.*falou de site ausente/,
    )

    // empresa abordada pelo bot segue como antes
    const abordada = modeloSimulado([
      { json: { acao: 'passar_interesse', texto: '', resumo: 'x' } },
    ])
    await decidirResposta(abordada, contexto(msg('lead', 'quero proposta')))
    expect(abordada.pedidos[0].sistema).toContain('não encontramos site no Google')
    expect(abordada.pedidos[0].sistema).not.toContain('foi ele quem procurou')
  })

  it('sem preço no perfil, instrui a não falar em valores', async () => {
    const modelo = modeloSimulado([{ json: { acao: 'passar_pergunta', texto: '', resumo: '' } }])
    await decidirResposta(modelo, {
      ...contexto(msg('lead', 'quanto custa?')),
      perfil: { ...PERFIL, precoAPartirDeCentavos: null, portfolioUrl: null },
    })
    expect(modelo.pedidos[0].sistema).toMatch(/não fale em valores/)
    expect(modelo.pedidos[0].sistema).toMatch(/não mande nenhum link/)
  })
})

describe('aguardar: atendente virtual ou mensagem automática da empresa', () => {
  const EBJ =
    '*EBJ Odontologia:* Olá! No momento, posso ajudar apenas com assuntos relacionados ao atendimento odontológico da clínica'
  const MINUTO = 60_000
  const em = (
    id: string,
    autor: MensagemDoHistorico['autor'],
    texto: string,
    criadoEm: number,
  ): MensagemDoHistorico => ({ id, autor, tipo: 'texto', texto, criadoEm })
  const abertura = em('a', 'bot', 'Oi! Aqui é a Ana. Posso explicar?', 0)
  const aguardar = {
    json: { acao: 'aguardar', texto: '', resumo: 'Atendente virtual da clínica fazendo triagem.' },
  }
  const decidir = (historico: MensagemDoHistorico[]) =>
    decidirResposta(modeloSimulado([aguardar]), { perfil: PERFIL, lead: LEAD, historico })

  it('a instrução e o esquema oferecem a ação, e só para quem não é pessoa', async () => {
    const modelo = modeloSimulado([aguardar])
    await decidirResposta(modelo, {
      perfil: PERFIL,
      lead: LEAD,
      historico: [abertura, em('l1', 'lead', EBJ, MINUTO)],
    })
    const pedido = modelo.pedidos[0]
    expect(pedido.sistema).toContain('"aguardar"')
    expect(pedido.sistema).toContain('Nunca para mensagem escrita por uma pessoa')
    expect(JSON.stringify(pedido.esquemaJson)).toContain('aguardar')
    expect(lerSaidaDoModelo(aguardar.json)).toMatchObject({ acao: 'aguardar' })
  })

  it('logo depois da abordagem e sem conversa humana antes: aguarda', async () => {
    const decisao = await decidir([abertura, em('l1', 'lead', EBJ, MINUTO)])
    expect(decisao.acao).toEqual({
      acao: 'aguardar',
      motivo: 'Atendente virtual da clínica fazendo triagem.',
    })
  })

  it('fora da janela da resposta automática: vira passagem ao usuário', async () => {
    const decisao = await decidir([abertura, em('l1', 'lead', EBJ, 2 * 60 * MINUTO)])
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'possivel_mensagem_automatica' })
    if (decisao.acao.acao === 'passar') expect(decisao.acao.resumo).toContain('EBJ Odontologia')
  })

  it('pessoa escreveu depois da automática, na mesma leva: vira passagem ao usuário', async () => {
    const decisao = await decidir([
      abertura,
      em('l1', 'lead', EBJ, MINUTO),
      em('l2', 'lead', 'Oi, sou a dentista. Do que se trata?', 40 * MINUTO),
    ])
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'possivel_mensagem_automatica' })
  })

  it('depois de mensagem humana do lead: vira passagem ao usuário', async () => {
    const decisao = await decidir([
      abertura,
      em('l1', 'lead', 'Oi, pode falar', MINUTO),
      em('b2', 'bot', 'A Ana cria sites para clínicas. Quer saber mais?', 2 * MINUTO),
      em('l2', 'lead', EBJ, 3 * MINUTO),
    ])
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'possivel_mensagem_automatica' })
  })
})

describe('lead que só agradece', () => {
  // Caso real (23/11/2026): depois de uma retomada, o lead mandou "Bom dia" e "Obrigado", e o bot
  // repetiu a pergunta.
  const RETOMADA = msg('bot', 'Você já tem alguma forma de receber pedidos de horário online hoje?')

  it('recusa nova pergunta e decide de novo', async () => {
    const modelo = modeloSimulado([
      {
        json: {
          acao: 'responder',
          texto: 'Bom dia! Você chegou a ver se já recebe pedidos de horário online?',
          resumo: '',
        },
      },
      {
        json: { acao: 'responder', texto: 'Bom dia! Qualquer coisa, estou por aqui.', resumo: '' },
      },
    ])
    const decisao = await decidirResposta(
      modelo,
      contexto(RETOMADA, msg('lead', 'Bom dia'), msg('lead', 'Obrigado')),
    )
    expect(decisao.acao).toEqual({
      acao: 'responder',
      texto: 'Bom dia! Qualquer coisa, estou por aqui.',
    })
    expect(modelo.pedidos[1].mensagens.at(-1)?.texto).toMatch(/só agradecer/)
  })

  it('pergunta depois de uma saudação sozinha continua valendo', () => {
    expect(
      problemasDaRespostaNaConversa('Bom dia! Como vocês recebem clientes hoje?', {
        perfil: PERFIL,
        lead: LEAD,
        historico: [ABERTURA, msg('lead', 'Bom dia')],
      }),
    ).toEqual([])
  })
})

describe('fala de passagem e travas da conversa (tema 4 das melhorias do feedback)', () => {
  // 08/12/2026, horário de Brasília (UTC-3).
  const DIA = Date.UTC(2026, 11, 8, 12, 0)
  const MIN = 60_000
  function em(minutos: number, autor: MensagemDoHistorico['autor'], texto: string) {
    seq += 1
    return { id: `t${seq}`, autor, tipo: 'texto' as const, texto, criadoEm: DIA + minutos * MIN }
  }
  const PERFIL_WESLEI: PerfilParaOAgente = { ...PERFIL, nomeDeApresentacao: 'Weslei' }
  const longa = [
    em(
      0,
      'bot',
      'Boa tarde! Aqui é o Weslei, crio sites para barbearias de Campinas. Posso explicar?',
    ),
    em(5, 'lead', 'Pode sim, como funciona?'),
    em(6, 'bot', 'Monto o site com os serviços e o link de agendamento. Quer ver exemplos?'),
    em(9, 'lead', 'Quero um orçamento para a minha barbearia'),
  ]

  it('a decisão escreve a fala de passagem, que vai junto com a passagem', async () => {
    const fala = 'Perfeito, vou preparar um orçamento para a barbearia e te mando por aqui.'
    const decisao = await decidirResposta(
      modeloSimulado([
        { json: { acao: 'passar_interesse', texto: fala, resumo: 'Quer orçamento' } },
      ]),
      { perfil: PERFIL_WESLEI, lead: LEAD, historico: longa },
    )
    expect(decisao.acao).toEqual({
      acao: 'passar',
      motivo: 'interesse',
      resumo: 'Quer orçamento',
      fala,
    })
  })

  it('fala recusada duas vezes: a passagem segue sem fala, para o aviso de reserva', async () => {
    const modelo = modeloSimulado([
      {
        json: {
          acao: 'passar_interesse',
          texto: 'Olá, tudo bem? Vou estar mandando mensagem para o Weslei estar lidando com você!',
          resumo: 'Quer orçamento',
        },
      },
      {
        json: {
          acao: 'passar_interesse',
          texto: 'Já já te mando o orçamento!',
          resumo: 'Quer orçamento',
        },
      },
    ])
    const decisao = await decidirResposta(modelo, {
      perfil: PERFIL_WESLEI,
      lead: LEAD,
      historico: longa,
    })
    expect(decisao.acao).toEqual({ acao: 'passar', motivo: 'interesse', resumo: 'Quer orçamento' })
    const correcao = modelo.pedidos[1].mensagens.at(-1)?.texto ?? ''
    expect(correcao).toMatch(/citou o próprio nome/)
    expect(correcao).toMatch(/saudação na passagem/)
    expect(correcao).toMatch(/gerundismo/)
  })

  it('fala de passagem: saudação no começo é recusada em qualquer dia', () => {
    // A conversa de ontem: sem troca no mesmo dia, a resposta comum poderia cumprimentar.
    const ontem = [longa[0]!, em(5, 'lead', 'Quero um orçamento')].map((m) => ({
      ...m,
      criadoEm: m.criadoEm - 24 * 60 * MIN,
    }))
    const contextoDeOntem = { perfil: PERFIL_WESLEI, lead: LEAD, historico: ontem, agora: DIA }
    const texto = 'Bom dia! Perfeito, vou preparar o orçamento e te mando por aqui.'
    expect(problemasDaRespostaNaConversa(texto, contextoDeOntem)).toEqual([])
    expect(problemasDaFalaDePassagem(texto, contextoDeOntem)).toEqual([
      expect.stringMatching(/saudação na passagem/),
    ])
  })

  it('trava do nome: recusa depois da primeira mensagem, salvo "quem fala?" ou nome da empresa', () => {
    const conversa = (ultima: string) => ({
      perfil: PERFIL_WESLEI,
      lead: { ...LEAD, nome: 'Barbearia do Weslei' },
      historico: [longa[0]!, em(30, 'lead', ultima)],
    })
    expect(
      problemasDaRespostaNaConversa('Aqui é o Weslei, combinado.', conversa('Pode ser')),
    ).toContainEqual(expect.stringMatching(/citou o próprio nome/))
    // O lead tratou o contato como paciente: desfazer o engano pode levar o nome.
    expect(
      problemasDaRespostaNaConversa(
        'Não sou paciente, sou o Weslei e crio sites. Com quem eu falo sobre isso?',
        conversa('O que você busca para o seu sorriso?'),
      ),
    ).toEqual([])
    // Limite: o lead perguntou quem fala; e o nome da empresa do lead não conta.
    expect(
      problemasDaRespostaNaConversa('Aqui é o Weslei, crio sites.', conversa('Quem fala?')),
    ).toEqual([])
    expect(
      problemasDaRespostaNaConversa(
        'Faz sentido para a Barbearia do Weslei.',
        conversa('Pode ser'),
      ),
    ).toEqual([])
  })

  it('trava da saudação: recusa só quando já houve troca de mensagens hoje', () => {
    const contexto = (historico: MensagemDoHistorico[]) => ({
      perfil: PERFIL,
      lead: LEAD,
      historico,
    })
    expect(
      problemasDaRespostaNaConversa('Oi, tudo bem? Posso te mostrar?', contexto(longa)),
    ).toContainEqual(expect.stringMatching(/saudação no meio da conversa/))
    // Limite: a primeira resposta ao "boa tarde" do lead, no dia, pode cumprimentar de volta.
    expect(
      problemasDaRespostaNaConversa(
        'Boa tarde! Posso te mostrar?',
        contexto([longa[0]!, em(5, 'lead', 'Boa tarde')]),
      ),
    ).toEqual([])
  })

  it('trava do gerundismo', () => {
    const conversa = { perfil: PERFIL, lead: LEAD, historico: [ABERTURA, msg('lead', 'ok')] }
    expect(
      problemasDaRespostaNaConversa('Vou estar te mandando os detalhes.', conversa),
    ).toContainEqual(expect.stringMatching(/gerundismo/))
    // Limite: o presente contínuo vale.
    expect(problemasDaRespostaNaConversa('Estou mandando os detalhes.', conversa)).toEqual([])
  })
})

describe('ensino do vendedor na decisão (temas 3, 5 e 8 das melhorias do feedback)', () => {
  const ENSINADO: PerfilParaOAgente = {
    ...PERFIL,
    respostasDaEntrevista: {
      apresentacao: 'Ana',
      oferta: 'Sites e agendamento, veja https://anasites.exemplo.com.br/x',
    },
    comoEuFalo: 'Trato todo mundo por você.',
    garantia: 'Garantia de 90 dias para ajustes.',
    condicoes: 'Pix ou cartão em até 3x de R$ 300.',
    materialParaEnviar:
      'Proposta modelo: https://anasites.exemplo.com.br/proposta e catálogo em https://drive.exemplo.com/catalogo',
    perguntasFrequentes: [
      { pergunta: 'Vocês fazem logo?', resposta: 'Faço sim, junto com o site.' },
    ],
  }

  it('o prompt leva só o que foi preenchido; a abertura não leva o material nem as perguntas', () => {
    const simples = instrucoesDaDecisao(PERFIL, LEAD)
    expect(simples).not.toContain('O que eu ensinei')
    expect(simples).not.toContain('Como eu falo')
    expect(simples).not.toContain('Tom da campanha')
    const completo = instrucoesDaDecisao(ENSINADO, LEAD, null, undefined, {
      estilo: 'proximo',
      fatosDoLead: ['Usa agenda de papel'],
    })
    expect(completo).toContain('- O que eu vendo: Sites e agendamento, veja')
    expect(completo).not.toContain('anasites.exemplo.com.br/x')
    expect(completo).toContain('P: Vocês fazem logo?')
    expect(completo).toContain('Trato todo mundo por você.')
    expect(completo).toContain('Tom da campanha (Próximo)')
    expect(completo).toContain('- Usa agenda de papel')
    expect(
      instrucoesDaDecisao(ENSINADO, LEAD, null, undefined, { mensagemPropria: true }),
    ).toContain('acompanhe o tom dela')
  })

  it('aceita o link do material, a garantia e as condições ensinadas; promessa continua recusada', () => {
    const conversa = { ...contexto(msg('lead', 'parcela? tem garantia?')), perfil: ENSINADO }
    expect(
      problemasDaRespostaNaConversa(
        'Parcelo em até 3x de R$ 300 e tenho garantia de 90 dias. A proposta: https://drive.exemplo.com/catalogo',
        conversa,
      ),
    ).toEqual([])
    expect(problemasDaResposta('Veja https://outro.com', ENSINADO)[0]).toMatch(/link não permitido/)
    expect(problemasDaResposta('Garanto que vai vender mais.', ENSINADO)).toContain(
      'promete resultado',
    )
  })

  it('a ficha entra depois da resposta; nota sem ficha e falta de site de quem tem rede social são recusadas', () => {
    const comFicha = { ...LEAD, nota: 4.8, avaliacoes: 120 }
    expect(instrucoesDaDecisao(PERFIL, comFicha)).toContain('- Nota no Google: 4,8')
    expect(instrucoesDaDecisao(PERFIL, LEAD)).not.toContain('Ficha da empresa')
    const elogio = 'Vi que vocês têm ótimas avaliações, faz sentido ter um site.'
    expect(problemasDaRespostaNaConversa(elogio, contexto(msg('lead', 'como assim?')))).toContain(
      'citou nota ou avaliações que não estão na ficha da empresa',
    )
    expect(
      problemasDaRespostaNaConversa(elogio, {
        ...contexto(msg('lead', 'como assim?')),
        lead: comFicha,
      }),
    ).toEqual([])
    expect(
      problemasDaRespostaNaConversa('Vocês ainda não têm site, certo?', {
        ...contexto(msg('lead', 'como assim?')),
        lead: { ...LEAD, temSite: true, classificacaoDeSite: 'so_rede_social' },
      }),
    ).toContain('falou em falta de site, mas a empresa tem site ou está em rede social')
  })

  it('devolve os fatos do lead mesmo quando a resposta é recusada e a conversa passa', async () => {
    const fatos = ['Usa agenda de papel', 'Quem decide é a sócia']
    const modelo = modeloSimulado([
      { json: { acao: 'responder', texto: 'Veja https://outro.com', resumo: '', fatos } },
      { json: { acao: 'responder', texto: 'Veja https://outro.com', resumo: '', fatos } },
    ])
    const decisao = await decidirResposta(modelo, contexto(msg('lead', 'a sócia que decide')))
    expect(decisao.acao).toMatchObject({ acao: 'passar', motivo: 'pergunta_fora_do_perfil' })
    expect(decisao.fatosDoLead).toEqual(fatos)
    expect(lerSaidaDoModelo({ acao: 'responder', texto: 'oi', resumo: '' })).not.toHaveProperty(
      'fatos',
    )
  })
})
