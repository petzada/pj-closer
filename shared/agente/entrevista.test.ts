import { describe, expect, it } from 'vitest'
import { TRILHAS_DE_OFERTA } from '../contratos/oferta'
import {
  camposDasRespostas,
  instrucoesDaRedacao,
  PERGUNTAS_DA_ENTREVISTA,
  perguntasDaTrilha,
  redigirPerfil,
  TRILHAS_NA_ENTREVISTA,
  validarRespostas,
  type RespostasDaEntrevista,
} from './entrevista'
import { vendeSiteOuPresencaOnline } from './oferta'
import { modeloSimulado } from './testes/modelo-simulado'

const RESPOSTAS: RespostasDaEntrevista = {
  apresentacao: 'Ana, da Ana Sites',
  oferta: 'Sites e sistema de agendamento',
  publico: 'Salões de beleza',
  preco: 'R$ 800',
  prazo: '7 dias',
  portfolio: 'anasites.exemplo.com.br',
  diferenciais: 'Suporte pelo WhatsApp',
}

describe('perguntas da entrevista', () => {
  it('tem as perguntas fixas, com identificadores únicos', () => {
    const ids = PERGUNTAS_DA_ENTREVISTA.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual([
      'apresentacao',
      'oferta',
      'publico',
      'preco',
      'prazo',
      'portfolio',
      'diferenciais',
    ])
  })
})

describe('validarRespostas', () => {
  it('aceita respostas completas', () => {
    expect(validarRespostas(RESPOSTAS)).toEqual([])
  })

  it('aceita o preço em branco: o perfil fica sem preço', () => {
    const semPreco = { ...RESPOSTAS, preco: '' }
    expect(validarRespostas(semPreco)).toEqual([])
    expect(validarRespostas({ apresentacao: 'Ana', oferta: 'Sites' })).toEqual([])
    expect(camposDasRespostas(semPreco).precoAPartirDeCentavos).toBeNull()
  })

  it('aponta obrigatórias em branco, preço sem número, nome com link e portfólio sem link', () => {
    const problemas = validarRespostas({
      apresentacao: 'Ana www.ana.com',
      oferta: '',
      publico: 'Salões',
      preco: 'a combinar',
      portfolio: 'tenho sim',
    })
    expect(problemas.map((p) => p.pergunta).sort()).toEqual(
      ['apresentacao', 'oferta', 'portfolio', 'preco'].sort(),
    )
  })
})

describe('camposDasRespostas', () => {
  it('extrai nome, preço em centavos e link do portfólio', () => {
    expect(camposDasRespostas(RESPOSTAS)).toEqual({
      nomeDeApresentacao: 'Ana, da Ana Sites',
      precoAPartirDeCentavos: 80_000,
      portfolioUrl: 'https://anasites.exemplo.com.br',
    })
    expect(camposDasRespostas({ ...RESPOSTAS, portfolio: '' }).portfolioUrl).toBeNull()
  })
})

describe('redigirPerfil', () => {
  it('manda as respostas ao modelo e devolve o texto sem links', async () => {
    const modelo = modeloSimulado([
      'Ana cria sites e sistemas de agendamento para salões. Veja anasites.exemplo.com.br.\n\nPreço a partir de R$ 800.',
    ])
    const perfil = await redigirPerfil(modelo, RESPOSTAS)
    expect(perfil.texto).not.toMatch(/anasites/)
    expect(perfil.texto).toContain('\n\n')
    expect(perfil.precoAPartirDeCentavos).toBe(80_000)
    expect(perfil.uso.tokensEntrada).toBe(100)
    const pedido = modelo.pedidos[0]
    expect(pedido.mensagens[0].texto).toContain('a partir de R$ 800')
    expect(pedido.mensagens[0].texto).not.toContain('anasites')
    expect(pedido.sistema).toMatch(/Não invente/)
  })

  it('recusa respostas incompletas sem chamar o modelo', async () => {
    const modelo = modeloSimulado([])
    await expect(redigirPerfil(modelo, { oferta: 'Sites' })).rejects.toThrow(/incompletas/)
    expect(modelo.pedidos).toHaveLength(0)
  })

  it('falha se o modelo não devolver texto', async () => {
    await expect(redigirPerfil(modeloSimulado(['']), RESPOSTAS)).rejects.toThrow()
  })
})

