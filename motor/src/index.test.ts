import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  getQueueResult,
} from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MODULOS_DO_MOTOR, type EventoDoMotor } from '../../shared/contratos/eventos'
import { idConta } from '../../shared/contratos/conta'
import { gestorPrincipalDa } from '../../shared/contratos/usuarios-da-conta'
import { global } from '../../shared/db/dono'
import { rotinas } from '../../shared/db/esquema'
import motor from './index'
import { EVENTOS, MODULOS, ROTINAS, rotinasDoMinuto } from './registro'

const MINUTO = 60_000
const pedir = (caminho: string, metodo = 'POST') =>
  motor.fetch(
    new Request(`https://motor.teste${caminho}`, {
      method: metodo,
      body: metodo === 'POST' ? '{}' : undefined,
    }),
    env,
    createExecutionContext(),
  )

afterEach(() => {
  vi.restoreAllMocks()
  for (const modulo of Object.values(MODULOS)) {
    delete modulo.evento
    delete modulo.aviso
  }
})

// O projeto `workers` reaproveita o processo entre arquivos (`isolate: false`): os tratadores reais
// apagados acima voltam no fim do arquivo, para não sumirem dos arquivos seguintes.
const tratadoresReais = Object.values(MODULOS).map((modulo) => ({
  modulo,
  evento: modulo.evento,
  aviso: modulo.aviso,
}))
afterAll(() => {
  for (const { modulo, evento, aviso } of tratadoresReais) {
    if (evento) modulo.evento = evento
    if (aviso) modulo.aviso = aviso
  }
})

describe('registro', () => {
  it('todo módulo está registrado com o próprio nome e tem rotina', () => {
    expect(Object.keys(MODULOS).sort()).toEqual([...MODULOS_DO_MOTOR].sort())
    for (const [nome, modulo] of Object.entries(MODULOS)) expect(modulo.nome).toBe(nome)
    expect(ROTINAS.map((rotina) => rotina.modulo).sort()).toEqual([...MODULOS_DO_MOTOR].sort())
    for (const nomes of Object.values(EVENTOS)) {
      expect(nomes.length).toBeGreaterThan(0)
      expect(new Set(nomes).size).toBe(nomes.length)
      for (const nome of nomes) expect(MODULOS[nome]).toBeDefined()
    }
  })

  it('os módulos da fase A estão reservados, vazios, com rotina e eventos', () => {
    for (const nome of ['conversa', 'agenda', 'desfechos', 'webhooks', 'garantia'] as const) {
      expect(MODULOS[nome].rotina).toBeTypeOf('function')
      expect(MODULOS[nome].aviso).toBeUndefined()
      expect(Object.values(EVENTOS).some((nomes) => nomes.includes(nome))).toBe(true)
    }
    expect(EVENTOS['desfecho.criado']).toEqual(['desfechos', 'webhooks'])
    expect(EVENTOS['desfecho.resultado_marcado']).toEqual(['webhooks', 'garantia'])
  })

  it('a campanha, o suporte, os e-mails e os alertas rodam todo minuto; as outras, no seu intervalo', () => {
    // O e-mail e os alertas rodam por último, para mandar no mesmo minuto o que as outras rotinas
    // puseram na fila.
    const nomes = (minuto: number) =>
      rotinasDoMinuto(minuto * MINUTO)
        .map((rotina) => rotina.modulo)
        .filter(
          (nome) =>
            !['email', 'alertas', 'suporte', 'conversa', 'agenda', 'webhooks'].includes(nome),
        )
    for (const minuto of [0, 1, 2, 3, 7, 11, 63]) {
      // O suporte vem depois: depende da VPS do fundador e não atrasa e-mails e alertas.
      expect(
        rotinasDoMinuto(minuto * MINUTO)
          .slice(-3)
          .map((rotina) => rotina.modulo),
      ).toEqual(['email', 'alertas', 'suporte'])
    }
    expect(nomes(4)).toEqual(['campanha', 'recuperacao', 'triagem'])
    expect(nomes(9)).toEqual(['campanha', 'recuperacao', 'triagem'])
    expect(nomes(0)).toEqual(['campanha', 'avisos'])
    expect(nomes(1)).toEqual(['campanha', 'passagem'])
    expect(nomes(2)).toEqual(['campanha', 'saude'])
    expect(nomes(3)).toEqual(['campanha', 'cobranca', 'desfechos'])
    expect(nomes(8)).toEqual(['campanha', 'desfechos'])
    expect(nomes(5)).toEqual(['campanha', 'avisos'])
    expect(nomes(23)).toEqual(['campanha', 'desfechos', 'garantia'])
    // a conversa, a agenda e os webhooks da fase A rodam todo minuto, antes dos e-mails
    for (const minuto of [0, 1, 7, 23]) {
      expect(
        rotinasDoMinuto(minuto * MINUTO)
          .map((rotina) => rotina.modulo)
          .filter((nome) => ['conversa', 'agenda', 'webhooks', 'email'].includes(nome)),
      ).toEqual(['conversa', 'agenda', 'webhooks', 'email'])
    }
    expect(nomes(6)).toEqual(['campanha', 'passagem'])
    expect(nomes(7)).toEqual(['campanha', 'saude'])
    expect(nomes(67)).toEqual(['campanha', 'saude'])
    expect(nomes(12)).toEqual(['campanha', 'saude'])
    expect(nomes(11)).toEqual(['campanha', 'passagem', 'manutencao'])
    expect(nomes(63)).toEqual(['campanha', 'cobranca', 'desfechos'])
    // o minuto do dia recomeça à meia-noite (UTC)
    expect(nomes(1440 * 3 + 11)).toEqual(['campanha', 'passagem', 'manutencao'])
  })
})

