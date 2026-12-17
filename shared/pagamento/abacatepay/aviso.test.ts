import { describe, expect, it } from 'vitest'
import { CHAVE_PUBLICA_DOS_AVISOS, conferirAviso, hmacBase64, lerAviso } from './aviso'
import { CAMPO_DA_CHAVE, celularValido, cpfValido } from './cartao'

const SEGREDO = 'segredo-do-aviso-com-mais-de-32-caracteres'
const corpo = JSON.stringify({
  id: 'log_abc',
  event: 'transparent.completed',
  devMode: true,
  data: {
    transparent: { id: 'card_123', status: 'APPROVED', amount: 14_700 },
    customer: { name: 'Maria', email: 'maria@exemplo.com', taxId: '529.***.247-**' },
  },
})

describe('autenticidade do aviso da AbacatePay', () => {
  it('aceita segredo e assinatura corretos', async () => {
    const assinatura = await hmacBase64(CHAVE_PUBLICA_DOS_AVISOS, corpo)
    expect(
      await conferirAviso({
        corpoBruto: corpo,
        segredoRecebido: SEGREDO,
        assinatura,
        segredoConfigurado: SEGREDO,
      }),
    ).toBe('autentico')
  })

  it('recusa segredo errado, assinatura errada, corpo alterado e prova ausente', async () => {
    const assinatura = await hmacBase64(CHAVE_PUBLICA_DOS_AVISOS, corpo)
    const base = { corpoBruto: corpo, segredoConfigurado: SEGREDO }
    expect(await conferirAviso({ ...base, segredoRecebido: 'outro', assinatura })).toBe('invalido')
    expect(await conferirAviso({ ...base, segredoRecebido: SEGREDO, assinatura: 'AAAA' })).toBe(
      'invalido',
    )
    expect(
      await conferirAviso({
        ...base,
        corpoBruto: corpo.replace('14700', '1'),
        segredoRecebido: SEGREDO,
        assinatura,
      }),
    ).toBe('invalido')
    expect(await conferirAviso({ ...base, segredoRecebido: null, assinatura })).toBe('invalido')
    expect(await conferirAviso({ ...base, segredoRecebido: SEGREDO, assinatura: null })).toBe(
      'invalido',
    )
  })

  it('falha fechado sem o segredo configurado', async () => {
    const assinatura = await hmacBase64(CHAVE_PUBLICA_DOS_AVISOS, corpo)
    for (const segredoConfigurado of [undefined, '', '   ']) {
      expect(
        await conferirAviso({
          corpoBruto: corpo,
          segredoRecebido: SEGREDO,
          assinatura,
          segredoConfigurado,
        }),
      ).toBe('nao_configurado')
    }
  })

  it('lê só o mínimo do aviso, sem dado do pagador', () => {
    const aviso = lerAviso(corpo)
    expect(aviso).toEqual({
      id: 'log_abc',
      evento: 'transparent.completed',
      cobrancaId: 'card_123',
      devMode: true,
      deOutroSistema: false,
    })
    expect(JSON.stringify(aviso)).not.toContain('maria')
    expect(lerAviso('não é json')).toBeNull()
    expect(lerAviso(JSON.stringify({ event: 'x' }))).toBeNull()
    expect(
      lerAviso(JSON.stringify({ id: 'log_1', event: 'x', data: { transparent: { id: 'pix_1' } } }))
        ?.cobrancaId,
    ).toBeNull()
  })

  it('cobrança de outro sistema da mesma conta: metadata preenchida sem a nossa chave', () => {
    const comMetadata = (metadata: unknown) =>
      lerAviso(
        JSON.stringify({
          id: 'log_1',
          event: 'transparent.completed',
          data: { transparent: { id: 'card_1', metadata } },
        }),
      )?.deOutroSistema
    expect(comMetadata({ siteId: 's1', paymentId: 'p1' })).toBe(true)
    expect(comMetadata({ pj_closer_cobranca: 'outra-coisa' })).toBe(true)
    expect(comMetadata({ [CAMPO_DA_CHAVE]: 'cartao:a:adesao:b' })).toBe(false)
    // Sem metadata não dá para saber: o motor confere na API.
    expect(comMetadata(undefined)).toBe(false)
    expect(comMetadata(null)).toBe(false)
    expect(comMetadata({})).toBe(false)
    expect(comMetadata(['x'])).toBe(false)
  })

  it('o campo da chave lido no aviso é o mesmo gravado na cobrança', () => {
    expect(CAMPO_DA_CHAVE).toBe('pj_closer_cobranca')
  })
})

describe('dados do pagador', () => {
  it('confere o CPF pelos dígitos verificadores', () => {
    expect(cpfValido('529.982.247-25')).toBe(true)
    expect(cpfValido('52998224725')).toBe(true)
    expect(cpfValido('529.982.247-24')).toBe(false)
    expect(cpfValido('111.111.111-11')).toBe(false)
    expect(cpfValido('123')).toBe(false)
  })

  it('normaliza o celular com DDD', () => {
    expect(celularValido('(11) 99999-0000')).toBe('11999990000')
    expect(celularValido('+55 11 99999-0000')).toBe('11999990000')
    expect(celularValido('9999-0000')).toBeNull()
  })
})
