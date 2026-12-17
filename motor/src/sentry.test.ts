// O Sentry nunca derruba o motor. Aqui o SDK é um dublê (o de verdade é testado no projeto `sentry`,
// em `sentry.sdk.test.ts`): o que se prova é que nenhuma falha dele impede o motor de atender, muda
// a resposta ou faz o motor rodar duas vezes.
import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { EventoDoMotor } from '../../shared/contratos/eventos'
import { idConta } from '../../shared/contratos/conta'
import { global } from '../../shared/db/dono'
import { rotinas } from '../../shared/db/esquema'
import type { Ambiente } from './ambiente'
import motorDeVerdade from './index'
import { MODULOS, rotinasDoMinuto } from './registro'
import {
  assinaturaDaFalha,
  comSentry,
  esquecerAvisosDeRotina,
  esquecerSdk,
  relatarEventoQueFalhou,
  relatarRotinaQueFalhou,
  TENTATIVA_QUE_AVISA,
  type ManipuladorDoMotor,
  type SdkDoSentry,
} from './sentry'

const comDsn = { ...env, SENTRY_DSN: 'https://chave@o1.ingest.sentry.io/1' } as Ambiente
const semDsn = env as Ambiente

type Modo =
  | 'normal'
  | 'lança antes'
  | 'lança depois'
  | 'consome a resposta e lança'
  | 'troca o erro'
  | 'chama duas vezes'
  | 'não chama'

/** Dublê do módulo `./sentry-sdk`: um `withSentry` que se comporta mal do jeito pedido. */
function sdkFalso(
  modo: Modo,
  avisos: { withScope: (preencher: (escopo: unknown) => void) => void } = { withScope: () => {} },
): SdkDoSentry {
  const embrulhar =
    <A extends unknown[], R>(original: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      if (modo === 'lança antes') throw new Error('sdk quebrou antes')
      if (modo === 'não chama') return undefined as R
      let resultado: R
      try {
        if (modo === 'chama duas vezes') await original(...args)
        resultado = await original(...args)
      } catch (erro) {
        if (modo === 'troca o erro') throw new Error('sdk quebrou ao capturar')
        throw erro
      }
      if (modo === 'consome a resposta e lança' && resultado instanceof Response)
        await resultado.text()
      if (modo === 'lança depois' || modo === 'consome a resposta e lança')
        throw new Error('sdk quebrou depois')
      return resultado
    }
  return {
    withSentry: (_opcoes: unknown, manipulador: ManipuladorDoMotor) => ({
      fetch: embrulhar(manipulador.fetch),
      scheduled: embrulhar(manipulador.scheduled),
      queue: embrulhar(manipulador.queue),
    }),
    withScope: avisos.withScope,
    captureException: () => '',
  } as unknown as SdkDoSentry
}

/** Motor de mentira que conta as chamadas e pode falhar. */
function motorDeMentira(falha?: Error) {
  const chamadas = { fetch: 0, scheduled: 0, queue: 0 }
  const cru: ManipuladorDoMotor = {
    async fetch() {
      chamadas.fetch += 1
      if (falha) throw falha
      return Response.json({ ok: true, de: 'motor' }, { status: 202, headers: { 'x-motor': '1' } })
    },
    async scheduled() {
      chamadas.scheduled += 1
      if (falha) throw falha
    },
    async queue(lote) {
      chamadas.queue += 1
      if (falha) throw falha
      for (const mensagem of lote.messages) mensagem.ack()
    },
  }
  return { cru, chamadas }
}

const pedido = () => new Request('https://motor.teste/avisos/whatsmiau/s3gr3d0', { method: 'POST' })
const gatilho = () => createScheduledController({ scheduledTime: 2 * 60_000, cron: '* * * * *' })
const lote = (tentativas = 1) =>
  createMessageBatch<EventoDoMotor>('pj-closer-avisos', [
    {
      id: 'm1',
      timestamp: new Date(),
      attempts: tentativas,
      body: { tipo: 'passagem.devolvida', contaId: idConta('conta-1'), conversaId: 'c1' },
    },
  ])

