import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, PedidoDeRetomada, PerfilParaOAgente } from '../contratos/agente'
import { primeiraMensagemPadrao } from './primeira-mensagem'
import {
  classificacaoEfetiva,
  gerarRetomada,
  problemasDaRetomada,
  retomadaPadrao,
  TAMANHO_MAXIMO_DA_2A_RETOMADA,
  type PedidoDaRetomada,
} from './retomada'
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
const REDE_SOCIAL: LeadParaOAgente = {
  ...SEM_SITE,
  temSite: true,
  classificacaoDeSite: 'so_rede_social',
}

const PRIMEIRA =
  'Oi, pessoal do Salão Bela! Aqui é a Ana, da Ana Sites. Crio sites para salões aqui de Campinas. Posso explicar como funciona?'
const BOA_1 =
  'Oi! Com agendamento online, as clientes marcam horário pelo celular a qualquer hora. Quer que eu conte mais?'
const BOA_2 =
  'Olá! Não vou mais insistir: se um dia quiserem conversar sobre isso, é só chamar aqui. Bom trabalho!'

function pedido(extra: Partial<PedidoDeRetomada> = {}): PedidoDeRetomada {
  return {
    perfil: PERFIL,
    lead: SEM_SITE,
    numero: 1,
    mensagensAnteriores: [PRIMEIRA],
    ...extra,
  }
}

describe('classificacaoEfetiva', () => {
  it('usa a classificação da busca e, sem ela, deduz por temSite', () => {
    expect(classificacaoEfetiva(SEM_SITE)).toBe('sem_site')
    expect(classificacaoEfetiva(COM_SITE)).toBe('com_site')
    expect(classificacaoEfetiva(REDE_SOCIAL)).toBe('so_rede_social')
    expect(classificacaoEfetiva({ ...COM_SITE, classificacaoDeSite: 'sem_site' })).toBe('sem_site')
  })
})

describe('problemasDaRetomada', () => {
  it('aceita retomadas curtas e diferentes entre si', () => {
    expect(problemasDaRetomada(BOA_1, pedido())).toEqual([])
    expect(problemasDaRetomada(BOA_2, pedido())).toEqual([])
  })

  it('recusa link, preço, cobrança de resposta e repetição', () => {
    expect(problemasDaRetomada(`${BOA_1} anasites.exemplo.com.br`, pedido())).toContain(
      'tem link ou endereço de site',
    )
    expect(problemasDaRetomada(`${BOA_1} Sai por R$ 800.`, pedido())).toContain('informa preço')
    expect(problemasDaRetomada('Oi! Você ainda não respondeu!', pedido())).toContain(
      'cobra resposta',
    )
    expect(problemasDaRetomada('Viu minha mensagem?', pedido())).toContain('cobra resposta')
    expect(problemasDaRetomada(PRIMEIRA, pedido())).toContain('repete uma mensagem anterior')
    expect(
      problemasDaRetomada(BOA_1, pedido({ mensagensAnteriores: [PRIMEIRA, BOA_1] })),
    ).toContain('repete uma mensagem anterior')
  })

  it('não fala em falta de site para quem tem site ou só rede social', () => {
    const semSite = 'Oi! O salão ainda não tem site. Posso ajudar?'
    expect(problemasDaRetomada(semSite, pedido())).toEqual([])
    expect(problemasDaRetomada(semSite, pedido({ lead: COM_SITE }))).toContain(
      'fala em falta de site para um lead que tem site',
    )
    expect(problemasDaRetomada(semSite, pedido({ lead: REDE_SOCIAL }))).toContain(
      'fala em falta de site para um lead que está em rede social',
    )
  })

  it('não repete o próprio nome, escreve em primeira pessoa e sem gerundismo (tema 4)', () => {
    expect(problemasDaRetomada('Oi! Aqui é a Ana de novo. Posso ajudar?', pedido())).toEqual([
      expect.stringMatching(/citou o próprio nome/),
    ])
    // Limite: o nome do lead que coincide com o do usuário não conta como apresentação.
    expect(
      problemasDaRetomada(
        'Oi! Posso ajudar o Studio Ana com agendamento online?',
        pedido({ lead: { ...SEM_SITE, nome: 'Studio Ana' } }),
      ),
    ).toEqual([])
    expect(problemasDaRetomada('Oi! Falo em nome do time. Posso ajudar?', pedido())).toEqual([
      expect.stringMatching(/terceira pessoa/),
    ])
    expect(problemasDaRetomada('Oi! Vou estar mandando uma ideia por aqui.', pedido())).toEqual([
      expect.stringMatching(/gerundismo/),
    ])
  })

  it('o texto de reserva passa nas regras nas três classificações', () => {
    for (const lead of [SEM_SITE, REDE_SOCIAL, COM_SITE]) {
      const primeira = primeiraMensagemPadrao(PERFIL, lead)
      const r1 = retomadaPadrao(PERFIL, lead)
      expect(problemasDaRetomada(r1, pedido({ lead, mensagensAnteriores: [primeira] }))).toEqual([])
    }
  })
})

