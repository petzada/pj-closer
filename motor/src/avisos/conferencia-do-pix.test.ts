// Conferência das parcelas do Pix Automático pagas sem aviso (`conferencia-do-pix.ts`), com o D1
// em memória e a Woovi simulada: nenhuma API real é chamada. Cada teste usa um instante próprio,
// longe dos outros (o banco é compartilhado), para as janelas da conferência nunca se cruzarem.
import type { ExecutionContext } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { somarUmMes, type ConfiguracaoDoPlano } from '../../../shared/assinatura'
import type { IdConta } from '../../../shared/contratos/conta'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import { global } from '../../../shared/db/dono'
import { avisosAoFundador } from '../../../shared/db/esquema'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { ErroDaWoovi, iniciarPixAutomatico } from '../../../shared/pagamento/woovi'
import { WooviSimulada } from '../../../shared/pagamento/woovi/testes/woovi-simulada'
import type { Ambiente } from '../ambiente'
import {
  INTERVALO_DAS_RODADAS_MS,
  LIMITE_DE_CONSULTAS_DO_PIX,
  RESERVA_RECENTE_MS,
  RODADAS_POR_HORA,
  conferirPixSemAviso,
  fatiaDaHora,
  vezDeConferir,
} from './conferencia-do-pix'

const PLANO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }

let base = Date.UTC(2040, 0, 5, 3, 0)
function instante(): number {
  base += 200 * DIA_MS
  return base
}

function cenario() {
  const d1 = bancoDeTeste()
  const woovi = new WooviSimulada()
  const contexto = (agora: number) => ({
    ambiente: { DB: d1 } as unknown as Ambiente,
    execucao: {} as ExecutionContext,
    agora,
  })
  const conferir = (agora: number) =>
    conferirPixSemAviso(contexto(agora), woovi, { espalhar: false })
  return { d1, woovi, contexto, conferir }
}
type Cenario = ReturnType<typeof cenario>

/** Reserva com o QR code criado na Woovi (simulada). */
async function reserva(c: Cenario, agora: number) {
  const contaId: IdConta = await criarContaDeTeste(c.d1, 'pix-conferencia')
  const inicio = await iniciarPixAutomatico(
    {
      d1: c.d1,
      woovi: c.woovi,
      plano: PLANO,
      contaId,
      usuario: { nome: 'Ana Souza', email: 'ana@teste.invalid' },
      agora,
    },
    {
      cpf: '52998224725',
      telefone: '5511912345678',
      endereco: {
        cep: '01310100',
        rua: 'Avenida Paulista',
        numero: '1000',
        bairro: 'Bela Vista',
        cidade: 'São Paulo',
        uf: 'SP',
      },
    },
  )
  expect(inicio.situacao).toBe('aguardando_autorizacao')
  const repo = repositorioDeAssinaturas(c.d1, contaId)
  return { contaId, repo, idRecorrencia: (await repo.obter())!.idNoProvedor! }
}