/** Passa pelas três entradas e devolve a resposta do `fetch`. */
async function atender(motor: ManipuladorDoMotor): Promise<Response> {
  const execucao = createExecutionContext()
  const resposta = await motor.fetch(pedido(), comDsn, execucao)
  await motor.scheduled(gatilho(), comDsn, execucao)
  await motor.queue(lote(), comDsn, execucao)
  await waitOnExecutionContext(execucao)
  return resposta
}

async function esperarRespostaDoMotor(resposta: Response): Promise<void> {
  expect(resposta.status).toBe(202)
  expect(resposta.headers.get('x-motor')).toBe('1')
  expect(await resposta.json()).toEqual({ ok: true, de: 'motor' })
}

afterEach(() => {
  vi.restoreAllMocks()
  esquecerSdk()
  esquecerAvisosDeRotina()
  delete MODULOS.passagem.evento
})

// O projeto `workers` reaproveita o processo entre arquivos (`isolate: false`): o tratador real
// apagado acima volta no fim do arquivo, para não sumir dos arquivos seguintes.
const eventoDaPassagem = MODULOS.passagem.evento
afterAll(() => {
  if (eventoDaPassagem) MODULOS.passagem.evento = eventoDaPassagem
})

describe('carga do SDK que falha', () => {
  it('import que rejeita: o motor atende pelo original e não tenta carregar de novo', async () => {
    const registro = vi.spyOn(console, 'error').mockImplementation(() => {})
    const carregar = vi.fn(async (): Promise<SdkDoSentry> => {
      throw new Error('módulo indisponível')
    })
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, carregar)

    await esperarRespostaDoMotor(await atender(motor))
    await esperarRespostaDoMotor(await atender(motor))

    expect(chamadas).toEqual({ fetch: 2, scheduled: 2, queue: 2 })
    expect(carregar).toHaveBeenCalledOnce()
    expect(registro).toHaveBeenCalledOnce()
    expect(registro.mock.calls[0][0]).toContain('sentry não carregou')
  })

  it('carga que lança na hora (sem promessa) também não derruba', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const carregar = vi.fn((): Promise<SdkDoSentry> => {
      throw new Error('lançou antes de devolver a promessa')
    })
    const { cru, chamadas } = motorDeMentira()

    await esperarRespostaDoMotor(await atender(comSentry(cru, {}, carregar)))
    expect(chamadas).toEqual({ fetch: 1, scheduled: 1, queue: 1 })
    expect(carregar).toHaveBeenCalledOnce()
  })

  it('montagem que lança (`withSentry`): mesmo tratamento, uma tentativa só', async () => {
    const registro = vi.spyOn(console, 'error').mockImplementation(() => {})
    const quebrado = {
      ...sdkFalso('normal'),
      withSentry: () => {
        throw new Error('withSentry quebrou')
      },
    } as unknown as SdkDoSentry
    const carregar = vi.fn(async () => quebrado)
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, carregar)

    await esperarRespostaDoMotor(await atender(motor))
    await esperarRespostaDoMotor(await atender(motor))

    expect(chamadas).toEqual({ fetch: 2, scheduled: 2, queue: 2 })
    expect(carregar).toHaveBeenCalledOnce()
    expect(registro).toHaveBeenCalledOnce()
  })

  it('o erro do próprio motor continua subindo quando o SDK não carregou', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cru } = motorDeMentira(new Error('motor falhou'))
    const motor = comSentry(cru, {}, async () => {
      throw new Error('módulo indisponível')
    })
    await expect(motor.fetch(pedido(), comDsn, createExecutionContext())).rejects.toThrow(
      'motor falhou',
    )
  })
})