describe('texto de reserva da retomada neutro quanto à oferta (oferta livre)', () => {
  const DISTRIBUIDOR: PerfilParaOAgente = {
    nomeDeApresentacao: 'Marcos, da NortePack',
    texto: 'Marcos distribui embalagens e descartáveis para salões e lanchonetes.',
    precoAPartirDeCentavos: null,
    portfolioUrl: null,
  }

  it('outra oferta não fala em site, quem vende site mantém o assunto, e tudo passa nas regras', () => {
    for (const perfil of [PERFIL, DISTRIBUIDOR]) {
      for (const lead of [SEM_SITE, REDE_SOCIAL, COM_SITE]) {
        const primeira = primeiraMensagemPadrao(perfil, lead)
        const r1 = retomadaPadrao(perfil, lead)
        // O nome de apresentação é do usuário ("Ana Sites"): fica fora da conferência.
        const semNome = r1.replaceAll(perfil.nomeDeApresentacao, '')
        // Só a outra oferta recebe o texto neutro; quem vende site mantém o assunto de sempre.
        if (perfil === DISTRIBUIDOR) expect(semNome).not.toMatch(/site/i)
        else if (lead === SEM_SITE) expect(semNome).toMatch(/um site próprio/)
        expect(r1).not.toContain(perfil.nomeDeApresentacao)
        expect(
          problemasDaRetomada(r1, { perfil, lead, numero: 1, mensagensAnteriores: [primeira] }),
        ).toEqual([])
      }
    }
  })
})

describe('gerarRetomada', () => {
  it('devolve o texto do modelo e instrui conforme a retomada e a classificação', async () => {
    const modelo = modeloSimulado([`"${BOA_1}"`])
    const texto = await gerarRetomada(modelo, pedido({ lead: REDE_SOCIAL, estilo: 'formal' }))
    expect(texto).toMatchObject({ texto: BOA_1, origem: 'modelo', problemas: [], modelo: 'haiku' })
    const sistema = modelo.pedidos[0].sistema
    expect(sistema).toMatch(/1ª retomada/)
    expect(sistema).toMatch(/só em rede social/)
    expect(sistema).toContain('Formal')
    expect(sistema).toContain(PRIMEIRA)
  })

  it('tenta de novo com a correção e, se falhar duas vezes, usa o texto de reserva', async () => {
    const modelo = modeloSimulado([PRIMEIRA, 'Você ainda não respondeu, assistente da Ana aqui.'])
    const texto = await gerarRetomada(modelo, pedido())
    expect(modelo.pedidos).toHaveLength(2)
    expect(modelo.pedidos[1].mensagens[0].texto).toMatch(/recusada por: .*repete/)
    expect(texto.origem).toBe('modelo_padrao')
    expect(texto.texto).toBe(retomadaPadrao(PERFIL, SEM_SITE))
    expect(texto.problemas).toContain('cobra resposta')
    expect(texto.uso.tokensEntrada).toBe(200)
  })
})

