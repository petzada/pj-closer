import { describe, expect, it } from 'vitest'
import { juntarOrigens, origensDoLead, textoDasOrigens } from './origem'

const base = {
  origem: 'google' as const,
  origemDoTelefone: 'google' as const,
  cnpj: null,
  decisorNome: null,
  origensDoDado: null,
}

describe('origem do dado', () => {
  it('tira a origem das colunas quando a lista não foi gravada', () => {
    expect(origensDoLead(base)).toEqual(['maps'])
    // Enriquecido pela Receita (CNPJ) e telefone do site.
    expect(origensDoLead({ ...base, cnpj: '00000000000000', origemDoTelefone: 'site' })).toEqual([
      'receita',
      'maps',
      'site',
    ])
    expect(origensDoLead({ ...base, origem: 'planilha', origemDoTelefone: 'usuario' })).toEqual([
      'importacao',
    ])
    expect(origensDoLead({ ...base, origem: 'inbound', decisorNome: 'Fulano' })).toEqual([
      'receita',
      'maps',
      'inbound',
    ])
  })

  it('junta a lista gravada, na ordem e sem repetir', () => {
    expect(origensDoLead({ ...base, origensDoDado: ['site', 'maps'] })).toEqual(['maps', 'site'])
    expect(juntarOrigens(['inbound', 'receita'], ['receita', 'outra'], null)).toEqual([
      'receita',
      'inbound',
    ])
  })

  it('escreve as origens para a ficha e a exportação', () => {
    expect(textoDasOrigens(['site', 'maps'])).toBe('Google Maps, Site da empresa')
    expect(textoDasOrigens([])).toBe('')
  })
})
