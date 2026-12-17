import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// Este arquivo NÃO importa `./sentry-sdk` nem `@sentry/cloudflare` de forma estática: o SDK só entra
// quando o motor recebe a primeira chamada com SENTRY_DSN, como em produção (primeiro teste
// abaixo). É também o ÚNICO arquivo do projeto `sentry`: um segundo arquivo receberia do runner,
// numa mensagem só, todos os módulos que este carregou, e cairia ("Message is too large").
import type { EventoDoMotor } from '../../shared/contratos/eventos'
import { idConta } from '../../shared/contratos/conta'
import type { ExecutionContext } from '@cloudflare/workers-types'
import { global } from '../../shared/db/dono'
import { rotinas } from '../../shared/db/esquema'
import type { Ambiente } from './ambiente'
import motorDeVerdade from './index'
import { MODULOS } from './registro'
import {
  comSentry,
  esquecerAvisosDeRotina,
  relatarEventoQueFalhou,
  relatarRotinaQueFalhou,
  TENTATIVA_QUE_AVISA,
  type ManipuladorDoMotor,
} from './sentry'

const configuracao = Object.values(
  import.meta.glob<string>('../wrangler.jsonc', { query: '?raw', import: 'default', eager: true }),
)[0]

const DSN_FALSO = 'https://chave@o1.ingest.sentry.io/1'
const comDsn = { ...env, SENTRY_DSN: DSN_FALSO } as Ambiente
const semDsn = env as Ambiente

/** Tudo o que o SDK tentou enviar, já como texto. Nada sai para a rede. */
let enviados: string[] = []
const transporte = () => ({
  send: async (envelope: unknown) => {
    enviados.push(JSON.stringify(envelope))
    return {}
  },
  flush: async () => true,
})

/** Manipulador de mentira com o mesmo formato do motor e os mesmos pontos de aviso. */
const recebidos: { ambiente: Ambiente }[] = []
const cru: ManipuladorDoMotor = {
  async fetch(requisicao, ambiente) {
    recebidos.push({ ambiente })
    await fetch('https://api.terceiro.teste/v1/enviar?chave=segredo-da-api')
    if (new URL(requisicao.url).pathname.startsWith('/avisos/'))
      throw new Error('aviso de 5511987654321 (ana@empresa.com) não pôde ser tratado')
    return new Response('ok')
  },
  async scheduled(gatilho) {
    try {
      throw new Error('rotina quebrou para 5511987654321')
    } catch (falha) {
      relatarRotinaQueFalhou(falha, 'campanha', gatilho.scheduledTime)
    }
  },
  async queue(lote) {
    for (const mensagem of lote.messages) {
      const evento = mensagem.body
      relatarEventoQueFalhou(new Error('provedor fora do ar'), {
        modulo: 'passagem',
        tipo: evento.tipo,
        tentativa: mensagem.attempts,
        contaId: 'contaId' in evento ? evento.contaId : undefined,
      })
      mensagem.retry()
    }
  },
}
const motor = comSentry(cru, { transport: transporte })

const lote = (tentativas: number) =>
  createMessageBatch<EventoDoMotor>('pj-closer-avisos', [
    {
      id: 'm1',
      timestamp: new Date(),
      attempts: tentativas,
      body: { tipo: 'passagem.devolvida', contaId: idConta('conta-1'), conversaId: 'c1' },
    },
  ])

async function rodar(acao: (execucao: ExecutionContext) => Promise<unknown>): Promise<void> {
  const execucao = createExecutionContext()
  await acao(execucao).catch(() => {})
  await waitOnExecutionContext(execucao)
}

/** Só os envelopes com um erro (o SDK também manda contagens internas, sem dado nenhum). */
const erros = () => enviados.filter((envelope) => envelope.includes('"exception"'))

let chamadas: Request[] = []
beforeEach(() => {
  enviados = []
  recebidos.length = 0
  chamadas = []
  esquecerAvisosDeRotina()
  // O SDK guarda um cliente por isolado (com o transporte e o último evento enviado): cada teste
  // começa sem ele, para o transporte de um não valer no outro.
  delete (globalThis as Record<string, unknown>).__SENTRY_CLOUDFLARE_CLIENT__
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, opcoes) => {
    chamadas.push(new Request(entrada as RequestInfo, opcoes))
    return new Response('{}')
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  delete MODULOS.passagem.evento
})

