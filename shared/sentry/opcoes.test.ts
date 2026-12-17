import type { ErrorEvent } from '@sentry/cloudflare'
import { describe, expect, it } from 'vitest'
import { CORTE_DE_TEXTO, limparEvento, mascarar, nomeDoAmbiente, opcoesDoSentry } from './opcoes'

/** `limparEvento` para um evento que tem de sair (o `null` é o caso de falha, testado à parte). */
function limpar(evento: ErrorEvent): ErrorEvent {
  const limpo = limparEvento(evento)
  if (!limpo) throw new Error('o evento foi descartado')
  return limpo
}

describe('mascarar', () => {
  it('tira os parâmetros da consulta que falhou (são os dados gravados)', () => {
    expect(
      mascarar(
        [
          'Failed query: insert into "leads" ("nome") values (?)',
          'params: Padaria do João,Rua X',
        ].join('\n'),
      ),
    ).toBe(
      ['Failed query: insert into "leads" ("nome") values (?)', 'params: [omitidos]'].join('\n'),
    )
  })

  it('troca telefone e e-mail', () => {
    expect(mascarar('falha ao enviar para 5511987654321 (dono: Ana.Silva+x@empresa.com.br)')).toBe(
      'falha ao enviar para [telefone] (dono: [email])',
    )
    expect(mascarar('número 1198765432 inválido')).toBe('número [telefone] inválido')
    expect(mascarar('CPF 123.456.789-09 e CNPJ 12.345.678/0001-90 recusados')).toBe(
      'CPF [documento] e CNPJ [documento] recusados',
    )
    // número curto (código, quantidade) fica
    expect(mascarar('erro 463 em 3 tentativas')).toBe('erro 463 em 3 tentativas')
  })

  it('troca telefone escrito com pontuação e espaços', () => {
    for (const telefone of [
      '(11) 91234-5678',
      '+55 11 91234-5678',
      '11 91234 5678',
      '+55 (11) 91234-5678',
      '11 3456-7890',
      '(11)912345678',
      '55 11 91234.5678',
      '(11) 9 1234-5678',
      '011 91234-5678',
      '91234-5678',
      '9 1234-5678',
    ])
      expect(mascarar(`lead ${telefone} não respondeu`), telefone).toBe(
        'lead [telefone] não respondeu',
      )
  })

  it('não estraga número que não é telefone', () => {
    // parte decimal (o `sample_rand` do cabeçalho do envelope), datas, horas e durações
    expect(mascarar('0.1234567890123')).toBe('0.1234567890123')
    expect(mascarar('amostra 0.48213370912 de 1.0')).toBe('amostra 0.48213370912 de 1.0')
    expect(mascarar('em 2026-11-18T13:33:16.852Z')).toBe('em 2026-11-18T13:33:16.852Z')
    expect(mascarar('levou 1234 ms em 18/11/2026 10:23')).toBe('levou 1234 ms em 18/11/2026 10:23')
    expect(mascarar('versão 11.12.0, linha 3922:64')).toBe('versão 11.12.0, linha 3922:64')
  })

  it('esconde o segredo do caminho dos avisos e tira a consulta da URL', () => {
    expect(mascarar('https://motor.teste/avisos/whatsmiau/s3gr3d0-longo?token=abc&x=1')).toBe(
      'https://motor.teste/avisos/whatsmiau/[segredo]',
    )
    expect(mascarar('POST /avisos/woovi/abc123')).toBe('POST /avisos/woovi/[segredo]')
    expect(mascarar('GET https://maps.googleapis.com/v1/places?key=CHAVE falhou')).toBe(
      'GET https://maps.googleapis.com/v1/places falhou',
    )
  })

  it('corta texto longo', () => {
    const cortado = mascarar('a'.repeat(CORTE_DE_TEXTO + 300))
    expect(cortado).toHaveLength(CORTE_DE_TEXTO + 1)
    expect(cortado.endsWith('…')).toBe(true)
  })
})

