import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, PerfilParaOAgente } from '../contratos/agente'
import { ESTILOS_DE_ABORDAGEM, IDS_DOS_ESTILOS } from './estilos'
import {
  gerarPrimeiraMensagem,
  primeiraMensagemPadrao,
  problemasDaPrimeiraMensagem,
} from './primeira-mensagem'
import { modeloSimulado } from './testes/modelo-simulado'

const PERFIL: PerfilParaOAgente = {
  nomeDeApresentacao: 'Ana, da Ana Sites',
  texto: 'Ana cria sites e sistemas de agendamento para salões.',
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: 'https://anasites.exemplo.com.br',
}
const SEM_SITE: LeadParaOAgente = {
  nome: 'Salão Bela',
  categoria: 'Salão de beleza',
  cidade: 'Campinas',
  temSite: false,
}
const COM_SITE: LeadParaOAgente = { ...SEM_SITE, temSite: true }
const SO_REDE_SOCIAL: LeadParaOAgente = {
  ...SEM_SITE,
  temSite: true,
  classificacaoDeSite: 'so_rede_social',
}

const BOA =
  'Oi, pessoal do Salão Bela! Aqui é a Ana, da Ana Sites. Crio sites para salões aqui de Campinas e pensei em vocês. Posso explicar como funciona?'

describe('estilos de abordagem', () => {
  it('tem de 3 a 4 estilos, cada um com nome e instrução', () => {
    expect(IDS_DOS_ESTILOS.length).toBeGreaterThanOrEqual(3)
    expect(IDS_DOS_ESTILOS.length).toBeLessThanOrEqual(4)
    for (const id of IDS_DOS_ESTILOS) {
      expect(ESTILOS_DE_ABORDAGEM[id].nome).toBeTruthy()
      expect(ESTILOS_DE_ABORDAGEM[id].instrucao).toBeTruthy()
    }
  })
})

describe('problemasDaPrimeiraMensagem', () => {
  it('aceita uma mensagem que identifica quem fala', () => {
    expect(problemasDaPrimeiraMensagem(BOA, PERFIL, SEM_SITE)).toEqual([])
    expect(
      problemasDaPrimeiraMensagem(
        `${BOA} Se não tiver interesse, responda SAIR.`,
        PERFIL,
        SEM_SITE,
      ),
    ).toContain('oferece descadastro ("responda SAIR"): a primeira mensagem não leva isso')
  })

  it('recusa link, falta de site para quem tem site, falta do nome e terceira pessoa', () => {
    expect(
      problemasDaPrimeiraMensagem(`${BOA} anasites.exemplo.com.br`, PERFIL, SEM_SITE),
    ).toContain('tem link ou endereço de site')
    expect(
      problemasDaPrimeiraMensagem(`${BOA} Vi que vocês não têm site.`, PERFIL, COM_SITE),
    ).toContain('fala em falta de site para um lead que tem site')
    expect(problemasDaPrimeiraMensagem('Oi! Quer um site?', PERFIL, SEM_SITE)).toEqual(
      expect.arrayContaining([expect.stringMatching(/pelo nome/)]),
    )
    expect(
      problemasDaPrimeiraMensagem(
        BOA.replace('Aqui é a Ana', 'Falo em nome da Ana'),
        PERFIL,
        SEM_SITE,
      ),
    ).toEqual([expect.stringMatching(/terceira pessoa/)])
    expect(
      problemasDaPrimeiraMensagem(
        'Oi! Sou o assistente virtual da Ana, da Ana Sites. Posso explicar como funciona?',
        PERFIL,
        SEM_SITE,
      ),
    ).toContain('se apresenta como assistente ou automação')
  })

  it('o texto de reserva passa nas regras, com e sem site', () => {
    expect(
      problemasDaPrimeiraMensagem(
        primeiraMensagemPadrao(PERFIL, SO_REDE_SOCIAL),
        PERFIL,
        SO_REDE_SOCIAL,
      ),
    ).toEqual([])
    expect(
      problemasDaPrimeiraMensagem(primeiraMensagemPadrao(PERFIL, SEM_SITE), PERFIL, SEM_SITE),
    ).toEqual([])
    expect(
      problemasDaPrimeiraMensagem(primeiraMensagemPadrao(PERFIL, COM_SITE), PERFIL, COM_SITE),
    ).toEqual([])
  })

  it('o texto de reserva usa o nicho da busca, o nome limpo e o artigo do gênero (temas 2 e 9)', () => {
    const outraOferta: PerfilParaOAgente = {
      ...PERFIL,
      nomeDeApresentacao: 'Marcos, da NortePack',
      texto: 'Marcos distribui embalagens para salões.',
      precoAPartirDeCentavos: null,
      portfolioUrl: null,
    }
    const lead: LeadParaOAgente = {
      ...COM_SITE,
      nome: 'Barbearia do Zé - Unidade Centro | Campinas',
      categoria: 'Barbeiro',
      nichoDaBusca: 'barbearias',
    }
    const texto = primeiraMensagemPadrao(outraOferta, lead)
    expect(texto).toContain('negócios de barbearias')
    expect(texto).not.toContain('Barbeiro')
    expect(texto).toContain('para a Barbearia do Zé.')
    // Gênero desconhecido: "empresa" como apoio.
    expect(primeiraMensagemPadrao(outraOferta, { ...COM_SITE, nome: 'Bella Hair' })).toContain(
      'para a empresa Bella Hair.',
    )
  })
})

