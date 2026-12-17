import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { DIA_MS } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import { conversas, reservas } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { DURACAO_DA_RESERVA_MS as DURACAO_OFICIAL } from '../../../regras/reserva'
import {
  DURACAO_DA_RESERVA_MS,
  repositorioDeBloqueios,
  repositorioDeReservas,
  telefoneDeComparacao,
} from './protecao'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const AGORA = Date.UTC(2026, 10, 11, 15, 0, 0)

let serie = 0
function telefone(): string {
  serie += 1
  return `55119${String(80_000_000 + serie)}`
}

describe('repositorioDeBloqueios', () => {
  it('bloqueia uma vez só, de forma permanente, e responde em lote', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeBloqueios(d1)
    const [a, b] = [telefone(), telefone()]

    expect(await repo.bloquear(a, 'recusa', conta, AGORA)).toBe(true)
    expect(await repo.bloquear(a, 'pedido', null, AGORA + 1)).toBe(false)
    expect(await repo.estaBloqueado(a)).toBe(true)
    expect(await repo.estaBloqueado(b)).toBe(false)
    expect(await repo.bloqueados([a, b, a])).toEqual(new Set([a]))
    expect(await repo.bloqueados([])).toEqual(new Set())
  })

  it('consulta listas maiores que o limite de parâmetros do D1', async () => {
    const repo = repositorioDeBloqueios(bancoDeTeste())
    const muitos = Array.from({ length: 150 }, () => telefone())
    await repo.bloquear(muitos[149]!, 'administrativo', null, AGORA)
    expect(await repo.bloqueados(muitos)).toEqual(new Set([muitos[149]]))
  })
})

