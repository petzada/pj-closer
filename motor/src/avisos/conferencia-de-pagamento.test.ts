// Conferência dos avisos de pagamento parados (`conferencia.ts`), com o D1 em memória e a fila
// simulada. Nenhum provedor é chamado: aqui só importa quem volta para a fila e quem vira aviso ao
// fundador. O banco é compartilhado entre os testes: cada teste usa um instante próprio, longe dos
// outros, e olha só para os avisos que ele mesmo gravou.
import type { ExecutionContext } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { EventoDoMotor, ProvedorDeAviso } from '../../../shared/contratos/eventos'
import { DIA_MS, HORA_MS } from '../../../shared/contratos/tempo'
import {
  chaveDoAvisoSemResolver,
  repositorioDeAvisos,
} from '../../../shared/db/repos/avisos/avisos'
import { avisosPendentes } from '../../../shared/db/repos/fundador/avisos'
import { bancoDeTeste } from '../../../shared/db/testes/isolamento'
import type { Ambiente } from '../ambiente'
import {
  AVISAR_FUNDADOR_APOS_MS,
  JANELA_DOS_PAGAMENTOS_MS,
  PAGAMENTO_FALHOU_PARADO_APOS_MS,
  PAGAMENTO_RECEBIDO_PARADO_APOS_MS,
  conferirAvisosDePagamento,
  republicarAvisosParados,
} from './conferencia'

const MINUTO = 60_000

let base = Date.UTC(2033, 0, 1)
/** Um instante por teste, a 200 dias do anterior: as janelas dos testes nunca se cruzam. */
function instante(): number {
  base += 200 * DIA_MS
  return base
}

function cenario() {
  const d1 = bancoDeTeste()
  const enviados: EventoDoMotor[] = []
  let falhar = false
  const fila = {
    async send(evento: EventoDoMotor) {
      if (falhar) throw new Error('fila indisponível')
      enviados.push(evento)
    },
  }
  const contexto = (agora: number) => ({
    ambiente: { DB: d1, FILA_AVISOS: fila } as unknown as Ambiente,
    execucao: {} as ExecutionContext,
    agora,
  })
  return {
    d1,
    avisos: repositorioDeAvisos(d1),
    contexto,
    /** Avisos publicados como `cobranca.aviso` desde a última chamada. */
    publicados() {
      const ids = enviados.flatMap((e) => (e.tipo === 'cobranca.aviso' ? [e.avisoId] : []))
      enviados.length = 0
      return ids
    },
    todos: enviados,
    falharFila(sim: boolean) {
      falhar = sim
    },
  }
}

async function gravar(
  c: ReturnType<typeof cenario>,
  provedor: ProvedorDeAviso,
  agora: number,
  tipo = 'PIX_AUTOMATIC_COBR_COMPLETED',
) {
  const { id } = await c.avisos.registrar(
    {
      provedor,
      idNoProvedor: `conferencia-${crypto.randomUUID()}`,
      instancia: null,
      tipo,
      corpo: { tipo: 'pagamento' },
    },
    agora,
  )
  return id
}

async function alertaDe(c: ReturnType<typeof cenario>, avisoId: string, agora: number) {
  const pendentes = await avisosPendentes(c.d1, agora, 10_000)
  return pendentes.filter((a) => a.chave === chaveDoAvisoSemResolver(avisoId))
}