describe('agendador', () => {
  it('roda as rotinas do minuto, registra a execução e isola a falha de um módulo', async () => {
    const campanha = vi.spyOn(MODULOS.campanha, 'rotina').mockRejectedValue(new Error('quebrou'))
    const saude = vi.spyOn(MODULOS.saude, 'rotina').mockResolvedValue()
    const passagem = vi.spyOn(MODULOS.passagem, 'rotina').mockResolvedValue()

    // o gatilho real dispara perto do segundo 56: o minuto agendado é o que vale
    const gatilho = createScheduledController({ scheduledTime: 2 * MINUTO, cron: '* * * * *' })
    await motor.scheduled(gatilho, env, createExecutionContext())

    expect(campanha).toHaveBeenCalledOnce()
    expect(saude).toHaveBeenCalledOnce()
    expect(passagem).not.toHaveBeenCalled()

    const registradas = await global(env.DB).selecionar(rotinas)
    const porModulo = Object.fromEntries(registradas.map((linha) => [linha.modulo, linha]))
    expect(porModulo.campanha.ultimoErro).toBe('quebrou')
    expect(porModulo.saude.ultimoErro).toBeNull()
    expect(porModulo.passagem).toBeUndefined()

    // execução seguinte sem erro: atualiza o horário e mantém o último erro para consulta
    campanha.mockResolvedValue()
    await motor.scheduled(
      createScheduledController({ scheduledTime: 4 * MINUTO }),
      env,
      createExecutionContext(),
    )
    const [depois] = (await global(env.DB).selecionar(rotinas)).filter(
      (linha) => linha.modulo === 'campanha',
    )
    expect(depois.ultimoErro).toBe('quebrou')
    expect(depois.ultimaExecucaoEm).toBeGreaterThanOrEqual(porModulo.campanha.ultimaExecucaoEm)
  })
})

