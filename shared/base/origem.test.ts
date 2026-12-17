import { describe, expect, it } from 'vitest'
import { juntarOrigens, origensDoLead, origensExibidas, textoDasOrigens } from './origem'

// O telefone com o padrão da coluna (`'google'`), como os criadores gravam.
const doGoogle = {
  origem: 'google' as const,
  origemDoTelefone: 'google' as const,
  cnpj: null,
  decisorNome: null,
  origensDoDado: null,
}

describe('origem do dado', () => {
  it('tira a origem das colunas quando a lista não foi gravada', () => {
    expect(origensDoLead(doGoogle)).toEqual(['maps'])
    // Enriquecido pela Receita (CNPJ) e telefone do site.
    expect(
      origensDoLead({ ...doGoogle, cnpj: '00000000000000', origemDoTelefone: 'site' }),
    ).toEqual(['receita', 'maps', 'site'])
  })

  it('o padrão do telefone não vira Maps fora do lead do Google', () => {
    // Lead da Receita como o criador grava: telefone com o padrão da coluna.
    expect(origensDoLead({ ...doGoogle, origem: 'receita', cnpj: '00000000000000' })).toEqual([
      'receita',
    ])
    expect(origensDoLead({ ...doGoogle, origem: 'inbound' })).toEqual(['inbound'])
    expect(origensDoLead({ ...doGoogle, origem: 'planilha' })).toEqual(['importacao'])
  })

  it('o telefone digitado pela equipe é origem própria, só exibida', () => {
    const manual = { ...doGoogle, origemDoTelefone: 'usuario' as const }
    expect(origensDoLead(manual)).toEqual(['maps'])
    expect(origensExibidas(manual)).toEqual(['maps', 'equipe'])
    expect(textoDasOrigens(origensExibidas(manual))).toBe('Google Maps, Informado pela equipe')
  })

  it('junta a lista gravada, na ordem e sem repetir', () => {
    expect(origensDoLead({ ...doGoogle, origensDoDado: ['site', 'maps'] })).toEqual([
      'maps',
      'site',
    ])
    expect(juntarOrigens(['inbound', 'receita'], ['receita', 'outra', 'equipe'], null)).toEqual([
      'receita',
      'inbound',
    ])
    expect(textoDasOrigens([])).toBe('')
  })
})
