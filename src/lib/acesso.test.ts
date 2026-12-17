import { describe, expect, it } from 'vitest'
import { permissoesDaAssinatura } from '@shared/assinatura'
import {
  NIVEIS_DE_ACESSO,
  acessoPelaAssinatura,
  caminhoComQuery,
  conferirAcesso,
  destinoDaRecusa,
  type FatosDeAcesso,
  type NivelDeAcesso,
} from './acesso'

const PRONTA: FatosDeAcesso = {
  onboardingConcluido: true,
  termosPendentes: false,
  assinatura: 'completo',
}

function recusas(fatos: FatosDeAcesso): Record<NivelDeAcesso, number | null> {
  return Object.fromEntries(
    NIVEIS_DE_ACESSO.map((nivel) => [nivel, conferirAcesso(nivel, fatos)?.status ?? null]),
  ) as Record<NivelDeAcesso, number | null>
}

describe('acesso pela assinatura', () => {
  it('traduz as permissões em completo, leitura ou nenhum', () => {
    expect(acessoPelaAssinatura({ podeIniciarEnvios: true, podeLerEResponder: true })).toBe(
      'completo',
    )
    expect(acessoPelaAssinatura({ podeIniciarEnvios: false, podeLerEResponder: true })).toBe(
      'leitura',
    )
    expect(acessoPelaAssinatura({ podeIniciarEnvios: false, podeLerEResponder: false })).toBe(
      'nenhum',
    )
  })

  it('sem assinatura não há acesso; a conta do fundador é sempre isenta', () => {
    const agora = Date.now()
    expect(acessoPelaAssinatura(permissoesDaAssinatura(null, agora))).toBe('nenhum')
    expect(acessoPelaAssinatura(permissoesDaAssinatura(null, agora), 'fundador')).toBe('completo')
  })
})

describe('níveis de acesso', () => {
  it('conta pronta e com assinatura ativa passa em todos', () => {
    expect(recusas(PRONTA)).toEqual({
      login: null,
      pronta: null,
      pagante: null,
      leitura: null,
      assinante: null,
    })
  })

  it('sem assinatura: 402 no que depende dela, com destino /assinar', () => {
    expect(recusas({ ...PRONTA, assinatura: 'nenhum' })).toEqual({
      login: null,
      pronta: null,
      pagante: 402,
      leitura: 402,
      assinante: 402,
    })
    expect(conferirAcesso('assinante', { ...PRONTA, assinatura: 'nenhum' })).toMatchObject({
      motivo: 'assinatura',
      destino: '/assinar',
    })
  })

  it('vencida em leitura: só o nível de leitura passa', () => {
    expect(recusas({ ...PRONTA, assinatura: 'leitura' })).toEqual({
      login: null,
      pronta: null,
      pagante: 402,
      leitura: null,
      assinante: 402,
    })
  })

  it('onboarding pela metade: quem pagou só alcança o nível pagante', () => {
    expect(recusas({ ...PRONTA, onboardingConcluido: false })).toEqual({
      login: null,
      pronta: 403,
      pagante: null,
      leitura: 403,
      assinante: 403,
    })
    expect(conferirAcesso('pronta', { ...PRONTA, onboardingConcluido: false })).toMatchObject({
      motivo: 'onboarding',
      destino: '/comecar',
    })
  })

  it('termos pendentes barram tudo menos o login, antes da assinatura', () => {
    const fatos: FatosDeAcesso = { ...PRONTA, termosPendentes: true, assinatura: 'nenhum' }
    expect(recusas(fatos)).toEqual({
      login: null,
      pronta: 403,
      pagante: 403,
      leitura: 403,
      assinante: 403,
    })
    expect(conferirAcesso('assinante', fatos)).toMatchObject({
      motivo: 'termos',
      destino: '/comecar',
    })
  })

  it('só o novo aceite dos termos leva o caminho de volta', () => {
    const termos = conferirAcesso('pronta', { ...PRONTA, termosPendentes: true })!
    const voltar = caminhoComQuery('/conta', { vendedor: 'v 1', vazio: undefined })
    expect(voltar).toBe('/conta?vendedor=v+1')
    expect(destinoDaRecusa(termos, voltar)).toBe('/comecar?voltar=%2Fconta%3Fvendedor%3Dv%2B1')
    expect(destinoDaRecusa(termos)).toBe('/comecar')

    const onboarding = conferirAcesso('pronta', { ...PRONTA, onboardingConcluido: false })!
    const assinatura = conferirAcesso('assinante', { ...PRONTA, assinatura: 'nenhum' })!
    expect(destinoDaRecusa(onboarding, '/conta')).toBe('/comecar')
    expect(destinoDaRecusa(assinatura, '/conta')).toBe('/assinar')
  })
})