describe('repositorioDeReservas', () => {
  it('duas contas tentando reservar o mesmo lead ao mesmo tempo: só uma fica com ele', async () => {
    const d1 = bancoDeTeste()
    const [contaA, contaB] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const repo = repositorioDeReservas(d1)
    const t = telefone()

    const [deA, deB] = await Promise.all([
      repo.reservar(t, contaA, AGORA),
      repo.reservar(t, contaB, AGORA),
    ])
    expect([deA, deB].filter(Boolean)).toHaveLength(1)
    const vencedora = deA ? contaA : contaB
    const perdedora = deA ? contaB : contaA

    expect(await repo.situacao(t, vencedora, AGORA)).toBe('sua')
    expect(await repo.situacao(t, perdedora, AGORA)).toBe('de_outra')
    expect(await global(d1).contar(reservas, eq(reservas.telefone, t))).toBe(1)
    // tentar de novo não muda o dono
    expect(await repo.reservar(t, perdedora, AGORA + DIA_MS)).toBe(false)
    expect(await repo.reservar(t, vencedora, AGORA + DIA_MS)).toBe(true)
    expect((await global(d1).primeiro(reservas, eq(reservas.telefone, t)))?.reservadaEm).toBe(AGORA)
  })

  it('muitas contas ao mesmo tempo: exatamente uma reserva', async () => {
    const d1 = bancoDeTeste()
    const contas = await Promise.all(Array.from({ length: 5 }, () => criarContaDeTeste(d1)))
    const repo = repositorioDeReservas(d1)
    const t = telefone()
    const resultados = await Promise.all(contas.map((c) => repo.reservar(t, c, AGORA)))
    expect(resultados.filter(Boolean)).toHaveLength(1)
  })

  it('depois de 7 dias sem resposta, o lead volta e outra conta pode reservar', async () => {
    const d1 = bancoDeTeste()
    const [contaA, contaB] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const repo = repositorioDeReservas(d1)
    const t = telefone()
    await repo.reservar(t, contaA, AGORA)

    const quaseVencida = AGORA + DURACAO_DA_RESERVA_MS - 1
    expect(await repo.situacao(t, contaB, quaseVencida)).toBe('de_outra')
    expect(await repo.foraDaBuscaDa(contaB, [t], quaseVencida)).toEqual(new Set([t]))
    expect(await repo.reservar(t, contaB, quaseVencida)).toBe(false)

    const vencida = AGORA + DURACAO_DA_RESERVA_MS
    expect(await repo.situacao(t, contaB, vencida)).toBe('livre')
    expect(await repo.foraDaBuscaDa(contaB, [t], vencida)).toEqual(new Set())
    expect(await repo.reservar(t, contaB, vencida)).toBe(true)
    expect(await repo.situacao(t, contaA, vencida)).toBe('de_outra')
  })

  it('a própria conta renova a reserva vencida', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeReservas(d1)
    const t = telefone()
    await repo.reservar(t, conta, AGORA)
    const depois = AGORA + DURACAO_DA_RESERVA_MS + DIA_MS
    expect(await repo.reservar(t, conta, depois)).toBe(true)
    expect((await global(d1).primeiro(reservas, eq(reservas.telefone, t)))?.expiraEm).toBe(
      depois + DURACAO_DA_RESERVA_MS,
    )
  })

  it('em conversa segue reservado depois dos 7 dias; com prazo, vence no prazo', async () => {
    const d1 = bancoDeTeste()
    const [contaA, contaB] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const repo = repositorioDeReservas(d1)
    const t = telefone()
    await repo.reservar(t, contaA, AGORA)
    expect(await repo.marcarEmConversa(t, contaA)).toBe(true)

    const muitoDepois = AGORA + 60 * DIA_MS
    expect(await repo.situacao(t, contaB, muitoDepois)).toBe('de_outra')
    expect(await repo.reservar(t, contaB, muitoDepois)).toBe(false)

    await repo.marcarEmConversa(t, contaA, muitoDepois + DIA_MS)
    expect(await repo.reservar(t, contaB, muitoDepois + DIA_MS)).toBe(true)
  })

  it('fechado sai da busca de todos, inclusive de quem fechou, por 30 dias da venda', async () => {
    const d1 = bancoDeTeste()
    const [contaA, contaB] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const repo = repositorioDeReservas(d1)
    const t = telefone()
    await repo.reservar(t, contaA, AGORA)
    const venda = AGORA + DIA_MS
    expect(await repo.fechar(t, contaA, venda)).toBe(true)
    expect(await global(d1).primeiro(reservas, eq(reservas.telefone, t))).toMatchObject({
      estado: 'fechada',
      expiraEm: venda + 30 * DIA_MS,
    })

    const quase = venda + 30 * DIA_MS - 1
    expect(await repo.foraDaBuscaDa(contaA, [t], quase)).toEqual(new Set([t]))
    expect(await repo.foraDaBuscaDa(contaB, [t], quase)).toEqual(new Set([t]))
    expect(await repo.situacao(t, contaB, quase)).toBe('de_outra')
    expect(await repo.reservar(t, contaB, quase)).toBe(false)

    // Venceram os 30 dias: volta à busca de todos e outra conta pode abordar.
    const venceu = venda + 30 * DIA_MS
    expect(await repo.foraDaBuscaDa(contaA, [t], venceu)).toEqual(new Set())
    expect(await repo.foraDaBuscaDa(contaB, [t], venceu)).toEqual(new Set())
    expect(await repo.situacao(t, contaB, venceu)).toBe('livre')
    expect(await repo.reservar(t, contaB, venceu)).toBe(true)
    expect(await repo.situacao(t, contaA, venceu)).toBe('de_outra')
  })

  it('fechada antiga, sem prazo, continua fora da busca até a manutenção dar o prazo', async () => {
    const d1 = bancoDeTeste()
    const [contaA, contaB] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const repo = repositorioDeReservas(d1)
    const t = telefone()
    await repo.reservar(t, contaA, AGORA)
    await global(d1).atualizar(
      reservas,
      { estado: 'fechada', expiraEm: null },
      eq(reservas.telefone, t),
    )
    const anosDepois = AGORA + 1000 * DIA_MS
    expect(await repo.foraDaBuscaDa(contaB, [t], anosDepois)).toEqual(new Set([t]))
    expect(await repo.reservar(t, contaB, anosDepois)).toBe(false)
  })

  it('a reserva da própria conta não tira o lead da busca dela', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeReservas(d1)
    const t = telefone()
    await repo.reservar(t, conta, AGORA)
    expect(await repo.foraDaBuscaDa(conta, [t], AGORA)).toEqual(new Set())
  })

  it('liberar sem abordagem feita (o motor desfazendo a reserva do ciclo) solta na hora', async () => {
    const d1 = bancoDeTeste()
    const [contaA, contaB] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const repo = repositorioDeReservas(d1)
    const t = telefone()
    await repo.reservar(t, contaA, AGORA)
    expect(await repo.liberar(t, contaA)).toBe(true)
    expect(await repo.liberar(t, contaA)).toBe(false)
    expect(await repo.reservar(t, contaB, AGORA)).toBe(true)
  })
})