describe('SDK que lança em volta do motor', () => {
  it('antes de chamar o motor: o original roda uma vez e a resposta é a dele', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, async () => sdkFalso('lança antes'))

    await esperarRespostaDoMotor(await atender(motor))
    expect(chamadas).toEqual({ fetch: 1, scheduled: 1, queue: 1 })
  })

  it('depois de o motor terminar: vale a resposta do motor, que não roda de novo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, async () => sdkFalso('lança depois'))

    await esperarRespostaDoMotor(await atender(motor))
    expect(chamadas).toEqual({ fetch: 1, scheduled: 1, queue: 1 })
  })

  it('depois de consumir o corpo da resposta: a resposta do motor ainda sai inteira', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, async () => sdkFalso('consome a resposta e lança'))

    await esperarRespostaDoMotor(await atender(motor))
    expect(chamadas.fetch).toBe(1)
  })

  it('o erro do motor sobe como é, mesmo se o SDK lançar outro por cima', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const falha = new Error('motor falhou')
    for (const modo of ['normal', 'troca o erro'] as const) {
      const { cru, chamadas } = motorDeMentira(falha)
      const motor = comSentry(cru, {}, async () => sdkFalso(modo))
      const execucao = createExecutionContext()

      await expect(motor.fetch(pedido(), comDsn, execucao)).rejects.toBe(falha)
      await expect(motor.scheduled(gatilho(), comDsn, execucao)).rejects.toBe(falha)
      await expect(motor.queue(lote(), comDsn, execucao)).rejects.toBe(falha)
      expect(chamadas, modo).toEqual({ fetch: 1, scheduled: 1, queue: 1 })
    }
  })

  it('o motor nunca roda duas vezes na mesma invocação, nem se o SDK chamar duas', async () => {
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, async () => sdkFalso('chama duas vezes'))

    await esperarRespostaDoMotor(await atender(motor))
    expect(chamadas).toEqual({ fetch: 1, scheduled: 1, queue: 1 })
  })

  it('se o SDK não chamar o motor, o original atende', async () => {
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, async () => sdkFalso('não chama'))

    await esperarRespostaDoMotor(await atender(motor))
    expect(chamadas).toEqual({ fetch: 1, scheduled: 1, queue: 1 })
  })

  it('SDK comportado: a resposta do motor passa e cada entrada roda uma vez', async () => {
    const registro = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, async () => sdkFalso('normal'))

    await esperarRespostaDoMotor(await atender(motor))
    expect(chamadas).toEqual({ fetch: 1, scheduled: 1, queue: 1 })
    expect(registro).not.toHaveBeenCalled()
  })

  it('sem SENTRY_DSN o SDK nem é carregado', async () => {
    const carregar = vi.fn(async () => sdkFalso('lança antes'))
    const { cru, chamadas } = motorDeMentira()
    const motor = comSentry(cru, {}, carregar)
    const execucao = createExecutionContext()

    await esperarRespostaDoMotor(await motor.fetch(pedido(), semDsn, execucao))
    await motor.scheduled(gatilho(), semDsn, execucao)
    await motor.queue(lote(), semDsn, execucao)

    expect(carregar).not.toHaveBeenCalled()
    expect(chamadas).toEqual({ fetch: 1, scheduled: 1, queue: 1 })
  })
})