describe('oferta livre na retomada', () => {
  const DISTRIBUIDOR: PerfilParaOAgente = {
    nomeDeApresentacao: 'Marcos, da NortePack',
    texto: 'Marcos distribui embalagens e descartáveis para padarias, salões e lanchonetes.',
    precoAPartirDeCentavos: null,
    portfolioUrl: null,
  }
  const ABERTURA =
    'Olá! Aqui é o Marcos, da NortePack. Entrego embalagens e descartáveis em Campinas. Posso contar como funciona?'
  const BOA =
    'Oi! Com sacola e copo sobrando no estoque, o atendimento não para. Como vocês compram hoje?'

  it('perfil de sites: mantém a instrução de site', async () => {
    const modelo = modeloSimulado([BOA_1])
    await gerarRetomada(modelo, pedido())
    expect(modelo.pedidos[0].sistema).toMatch(/Se for citar isso, faça com delicadeza/)
  })

  it('outra oferta: o assunto é a oferta do perfil e a presença é só contexto', async () => {
    for (const lead of [SEM_SITE, REDE_SOCIAL, COM_SITE]) {
      const modelo = modeloSimulado([BOA])
      await gerarRetomada(
        modelo,
        pedido({ perfil: DISTRIBUIDOR, lead, mensagensAnteriores: [ABERTURA] }),
      )
      const sistema = modelo.pedidos[0].sistema
      expect(sistema).toMatch(/O assunto é a oferta descrita no perfil/)
      expect(sistema).not.toMatch(/Se for citar isso|ter um site próprio para complementar/)
    }
  })

  it('outra oferta: barra falta de site para o lead sem site e oferta de site', () => {
    const base = { perfil: DISTRIBUIDOR, mensagensAnteriores: [ABERTURA] }
    expect(problemasDaRetomada(BOA, pedido(base))).toEqual([])
    expect(problemasDaRetomada('Oi! Vi que o salão não tem site.', pedido(base))).toContain(
      'fala em falta de site, mas o perfil não vende site',
    )
    expect(problemasDaRetomada('Oi! Que tal criar um site?', pedido(base))).toContain(
      'oferece site, que o perfil não inclui',
    )
  })
})

describe('2ª retomada (cadência dos dias 3 e 7)', () => {
  const segunda = (extra: Partial<PedidoDaRetomada> = {}): PedidoDaRetomada => ({
    ...pedido(),
    numero: 2,
    mensagensAnteriores: [PRIMEIRA, BOA_1],
    ...extra,
  })

  it('instrução própria: última tentativa, mais curta e sem pressão', async () => {
    const curta = 'Oi! Fico à disposição se um dia fizer sentido. Posso te chamar mais pra frente?'
    const modelo = modeloSimulado([`"${curta}"`])
    const texto = await gerarRetomada(modelo, segunda())
    expect(texto).toMatchObject({ texto: curta, origem: 'modelo' })
    const sistema = modelo.pedidos[0].sistema
    expect(sistema).toMatch(/2ª e última retomada/)
    expect(sistema).not.toMatch(/1ª retomada/)
    expect(sistema).toContain(`No máximo ${TAMANHO_MAXIMO_DA_2A_RETOMADA} caracteres`)
  })

  it('recusa a 2ª longa como a 1ª e a reserva fixa passa nas regras', () => {
    const longa =
      `${BOA_1} ${'Com o agendamento online, a agenda fica organizada. '.repeat(3)}`.slice(0, 300)
    expect(problemasDaRetomada(longa, pedido())).toEqual([])
    expect(problemasDaRetomada(longa, segunda())).toContain('passou do tamanho máximo')
    for (const lead of [SEM_SITE, COM_SITE, REDE_SOCIAL]) {
      const reserva = retomadaPadrao(PERFIL, lead, 2)
      expect(reserva.length).toBeLessThanOrEqual(TAMANHO_MAXIMO_DA_2A_RETOMADA)
      expect(problemasDaRetomada(reserva, segunda({ lead }))).toEqual([])
    }
  })
  it('a 2ª não diz que é a última mensagem (a 1ª pode falar de "último horário")', () => {
    const ultima = 'Oi! Esta é minha última mensagem: se fizer sentido, é só chamar. Combinado?'
    expect(problemasDaRetomada(ultima, segunda())).toContain(
      'diz que é a última mensagem: só deixe a porta aberta',
    )
    expect(problemasDaRetomada('Oi! Última vez que passo aqui, ok?', segunda())).not.toEqual([])
    expect(problemasDaRetomada(ultima, pedido())).not.toContain(
      'diz que é a última mensagem: só deixe a porta aberta',
    )
  })
})
