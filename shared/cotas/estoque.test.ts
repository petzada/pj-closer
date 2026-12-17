import { describe, expect, it } from 'vitest'
import {
  complementoDoEstoqueCheio,
  diasParaLiberar,
  DIAS_DE_ESTOQUE,
  mensagemDeEstoqueCheio,
  situacaoDoEstoque,
  situacaoDoEstoqueDaConta,
} from './estoque'

const cliente = { papel: 'cliente' as const }

describe('situacaoDoEstoque', () => {
  it('libera enquanto o estoque tem menos dias que o limite', () => {
    expect(situacaoDoEstoque({ naFila: 20, emBuscas: 9, ritmo: 10, ...cliente })).toEqual({
      travada: false,
      naFila: 20,
      emBuscas: 9,
      total: 29,
      ritmo: 10,
      dias: 3,
      limite: 30,
    })
  })

  it('soma as campanhas e as buscas não usadas', () => {
    expect(situacaoDoEstoque({ naFila: 20, emBuscas: 10, ritmo: 10, ...cliente }).travada).toBe(
      true,
    )
    // A brecha: quem só busca e nunca põe em campanha também trava.
    expect(situacaoDoEstoque({ naFila: 0, emBuscas: 30, ritmo: 10, ...cliente }).travada).toBe(true)
  })

  it('o limite acompanha a fase da rampa', () => {
    expect(situacaoDoEstoque({ naFila: 60, emBuscas: 0, ritmo: 30, ...cliente })).toMatchObject({
      travada: false,
      limite: 30 * DIAS_DE_ESTOQUE,
    })
    expect(situacaoDoEstoque({ naFila: 60, emBuscas: 0, ritmo: 15, ...cliente }).travada).toBe(true)
  })

  it('estoque vazio nunca trava, e ritmo zerado conta como um por dia', () => {
    expect(situacaoDoEstoque({ naFila: 0, emBuscas: 0, ritmo: 0, ...cliente })).toMatchObject({
      travada: false,
      ritmo: 1,
      limite: 3,
    })
  })

  it('a conta do fundador não trava', () => {
    expect(
      situacaoDoEstoque({ naFila: 500, emBuscas: 500, ritmo: 10, papel: 'fundador' }),
    ).toMatchObject({ travada: false, limite: null, total: 1000 })
  })
})

describe('mensagemDeEstoqueCheio', () => {
  it('separa as campanhas das buscas', () => {
    expect(
      mensagemDeEstoqueCheio({ naFila: 30, emBuscas: 22, total: 52, ritmo: 15, dias: 4 }),
    ).toBe(
      'Você tem 52 empresas esperando a vez: 30 nas campanhas e 22 em buscas que ainda não foram ' +
        'para campanha. No seu ritmo de agora (15 mensagens por dia), isso dá uns 4 dias de envio. ' +
        'Buscar mais agora só deixaria empresas paradas.',
    )
  })

  it('cita só a parte que tem empresas', () => {
    expect(
      mensagemDeEstoqueCheio({ naFila: 30, emBuscas: 0, total: 30, ritmo: 10, dias: 3 }),
    ).toContain('30 empresas esperando a vez nas campanhas.')
    expect(
      mensagemDeEstoqueCheio({ naFila: 0, emBuscas: 30, total: 30, ritmo: 10, dias: 3 }),
    ).toContain('30 empresas esperando a vez em buscas que ainda não foram para campanha.')
  })

  it('usa o singular', () => {
    const texto = mensagemDeEstoqueCheio({ naFila: 1, emBuscas: 0, total: 1, ritmo: 1, dias: 1 })
    expect(texto).toContain('1 empresa esperando a vez')
    expect(texto).toContain('dá 1 dia de envio')
  })
})

describe('diasParaLiberar e complemento', () => {
  it('logo acima do limite, libera em um dia de envio', () => {
    expect(diasParaLiberar({ total: 52, ritmo: 15, limite: 45 })).toBe(1)
    expect(diasParaLiberar({ total: 30, ritmo: 10, limite: 30 })).toBe(1)
  })

  it('estoque muito acima do limite leva mais dias', () => {
    expect(diasParaLiberar({ total: 120, ritmo: 10, limite: 30 })).toBe(10)
    expect(complementoDoEstoqueCheio({ emBuscas: 0, total: 120, ritmo: 10, limite: 30 })).toContain(
      'em uns 10 dias de envio',
    )
  })

  it('com empresas em buscas, sugere pô-las em campanha', () => {
    expect(complementoDoEstoqueCheio({ emBuscas: 22, total: 52, ritmo: 15, limite: 45 })).toBe(
      'A busca libera sozinha quando essas empresas forem saindo, normalmente em um dia. ' +
        'Enquanto isso, ponha em campanha as empresas das buscas anteriores: elas não gastam ' +
        'busca nova.',
    )
    expect(complementoDoEstoqueCheio({ emBuscas: 0, total: 31, ritmo: 10, limite: 30 })).toContain(
      'as buscas anteriores continuam abertas e não gastam busca nova.',
    )
  })
})

describe('situacaoDoEstoqueDaConta', () => {
  const v = (naFila: number, ritmo: number, conectado = true) => ({ naFila, ritmo, conectado })

  it('com um vendedor só, é a trava de sempre', () => {
    const umSo = situacaoDoEstoqueDaConta({ vendedores: [v(0, 30)], emBuscas: 90, ...cliente })
    expect(umSo).toEqual(situacaoDoEstoque({ naFila: 0, emBuscas: 90, ritmo: 30, ...cliente }))
    expect(umSo.travada).toBe(true)
  })

  it('soma filas e ritmos; libera se um vendedor conectado tem menos de 1 dia de fila', () => {
    const cheios = situacaoDoEstoqueDaConta({
      vendedores: [v(150, 30), v(30, 30)],
      emBuscas: 0,
      ...cliente,
    })
    expect(cheios).toMatchObject({ travada: true, naFila: 180, ritmo: 60, limite: 180 })
    expect(
      situacaoDoEstoqueDaConta({ vendedores: [v(150, 30), v(29, 30)], emBuscas: 1, ...cliente })
        .travada,
    ).toBe(false)
    // O vendedor com a fila curta precisa estar conectado.
    expect(
      situacaoDoEstoqueDaConta({
        vendedores: [v(180, 30), v(0, 30, false)],
        emBuscas: 0,
        ...cliente,
      }).travada,
    ).toBe(true)
  })
})
