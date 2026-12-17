import { describe, expect, it } from 'vitest'
import { icpPadrao } from '../base/filtros'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../db/testes/isolamento'
import { repositorioDoPerfilProposto } from './perfil-proposto'
import { PERGUNTAS_DO_PLAYBOOK, TEMAS_DO_PLAYBOOK } from './playbooks'
import type { PropostaDoPerfil } from './proposta'

const PROPOSTA: PropostaDoPerfil = {
  oferta: 'Contabilidade e folha para indústrias pequenas.',
  setor: 'Contabilidade',
  playbook: 'contabilidade',
  quemAbordar: 'Indústrias',
  portes: ['micro', 'pequena'],
  alcance: 'estado',
  perguntas: PERGUNTAS_DO_PLAYBOOK.contabilidade,
  temasProibidos: TEMAS_DO_PLAYBOOK.contabilidade,
}

const ICP = {
  ...icpPadrao(['6920601']),
  portes: PROPOSTA.portes,
  regiao: { ufs: ['SP'], municipios: [], raio: null },
}

describe('perfil proposto', () => {
  it('grava a proposta no agente principal e lê de volta, sem mexer nas outras respostas', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repositorio = repositorioDoPerfilProposto(d1, contaId)
    expect(await repositorio.obter()).toEqual({ site: null, proposta: null, icp: null })

    expect(await repositorio.gravar(PROPOSTA, ICP, 1, 'https://contabil.exemplo.com.br/')).toBe(
      true,
    )
    expect(await repositorio.obter()).toEqual({
      site: 'https://contabil.exemplo.com.br/',
      proposta: PROPOSTA,
      icp: ICP,
    })

    // Sem `site`, o site gravado fica.
    await repositorio.gravar({ ...PROPOSTA, quemAbordar: 'Clínicas' }, ICP, 2)
    const relido = await repositorio.obter()
    expect(relido.site).toBe('https://contabil.exemplo.com.br/')
    expect(relido.proposta?.quemAbordar).toBe('Clínicas')
  })
})

testarIsolamento('perfil proposto do onboarding', {
  async semear(d1, contaA) {
    await repositorioDoPerfilProposto(d1, contaA).gravar(
      PROPOSTA,
      ICP,
      1,
      'https://a.exemplo.com.br/',
    )
    return {}
  },
  tentativas: {
    'ler a proposta de A': async (d1, contaB) =>
      (await repositorioDoPerfilProposto(d1, contaB).obter()).proposta,
    'ler o site de A': async (d1, contaB) =>
      (await repositorioDoPerfilProposto(d1, contaB).obter()).site,
    'trocar a proposta de A': async (d1, contaB) => {
      await repositorioDoPerfilProposto(d1, contaB).gravar(
        PROPOSTA,
        ICP,
        2,
        'https://b.exemplo.com.br/',
      )
      return null
    },
  },
})
