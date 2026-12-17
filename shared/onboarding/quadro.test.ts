import { describe, expect, it } from 'vitest'
import { quadroDaLeitura, type SituacaoDaLeitura } from './quadro'

const BASE: SituacaoDaLeitura = {
  etapa: 'aceite',
  papel: 'cliente',
  cnpj: null,
  propostaGravada: false,
}

describe('quadroDaLeitura', () => {
  it('CNPJ, depois o site, depois o perfil; depois do "Está certo", segue o onboarding', () => {
    expect(quadroDaLeitura(BASE)).toBe('cnpj')
    expect(quadroDaLeitura({ ...BASE, cnpj: '00000000000191' })).toBe('site')
    expect(
      quadroDaLeitura({ ...BASE, etapa: 'perfil', cnpj: '00000000000191', propostaGravada: true }),
    ).toBe('perfil')
    expect(
      quadroDaLeitura({ ...BASE, etapa: 'amostra', cnpj: '00000000000191', propostaGravada: true }),
    ).toBeNull()
  })

  it('concluído sem CNPJ volta só ao quadro 01, sem laço com o Início; o fundador fica isento', () => {
    expect(quadroDaLeitura({ ...BASE, etapa: 'concluido' })).toBe('cnpj')
    expect(quadroDaLeitura({ ...BASE, etapa: 'concluido', papel: 'fundador' })).toBeNull()
    expect(quadroDaLeitura({ ...BASE, etapa: 'concluido', cnpj: '00000000000191' })).toBeNull()
  })
})