describe('a reserva dura sempre os 7 dias completos da abordagem', () => {
  const SETE_DIAS = AGORA + DURACAO_DA_RESERVA_MS

  /** Conta A abordou o lead em `AGORA` (reserva e conversa abordada); B é a outra conta. */
  async function abordado(dados: Partial<typeof conversas.$inferInsert> = {}) {
    const d1 = bancoDeTeste()
    const [contaA, contaB] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const t = telefone()
    const repo = repositorioDeReservas(d1)
    await repo.reservar(t, contaA, AGORA)
    await daConta(d1, contaA).inserir(conversas, {
      vendedorId: vendedorPrincipalDa(contaA),
      id: crypto.randomUUID(),
      telefone: t,
      abordadoEm: AGORA,
      criadoEm: AGORA,
      atualizadoEm: AGORA,
      ...dados,
    })
    return { d1, contaA, contaB, t, repo }
  }

  /** O lead continua fora da busca e das campanhas de B até completar os 7 dias, e só. */
  async function seguraAteOSetimoDia(c: Awaited<ReturnType<typeof abordado>>) {
    for (const instante of [AGORA + 2 * DIA_MS, SETE_DIAS - 1]) {
      expect(await c.repo.situacao(c.t, c.contaB, instante)).toBe('de_outra')
      expect(await c.repo.foraDaBuscaDa(c.contaB, [c.t], instante)).toEqual(new Set([c.t]))
      // A própria conta continua vendo e podendo abordar a empresa.
      expect(await c.repo.situacao(c.t, c.contaA, instante)).toBe('sua')
      expect(await c.repo.foraDaBuscaDa(c.contaA, [c.t], instante)).toEqual(new Set())
    }
    expect(await c.repo.reservar(c.t, c.contaB, SETE_DIAS - 1)).toBe(false)
    expect(await c.repo.situacao(c.t, c.contaB, SETE_DIAS)).toBe('livre')
    expect(await c.repo.foraDaBuscaDa(c.contaB, [c.t], SETE_DIAS)).toEqual(new Set())
    expect(await c.repo.reservar(c.t, c.contaB, SETE_DIAS)).toBe(true)
  }

  it('perdida no 2º dia: segue reservada até o 7º e libera depois', async () => {
    const c = await abordado({ respondeuEm: AGORA + DIA_MS })
    await c.repo.marcarEmConversa(c.t, c.contaA)
    // O usuário marca "perdido" no 2º dia: as conversas chamam `liberar`.
    expect(await c.repo.liberar(c.t, c.contaA)).toBe(true)
    expect(await c.repo.liberar(c.t, c.contaA)).toBe(false)
    await seguraAteOSetimoDia(c)
  })

  it('encerrada por silêncio: segue reservada até o 7º dia', async () => {
    const c = await abordado({ encerradaEm: AGORA + 2 * DIA_MS })
    await c.repo.liberar(c.t, c.contaA)
    await seguraAteOSetimoDia(c)
  })

  it('recusa: segue reservada até o 7º dia e bloqueada para sempre', async () => {
    const c = await abordado({ respondeuEm: AGORA + DIA_MS, encerradaEm: AGORA + DIA_MS })
    await repositorioDeBloqueios(c.d1).bloquear(c.t, 'recusa', c.contaA, AGORA + DIA_MS)
    await c.repo.liberar(c.t, c.contaA)
    await seguraAteOSetimoDia(c)
    expect(await repositorioDeBloqueios(c.d1).estaBloqueado(c.t)).toBe(true)
  })

  it('conversa ativa no 8º dia continua reservada', async () => {
    const c = await abordado({ respondeuEm: AGORA + DIA_MS })
    await c.repo.marcarEmConversa(c.t, c.contaA)
    const oitavoDia = AGORA + 8 * DIA_MS
    expect(await c.repo.situacao(c.t, c.contaB, oitavoDia)).toBe('de_outra')
    expect(await c.repo.reservar(c.t, c.contaB, oitavoDia)).toBe(false)
  })

  it('fechada segura 30 dias da venda e depois libera', async () => {
    const c = await abordado({ respondeuEm: AGORA + DIA_MS, estagio: 'fechado' })
    const venda = AGORA + 2 * DIA_MS
    await c.repo.fechar(c.t, c.contaA, venda)
    const quase = venda + 30 * DIA_MS - 1
    expect(await c.repo.foraDaBuscaDa(c.contaB, [c.t], quase)).toEqual(new Set([c.t]))
    expect(await c.repo.reservar(c.t, c.contaB, quase)).toBe(false)
    expect(await c.repo.reservar(c.t, c.contaB, venda + 30 * DIA_MS)).toBe(true)
  })

  it('soltar depois dos 7 dias libera na hora', async () => {
    const c = await abordado({ respondeuEm: AGORA + DIA_MS })
    await c.repo.marcarEmConversa(c.t, c.contaA)
    const dezDias = AGORA + 10 * DIA_MS
    expect(await c.repo.situacao(c.t, c.contaB, dezDias)).toBe('de_outra')
    await c.repo.liberar(c.t, c.contaA)
    expect(await c.repo.situacao(c.t, c.contaB, dezDias)).toBe('livre')
    expect(await c.repo.reservar(c.t, c.contaB, dezDias)).toBe(true)
  })
})

