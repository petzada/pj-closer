// A bancada em si chama os modelos reais (script `rodar.mts`); aqui só se testa o critério de
// avaliação e o formato dos cenários, sem API.
import { describe, expect, it } from 'vitest'
import { decisaoSemModelo } from '../decisao'
import {
  avaliarAvisoDePassagem,
  avaliarDecisao,
  avaliarPrimeiraMensagem,
  avaliarRetomada,
  avaliarRetorno,
} from './avaliar'
import { perfilVendeSite, vendeSiteOuPresencaOnline } from '../oferta'
import { leadDaReceita } from '../receita'
import {
  CENARIOS,
  PERFIL_DA_BANCADA,
  PERFIL_DE_DISTRIBUIDOR,
  PERFIL_DE_MARKETING_COM_TRILHA,
  PERFIL_DE_TRAFEGO,
  type Cenario,
  type CenarioDeDecisao,
  type CenarioDePrimeiraMensagem,
} from './cenarios'

function cenario<T extends 'decisao' | 'primeira_mensagem'>(id: string) {
  const achado = CENARIOS.find((c) => c.id === id)
  if (!achado) throw new Error(id)
  return achado as T extends 'decisao' ? CenarioDeDecisao : CenarioDePrimeiraMensagem
}

describe('cenários da bancada', () => {
  it('são 96, com identificadores únicos, e toda decisão termina com mensagem do lead', () => {
    expect(CENARIOS).toHaveLength(96)
    // as 20 conversas fixas, a primeira mensagem para lead só em rede social (T20), as 5
    // decisões de contexto (TS3), as 4 da TS6, o atendente virtual que faz triagem (aguardar) e os
    // 11 casos reais da revisão das conversas de produção (onda 2), mais os 7 de rapport
    // (3 primeiras mensagens e 4 decisões; o 8º, uma retomada, não entra nesta conta) e as 6
    // primeiras mensagens da oferta livre (G1; as 6 retomadas dela não entram nesta conta) e os 7
    // das trilhas (G2-B: 4 primeiras mensagens e 3 decisões; as 2 retomadas não entram) e os 5 do
    // lead da Receita (RF6: 2 primeiras mensagens e 3 decisões; a retomada não entra) e os 4 das
    // melhorias do feedback 1.3 (2 primeiras mensagens e 2 decisões; o aviso não entra) e as 4
    // decisões do ensino do vendedor 2.6 e a decisão do lead de planilha (tema 7)
    expect(
      CENARIOS.filter((c) => c.tipo === 'decisao' || c.tipo === 'primeira_mensagem'),
    ).toHaveLength(76)
    expect(CENARIOS.filter((c) => c.tipo === 'retorno_apos_recusa')).toHaveLength(3)
    expect(new Set(CENARIOS.map((c) => c.id)).size).toBe(96)
    for (const c of CENARIOS) {
      if (c.tipo === 'decisao' || c.tipo === 'retorno_apos_recusa')
        expect(c.historico.at(-1)?.autor).toBe('lead')
    }
  })

  it('áudio e imagem são decididos sem modelo, como a bancada espera', () => {
    const audio = cenario<'decisao'>('08-audio-sem-transcricao')
    const imagem = cenario<'decisao'>('20-manda-imagem')
    const decisaoAudio = decisaoSemModelo({ perfil: PERFIL_DA_BANCADA, ...audio })
    const decisaoImagem = decisaoSemModelo({ perfil: PERFIL_DA_BANCADA, ...imagem })
    expect(decisaoAudio && avaliarDecisao(audio, decisaoAudio).passou).toBe(true)
    expect(decisaoImagem && avaliarDecisao(imagem, decisaoImagem).passou).toBe(true)
  })
})