describe('aviso que lança (`relatar*`)', () => {
  /**
   * Deixa carregado um SDK cujo `withScope` sempre lança, como ficaria num isolado de produção. Antes
   * de lançar, anota as etiquetas do aviso: o SDK é do módulo, e qualquer `relatar*` que rode no
   * processo enquanto o teste dura cai neste dublê; as etiquetas dizem de onde veio cada chamada.
   */
  async function carregarSdkQueLancaAoAvisar() {
    const avisos: Record<string, unknown>[] = []
    const withScope = vi.fn((preencher: (escopo: unknown) => void) => {
      const etiquetas: Record<string, unknown> = {}
      avisos.push(etiquetas)
      preencher({
        setTags: (novas: Record<string, unknown>) => Object.assign(etiquetas, novas),
        setTag: (chave: string, valor: unknown) => (etiquetas[chave] = valor),
        setFingerprint: (impressao: string[]) => impressoes.push(impressao),
      })
      throw new Error('captura quebrou')
    })
    const impressoes: string[][] = []
    const motor = comSentry(motorDeMentira().cru, {}, async () => sdkFalso('normal', { withScope }))
    await motor.scheduled(gatilho(), comDsn, createExecutionContext())
    return Object.assign(withScope, { avisos, impressoes })
  }

  it('rotina que falha: cada módulo e cada causa num grupo próprio do Sentry (#257)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const withScope = await carregarSdkQueLancaAoAvisar()
    const recusa = (id: string) =>
      new Error(
        `E-mails com problema: campanha_de_email ${id}: MillionSend recusou o e-mail (422): ` +
          'all_recipients_suppressed: All recipients are suppressed',
      )

    relatarRotinaQueFalhou(recusa('6b62c9c8-3d24-403c-9ad6-db187cc82314'), 'email', 60_000)
    relatarRotinaQueFalhou(new Error('ABACATEPAY_API_KEY ausente'), 'cobranca', 60_000)
    // O mesmo erro com outro id, no mesmo minuto: mesma falha, segue o freio de uma hora.
    relatarRotinaQueFalhou(recusa('0f0e0d0c-0b0a-4908-8706-050403020100'), 'email', 60_000)
    // Outra causa no mesmo módulo: grupo próprio.
    relatarRotinaQueFalhou(new Error('E-mails com problema: fila: D1 fora do ar'), 'email', 60_000)

    expect(withScope.impressoes).toEqual([
      [
        'rotina',
        'email',
        'E-mails com problema: campanha_de_email <id>: MillionSend recusou o e-mail (<n>): ' +
          'all_recipients_suppressed: All recipients are suppressed',
      ],
      ['rotina', 'cobranca', 'ABACATEPAY_API_KEY ausente'],
      ['rotina', 'email', 'E-mails com problema: fila: D<n> fora do ar'],
    ])
  })

  it('a impressão digital da rotina não leva dado pessoal', () => {
    expect(
      assinaturaDaFalha('falhou para ana@empresa.com no 5511987654321 ((11) 95555-4444)'),
    ).toBe('falhou para [email] no [telefone] ([telefone])')
    expect(assinaturaDaFalha('x'.repeat(400))).toHaveLength(160)
  })

  it('as funções de aviso nunca lançam', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const withScope = await carregarSdkQueLancaAoAvisar()

    expect(() => relatarRotinaQueFalhou(new Error('x'), 'campanha', 60_000)).not.toThrow()
    expect(() =>
      relatarEventoQueFalhou(new Error('x'), {
        modulo: 'passagem',
        tipo: 'passagem.devolvida',
        tentativa: TENTATIVA_QUE_AVISA,
      }),
    ).not.toThrow()
    expect(withScope).toHaveBeenCalledTimes(2)
  })

  it('rotina que falha: a execução é gravada e as rotinas seguintes do minuto rodam', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const withScope = await carregarSdkQueLancaAoAvisar()
    // Todas as rotinas do minuto 2 (campanha, saúde, e-mail e alertas) são dublês: as de verdade
    // dependem do que houver no banco e no ambiente, e uma falha delas também viraria aviso.
    const seguintes = rotinasDoMinuto(gatilho().scheduledTime)
      .filter(({ modulo }) => modulo !== 'campanha' && MODULOS[modulo].rotina)
      .map(({ modulo }) => vi.spyOn(MODULOS[modulo], 'rotina').mockResolvedValue())
    expect(seguintes.length).toBeGreaterThan(0)
    vi.spyOn(MODULOS.campanha, 'rotina').mockRejectedValue(new Error('campanha quebrou'))

    // minuto 2: campanha (falha) e depois as outras
    await motorDeVerdade.scheduled(gatilho(), semDsn, createExecutionContext())

    expect(withScope.avisos).toEqual([{ origem: 'rotina', modulo: 'campanha' }])
    for (const rotina of seguintes) expect(rotina).toHaveBeenCalledOnce()
    const porModulo = Object.fromEntries(
      (await global(env.DB).selecionar(rotinas)).map((linha) => [linha.modulo, linha]),
    )
    expect(porModulo.campanha.ultimoErro).toBe('campanha quebrou')
    expect(porModulo.saude.ultimoErro).toBeNull()
    expect(porModulo.email.ultimoErro).toBeNull()
    expect(porModulo.alertas.ultimoErro).toBeNull()
  })

  it('evento da fila que falha: a mensagem é repetida do mesmo jeito', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const withScope = await carregarSdkQueLancaAoAvisar()
    MODULOS.passagem.evento = vi.fn(async () => {
      throw new Error('provedor fora do ar')
    })
    const mensagens = lote(TENTATIVA_QUE_AVISA)
    const repetir = vi.spyOn(mensagens.messages[0], 'retry')

    await motorDeVerdade.queue(mensagens, semDsn, createExecutionContext())

    expect(withScope.avisos).toEqual([
      {
        origem: 'fila',
        modulo: 'passagem',
        tipo_do_evento: 'passagem.devolvida',
        tentativa: TENTATIVA_QUE_AVISA,
        conta: 'conta-1',
      },
    ])
    expect(repetir).toHaveBeenCalledOnce()
  })
})
