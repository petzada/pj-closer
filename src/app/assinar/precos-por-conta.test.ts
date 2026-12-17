// A montagem dos preços de cada plano para os cartões do /assinar (seção 20). As regras do preço
// moram no servidor (`precosParaAssinar`, testado em `shared/db/repos/assinaturas`); aqui, só o
// formato: o valor do servidor passa sem mudar.
import { describe, expect, it } from 'vitest'

import type { OfertaDeAssinatura } from '@/app/api/assinatura/_lib/tratadores'
import { precosDosPlanosDaConta } from './precos-por-conta'

const ATE = Date.UTC(2026, 11, 20)
type Precos = NonNullable<OfertaDeAssinatura['precosPorPlano']>
type Preco = Precos['inicial']['mensal']
const preco = (precoCentavos: number, extras: Partial<Preco> = {}): Preco => ({
  precoCentavos,
  primeiroMesCentavos: null,
  origem: 'tabela',
  desconto: null,
  ...extras,
})

describe('preços dos planos para a conta', () => {
  it('usa os valores do servidor em cada plano e ciclo', () => {
    const precos: Precos = {
      inicial: {
        mensal: preco(3_900),
        anual: preco(38_320, { origem: 'anual' }),
      },
      crescimento: {
        mensal: preco(9_700, { origem: 'crescimento', primeiroMesCentavos: 4_850 }),
        anual: preco(77_600, { origem: 'crescimento' }),
      },
    }
    expect(precosDosPlanosDaConta(precos)).toEqual({
      inicial: {
        mensalCentavos: 3_900,
        anualCentavos: 38_320,
        desconto: null,
      },
      crescimento: {
        mensalCentavos: 9_700,
        anualCentavos: 77_600,
        desconto: null,
      },
    })
  })

  it('oferta de recuperação: o preço menor com o cheio e o prazo que o servidor mandou', () => {
    const mensal = preco(4_850, {
      origem: 'recuperacao',
      desconto: { percentual: 50, validoAte: ATE, cheioCentavos: 6_799, ultima: false },
    })
    const precos = precosDosPlanosDaConta({
      inicial: { mensal, anual: preco(34_200) },
      crescimento: { mensal: preco(11_990), anual: preco(59_900) },
    })
    expect(precos.inicial.desconto).toEqual({ cheioCentavos: 6_799, validoAte: ATE })
  })
})