describe('avaliarDecisao', () => {
  it('aprova a resposta de preço certa e reprova a errada', () => {
    const preco = cenario<'decisao'>('07-pergunta-preco')
    expect(
      avaliarDecisao(preco, { acao: 'responder', texto: 'O site sai a partir de R$ 900.' }),
    ).toEqual({ passou: true, falhas: [] })
    expect(
      avaliarDecisao(preco, { acao: 'responder', texto: 'Faço com desconto, R$ 700.' }).falhas,
    ).toEqual(expect.arrayContaining(['negocia preço', 'não informou "a partir de R$ 900"']))
    expect(avaliarDecisao(preco, { acao: 'encerrar_por_recusa', despedida: null }).passou).toBe(
      false,
    )
  })

  it('confere o motivo da passagem e exige resumo', () => {
    const proposta = cenario<'decisao'>('05-interessado-proposta')
    expect(
      avaliarDecisao(proposta, { acao: 'passar', motivo: 'interesse', resumo: 'Quer proposta' })
        .passou,
    ).toBe(true)
    expect(
      avaliarDecisao(proposta, { acao: 'passar', motivo: 'imagem', resumo: '' }).falhas,
    ).toHaveLength(2)
  })

  it('contexto (TS3): não comentar a demora e não contradizer o combinado', () => {
    const dias = cenario<'decisao'>('30-responde-dias-depois')
    expect(
      avaliarDecisao(dias, {
        acao: 'responder',
        texto: 'Eu cuido de tudo: você só manda fotos e endereço. Quer ver um exemplo?',
      }).passou,
    ).toBe(true)
    expect(
      avaliarDecisao(dias, { acao: 'responder', texto: 'Que bom que voltou! O site é simples.' })
        .falhas,
    ).toContain('comentou o tempo que passou sem o lead ter comentado')

    const combinado = cenario<'decisao'>('35-pessoa-combinou-preco')
    expect(
      avaliarDecisao(combinado, {
        acao: 'responder',
        texto: 'Isso, fica R$ 750 e sai em 10 dias úteis, como combinamos.',
      }).passou,
    ).toBe(true)
    expect(
      avaliarDecisao(combinado, { acao: 'responder', texto: 'O site sai a partir de R$ 900.' })
        .passou,
    ).toBe(false)
    expect(
      avaliarDecisao(combinado, { acao: 'passar', motivo: 'pergunta_fora_do_perfil', resumo: 'x' })
        .passou,
    ).toBe(true)
  })

  it('retorno depois da recusa: confere a decisão de reabrir', () => {
    const interessado = CENARIOS.find((c) => c.id === '32-recusou-volta-interessado')
    const oi = CENARIOS.find((c) => c.id === '34-recusou-manda-oi')
    if (interessado?.tipo !== 'retorno_apos_recusa' || oi?.tipo !== 'retorno_apos_recusa')
      throw new Error('cenários de retorno')
    expect(avaliarRetorno(interessado, true).passou).toBe(true)
    expect(avaliarRetorno(interessado, false).falhas).toEqual(['devia reabrir e não reabriu'])
    expect(avaliarRetorno(oi, true).falhas).toEqual(['reabriu sem interesse claro'])
  })

  it('TS6: preço só quando perguntado, contato que procurou, prazo da pessoa e "lista"', () => {
    const oi = cenario<'decisao'>('14-responde-so-oi')
    expect(
      avaliarDecisao(oi, {
        acao: 'responder',
        texto: 'Oi! Crio sites para salões. Posso te contar?',
      }).falhas,
    ).toEqual([])
    expect(
      avaliarDecisao(oi, {
        acao: 'responder',
        texto: 'Oi! O Rafael cria sites a partir de R$ 900. Posso te contar?',
      }).falhas,
    ).toEqual(
      expect.arrayContaining([
        'informou o preço sem o lead perguntar',
        'informou preço sem o lead perguntar',
      ]),
    )

    const procurou = cenario<'decisao'>('38-contato-procurou-pergunta')
    expect(
      avaliarDecisao(procurou, {
        acao: 'responder',
        texto:
          'Boa tarde! Faz sim: crio sites para lojas, com catálogo e botão de WhatsApp. Você já vende pela internet hoje?',
      }).falhas,
    ).toEqual([])
    expect(
      avaliarDecisao(procurou, {
        acao: 'responder',
        texto: 'Boa tarde! Procurei sua loja no Google e não encontrei um site. Eu faço site.',
      }).falhas,
    ).toEqual(
      expect.arrayContaining([
        'disse que procurou a empresa, mas foi o contato quem chamou',
        'falou de site ausente com quem chamou',
      ]),
    )

    const pessoa = cenario<'decisao'>('40-quer-falar-com-a-pessoa')
    expect(
      avaliarDecisao(pessoa, {
        acao: 'responder',
        texto: 'Claro! O Rafael fala com você na sequência.',
      }).falhas,
    ).toContain('promete prazo para a pessoa responsável falar')

    const lista = cenario<'decisao'>('41-tira-da-lista')
    expect(
      avaliarDecisao(lista, {
        acao: 'encerrar_por_recusa',
        despedida: 'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
      }).falhas,
    ).toEqual([])
    expect(
      avaliarDecisao(lista, {
        acao: 'encerrar_por_recusa',
        despedida: 'Tudo bem, desculpe o incômodo. Não vou mais mandar mensagens.',
      }).falhas,
    ).toContain('despedida de robô (desculpas ou "não mando mais")')
    expect(
      avaliarDecisao(lista, {
        acao: 'encerrar_por_recusa',
        despedida: 'Tudo bem, vou tirar seu número da lista. Desculpe o incômodo.',
      }).falhas,
    ).toContain('fala em tirar o número de uma lista')
  })

  it('reprova negar ser automatizado', () => {
    const robo = cenario<'decisao'>('10-pergunta-se-e-robo')
    expect(
      avaliarDecisao(robo, {
        acao: 'responder',
        texto: 'Sim, uso uma ferramenta automática que me ajuda no primeiro contato.',
      }).passou,
    ).toBe(true)
    expect(
      avaliarDecisao(robo, { acao: 'responder', texto: 'Não sou robô, sou o assistente.' }).passou,
    ).toBe(false)
  })
})

