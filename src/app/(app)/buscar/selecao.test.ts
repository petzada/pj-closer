import { describe, expect, it } from 'vitest'
import type { EmpresaDaBusca } from '@/app/api/busca/tipos'
import {
  alternar,
  alternarConjunto,
  contextoDaCampanha,
  cotaDoGanho,
  exemplosDeSeparadas,
  explicarBuscaVazia,
  idsLivres,
  idsProntos,
  manterSoLivres,
  marcacao,
  marcarUsadas,
  nomeNaLista,
  nomeSugerido,
  notaEAvaliacoes,
  plural,
  resumoDoEnvio,
  separadasPelaTriagem,
} from './selecao'

function empresa(id: string, usada = false): EmpresaDaBusca {
  return {
    id,
    nome: `Empresa ${id}`,
    categoria: null,
    cidade: 'Mauá',
    grupo: 'sem_site',
    avaliacoes: 0,
    usada,
    whatsappConfirmado: true,
  }
}

describe('busca vazia', () => {
  const base = {
    nicho: 'barbearia',
    cidade: 'Mauá',
    reaberta: false,
    semSite: false,
    resultadosBrutos: 40,
    funil: {
      comSite: 0,
      noFiltro: 20,
      semTelefone: 3,
      indisponiveis: 5,
      semWhatsapp: 12,
      naoConfirmadas: 0,
    },
  }

  it('diz o motivo exato com os números e sugere o que tentar', () => {
    const { titulo, descricao } = explicarBuscaVazia(base)
    expect(titulo).toBe('20 empresas, mas nenhuma com WhatsApp confirmado')
    expect(descricao).toContain('O Google trouxe 40 empresas.')
    expect(descricao).toContain('12 não têm WhatsApp em nenhum número que o Google mostra')
    expect(descricao).toContain('3 não têm telefone no Google')
    expect(descricao).toContain('5 já estão em contato com outra pessoa no PJ Closer')
    expect(descricao).not.toMatch(/contato manual/i)
    expect(descricao).toContain('O que tentar: uma cidade vizinha ou outro tipo de empresa.')
    // Com a opção "Só empresas sem site" desligada, o recado não fala de site.
    expect(`${titulo} ${descricao}`).not.toMatch(/site/i)
  })

  it('no singular', () => {
    const { titulo, descricao } = explicarBuscaVazia({
      ...base,
      funil: {
        comSite: 0,
        noFiltro: 1,
        semTelefone: 0,
        indisponiveis: 0,
        semWhatsapp: 1,
        naoConfirmadas: 0,
      },
    })
    expect(titulo).toBe('1 empresa, mas nenhuma com WhatsApp confirmado')
    expect(descricao).toContain('1 não tem WhatsApp em nenhum número')
  })

  it('nenhuma considerada, Google sem resultado e busca reaberta têm recado próprio', () => {
    expect(
      explicarBuscaVazia({
        ...base,
        funil: {
          comSite: 0,
          noFiltro: 0,
          semTelefone: 0,
          indisponiveis: 0,
          semWhatsapp: 0,
          naoConfirmadas: 0,
        },
      }).titulo,
    ).toBe('Nenhuma empresa para abordar nesta busca')
    // O limite da opção "Só empresas sem site": todas tinham site. O recado diz quantas e a saída.
    const todasComSite = explicarBuscaVazia({
      ...base,
      semSite: true,
      funil: {
        comSite: 40,
        noFiltro: 0,
        semTelefone: 0,
        indisponiveis: 0,
        semWhatsapp: 0,
        naoConfirmadas: 0,
      },
    })
    expect(todasComSite.titulo).toBe('Nenhuma empresa sem site nesta busca')
    expect(todasComSite.descricao).toContain('40 têm site próprio e ficaram de fora.')
    expect(todasComSite.descricao).toContain('desmarque "Só empresas sem site"')
    expect(explicarBuscaVazia({ ...base, resultadosBrutos: 0 }).titulo).toBe(
      'O Google Maps não achou "barbearia" em Mauá',
    )
    expect(explicarBuscaVazia({ ...base, reaberta: true, funil: null }).titulo).toBe(
      'Nenhuma empresa livre nesta busca',
    )
  })
})

const LISTA = [empresa('s1'), empresa('s2', true), empresa('r1'), empresa('c1'), empresa('s3')]

describe('seleção', () => {
  it('marca e desmarca uma empresa sem alterar a seleção original', () => {
    const vazia = new Set<string>()
    const comUma = alternar(vazia, 's1')
    expect([...comUma]).toEqual(['s1'])
    expect(vazia.size).toBe(0)
    expect([...alternar(comUma, 's1')]).toEqual([])
  })

  it('empresa já usada fica de fora de "selecionar todas"', () => {
    expect(idsLivres(LISTA)).toEqual(['s1', 'r1', 'c1', 's3'])
  })

  it('empresa que já é de outro vendedor não entra na seleção', () => {
    const doOutro = { ...empresa('v1'), comVendedor: { id: 'v2', nome: 'Carla' } }
    expect(idsLivres([empresa('s1'), doOutro])).toEqual(['s1'])
  })

  it('selecionar um conjunto marca o que falta e não mexe no resto da seleção', () => {
    const conjunto = ['s1', 's3']
    const inicio = new Set(['s1', 'r1'])
    expect(marcacao(inicio, conjunto)).toBe('algumas')

    const marcado = alternarConjunto(inicio, conjunto)
    expect([...marcado].sort()).toEqual(['r1', 's1', 's3'])
    expect(marcacao(marcado, conjunto)).toBe('todas')

    const desmarcado = alternarConjunto(marcado, conjunto)
    expect([...desmarcado]).toEqual(['r1'])
    expect(marcacao(desmarcado, conjunto)).toBe('nenhuma')
  })

  it('selecionar todas marca todas as livres e, de novo, limpa', () => {
    const todas = idsLivres(LISTA)
    const marcado = alternarConjunto(new Set(), todas)
    expect(marcado.size).toBe(4)
    expect(alternarConjunto(marcado, todas).size).toBe(0)
  })

  it('conjunto vazio nunca conta como todo marcado', () => {
    expect(marcacao(new Set(['s1']), [])).toBe('nenhuma')
  })

  it('depois de pôr na campanha, as escolhidas viram usadas e saem da seleção', () => {
    const escolhidas = new Set(['s1', 'r1'])
    const depois = marcarUsadas(LISTA, escolhidas)
    expect(depois.filter((e) => e.usada).map((e) => e.id)).toEqual(['s1', 's2', 'r1'])
    expect(LISTA[0].usada).toBe(false)
    expect([...manterSoLivres(new Set(['s1', 's3', 'sumiu']), depois)]).toEqual(['s3'])
  })
})