describe('conferência do Pix sem aviso', () => {
  it('1ª parcela paga sem aviso: ativa; rodar de novo não muda nada', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reserva(c, agora)
    c.woovi.parcela(idRecorrencia, { pago: true }) // o aviso nunca chega

    const conferidaEm = agora + 10 * MINUTO_MS
    expect(await c.conferir(conferidaEm)).toMatchObject({ aplicadas: 1, erros: 0 })
    const ativa = (await repo.obter())!
    expect(ativa).toMatchObject({ estado: 'ativa', periodoAte: somarUmMes(conferidaEm) })

    expect(await c.conferir(conferidaEm + 5 * MINUTO_MS)).toMatchObject({ aplicadas: 0 })
    expect((await repo.obter())!.periodoAte).toBe(ativa.periodoAte)
    expect((await repo.historico()).filter((p) => p.estado === 'pago')).toHaveLength(1)
  })

  it('2ª parcela paga sem aviso: renova uma vez só, mesmo conferindo várias vezes', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reserva(c, agora)
    c.woovi.parcela(idRecorrencia, { pago: true })
    await c.conferir(agora + MINUTO_MS)
    const periodoAte = (await repo.obter())!.periodoAte!

    // A Woovi cobrou no dia, por volta das 12h UTC, e o aviso se perdeu.
    c.woovi.parcela(idRecorrencia, { pago: true })
    for (const t of [periodoAte + 9 * HORA_MS, periodoAte + 10 * HORA_MS, periodoAte + DIA_MS]) {
      await c.conferir(t)
    }
    expect((await repo.obter())!).toMatchObject({
      estado: 'ativa',
      periodoAte: somarUmMes(periodoAte),
    })
    expect((await repo.historico()).filter((p) => p.estado === 'pago')).toHaveLength(2)
  })

  it('reserva vencida há pouco também é conferida (a Woovi cobra depois das 24 h)', async () => {
    const c = cenario()
    const agora = instante()
    const { repo, idRecorrencia } = await reserva(c, agora)
    c.woovi.parcela(idRecorrencia, { pago: true })
    expect(await c.conferir(agora + 30 * HORA_MS)).toMatchObject({ aplicadas: 1 })
    expect((await repo.obter())!).toMatchObject({ estado: 'ativa', idNoProvedor: idRecorrencia })
  })

  it('desafio ou Woovi sem responder não derrubam a rotina e encerram a rodada; recusa comum segue para a próxima', async () => {
    const c = cenario()
    const agora = instante()
    const a = await reserva(c, agora)
    const b = await reserva(c, agora)
    c.woovi.parcela(a.idRecorrencia, { pago: true })
    c.woovi.parcela(b.idRecorrencia, { pago: true })
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      c.woovi.errosDasProximas = [
        new ErroDaWoovi('listar parcelas', 403, false, 'desafio do Cloudflare', true),
      ]
      expect(await c.conferir(agora + MINUTO_MS)).toMatchObject({
        consultadas: 1,
        erros: 1,
        interrompida: true,
      })

      // Woovi sem responder (5xx, tempo-limite): também encerra a rodada, para 20 esperas de
      // 15 s não atrasarem as outras rotinas do mesmo gatilho.
      c.woovi.errosDasProximas = [new ErroDaWoovi('listar parcelas', 503, true)]
      expect(await c.conferir(agora + 6 * MINUTO_MS)).toMatchObject({
        consultadas: 1,
        erros: 1,
        interrompida: true,
      })

      // Recusa da própria API (não é falta de resposta): a rodada segue para a próxima.
      c.woovi.errosDasProximas = [new ErroDaWoovi('listar parcelas', 400, false, 'pedido inválido')]
      expect(await c.conferir(agora + 11 * MINUTO_MS)).toMatchObject({
        consultadas: 2,
        aplicadas: 1,
        erros: 1,
        interrompida: false,
      })

      // Na rodada seguinte a outra também entra.
      await c.conferir(agora + 16 * MINUTO_MS)
    } finally {
      erro.mockRestore()
      aviso.mockRestore()
    }
    expect((await a.repo.obter())!.estado).toBe('ativa')
    expect((await b.repo.obter())!.estado).toBe('ativa')
  })

  it('parcela paga que não pôde ser aplicada: avisa o fundador uma vez, sem dado de quem paga', async () => {
    const c = cenario()
    const agora = instante()
    const a = await reserva(c, agora)
    // Paga abaixo do valor da recorrência: não ativa e pede conferência à mão.
    const parcela = c.woovi.parcela(a.idRecorrencia, { pago: true, valorCentavos: 100 })
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await c.conferir(agora + MINUTO_MS)).toMatchObject({ aplicadas: 0, ignoradas: 1 })
      await c.conferir(agora + 6 * MINUTO_MS)
    } finally {
      erro.mockRestore()
    }
    const avisos = await global(c.d1).selecionar(
      avisosAoFundador,
      eq(avisosAoFundador.chave, `pix-conferencia:${parcela.globalID}`),
    )
    expect(avisos).toHaveLength(1)
    expect(avisos[0].texto).toContain('Pix pago e não aplicado')
    expect(avisos[0].texto).toContain(a.contaId)
    expect(avisos[0].texto).not.toMatch(/Ana|52998224725|ana@/)
    expect((await a.repo.obter())!.estado).not.toBe('ativa')
  })

  it('sem Woovi configurada não consulta nada', async () => {
    const c = cenario()
    expect(await conferirPixSemAviso(c.contexto(instante()), null)).toMatchObject({
      consultadas: 0,
    })
  })

  it('consulta cada recorrência uma vez por hora; a reserva recente, em toda rodada', () => {
    const agora = Date.UTC(2040, 5, 1, 10, 0)
    const renovacao = {
      contaId: 'c' as IdConta,
      assinaturaId: 'assinatura-1',
      idRecorrencia: 'r',
      tipo: 'renovacao' as const,
      reservadaEm: null,
    }
    const vezes = Array.from({ length: RODADAS_POR_HORA }, (_, i) =>
      vezDeConferir(renovacao, agora + i * INTERVALO_DAS_RODADAS_MS),
    )
    expect(vezes.filter(Boolean)).toHaveLength(1)
    expect(fatiaDaHora('assinatura-1')).toBe(fatiaDaHora('assinatura-1'))

    const recente = { ...renovacao, tipo: 'reserva' as const, reservadaEm: agora - HORA_MS }
    for (let i = 0; i < RODADAS_POR_HORA; i++) {
      expect(vezDeConferir(recente, agora + i * INTERVALO_DAS_RODADAS_MS)).toBe(true)
    }
    const antiga = { ...recente, reservadaEm: agora - RESERVA_RECENTE_MS - HORA_MS }
    expect(
      Array.from({ length: RODADAS_POR_HORA }, (_, i) =>
        vezDeConferir(antiga, agora + i * INTERVALO_DAS_RODADAS_MS),
      ).filter(Boolean),
    ).toHaveLength(1)
    expect(LIMITE_DE_CONSULTAS_DO_PIX).toBeLessThanOrEqual(20)
  })
})