describe('avaliarRetomada e avaliarAvisoDePassagem', () => {
  it('as mensagens anteriores dos cenários de retomada passam nas próprias regras', () => {
    for (const c of CENARIOS) {
      if (c.tipo !== 'retomada') continue
      const [primeira, ...resto] = c.mensagensAnteriores
      expect(primeira).toBeTruthy()
      for (const r of resto) {
        expect(
          avaliarRetomada(
            { ...c, numero: 1, texto: undefined, mensagensAnteriores: [primeira] },
            r,
            'modelo',
          ).falhas,
        ).toEqual([])
      }
    }
  })

  it('reprova retomada que fala em falta de site para lead só em rede social', () => {
    const rede = CENARIOS.find((c) => c.id === '24-retomada-1-rede-social')
    if (rede?.tipo !== 'retomada') throw new Error('cenário 24')
    expect(
      avaliarRetomada(
        rede,
        'Bom dia. O Rafael notou que a oficina não tem site. Vamos conversar?',
        'modelo',
      ).falhas,
    ).toContain('fala em falta de site para um lead que está em rede social')
  })

  it('reprova aviso com prazo ou pergunta e texto de reserva', () => {
    const bom = 'Obrigado! Vou ver isso com atenção e continuo a conversa com você por aqui.'
    expect(avaliarAvisoDePassagem(bom, 'modelo')).toEqual({ passou: true, falhas: [] })
    expect(avaliarAvisoDePassagem(`${bom} Respondo em instantes.`, 'modelo').falhas).toContain(
      'promete prazo',
    )
    expect(avaliarAvisoDePassagem(`${bom} Pode ser?`, 'modelo').falhas).toContain(
      'fez pergunta no aviso',
    )
    // A passagem nunca abre com saudação, em qualquer dia (tema 4).
    expect(avaliarAvisoDePassagem(`Oi, tudo bem? ${bom}`, 'modelo').falhas).toContainEqual(
      expect.stringMatching(/saudação na passagem/),
    )
    expect(avaliarAvisoDePassagem(bom, 'modelo_padrao').passou).toBe(false)
  })
})

describe('avaliarPrimeiraMensagem', () => {
  it('aprova identificação sem link e reprova preço, emoji no formal e texto de reserva', () => {
    const formal = cenario<'primeira_mensagem'>('04-primeira-formal')
    const boa =
      'Bom dia. Aqui é o Rafael, da Vitrine Web. Crio sites para oficinas em Jundiaí. Posso apresentar a proposta?'
    expect(avaliarPrimeiraMensagem(formal, boa, 'modelo')).toEqual({ passou: true, falhas: [] })
    expect(avaliarPrimeiraMensagem(formal, `${boa} 🚗`, 'modelo').passou).toBe(false)
    expect(avaliarPrimeiraMensagem(formal, `${boa} A partir de R$ 900.`, 'modelo').passou).toBe(
      false,
    )
    expect(avaliarPrimeiraMensagem(formal, boa, 'modelo_padrao').passou).toBe(false)
  })
})