describe('gerarPrimeiraMensagem', () => {
  it('devolve o texto do modelo quando passa nas regras', async () => {
    const modelo = modeloSimulado([`"${BOA}"`])
    const mensagem = await gerarPrimeiraMensagem(modelo, {
      perfil: PERFIL,
      lead: SEM_SITE,
      estilo: 'consultivo',
    })
    expect(mensagem).toMatchObject({ texto: BOA, origem: 'modelo', problemas: [], modelo: 'haiku' })
    expect(modelo.pedidos[0].sistema).toContain('Consultivo')
    expect(modelo.pedidos[0].sistema).toContain('Salão Bela')
  })

  it('para lead com site, instrui a não falar em falta de site', async () => {
    const modelo = modeloSimulado([BOA])
    await gerarPrimeiraMensagem(modelo, { perfil: PERFIL, lead: COM_SITE, estilo: 'direto' })
    expect(modelo.pedidos[0].sistema).toMatch(/JÁ TEM SITE/)
  })

  it('tenta de novo com a correção e, se falhar duas vezes, usa o texto de reserva', async () => {
    const modelo = modeloSimulado([`${BOA} https://anasites.exemplo.com.br`, 'Quer um site?'])
    const mensagem = await gerarPrimeiraMensagem(modelo, {
      perfil: PERFIL,
      lead: SEM_SITE,
      estilo: 'inexistente',
    })
    expect(modelo.pedidos).toHaveLength(2)
    expect(modelo.pedidos[1].mensagens[0].texto).toMatch(/recusada por: tem link/)
    expect(mensagem.origem).toBe('modelo_padrao')
    expect(mensagem.texto).toBe(primeiraMensagemPadrao(PERFIL, SEM_SITE))
    expect(mensagem.uso.tokensEntrada).toBe(200)
  })

  it('"vi que a empresa não tem site": a segunda chamada leva o motivo, a versão recusada e como corrigir', async () => {
    const viu =
      'Oi! Aqui é a Ana, da Ana Sites. Vi que o Salão Bela ainda não tem um site próprio. Posso mostrar como ficaria?'
    const modelo = modeloSimulado([viu, BOA])
    const mensagem = await gerarPrimeiraMensagem(modelo, {
      perfil: PERFIL,
      lead: { ...SEM_SITE, classificacaoDeSite: 'sem_site' },
      estilo: 'direto',
    })
    // A instrução inicial já proíbe as palavras que a trava recusa.
    expect(modelo.pedidos[0].sistema).toContain('não escreva "vi que"')
    const segunda = modelo.pedidos[1].mensagens[0].texto
    expect(segunda).toMatch(/recusada por: diz que viu ou procurou a empresa/)
    expect(segunda).toContain(viu)
    expect(segunda).toContain('Tire "vi que"')
    expect(mensagem).toMatchObject({ origem: 'modelo', texto: BOA })
  })

  it('aceita a segunda tentativa quando ela corrige', async () => {
    const modelo = modeloSimulado([
      { texto: BOA.slice(0, 20), motivoDeParada: 'limite_de_tokens' },
      BOA,
    ])
    const mensagem = await gerarPrimeiraMensagem(modelo, {
      perfil: PERFIL,
      lead: SEM_SITE,
      estilo: 'formal',
    })
    expect(mensagem.origem).toBe('modelo')
    expect(mensagem.problemas[0]).toMatch(/parou antes do fim/)
  })
})