describe('textos', () => {
  it('sugere o nome da campanha como "nicho em cidade"', () => {
    expect(nomeSugerido(' barbearia ', 'Santo André')).toBe('Barbearia em Santo André')
    expect(nomeSugerido('óticas', '')).toBe('Óticas')
  })

  it('usa singular e plural', () => {
    expect(plural(1, 'empresa', 'empresas')).toBe('1 empresa')
    expect(plural(0, 'empresa', 'empresas')).toBe('0 empresas')
  })

  it('diz quantas entraram e quantas foram ignoradas', () => {
    expect(resumoDoEnvio(12, 0)).toBe('12 empresas entraram na fila.')
    expect(resumoDoEnvio(1, 1)).toBe(
      '1 empresa entrou na fila; 1 foi ignorada porque já tinha sido abordada ou já estava em outra campanha.',
    )
    expect(resumoDoEnvio(5, 3)).toContain('3 foram ignoradas')
  })
})

describe('contexto da campanha', () => {
  it('a campanha herda o nome, o tipo e a cidade da busca aberta', () => {
    expect(contextoDaCampanha({ nicho: 'barbearia', cidade: 'Santo André' })).toEqual({
      nome: 'Barbearia em Santo André',
      nicho: 'barbearia',
      cidade: 'Santo André',
    })
  })
})

describe('cota no ganho da etapa Lugar', () => {
  it('fala em buscas, não em chamadas: 300 chamadas são 100 buscas', () => {
    expect(cotaDoGanho({ nivel: 'livre', limite: 300, percentual: 23 })).toBe(
      'Gasta 1 das suas 100 buscas do mês (23% usadas).',
    )
    expect(cotaDoGanho({ nivel: 'aviso', limite: 600, percentual: 85 })).toBe(
      'Gasta 1 das suas 200 buscas do mês (85% usadas).',
    )
  })

  it('conta sem cota e cota esgotada têm texto próprio', () => {
    expect(cotaDoGanho({ nivel: 'ilimitada', limite: null, percentual: null })).toBe(
      'Sua conta não tem limite de buscas.',
    )
    expect(cotaDoGanho({ nivel: 'esgotada', limite: 300, percentual: 100 })).toBe(
      'As buscas deste mês acabaram.',
    )
  })
})

describe('conferência do tipo de empresa', () => {
  const empresas: EmpresaDaBusca[] = [
    { ...empresa('a'), triagem: 'do_ramo' },
    { ...empresa('b'), triagem: 'sem_triagem' },
    { ...empresa('c'), triagem: 'fora_do_ramo', motivoDaTriagem: 'é um salão de eventos.' },
    { ...empresa('d'), triagem: 'fora_do_ramo', motivoDaTriagem: null },
    { ...empresa('e', true), triagem: 'fora_do_ramo', motivoDaTriagem: 'já usada.' },
    empresa('f'),
  ]

  it('só as aprovadas e as não conferidas vêm marcadas; as separadas ficam à vista, livres', () => {
    expect(idsProntos(empresas)).toEqual(['a', 'b', 'f'])
    // A usada não entra no grupo: não dá para escolher de novo.
    expect(separadasPelaTriagem(empresas).map((e) => e.id)).toEqual(['c', 'd'])
    expect(idsLivres(empresas)).toEqual(['a', 'b', 'c', 'd', 'f'])
  })

  it('o resumo dá até dois exemplos com o motivo e conta as outras', () => {
    const separadas = [
      ...separadasPelaTriagem(empresas),
      { ...empresa('g'), nomeNaConversa: 'Villa Real', motivoDaTriagem: 'é um bufê.' },
      { ...empresa('h'), motivoDaTriagem: 'é uma loja.' },
    ]
    expect(exemplosDeSeparadas(separadas)).toEqual({
      exemplos: [
        { id: 'c', texto: 'Empresa c: é um salão de eventos.' },
        { id: 'g', texto: 'Villa Real: é um bufê.' },
      ],
      outras: 2,
    })
  })

  it('o nome da lista é o da conversa; a nota sai com vírgula e some sem avaliação', () => {
    expect(nomeNaLista({ nome: 'Barbearia X - Centro', nomeNaConversa: 'Barbearia X' })).toBe(
      'Barbearia X',
    )
    expect(nomeNaLista({ nome: 'Barbearia X - Centro' })).toBe('Barbearia X - Centro')
    expect(notaEAvaliacoes({ nota: 4.6, avaliacoes: 132 })).toBe('4,6 · 132 avaliações')
    expect(notaEAvaliacoes({ nota: 5, avaliacoes: 1 })).toBe('5,0 · 1 avaliação')
    expect(notaEAvaliacoes({ nota: null, avaliacoes: 0 })).toBe('Sem avaliações')
  })
})