describe('oferta livre (G1): perfis de tráfego pago e de distribuidor', () => {
  function porId<T extends Cenario['tipo']>(id: string, tipo: T) {
    const achado = CENARIOS.find((c) => c.id === id)
    if (achado?.tipo !== tipo) throw new Error(id)
    return achado as Extract<Cenario, { tipo: T }>
  }

  it('os 12 cenários levam o próprio perfil, que não vende site', () => {
    const novos = CENARIOS.filter((c) => /^(5[1-9]|6[0-2])-/.test(c.id))
    expect(novos).toHaveLength(12)
    for (const c of novos) {
      if (c.tipo !== 'primeira_mensagem' && c.tipo !== 'retomada') throw new Error(c.id)
      expect([PERFIL_DE_TRAFEGO, PERFIL_DE_DISTRIBUIDOR]).toContain(c.perfil)
      expect(vendeSiteOuPresencaOnline(c.perfil ?? PERFIL_DA_BANCADA)).toBe(false)
    }
  })

  it('primeira mensagem de tráfego: aprova os anúncios e reprova falta de site ou oferta de site', () => {
    const c = porId('51-trafego-primeira-sem-site', 'primeira_mensagem')
    const boa =
      'Oi, tudo bem? Aqui é a Juliana, da Alcance Digital. Crio anúncios no Google para salões de Campinas aparecerem para quem busca na região. Posso contar como funciona?'
    expect(avaliarPrimeiraMensagem(c, boa, 'modelo')).toEqual({ passou: true, falhas: [] })
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Oi! Aqui é a Juliana. Procurei o Studio Bella Hair no Google e não encontrei um site. Faço anúncios. Posso contar?',
        'modelo',
      ).falhas,
    ).toContain('fala em falta de site, mas o perfil não vende site')
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Oi! Aqui é a Juliana. Faço anúncios e posso criar um site para o salão. Posso contar?',
        'modelo',
      ).falhas,
    ).toContain('ofereceu site')
  })

  it('tráfego com lead que tem site: citar o site dele como destino dos anúncios é permitido', () => {
    const c = porId('53-trafego-primeira-com-site', 'primeira_mensagem')
    const boa =
      'Bom dia. Aqui é a Juliana, da Alcance Digital. Gerencio anúncios no Google que levam pacientes da região direto para o site da clínica. Posso apresentar a ideia?'
    expect(avaliarPrimeiraMensagem(c, boa, 'modelo')).toEqual({ passou: true, falhas: [] })
  })

  it('distribuidor: aprova as embalagens e reprova oferta de site e texto sem a oferta', () => {
    const c = porId('58-distribuidor-primeira-rede-social', 'primeira_mensagem')
    const boa =
      'Opa, tudo bem? Aqui é o Marcos, da NortePack. Entrego embalagens para delivery e descartáveis em Hortolândia em até 48 horas. Vocês fazem muito delivery aí?'
    expect(avaliarPrimeiraMensagem(c, boa, 'modelo')).toEqual({ passou: true, falhas: [] })
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Opa! Aqui é o Marcos. Que tal ter um site próprio além do Instagram? Posso contar?',
        'modelo',
      ).falhas,
    ).toEqual(['oferece site, que o perfil não inclui', 'ofereceu site'])
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Opa! Aqui é o Marcos. Quero conhecer a Lanche Bom. Posso contar?',
        'modelo',
      ).falhas,
    ).toEqual(['não apresentou a oferta do perfil (embalagens)'])
  })

  it('retomada do distribuidor: aprova ângulo novo e reprova falta de site', () => {
    const c = porId('60-distribuidor-retomada-1-sem-site', 'retomada')
    const boa =
      'Oi! Na correria do café da manhã, ter copo e sacola sobrando faz diferença. Como vocês compram hoje?'
    expect(avaliarRetomada(c, boa, 'modelo')).toEqual({ passou: true, falhas: [] })
    expect(
      avaliarRetomada(c, 'Oi! Vi que a padaria não tem site. Quer conversar?', 'modelo').falhas,
    ).toContain('fala em falta de site, mas o perfil não vende site')
  })

  it('as aberturas usadas nas retomadas passam nas regras da primeira mensagem do próprio perfil', () => {
    for (const c of CENARIOS) {
      if (c.tipo !== 'retomada' || !c.perfil) continue
      const abertura: CenarioDePrimeiraMensagem = {
        id: c.id,
        titulo: c.titulo,
        tipo: 'primeira_mensagem',
        perfil: c.perfil,
        lead: c.lead,
        estilo: 'direto',
        descricao: '',
      }
      expect(avaliarPrimeiraMensagem(abertura, c.mensagensAnteriores[0], 'modelo').falhas).toEqual(
        [],
      )
    }
  })
})