describe('carga sob demanda do SDK', () => {
  // O SDK chega pré-empacotado num módulo só (`deps.optimizer` do projeto `sentry` no
  // vitest.config.mts): a primeira carga cabe no tempo limite padrão.
  it('a primeira chamada com DSN carrega o SDK, atende e envia o erro mascarado', async () => {
    vi.spyOn(MODULOS.campanha, 'rotina').mockRejectedValue(
      new Error('campanha parou no lead (11) 95555-4444'),
    )
    const saude = vi.spyOn(MODULOS.saude, 'rotina').mockResolvedValue()

    // sem DSN: atende sem carregar nada
    const antes = await motorDeVerdade.fetch(
      new Request('https://motor.teste/saude'),
      semDsn,
      createExecutionContext(),
    )
    expect(antes.status).toBe(200)

    // primeira chamada com DSN (minuto 2: campanha, que falha, e saúde)
    await rodar((execucao) =>
      motorDeVerdade.scheduled(
        createScheduledController({ scheduledTime: 2 * 60_000, cron: '* * * * *' }),
        comDsn,
        execucao,
      ),
    )

    expect(saude).toHaveBeenCalledOnce()
    const porModulo = Object.fromEntries(
      (await global(env.DB).selecionar(rotinas)).map((linha) => [linha.modulo, linha]),
    )
    expect(porModulo.campanha.ultimoErro).toBe('campanha parou no lead (11) 95555-4444')

    const corpos = await Promise.all(
      chamadas
        .filter((pedido) => new URL(pedido.url).host === 'o1.ingest.sentry.io')
        .map((pedido) => pedido.clone().text()),
    )
    const comErro = corpos.filter((corpo) => corpo.includes('"exception"'))
    expect(comErro).toHaveLength(1)
    expect(comErro[0]).toContain('campanha parou no lead [telefone]')
    expect(comErro[0]).toContain('"origem":"rotina"')
    // Grupo próprio por módulo e causa (#257), sem o telefone.
    expect(comErro[0]).toContain(
      '"fingerprint":["rotina","campanha","campanha parou no lead [telefone]"]',
    )
    expect(comErro[0]).not.toContain('95555')

    // e as rotas seguem respondendo com o SDK já carregado
    const depois = createExecutionContext()
    const resposta = await motorDeVerdade.fetch(
      new Request('https://motor.teste/saude'),
      comDsn,
      depois,
    )
    await waitOnExecutionContext(depois)
    expect(resposta.status).toBe(200)
  })
})

describe('sem SENTRY_DSN', () => {
  it('chama o manipulador original direto e não envia nada', async () => {
    await rodar((execucao) =>
      motor.fetch(new Request('https://motor.teste/avisos/whatsmiau/s3gr3d0'), semDsn, execucao),
    )
    await rodar((execucao) =>
      motor.scheduled(createScheduledController({ scheduledTime: 60_000 }), semDsn, execucao),
    )
    await rodar((execucao) => motor.queue(lote(TENTATIVA_QUE_AVISA), semDsn, execucao))

    expect(enviados).toEqual([])
    // o ambiente chega intacto, sem o embrulho que o SDK põe nos recursos (D1, fila)
    expect(recebidos[0].ambiente).toBe(semDsn)
    expect(chamadas).toHaveLength(1)
    expect(chamadas[0].headers.has('sentry-trace')).toBe(false)
    expect(chamadas[0].headers.has('baggage')).toBe(false)
  })
})

