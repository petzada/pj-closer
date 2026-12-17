import { describe, expect, it } from 'vitest'

import {
  atalhoDoMedidor,
  confirmacaoConfere,
  corpoDoEnsino,
  errosNoFormulario,
  problemasNoFormulario,
  type ValoresDoEnsino,
} from './ensino-regras'

const VALORES: ValoresDoEnsino = {
  comoEuFalo: '',
  garantia: '',
  condicoes: '',
  materialParaEnviar: '',
  perguntasFrequentes: [],
}

describe('atalho do medidor', () => {
  it('item que se ensina na Conta abre a folha do ensino daquele vendedor, no campo', () => {
    expect(atalhoDoMedidor({ proximo: { id: 'garantia', rotulo: 'Garantia' } }, 'v 2')).toEqual({
      item: 'Garantia',
      rotulo: 'Ensinar a garantia',
      href: '/conta?vendedor=v%202#ensino',
      campo: 'garantia',
    })
  })

  it('item de "Sua oferta" leva à página do vendedor; com tudo preenchido não há atalho', () => {
    expect(
      atalhoDoMedidor({ proximo: { id: 'perfil', rotulo: 'Perfil de oferta' } }, 'v2'),
    ).toEqual({
      item: 'Perfil de venda',
      rotulo: 'Completar em Sua oferta',
      href: '/vendedores/v2#oferta',
      campo: null,
    })
    expect(atalhoDoMedidor({ proximo: null }, 'v2')).toBeNull()
  })
})

describe('formulário do ensino', () => {
  const comPares: ValoresDoEnsino = {
    ...VALORES,
    comoEuFalo: '  Falo simples.  ',
    garantia: '   ',
    perguntasFrequentes: [
      { pergunta: '', resposta: '  ' },
      { pergunta: ' Parcela? ', resposta: ' Sim, em 3 vezes. ' },
    ],
  }

  it('manda texto limpo, apaga o que ficou em branco e deixa de fora o par vazio', () => {
    expect(corpoDoEnsino(comPares)).toEqual({
      corpo: {
        comoEuFalo: 'Falo simples.',
        garantia: null,
        condicoes: null,
        materialParaEnviar: null,
        perguntasFrequentes: [{ pergunta: 'Parcela?', resposta: 'Sim, em 3 vezes.' }],
      },
      posicoes: [1],
    })
  })

  it('o erro da rota volta para a linha certa do formulário; o da lista sai como geral', () => {
    expect(
      errosNoFormulario(
        {
          'perguntasFrequentes.0.resposta': 'Escreva a resposta.',
          garantia: 'Use até 400 caracteres.',
          perguntasFrequentes: 'Até 10 perguntas frequentes.',
        },
        [1],
      ),
    ).toEqual({
      campos: {
        'perguntasFrequentes.1.resposta': 'Escreva a resposta.',
        garantia: 'Use até 400 caracteres.',
      },
      geral: 'Até 10 perguntas frequentes.',
    })
  })

  it('confere antes de enviar com as regras da rota: link só no material, par pela metade', () => {
    expect(
      problemasNoFormulario({
        ...VALORES,
        comoEuFalo: 'Veja em https://exemplo.com.br',
        materialParaEnviar: 'Proposta: https://exemplo.com.br/proposta',
        perguntasFrequentes: [
          { pergunta: '', resposta: '' },
          { pergunta: 'Parcela?', resposta: '' },
        ],
      }),
    ).toEqual({
      comoEuFalo: expect.stringContaining('Tire o link'),
      'perguntasFrequentes.1.resposta': 'Escreva a resposta.',
    })
  })
})

describe('confirmação da exclusão', () => {
  it('só a palavra exata libera o botão (espaço nas pontas não conta)', () => {
    expect(confirmacaoConfere(' EXCLUIR ', 'EXCLUIR')).toBe(true)
    expect(confirmacaoConfere('excluir', 'EXCLUIR')).toBe(false)
    expect(confirmacaoConfere('EXCLUIR conta', 'EXCLUIR')).toBe(false)
    expect(confirmacaoConfere('', 'EXCLUIR')).toBe(false)
  })
})