describe('rotas', () => {
  it('cada provedor só aceita o próprio segredo', async () => {
    const chamar = (provedor: string, segredo: string) =>
      motor.fetch(
        new Request(`https://motor.teste/avisos/${provedor}/${segredo}`, { method: 'POST' }),
        env,
        createExecutionContext(),
      )
    expect((await chamar('whatsmiau', env.WHATSMIAU_WEBHOOK_SECRET)).status).toBe(202)
    expect((await chamar('whatsmiau', env.EMAIL_WEBHOOK_SECRET)).status).toBe(404)
    expect((await chamar('millionsend', env.WHATSMIAU_WEBHOOK_SECRET)).status).toBe(404)
  })

  it('responde ao sinal de vida e recusa o que não conhece', async () => {
    expect((await pedir('/saude', 'GET')).status).toBe(200)
    expect((await pedir('/qualquer', 'GET')).status).toBe(404)
    expect((await pedir('/avisos/whatsmiau/segredo-errado')).status).toBe(404)
    expect((await pedir('/avisos/whatsmiau/%E0%A4%A')).status).toBe(404)
    expect((await pedir('/avisos/desconhecido/segredo-de-teste')).status).toBe(404)
    expect((await pedir('/avisos/whatsmiau/segredo-de-teste', 'GET')).status).toBe(405)
  })

  it('o sinal de vida responde 503 com o motivo quando o agendador parou', async () => {
    await global(env.DB)
      .inserir(rotinas, {
        modulo: 'campanha',
        ultimaExecucaoEm: Date.now() - 30 * MINUTO,
        duracaoMs: 1,
      })
      .onConflictDoUpdate({
        target: rotinas.modulo,
        set: { ultimaExecucaoEm: Date.now() - 30 * MINUTO },
      })
    const resposta = await pedir('/saude', 'GET')
    expect(resposta.status).toBe(503)
    expect(((await resposta.json()) as { motivo: string }).motivo).toMatch(/agendador/)
  })

  it('aceita o aviso com o segredo certo e entrega ao módulo dono', async () => {
    expect((await pedir('/avisos/whatsmiau/segredo-de-teste')).status).toBe(202)

    MODULOS.avisos.aviso = vi.fn(async () => Response.json({ ok: true }))
    expect((await pedir('/avisos/whatsmiau/segredo-de-teste')).status).toBe(200)
    expect(MODULOS.avisos.aviso).toHaveBeenCalledWith(
      'whatsmiau',
      expect.any(Request),
      expect.objectContaining({ ambiente: env }),
    )
  })
})