describe('limparEvento', () => {
  const evento = (): ErrorEvent => ({
    type: undefined,
    event_id: '0123456789012345678901234567890a',
    message: 'lead 5511987654321 sem resposta',
    transaction: 'POST /avisos/whatsmiau/segredo-real',
    exception: {
      values: [
        {
          type: 'Error',
          value: 'conta de ana@empresa.com recusou 5511987654321',
          stacktrace: { frames: [{ filename: 'motor/src/index.ts', function: 'tratar' }] },
        },
      ],
    },
    request: {
      method: 'POST',
      url: 'https://motor.teste/avisos/whatsmiau/segredo-real?x=1',
      query_string: 'x=1',
      cookies: { sessao: 'abc' },
      headers: { authorization: 'Bearer abc', cookie: 'sessao=abc' },
      data: '{"telefone":"5511987654321"}',
    },
    user: { id: 'u1', email: 'ana@empresa.com', ip_address: '1.2.3.4' },
    breadcrumbs: [{ message: 'console: 5511987654321' }],
    tags: { modulo: 'campanha', conta: 'conta-1' },
    extra: { detalhe: 'https://api.teste/x?chave=abc', longo: 'b'.repeat(2000) },
    contexts: {
      trace: {
        trace_id: '11111111112222222222333333333344',
        span_id: '1234567890123456',
        data: { 'url.full': 'https://motor.teste/avisos/whatsmiau/segredo-real?x=1' },
      },
    },
  })

  it('não deixa sair telefone, e-mail, segredo, consulta, cabeçalho, cookie nem corpo', () => {
    const limpo = limpar(evento())
    const texto = JSON.stringify(limpo)

    for (const proibido of [
      '5511987654321',
      'ana@empresa.com',
      'segredo-real',
      '?x=1',
      'chave=abc',
      'Bearer',
      'sessao',
      '1.2.3.4',
      'console:',
    ])
      expect(texto).not.toContain(proibido)

    expect(limpo.request).toEqual({
      method: 'POST',
      url: 'https://motor.teste/avisos/whatsmiau/[segredo]',
    })
    expect(limpo.transaction).toBe('POST /avisos/whatsmiau/[segredo]')
    expect(limpo.exception?.values?.[0].value).toBe('conta de [email] recusou [telefone]')
    expect(limpo.user).toBeUndefined()
    expect(limpo.breadcrumbs).toBeUndefined()
    expect((limpo.extra?.longo as string).length).toBe(CORTE_DE_TEXTO + 1)
  })

  it('preserva os identificadores do Sentry, a pilha e as etiquetas', () => {
    const limpo = limpar(evento())
    expect(limpo.event_id).toBe('0123456789012345678901234567890a')
    expect(limpo.contexts?.trace?.trace_id).toBe('11111111112222222222333333333344')
    expect(limpo.contexts?.trace?.span_id).toBe('1234567890123456')
    expect(limpo.exception?.values?.[0].stacktrace?.frames?.[0].function).toBe('tratar')
    expect(limpo.tags).toEqual({ modulo: 'campanha', conta: 'conta-1' })
  })

  it('se a limpeza falha, o evento não sai', () => {
    const quebrado = evento()
    Object.defineProperty(quebrado, 'extra', {
      enumerable: true,
      get() {
        throw new Error('não dá para ler')
      },
    })
    expect(limparEvento(quebrado)).toBeNull()
  })

  it('não mexe nos dados internos do SDK (deles sai o cabeçalho do envelope)', () => {
    const interno = { dynamicSamplingContext: { sample_rand: '0.1234567890123' } }
    const limpo = limpar({ ...evento(), sdkProcessingMetadata: interno })
    expect(limpo.sdkProcessingMetadata).toBe(interno)
  })
})

describe('opcoesDoSentry', () => {
  it('sem DSN fica desligado', () => {
    expect(opcoesDoSentry(undefined)).toEqual({ enabled: false })
    expect(opcoesDoSentry('')).toEqual({ enabled: false })
    expect(opcoesDoSentry('   ')).toEqual({ enabled: false })
  })

  it('com DSN manda só erros, sem dado pessoal e sem rastreio', () => {
    const opcoes = opcoesDoSentry('https://chave@o1.ingest.sentry.io/1')
    expect(opcoes).toMatchObject({
      environment: 'production',
      maxBreadcrumbs: 0,
      tracePropagationTargets: [],
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
        queues: false,
      },
    })
    // rastreio desligado de verdade: no SDK 11, definir a taxa (mesmo 0) liga a criação de spans
    expect(opcoes.tracesSampleRate).toBeUndefined()
    expect(opcoes.tracesSampler).toBeUndefined()
    expect(opcoes.beforeSend).toBe(limparEvento)
    const filtrar = opcoes.integrations as (padrao: { name: string }[]) => { name: string }[]
    expect(
      filtrar([{ name: 'Console' }, { name: 'Fetch' }, { name: 'Dedupe' }]).map((i) => i.name),
    ).toEqual(['Dedupe'])
  })
})

describe('ambiente no Sentry', () => {
  it('dev vai como `dev`; o resto (e a falta) como produção', () => {
    expect(nomeDoAmbiente('dev')).toBe('dev')
    expect(nomeDoAmbiente(undefined)).toBe('production')
    expect(nomeDoAmbiente('qualquer')).toBe('production')
    expect(opcoesDoSentry('https://chave@o1.ingest.sentry.io/1', 'dev')).toMatchObject({
      environment: 'dev',
    })
  })
})