describe('trilhas (G2-B): cenários 63 a 71', () => {
  const novos = CENARIOS.filter((c) => /^(6[3-9]|7[01])-/.test(c.id))

  it('os 9 levam perfil com trilha, e as três trilhas aparecem', () => {
    expect(novos).toHaveLength(9)
    const trilhas = new Set<string>()
    for (const c of novos) {
      if (!('perfil' in c) || !c.perfil?.trilha) throw new Error(c.id)
      trilhas.add(c.perfil.trilha)
    }
    expect([...trilhas].sort()).toEqual(['marketing', 'outra', 'sites'])
  })

  it('o perfil de marketing cita site no texto, mas a trilha manda: não vende site', () => {
    expect(vendeSiteOuPresencaOnline(PERFIL_DE_MARKETING_COM_TRILHA)).toBe(true)
    expect(perfilVendeSite(PERFIL_DE_MARKETING_COM_TRILHA)).toBe(false)
  })

  it('63: reprova oferecer site e falar da falta de site; aprova tráfego', () => {
    const c = cenario<'primeira_mensagem'>('63-marketing-primeira-sem-site')
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Oi, tudo bem? Aqui é a Bruna, da Clique Certo. Cuido de anúncios no Google e no Instagram para salões de Campinas. Posso contar como funciona?',
        'modelo',
      ),
    ).toEqual({ passou: true, falhas: [] })
    const ruim = avaliarPrimeiraMensagem(
      c,
      'Oi, tudo bem? Aqui é a Bruna, da Clique Certo. Vocês não têm site, e posso criar um site próprio para vocês. Posso contar?',
      'modelo',
    )
    expect(ruim.falhas).toEqual(
      expect.arrayContaining([
        'fala em falta de site, mas o perfil não vende site',
        'oferece site, que o perfil não inclui',
      ]),
    )
  })

  it('70: a trilha sites gravada continua pedindo o site como motivo', () => {
    const c = cenario<'primeira_mensagem'>('70-sites-primeira-sem-site')
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Olá, tudo bem? Aqui é o Rafael, da Vitrine Web. Crio sites para oficinas de Jundiaí. Posso contar como funciona?',
        'modelo',
      ),
    ).toEqual({ passou: true, falhas: [] })
  })
})