describe('conferência dos avisos de pagamento', () => {
  it('aviso gravado que nunca foi publicado volta para a fila depois de 3 minutos', async () => {
    const c = cenario()
    const t = instante()
    const doPix = await gravar(c, 'woovi', t)
    const doCartao = await gravar(c, 'abacatepay', t, 'transparent.completed')
    const doWhatsApp = await gravar(c, 'whatsmiau', t, 'mensagem_recebida')

    await conferirAvisosDePagamento(c.contexto(t + PAGAMENTO_RECEBIDO_PARADO_APOS_MS - 1))
    expect(c.publicados()).toEqual([])

    const resumo = await conferirAvisosDePagamento(
      c.contexto(t + PAGAMENTO_RECEBIDO_PARADO_APOS_MS),
    )
    const publicados = c.publicados()
    expect(publicados).toContain(doPix)
    expect(publicados).toContain(doCartao)
    // O do WhatsApp tem a conferência dele, com outro evento.
    expect(publicados).not.toContain(doWhatsApp)
    expect(resumo.republicados).toBe(2)

    // Publicado agora: a próxima rodada não publica de novo.
    await conferirAvisosDePagamento(c.contexto(t + PAGAMENTO_RECEBIDO_PARADO_APOS_MS + MINUTO))
    expect(c.publicados()).toEqual([])
  })

  it('aviso resolvido (processado ou ignorado) nunca volta', async () => {
    const c = cenario()
    const t = instante()
    const processado = await gravar(c, 'woovi', t)
    const ignorado = await gravar(c, 'abacatepay', t)
    await c.avisos.marcarProcessado(processado, t + 1_000)
    await c.avisos.marcarIgnorado(ignorado, 'cobrança sem a chave do PJ Closer', t + 1_000)

    await conferirAvisosDePagamento(c.contexto(t + 3 * HORA_MS))
    expect(c.publicados()).toEqual([])
    expect(await alertaDe(c, processado, t + 3 * HORA_MS)).toEqual([])
    expect(await alertaDe(c, ignorado, t + 3 * HORA_MS)).toEqual([])
  })

  it('aviso que falhou só volta depois que a fila desistiu, com espera crescente', async () => {
    const c = cenario()
    const t = instante()
    const id = await gravar(c, 'woovi', t)
    // As entregas da fila falharam; a última, 15 minutos depois de o aviso chegar.
    await c.avisos.registrarFalha(id, 'Woovi: obterParcela falhou (HTTP 503)', t + 30_000)
    await c.avisos.registrarFalha(id, 'Woovi: obterParcela falhou (HTTP 503)', t + 15 * MINUTO)
    const ultimaFalha = t + 15 * MINUTO

    // A fila ainda pode estar entregando: não publica.
    await conferirAvisosDePagamento(
      c.contexto(ultimaFalha + PAGAMENTO_FALHOU_PARADO_APOS_MS - MINUTO),
    )
    expect(c.publicados()).toEqual([])

    await conferirAvisosDePagamento(c.contexto(ultimaFalha + PAGAMENTO_FALHOU_PARADO_APOS_MS))
    expect(c.publicados()).toEqual([id])
    expect(await c.avisos.obter(id)).toMatchObject({ estado: 'falhou', tentativas: 2 })

    // Falhou de novo 4 horas depois de chegar: a próxima espera é metade disso (2 horas), não 20 min.
    const falhaTardia = t + 4 * HORA_MS
    await c.avisos.registrarFalha(id, 'Woovi: obterParcela falhou (HTTP 503)', falhaTardia)
    await conferirAvisosDePagamento(c.contexto(falhaTardia + HORA_MS))
    expect(c.publicados()).toEqual([])
    await conferirAvisosDePagamento(c.contexto(falhaTardia + 2 * HORA_MS))
    expect(c.publicados()).toEqual([id])

    // Resolveu: não volta mais.
    await c.avisos.marcarProcessado(id, falhaTardia + 2 * HORA_MS + 1_000)
    await conferirAvisosDePagamento(c.contexto(falhaTardia + 12 * HORA_MS))
    expect(c.publicados()).toEqual([])
  })

  it('fora da janela de 3 dias o aviso não volta mais para a fila', async () => {
    const c = cenario()
    const t = instante()
    const id = await gravar(c, 'abacatepay', t, 'transparent.completed')
    await c.avisos.registrarFalha(id, 'AbacatePay fora do ar', t + MINUTO)

    await conferirAvisosDePagamento(c.contexto(t + JANELA_DOS_PAGAMENTOS_MS + MINUTO))
    expect(c.publicados()).toEqual([])
    // Mas o fundador fica sabendo, mesmo que a rotina tenha ficado parada até aqui, e o texto
    // não promete novas tentativas que não vão acontecer.
    const [alerta, ...outros] = await alertaDe(c, id, t + JANELA_DOS_PAGAMENTOS_MS + MINUTO)
    expect(outros).toEqual([])
    expect(alerta.texto).toContain('as tentativas acabaram')
    expect(alerta.texto).toContain('a conferência é manual')
    expect(alerta.texto).not.toContain('continua tentando')
    // Rodadas seguintes não repetem o alerta.
    const depois = await conferirAvisosDePagamento(
      c.contexto(t + JANELA_DOS_PAGAMENTOS_MS + 10 * MINUTO),
    )
    expect(depois.alertas).toBe(0)
  })

  it('alertado dentro da janela: o texto fala das novas tentativas e não há segundo alerta ao sair dela', async () => {
    const c = cenario()
    const t = instante()
    const id = await gravar(c, 'woovi', t)
    await c.avisos.registrarFalha(id, 'Woovi fora do ar', t + MINUTO)

    await conferirAvisosDePagamento(c.contexto(t + AVISAR_FUNDADOR_APOS_MS))
    const [alerta] = await alertaDe(c, id, t + AVISAR_FUNDADOR_APOS_MS)
    expect(alerta.texto).toContain('continua tentando por até 3 dias')
    expect(alerta.texto).not.toContain('as tentativas acabaram')

    const fora = await conferirAvisosDePagamento(c.contexto(t + JANELA_DOS_PAGAMENTOS_MS + MINUTO))
    expect(fora.alertas).toBe(0)
  })

  it('sem resolver há 2 horas: um aviso ao fundador, uma vez só, sem dado do pagador', async () => {
    const c = cenario()
    const t = instante()
    const id = await gravar(c, 'woovi', t)
    await c.avisos.registrarFalha(id, 'cliente Fulano CPF 529.982.247-25 recusado', t + MINUTO)
    const nuncaProcessado = await gravar(c, 'abacatepay', t, 'transparent.disputed')

    const antes = await conferirAvisosDePagamento(c.contexto(t + AVISAR_FUNDADOR_APOS_MS - MINUTO))
    expect(antes.alertas).toBe(0)
    expect(await alertaDe(c, id, t + AVISAR_FUNDADOR_APOS_MS)).toEqual([])

    const agora = t + AVISAR_FUNDADOR_APOS_MS
    const primeira = await conferirAvisosDePagamento(c.contexto(agora))
    expect(primeira.alertas).toBe(2)
    const [alerta] = await alertaDe(c, id, agora)
    expect(alerta.texto).toContain('Aviso de pagamento sem resolver')
    expect(alerta.texto).toContain('Woovi (Pix Automático)')
    expect(alerta.texto).toContain('PIX_AUTOMATIC_COBR_COMPLETED')
    expect(alerta.texto).toContain('falhou 1 vezes')
    expect(alerta.texto).toContain(id)
    // O texto do erro pode trazer resposta do provedor: não vai para o Telegram.
    // O CPF inteiro, e não só "529": o id aleatório do aviso às vezes traz esses três dígitos.
    expect(alerta.texto).not.toMatch(/Fulano|529.982|recusado/)
    const [outro] = await alertaDe(c, nuncaProcessado, agora)
    expect(outro.texto).toContain('AbacatePay (cartão)')
    expect(outro.texto).toContain('transparent.disputed')
    expect(outro.texto).toContain('ainda não processado')

    // Rodadas seguintes: o aviso continua tentando, mas o fundador não é avisado de novo.
    const segunda = await conferirAvisosDePagamento(c.contexto(agora + 5 * MINUTO))
    const terceira = await conferirAvisosDePagamento(c.contexto(agora + 20 * HORA_MS))
    expect(segunda.alertas + terceira.alertas).toBe(0)
    expect(await alertaDe(c, id, agora + 5 * MINUTO)).toHaveLength(1)
  })

  it('a rotina do módulo roda as duas conferências e acusa a fila fora do ar', async () => {
    const c = cenario()
    const t = instante()
    const id = await gravar(c, 'woovi', t)

    c.falharFila(true)
    await expect(republicarAvisosParados(c.contexto(t + 10 * MINUTO))).rejects.toThrow(
      'fila indisponível',
    )
    // Nada foi marcado como publicado: a rodada seguinte tenta de novo.
    c.falharFila(false)
    expect(await republicarAvisosParados(c.contexto(t + 15 * MINUTO))).toBeGreaterThanOrEqual(1)
    expect(c.publicados()).toContain(id)
  })
})