// As tabelas de proteção são globais, mas cada reserva tem dona: a conta B não pode soltar, mudar
// ou tomar a reserva da conta A. O utilitário confere que nada da conta A mudou nas tabelas de
// cliente; cada tentativa devolve algo não vazio se a reserva de A tiver mudado. (Erro lançado
// numa tentativa conta como "nada devolvido", por isso a conferência não usa `expect` ali.)
async function reservaDeA(d1: D1Database, t: string): Promise<string> {
  const linha = await global(d1).primeiro(reservas, eq(reservas.telefone, t))
  return `${linha?.reservadaPor}|${linha?.estado}|${linha?.expiraEm}`
}

testarIsolamento('reservas de lead', {
  async semear(d1, contaA) {
    const t = telefone()
    if (!(await repositorioDeReservas(d1).reservar(t, contaA, AGORA)))
      throw new Error('reserva de A')
    // algo na conta A, para o utilitário ter o que comparar
    await d1
      .prepare(
        `insert into buscas (id, conta_id, nicho, cidade, criado_em) values (?, ?, 'x', 'y', ?)`,
      )
      .bind(crypto.randomUUID(), contaA, AGORA)
      .run()
    return { telefone: t, antes: await reservaDeA(d1, t) }
  },
  tentativas: {
    'soltar a reserva de A': async (d1, contaB, { telefone: t, antes }) => {
      const soltou = await repositorioDeReservas(d1).liberar(t, contaB)
      return soltou || (await reservaDeA(d1, t)) !== antes
    },
    'fechar a reserva de A': async (d1, contaB, { telefone: t, antes }) => {
      const fechou = await repositorioDeReservas(d1).fechar(t, contaB, AGORA)
      return fechou || (await reservaDeA(d1, t)) !== antes
    },
    'pôr a reserva de A em conversa': async (d1, contaB, { telefone: t, antes }) => {
      const mudou = await repositorioDeReservas(d1).marcarEmConversa(t, contaB)
      return mudou || (await reservaDeA(d1, t)) !== antes
    },
    'tomar a reserva de A antes de vencer': async (d1, contaB, { telefone: t, antes }) => {
      const tomou = await repositorioDeReservas(d1).reservar(t, contaB, AGORA + DIA_MS)
      return tomou || (await reservaDeA(d1, t)) !== antes
    },
    'ver o lead reservado por A na própria busca': async (d1, contaB, { telefone: t }) => {
      const fora = await repositorioDeReservas(d1).foraDaBuscaDa(contaB, [t], AGORA)
      return fora.has(t) ? null : 'apareceu na busca de B'
    },
  },
})

describe('telefone no mesmo formato para bloqueio, reserva e busca', () => {
  it('usa a duração oficial da reserva', () => {
    expect(DURACAO_DA_RESERVA_MS).toBe(DURACAO_OFICIAL)
  })

  it.each([
    ['5511987654321', '5511987654321'],
    ['+55 (11) 98765-4321', '5511987654321'],
    ['(11) 98765-4321', '5511987654321'],
    // o WhatsApp devolve contas antigas sem o nono dígito
    ['551187654321', '5511987654321'],
    ['551112345678', '5511912345678'],
    // fixo e estrangeiro ficam só com os dígitos
    ['551134567890', '551134567890'],
    ['+1 415 555-0100', '14155550100'],
  ])('%s vira %s', (entrada, esperado) => {
    expect(telefoneDeComparacao(entrada)).toBe(esperado)
  })

  it('bloqueio e reserva gravados num formato valem para o outro', async () => {
    const d1 = bancoDeTeste()
    const [conta, outra] = [await criarContaDeTeste(d1), await criarContaDeTeste(d1)]
    const numero = telefone()
    const semNono = `5511${numero.slice(-8)}`
    const bloqueios = repositorioDeBloqueios(d1)
    expect(await bloqueios.bloquear(semNono, 'recusa', outra, AGORA)).toBe(true)
    expect(await bloqueios.bloquear(numero, 'recusa', outra, AGORA)).toBe(false)
    expect(await bloqueios.estaBloqueado(numero)).toBe(true)
    expect(await bloqueios.bloqueados([numero, '+55 11 9' + numero.slice(-8)])).toEqual(
      new Set([numero, '+55 11 9' + numero.slice(-8)]),
    )

    const outroNumero = telefone()
    const reservas = repositorioDeReservas(d1)
    expect(await reservas.reservar(`+55 (11) ${outroNumero.slice(4)}`, outra, AGORA)).toBe(true)
    expect(await reservas.situacao(outroNumero, conta, AGORA)).toBe('de_outra')
    expect(await reservas.foraDaBuscaDa(conta, [outroNumero], AGORA)).toEqual(
      new Set([outroNumero]),
    )
    expect(await reservas.liberar(`5511${outroNumero.slice(-8)}`, outra)).toBe(true)
  })
})