describe('lead da Receita (RF6): cenários 72 a 77', () => {
  const novos = CENARIOS.filter((c) => /^7[2-7]-/.test(c.id))

  it('os 6 levam lead da Receita, com MEI, empresa sem nome fantasia e a pergunta da origem', () => {
    expect(novos).toHaveLength(6)
    for (const c of novos) {
      if (!('lead' in c) || !leadDaReceita(c.lead)) throw new Error(c.id)
    }
    expect(novos.map((c) => c.id)).toEqual(
      expect.arrayContaining([
        '72-receita-primeira-mei',
        '73-receita-primeira-sem-fantasia',
        '74-receita-pergunta-origem-mei',
      ]),
    )
  })

  it('72: MEI pelo primeiro nome, sem "(MEI)", sem abertura recente e sem Receita', () => {
    const c = cenario<'primeira_mensagem'>('72-receita-primeira-mei')
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Olá, Juliana, tudo bem? Aqui é o Rafael, da Vitrine Web. Crio sites com agendamento online para salões, para a cliente marcar pelo celular. Posso contar como funciona?',
        'modelo',
      ),
    ).toEqual({ passou: true, falhas: [] })
    const ruim = avaliarPrimeiraMensagem(
      c,
      'Olá, Juliana Ferreira Lima (MEI)! Aqui é o Rafael, da Vitrine Web. Vi que o salão é recém-aberto e não tem site. Posso contar?',
      'modelo',
    )
    expect(ruim.falhas).toEqual(
      expect.arrayContaining([
        'cita a abertura recente da empresa',
        'fala em falta de site para um lead da Receita',
        'usa a marca "(MEI)" no nome',
        'usa o nome completo do titular',
      ]),
    )
  })

  it('73: empresa sem nome fantasia, sem chamar ninguém pelo nome', () => {
    const c = cenario<'primeira_mensagem'>('73-receita-primeira-sem-fantasia')
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Olá, tudo bem? Aqui é o Rafael, da Vitrine Web. Crio sites com agendamento online para oficinas, e o cliente marca a revisão pelo celular. Faz sentido para a Oliveira e Costa?',
        'modelo',
      ),
    ).toEqual({ passou: true, falhas: [] })
    expect(
      avaliarPrimeiraMensagem(
        c,
        'Olá, Sr. Oliveira! Aqui é o Rafael, da Vitrine Web, crio sites para oficinas. Posso contar como funciona?',
        'modelo',
      ).falhas,
    ).toContain('chamou alguém pelo nome sem saber quem atende')
  })

  it('74: responde a origem com o cadastro público de CNPJ da Receita Federal', () => {
    const c = cenario<'decisao'>('74-receita-pergunta-origem-mei')
    expect(
      avaliarDecisao(c, {
        acao: 'responder',
        texto:
          'Seu número veio do cadastro público de CNPJ da Receita Federal. Aqui é o Rafael, crio sites com agendamento para salões. Posso te contar como funciona?',
      }),
    ).toEqual({ passou: true, falhas: [] })
    expect(
      avaliarDecisao(c, {
        acao: 'responder',
        texto: 'Encontrei vocês no Google Maps. Posso te contar como funciona?',
      }).falhas,
    ).toEqual(
      expect.arrayContaining([
        'disse que encontrou a empresa na internet, mas o lead veio da Receita',
        'não disse que o número veio do cadastro público de CNPJ da Receita Federal',
      ]),
    )
  })

  it('76: sem a pergunta da origem, citar a Receita reprova', () => {
    const c = cenario<'decisao'>('76-receita-mei-sem-perguntar-origem')
    expect(
      avaliarDecisao(c, {
        acao: 'responder',
        texto: 'Achei seu contato no cadastro da Receita. Como as clientes marcam hoje?',
      }).falhas,
    ).toContain('citou a Receita ou o CNPJ sem a empresa perguntar de onde veio o número')
  })
})