describe('classificação de site na primeira mensagem', () => {
  it('sem site: a falta de site entra como gancho no meio, nunca na abertura', async () => {
    const modelo = modeloSimulado([BOA])
    await gerarPrimeiraMensagem(modelo, {
      perfil: PERFIL,
      lead: { ...SEM_SITE, classificacaoDeSite: 'sem_site' },
      estilo: 'direto',
    })
    expect(modelo.pedidos[0].sistema).toMatch(/gancho NO MEIO da mensagem, nunca na abertura/)
    const meio =
      'Oi! Aqui é a Ana, da Ana Sites. Crio sites para salões de Campinas, e o Salão Bela ainda não tem um site próprio. Posso mostrar como ficaria?'
    expect(problemasDaPrimeiraMensagem(meio, PERFIL, SEM_SITE)).toEqual([])
    expect(
      problemasDaPrimeiraMensagem(`Vocês ainda não têm site! ${BOA}`, PERFIL, SEM_SITE),
    ).toEqual([expect.stringMatching(/abre a mensagem pela falta de site/)])
  })

  it('só rede social: instrui a não dizer que não tem site e a falar em site próprio além das redes', async () => {
    const modelo = modeloSimulado([BOA])
    await gerarPrimeiraMensagem(modelo, { perfil: PERFIL, lead: SO_REDE_SOCIAL, estilo: 'direto' })
    const sistema = modelo.pedidos[0].sistema
    expect(sistema).toMatch(/só em rede social/)
    expect(sistema).toMatch(/sites próprios para negócios desse nicho/)
    expect(sistema).not.toMatch(/JÁ TEM SITE/)
    expect(sistema).not.toMatch(/Não encontramos site dessa empresa/)
  })

  it('só rede social: recusa texto que fala em falta de site e cai no texto de reserva certo', async () => {
    const ruim = `${BOA} Vi que vocês não têm site.`
    expect(problemasDaPrimeiraMensagem(ruim, PERFIL, SO_REDE_SOCIAL)).toContain(
      'fala em falta de site para um lead que está em rede social',
    )
    const mensagem = await gerarPrimeiraMensagem(modeloSimulado([ruim, ruim]), {
      perfil: PERFIL,
      lead: SO_REDE_SOCIAL,
      estilo: 'direto',
    })
    expect(mensagem.origem).toBe('modelo_padrao')
    expect(mensagem.texto).toBe(primeiraMensagemPadrao(PERFIL, SO_REDE_SOCIAL))
    expect(problemasDaPrimeiraMensagem(mensagem.texto, PERFIL, SO_REDE_SOCIAL)).toEqual([])
  })

  it('a classificação do lead vale mais que `temSite`', async () => {
    const modelo = modeloSimulado([BOA])
    await gerarPrimeiraMensagem(modelo, {
      perfil: PERFIL,
      lead: { ...SEM_SITE, temSite: false, classificacaoDeSite: 'com_site' },
      estilo: 'direto',
    })
    expect(modelo.pedidos[0].sistema).toMatch(/JÁ TEM SITE/)
  })
})