describe('com SENTRY_DSN', () => {
  it('exceção não tratada do fetch é enviada sem telefone, e-mail, segredo nem consulta', async () => {
    const pedido = new Request('https://motor.teste/avisos/whatsmiau/s3gr3d0?x=1', {
      method: 'POST',
      headers: { authorization: 'Bearer token-do-provedor', cookie: 'sessao=abc' },
      body: '{"telefone":"5511912345678"}',
    })
    await rodar((execucao) => motor.fetch(pedido, comDsn, execucao))

    expect(erros()).toHaveLength(1)
    const tudo = enviados.join('\n')
    expect(tudo).toContain('aviso de [telefone] ([email]) não pôde ser tratado')
    expect(tudo).toContain('/avisos/whatsmiau/[segredo]')
    for (const proibido of [
      '5511987654321',
      '5511912345678',
      'ana@empresa.com',
      's3gr3d0',
      'x=1',
      'token-do-provedor',
      'sessao=abc',
      'segredo-da-api',
      'api.terceiro.teste',
    ])
      expect(tudo).not.toContain(proibido)
    expect(tudo).toContain('"environment":"production"')
    // só o erro: nenhuma transação nem span sai
    expect(tudo).not.toContain('"type":"transaction"')
    expect(tudo).not.toContain('"type":"span"')
  })

  it('a exceção continua subindo e a chamada a terceiros sai sem cabeçalho de rastreio', async () => {
    const execucao = createExecutionContext()
    await expect(
      motor.fetch(new Request('https://motor.teste/avisos/whatsmiau/s3gr3d0'), comDsn, execucao),
    ).rejects.toThrow('não pôde ser tratado')
    await waitOnExecutionContext(execucao)

    expect(chamadas).toHaveLength(1)
    expect(chamadas[0].headers.has('sentry-trace')).toBe(false)
    expect(chamadas[0].headers.has('baggage')).toBe(false)
  })

  it('rotina que falha avisa uma vez por hora, com o módulo na etiqueta', async () => {
    const minuto = (n: number) => createScheduledController({ scheduledTime: n * 60_000 })
    await rodar((execucao) => motor.scheduled(minuto(1), comDsn, execucao))
    await rodar((execucao) => motor.scheduled(minuto(2), comDsn, execucao))
    await rodar((execucao) => motor.scheduled(minuto(59), comDsn, execucao))
    expect(erros()).toHaveLength(1)
    expect(erros()[0]).toContain('"origem":"rotina"')
    expect(erros()[0]).toContain('"modulo":"campanha"')
    expect(erros()[0]).toContain('rotina quebrou para [telefone]')

    // O SDK descarta o evento idêntico ao último enviado: outro erro no meio libera o seguinte.
    await rodar((execucao) =>
      motor.fetch(new Request('https://motor.teste/avisos/whatsmiau/s3gr3d0'), comDsn, execucao),
    )
    await rodar((execucao) => motor.scheduled(minuto(62), comDsn, execucao))
    expect(erros()).toHaveLength(3)
    expect(erros()[2]).toContain('"origem":"rotina"')
  })

  it('evento da fila só avisa na tentativa combinada, com etiquetas e sem o corpo', async () => {
    for (const tentativa of [1, 2, TENTATIVA_QUE_AVISA - 1, TENTATIVA_QUE_AVISA + 1])
      await rodar((execucao) => motor.queue(lote(tentativa), comDsn, execucao))
    expect(erros()).toEqual([])

    await rodar((execucao) => motor.queue(lote(TENTATIVA_QUE_AVISA), comDsn, execucao))
    expect(erros()).toHaveLength(1)
    const envelope = erros()[0]
    expect(envelope).toContain('"origem":"fila"')
    expect(envelope).toContain('"modulo":"passagem"')
    expect(envelope).toContain('"tipo_do_evento":"passagem.devolvida"')
    expect(envelope).toContain(`"tentativa":${TENTATIVA_QUE_AVISA}`)
    expect(envelope).toContain('"conta":"conta-1"')
    expect(envelope).not.toContain('conversaId')
  })
})