describe('fila de avisos', () => {
  const mensagem = (id: string, body: EventoDoMotor) => ({
    id,
    timestamp: new Date(),
    attempts: 1,
    body,
  })

  it('entrega cada evento ao módulo dono, confirma o que deu certo e repete o que falhou', async () => {
    MODULOS.avisos.evento = vi.fn(async () => {})
    MODULOS.passagem.evento = vi.fn(async () => {
      throw new Error('fora do ar')
    })

    const contaId = idConta('conta-1')
    const lote = createMessageBatch<EventoDoMotor>('pj-closer-avisos', [
      mensagem('m1', { tipo: 'aviso.recebido', avisoId: 'a1' }),
      mensagem('m2', { tipo: 'passagem.devolvida', contaId, conversaId: 'c1' }),
      // módulo ainda vazio: confirma para não repetir à toa
      mensagem('m3', { tipo: 'cobranca.aviso', avisoId: 'a2' }),
    ])
    const contexto = createExecutionContext()
    await motor.queue(lote, env, contexto)
    const resultado = await getQueueResult(lote, contexto)

    expect(MODULOS.avisos.evento).toHaveBeenCalledWith(
      { tipo: 'aviso.recebido', avisoId: 'a1' },
      expect.anything(),
    )
    expect(resultado.explicitAcks.sort()).toEqual(['m1', 'm3'])
    // o ambiente de teste não informa o atraso pedido, só quais mensagens voltam para a fila
    expect(resultado.retryMessages.map((item) => item.msgId)).toEqual(['m2'])
  })

  const contaId = idConta('conta-1')
  const resultadoMarcado: EventoDoMotor = {
    tipo: 'desfecho.resultado_marcado',
    contaId,
    desfechoId: 'd1',
    marcadoPor: gestorPrincipalDa(contaId),
    marcadoEm: 1_000,
    resultado: 'reuniao_ruim',
    motivoDaReuniaoRuim: 'fora_do_perfil',
  }
  const entregar = async (...mensagens: ReturnType<typeof mensagem>[]) => {
    const lote = createMessageBatch<EventoDoMotor>('pj-closer-avisos', mensagens)
    const contexto = createExecutionContext()
    await motor.queue(lote, env, contexto)
    return getQueueResult(lote, contexto)
  }

  it('os eventos da fase A com módulo ainda vazio são confirmados, também na repetição', async () => {
    const eventos: EventoDoMotor[] = [
      { tipo: 'desfecho.criado', contaId, desfechoId: 'd1' },
      resultadoMarcado,
      { tipo: 'desfecho.lembrete_devido', contaId, desfechoId: 'd1', lembrete: '24h' },
      { tipo: 'desfecho.no_show', contaId, desfechoId: 'd1', tentativa: 1 },
      { tipo: 'aprovacao.pendente', contaId, aprovacaoId: 'a1' },
      { tipo: 'aprovacao.respondida', contaId, aprovacaoId: 'a1', decisao: 'aprovada' },
      {
        tipo: 'conversa.assumida',
        contaId,
        conversaId: 'c1',
        usuarioId: gestorPrincipalDa(contaId),
        origem: 'ficha',
      },
      {
        tipo: 'conversa.devolvida',
        contaId,
        conversaId: 'c1',
        usuarioId: gestorPrincipalDa(contaId),
      },
      { tipo: 'garantia.avaliar', contaId, garantiaId: 'g1', motivo: 'fim_do_mes' },
      { tipo: 'webhook.entregar', contaId, entregaId: 'e1' },
    ]
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    // a mesma lista duas vezes: a repetição também é só confirmada
    const lote = [...eventos, ...eventos].map((evento, i) => mensagem(`m${i}`, evento))
    const resultado = await entregar(...lote)
    expect(resultado.explicitAcks.sort()).toEqual(lote.map((item) => item.id).sort())
    expect(resultado.retryMessages).toEqual([])
    expect(erro).toHaveBeenCalledWith(
      'evento sem tratamento',
      expect.objectContaining({ tipo: 'desfecho.criado', modulos: ['desfechos', 'webhooks'] }),
    )
  })

  it('o fato com dois interessados vai aos dois; a falha de um devolve a mensagem e os dois repetem', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const tratados: string[] = []
    let webhookFora = true
    MODULOS.webhooks.evento = vi.fn(async () => {
      tratados.push('webhooks')
      if (webhookFora) throw new Error('fora do ar')
    })
    MODULOS.garantia.evento = vi.fn(async () => {
      tratados.push('garantia')
    })

    const primeira = await entregar(mensagem('r1', resultadoMarcado))
    // a garantia trata mesmo com a falha do webhook antes dela
    expect(tratados).toEqual(['webhooks', 'garantia'])
    expect(primeira.retryMessages.map((item) => item.msgId)).toEqual(['r1'])
    expect(primeira.explicitAcks).toEqual([])

    // nova entrega do mesmo evento: os dois tratam de novo
    webhookFora = false
    const segunda = await entregar(mensagem('r1', resultadoMarcado))
    expect(tratados).toEqual(['webhooks', 'garantia', 'webhooks', 'garantia'])
    expect(segunda.explicitAcks).toEqual(['r1'])
    expect(MODULOS.garantia.evento).toHaveBeenLastCalledWith(resultadoMarcado, expect.anything())
  })

  it('com só um dos interessados preenchido, entrega a ele e confirma', async () => {
    MODULOS.desfechos.evento = vi.fn(async () => {})
    const evento: EventoDoMotor = { tipo: 'desfecho.criado', contaId, desfechoId: 'd2' }
    const resultado = await entregar(mensagem('c1', evento), mensagem('c2', evento))
    expect(MODULOS.desfechos.evento).toHaveBeenCalledTimes(2)
    expect(resultado.explicitAcks.sort()).toEqual(['c1', 'c2'])
  })
})