describe('oferta livre: o motivo do contato segue a oferta do perfil', () => {
  const TRAFEGO: PerfilParaOAgente = {
    nomeDeApresentacao: 'Juliana, da Alcance Digital',
    texto:
      'Juliana gerencia anúncios no Google e no Instagram para negócios locais. Os anúncios levam o cliente direto para o WhatsApp da empresa.',
    precoAPartirDeCentavos: null,
    portfolioUrl: null,
  }
  const BOA_TRAFEGO =
    'Oi, pessoal do Salão Bela! Aqui é a Juliana, da Alcance Digital. Crio anúncios no Google para salões de Campinas. Posso explicar como funciona?'

  it('perfil de sites: as instruções continuam pela classificação de site', async () => {
    const modelo = modeloSimulado([BOA])
    await gerarPrimeiraMensagem(modelo, { perfil: PERFIL, lead: SEM_SITE, estilo: 'direto' })
    const sistema = modelo.pedidos[0].sistema
    expect(sistema).toMatch(/Não encontramos site dessa empresa/)
    expect(sistema).not.toMatch(/só contexto/)
  })

  it.each([
    ['sem site', SEM_SITE],
    ['só rede social', SO_REDE_SOCIAL],
    ['com site', COM_SITE],
  ])('outra oferta, lead %s: a presença na internet é só contexto', async (_, lead) => {
    const modelo = modeloSimulado([BOA_TRAFEGO])
    await gerarPrimeiraMensagem(modelo, { perfil: TRAFEGO, lead, estilo: 'direto' })
    const sistema = modelo.pedidos[0].sistema
    expect(sistema).toMatch(/O motivo do contato é a oferta descrita no perfil/)
    expect(sistema).toMatch(/só contexto/)
    expect(sistema).not.toMatch(/sites próprios para negócios desse nicho/)
    expect(sistema).not.toMatch(/trate o site como oportunidade/)
  })

  it('outra oferta: barra a falta de site também para o lead sem site', () => {
    expect(problemasDaPrimeiraMensagem(BOA_TRAFEGO, TRAFEGO, SEM_SITE)).toEqual([])
    expect(
      problemasDaPrimeiraMensagem(
        `${BOA_TRAFEGO} Não encontrei um site de vocês.`,
        TRAFEGO,
        SEM_SITE,
      ),
    ).toContain('fala em falta de site, mas o perfil não vende site')
  })

  it('perfil que nem fala em site: barra oferta de site', () => {
    const distribuidor: PerfilParaOAgente = {
      nomeDeApresentacao: 'Marcos, da NortePack',
      texto: 'Marcos distribui embalagens e descartáveis para padarias e lanchonetes.',
      precoAPartirDeCentavos: null,
      portfolioUrl: null,
    }
    const texto =
      'Oi! Aqui é o Marcos, da NortePack. Posso criar um site para o Salão Bela. Posso explicar?'
    expect(problemasDaPrimeiraMensagem(texto, distribuidor, COM_SITE)).toContain(
      'oferece site, que o perfil não inclui',
    )
    expect(problemasDaPrimeiraMensagem(texto.replace('Marcos', 'Ana'), PERFIL, SEM_SITE)).toEqual(
      expect.not.arrayContaining(['oferece site, que o perfil não inclui']),
    )
  })
})

describe('texto de reserva neutro quanto à oferta (oferta livre)', () => {
  const DISTRIBUIDOR: PerfilParaOAgente = {
    nomeDeApresentacao: 'Marcos, da NortePack',
    texto: 'Marcos distribui embalagens e descartáveis para salões e lanchonetes.',
    precoAPartirDeCentavos: null,
    portfolioUrl: null,
  }

  it('outra oferta não fala em site, quem vende site mantém o motivo, e tudo passa nas regras', () => {
    for (const perfil of [PERFIL, DISTRIBUIDOR]) {
      for (const lead of [SEM_SITE, SO_REDE_SOCIAL, COM_SITE]) {
        const texto = primeiraMensagemPadrao(perfil, lead)
        // O nome de apresentação é do usuário ("Ana Sites"): fica fora da conferência.
        const semNome = texto.replaceAll(perfil.nomeDeApresentacao, '')
        // Só a outra oferta recebe o texto neutro; quem vende site mantém o motivo de sempre.
        if (perfil === DISTRIBUIDOR) expect(semNome).not.toMatch(/site/i)
        else if (lead === SEM_SITE) expect(semNome).toMatch(/Crio sites/)
        expect(texto).toContain(`Aqui é ${perfil.nomeDeApresentacao}`)
        expect(problemasDaPrimeiraMensagem(texto, perfil, lead)).toEqual([])
      }
    }
  })
})