describe('motor de verdade com SENTRY_DSN', () => {
  /** O que o transporte real do SDK mandou para o Sentry (a rede está trocada por um dublê). */
  const mandadoAoSentry = () =>
    Promise.all(
      chamadas
        .filter((pedido) => new URL(pedido.url).host === 'o1.ingest.sentry.io')
        .map((pedido) => pedido.clone().text()),
    )
  const comErro = (corpos: string[]) => corpos.filter((corpo) => corpo.includes('"exception"'))

  it('rotina que falha é registrada no banco como antes e vira um aviso mascarado', async () => {
    vi.spyOn(MODULOS.campanha, 'rotina').mockRejectedValue(
      new Error('campanha parou no lead 5511955554444'),
    )
    // Rastreio desligado: dentro do motor (inclusive em volta das consultas ao D1) não há span
    // gravando, só o marcador vazio que o SDK usa para propagar o contexto.
    const { getActiveSpan } = await import('@sentry/cloudflare')
    const gravando: (boolean | undefined)[] = []
    const saude = vi.spyOn(MODULOS.saude, 'rotina').mockImplementation(async ({ ambiente }) => {
      gravando.push(getActiveSpan()?.isRecording())
      await global(ambiente.DB).selecionar(rotinas)
      gravando.push(getActiveSpan()?.isRecording())
    })

    await rodar((execucao) =>
      motorDeVerdade.scheduled(
        createScheduledController({ scheduledTime: 2 * 60_000, cron: '* * * * *' }),
        comDsn,
        execucao,
      ),
    )

    // o banco, acessado pelo embrulho que o SDK põe no D1, continua gravando
    expect(saude).toHaveBeenCalledOnce()
    const porModulo = Object.fromEntries(
      (await global(env.DB).selecionar(rotinas)).map((linha) => [linha.modulo, linha]),
    )
    expect(porModulo.campanha.ultimoErro).toBe('campanha parou no lead 5511955554444')
    expect(porModulo.saude.ultimoErro).toBeNull()

    const erros = comErro(await mandadoAoSentry())
    expect(erros).toHaveLength(1)
    expect(erros[0]).toContain('campanha parou no lead [telefone]')
    expect(erros[0]).toContain('"origem":"rotina"')
    expect(erros[0]).toContain('"modulo":"campanha"')
    expect(erros[0]).not.toContain('5511955554444')

    expect(gravando.filter(Boolean)).toEqual([])
    const enviado = (await mandadoAoSentry()).join('\n')
    expect(enviado).not.toContain('"type":"transaction"')
    expect(enviado).not.toContain('"type":"span"')
    expect(enviado).not.toContain('"spans"')
  })

  it('evento da fila na tentativa combinada vira um aviso e continua sendo repetido', async () => {
    MODULOS.passagem.evento = vi.fn(async () => {
      throw new Error('provedor recusou ana@empresa.com')
    })
    const mensagens = lote(TENTATIVA_QUE_AVISA)
    const repetir = vi.spyOn(mensagens.messages[0], 'retry')

    await rodar((execucao) => motorDeVerdade.queue(mensagens, comDsn, execucao))

    expect(repetir).toHaveBeenCalledOnce()
    const erros = comErro(await mandadoAoSentry())
    expect(erros).toHaveLength(1)
    expect(erros[0]).toContain('provedor recusou [email]')
    expect(erros[0]).toContain('"tipo_do_evento":"passagem.devolvida"')
    expect(erros[0]).toContain('"conta":"conta-1"')
    expect(erros[0]).not.toContain('ana@empresa.com')
  })

  it('as rotas respondem igual com e sem o Sentry', async () => {
    const pedir = (ambiente: Ambiente, caminho: string) =>
      motorDeVerdade.fetch(
        new Request(`https://motor.teste${caminho}`),
        ambiente,
        createExecutionContext(),
      )
    for (const caminho of ['/saude', '/qualquer', '/avisos/whatsmiau/segredo-errado'])
      expect((await pedir(comDsn, caminho)).status).toBe((await pedir(semDsn, caminho)).status)
    expect(comErro(await mandadoAoSentry())).toEqual([])
  })
})

describe('TENTATIVA_QUE_AVISA', () => {
  it('é o max_retries do consumidor da fila em motor/wrangler.jsonc', () => {
    const maximo = configuracao.match(/"max_retries":\s*(\d+)/)?.[1]
    expect(Number(maximo)).toBe(TENTATIVA_QUE_AVISA)
  })

  it('a versão publicada está ligada para o release', () => {
    expect(configuracao).toContain('"binding": "CF_VERSION_METADATA"')
  })
})