describe('oferta livre: texto da entrevista e da redação', () => {
  it('ajuda e exemplos das perguntas servem a qualquer oferta, não só a sites', () => {
    const oferta = PERGUNTAS_DA_ENTREVISTA.find((p) => p.id === 'oferta')!
    expect(oferta.ajuda).toMatch(/tráfego pago/)
    expect(oferta.ajuda).toMatch(/equipamentos/)
    expect(oferta.exemplo).not.toMatch(/\bsites?\b|sistemas?/i)
    for (const pergunta of PERGUNTAS_DA_ENTREVISTA) {
      expect(`${pergunta.ajuda} ${pergunta.exemplo}`).not.toMatch(/hospedagem|se faz sistemas/i)
    }
  })

  it('a instrução de redação não presume site e manda manter as palavras do vendedor', async () => {
    const modelo = modeloSimulado(['Ana faz gestão de tráfego pago para clínicas.'])
    await redigirPerfil(modelo, { ...RESPOSTAS, oferta: 'Gestão de tráfego pago para clínicas' })
    const { sistema } = modelo.pedidos[0]
    expect(sistema).not.toMatch(/vendedor de sites e sistemas/)
    expect(sistema).not.toMatch(/inclui sistemas/)
    expect(sistema).toMatch(/serviços ou produtos para empresas locais/)
    expect(sistema).toMatch(/palavras do próprio vendedor/)
    expect(sistema).toMatch(/só se o vendedor disse que vende/)
  })

  it('perfil de sites redigido com textos típicos continua sendo detectado como venda de site', () => {
    const perfisDeSites = [
      'Ana, da Ana Sites, cria sites institucionais e páginas de agendamento online para salões de beleza.\n\nPreço a partir de R$ 800, entrega em 7 a 10 dias.',
      'Ana, da Exemplo Web, faz sites e sistemas de agendamento para negócios locais, como clínicas e oficinas.',
      'Bia desenvolve lojas virtuais e landing pages para pequenos comércios.\n\nO preço parte de R$ 1.200.',
    ]
    for (const texto of perfisDeSites) expect(vendeSiteOuPresencaOnline({ texto })).toBe(true)
  })

  it('perfil de tráfego pago redigido com textos típicos não é lido como venda de site', () => {
    const texto =
      'Caio faz gestão de tráfego pago no Google e no Instagram para clínicas e academias.\n\nPreço a partir de R$ 900 por mês.'
    expect(vendeSiteOuPresencaOnline({ texto })).toBe(false)
  })
})

describe('entrevista por trilha (G2-B)', () => {
  it('cada trilha tem os mesmos ids, ordem e obrigatórias; sem trilha vale sites', () => {
    for (const trilha of TRILHAS_DE_OFERTA) {
      const perguntas = perguntasDaTrilha(trilha)
      expect(perguntas.map((p) => [p.id, p.obrigatoria])).toEqual(
        PERGUNTAS_DA_ENTREVISTA.map((p) => [p.id, p.obrigatoria]),
      )
    }
    expect(perguntasDaTrilha(undefined)).toBe(perguntasDaTrilha('sites'))
    expect(perguntasDaTrilha(null)).toBe(perguntasDaTrilha('sites'))
    expect(TRILHAS_NA_ENTREVISTA.map((t) => t.id)).toEqual([...TRILHAS_DE_OFERTA])
  })

  it('ajuda e exemplos próprios: sites fala de site, marketing de tráfego, outra de produto', () => {
    const oferta = (trilha: (typeof TRILHAS_DE_OFERTA)[number]) =>
      perguntasDaTrilha(trilha).find((p) => p.id === 'oferta')!
    expect(oferta('sites').exemplo).toMatch(/sites/i)
    expect(oferta('marketing').exemplo).toMatch(/tráfego pago/)
    expect(oferta('outra').exemplo).toMatch(/Embalagens/)
    const textos = (trilha: (typeof TRILHAS_DE_OFERTA)[number]) =>
      perguntasDaTrilha(trilha)
        .map((p) => `${p.pergunta} ${p.ajuda} ${p.exemplo}`)
        .join(' ')
    expect(textos('marketing')).not.toMatch(/hospedagem|\bsites?\b/i)
    expect(textos('outra')).not.toMatch(/hospedagem|tráfego/i)
  })

  it('os exemplos de preço de cada trilha passam na validação', () => {
    for (const trilha of TRILHAS_DE_OFERTA) {
      const preco = perguntasDaTrilha(trilha).find((p) => p.id === 'preco')!.exemplo
      expect(validarRespostas({ ...RESPOSTAS, preco })).toEqual([])
    }
  })

  it('a PERGUNTAS_DA_ENTREVISTA genérica não mudou para quem chama sem trilha', () => {
    expect(PERGUNTAS_DA_ENTREVISTA.find((p) => p.id === 'oferta')!.exemplo).toBe(
      'Gestão de anúncios no Google e no Instagram para negócios locais',
    )
  })

  it('a redação recebe a trilha; sem trilha, as instruções de antes', async () => {
    const semTrilha = modeloSimulado(['Ana cria sites.'])
    await redigirPerfil(semTrilha, RESPOSTAS)
    expect(semTrilha.pedidos[0].sistema).toBe(instrucoesDaRedacao())
    expect(instrucoesDaRedacao()).not.toMatch(/Trilha escolhida/)

    const comSinal = modeloSimulado(['Ana cria sites.'])
    const controle = new AbortController()
    await redigirPerfil(comSinal, RESPOSTAS, controle.signal)
    expect(comSinal.pedidos[0].sinal).toBe(controle.signal)
    expect(comSinal.pedidos[0].sistema).toBe(instrucoesDaRedacao())

    const marketing = modeloSimulado(['Caio faz gestão de tráfego pago.'])
    await redigirPerfil(
      marketing,
      { ...RESPOSTAS, oferta: 'Gestão de tráfego pago' },
      { trilha: 'marketing', sinal: controle.signal },
    )
    const pedido = marketing.pedidos[0]
    expect(pedido.sinal).toBe(controle.signal)
    expect(pedido.sistema).toMatch(/Marketing digital/)
    expect(pedido.sistema).toMatch(/Não diga que ele cria sites/)
    expect(pedido.mensagens[0].texto).toContain('Em quanto tempo você começa?')
  })
})