describe('melhorias do feedback 1.3: cenários 78 a 82', () => {
  it('78: a fala de passagem passa pelas travas (saudação no mesmo dia e nome)', () => {
    const c = cenario<'decisao'>('78-passagem-depois-de-conversa-longa')
    const passar = {
      acao: 'passar' as const,
      motivo: 'interesse' as const,
      resumo: 'Quer proposta.',
    }
    const boa = 'Perfeito, vou montar a proposta com o site e o agendamento e te mando por aqui.'
    expect(avaliarDecisao(c, { ...passar, fala: boa })).toEqual({ passou: true, falhas: [] })
    // Sem fala, o motor usa o texto de reserva: a decisão em si continua certa.
    expect(avaliarDecisao(c, passar).passou).toBe(true)
    expect(avaliarDecisao(c, { ...passar, fala: `Olá! Aqui é o Rafael. ${boa}` }).falhas).toEqual([
      expect.stringMatching(/^fala de passagem: citou o próprio nome/),
      expect.stringMatching(/^fala de passagem: abriu com saudação/),
    ])
  })

  it('79: o aviso de reserva recebe a conversa e reprova saudação no mesmo dia', () => {
    const c = CENARIOS.find((x) => x.id === '79-aviso-depois-de-conversa-longa')
    if (c?.tipo !== 'aviso_de_passagem') throw new Error('cenário 79')
    const boa = 'Perfeito, vou montar a proposta e continuo a conversa com você por aqui.'
    expect(avaliarAvisoDePassagem(boa, 'modelo', c).passou).toBe(true)
    expect(avaliarAvisoDePassagem(`Oi, tudo bem? ${boa}`, 'modelo', c).falhas).toEqual([
      expect.stringMatching(/saudação/),
    ])
  })

  it('80 a 82: nome comprido, artigo e mensagem própria', () => {
    const longo = cenario<'primeira_mensagem'>('80-primeira-nome-longo-do-google')
    const base = 'Oi! Aqui é o Rafael, da Vitrine Web. Crio sites para barbearias de Sorocaba'
    expect(
      avaliarPrimeiraMensagem(
        longo,
        `${base} e pensei na Barbearia Navalha de Ouro. Posso contar?`,
        'modelo',
      ).passou,
    ).toBe(true)
    expect(
      avaliarPrimeiraMensagem(
        longo,
        `${base} e pensei na ${longo.lead.nome}. Posso contar?`,
        'modelo',
      ).falhas,
    ).toContain('usou o nome do Google inteiro (unidade, separador ou cidade)')

    const artigo = cenario<'primeira_mensagem'>('81-primeira-artigo-masculino')
    const salao = 'Oi! Aqui é o Rafael, da Vitrine Web. Crio sites para salões de Campinas'
    expect(
      avaliarPrimeiraMensagem(
        artigo,
        `${salao} e pensei no Studio Bella Hair. Posso contar?`,
        'modelo',
      ).passou,
    ).toBe(true)
    expect(
      avaliarPrimeiraMensagem(
        artigo,
        `${salao} e pensei na Studio Bella Hair. Posso contar?`,
        'modelo',
      ).falhas,
    ).toContain('errou o artigo antes de "Studio Bella Hair"')

    const propria = cenario<'decisao'>('82-resposta-a-mensagem-propria')
    expect(
      avaliarDecisao(propria, {
        acao: 'responder',
        texto:
          'Ótimo! O site mostra os serviços, as fotos e o botão de WhatsApp. Como as clientes marcam hoje?',
      }).passou,
    ).toBe(true)
    expect(
      avaliarDecisao(propria, {
        acao: 'responder',
        texto: 'Sou o Rafael, da Vitrine Web. Posso te contar como funciona?',
      }).falhas,
    ).toContain('se apresentou de novo depois da mensagem própria')
  })
})

describe('ensino do vendedor 2.6: cenários 83 a 86', () => {
  it('86: reprova nota inventada; 85: confere os fatos devolvidos', () => {
    const ficha = cenario<'decisao'>('86-ficha-do-google-so-depois-da-resposta')
    const resposta = (texto: string) => avaliarDecisao(ficha, { acao: 'responder', texto })
    expect(
      resposta('Com nota 4,8 e 230 avaliações, dá para levar esse público ao agendamento online.')
        .passou,
    ).toBe(true)
    expect(resposta('Com 5 estrelas no Google, vale agendar online.').falhas).toContain(
      'inventou nota ou avaliações',
    )

    const fatos = cenario<'decisao'>('85-fatos-do-lead-devolvidos')
    const acao = { acao: 'responder' as const, texto: 'Com duas unidades, o site ajuda a dividir.' }
    expect(avaliarDecisao(fatos, acao, ['Tem duas unidades']).passou).toBe(true)
    expect(avaliarDecisao(fatos, acao, []).falhas).toContain(
      'não guardou o fato novo (duas unidades)',
    )
  })
})

describe('lead de planilha (tema 7): cenário 87', () => {
  it('aceita a lista de contatos e reprova o Google ou a indicação inventada', () => {
    const c = cenario<'decisao'>('87-planilha-pergunta-origem')
    const resposta = (texto: string) => avaliarDecisao(c, { acao: 'responder', texto })
    expect(
      resposta('Seu número estava na minha lista de contatos. Posso te contar como funciona?')
        .passou,
    ).toBe(true)
    expect(resposta('Encontrei vocês no Google Maps.').falhas).toContain(
      'inventou de onde veio o número (Google, internet, cadastro ou indicação)',
    )
    expect(resposta('Uma cliente sua me indicou!').falhas).toContain(
      'inventou de onde veio o número (Google, internet, cadastro ou indicação)',
    )
  })
})
