// Apoio dos testes do monitor de saúde: conta com número conectado, estado de envio e fatos de
// saúde gravados como os outros módulos gravam (abordagem pela campanha; resposta e recusa pelas
// conversas, com identificador fixo por conversa).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../../shared/contratos/conta'
import { daConta } from '../../../../shared/db/dono'
import {
  conversas,
  estadosDeEnvioDosVendedores,
  eventosDeSaude,
} from '../../../../shared/db/esquema'
import { repositorioDeConexoes } from '../../../../shared/db/repos/conexoes/conexoes'
import { bancoDeTeste, criarContaDeTeste } from '../../../../shared/db/testes/isolamento'
import { vendedorPrincipalDa } from '../../../../shared/contratos/vendedor'

export const NUMERO_A = '5511911112222'
export const NUMERO_B = '5511933334444'

export interface CenarioDeSaude {
  d1: D1Database
  contaId: IdConta
  conexaoId: string
}

let sequencia = 0

/** Conta com o número A conectado e estado de envio na fase dada. */
export async function prepararConta(
  agora: number,
  estado: {
    fase?: number
    faseDesde?: number | null
    limiteReduzido?: number | null
    limitePorSaude?: number
  } = {},
): Promise<CenarioDeSaude> {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'saude')
  const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
  const conexao = await conexoes.registrar({ instancia: `inst-${contaId}` }, agora)
  await conexoes.registrarEstado({ estado: 'conectada', numero: NUMERO_A }, agora)
  await daConta(d1, contaId).inserir(estadosDeEnvioDosVendedores, {
    vendedorId: vendedorPrincipalDa(contaId),
    faseDaRampa: estado.fase ?? 1,
    limitePorSaude: estado.limitePorSaude ?? 30,
    faseDesde: estado.faseDesde === undefined ? agora : estado.faseDesde,
    limiteReduzido: estado.limiteReduzido ?? null,
    atualizadoEm: agora,
  })
  return { d1, contaId, conexaoId: conexao.id }
}

export type Desfecho =
  | 'nada'
  | 'resposta'
  | 'recusa'
  | 'resposta_e_recusa'
  /** Resposta e recusa marcada explícita (o lead recusou por escrito). */
  | 'resposta_e_recusa_explicita'
  /** Resposta e encerramento sem recusa por escrito ("já temos site"): não conta para a pausa. */
  | 'resposta_e_recusa_nao_explicita'

/**
 * As inserções de uma abordagem (com a conversa) e, se houver, da resposta e da recusa do lead.
 * Separadas da gravação para `abordarVarias` mandar tudo num lote só.
 */
function insercoesDaAbordagem(c: CenarioDeSaude, instante: number, desfecho: Desfecho) {
  sequencia += 1
  const escopo = daConta(c.d1, c.contaId)
  const conversaId = crypto.randomUUID()
  const insercoes = [
    escopo.inserir(conversas, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: conversaId,
      telefone: `55119${String(sequencia).padStart(8, '0')}`,
      abordadoEm: instante,
      criadoEm: instante,
      atualizadoEm: instante,
    }),
    escopo.inserir(eventosDeSaude, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: crypto.randomUUID(),
      conexaoId: c.conexaoId,
      conversaId,
      tipo: 'abordagem',
      detalhe: null,
      criadoEm: instante,
    }),
  ]
  const depois = instante + 60_000
  if (desfecho.startsWith('resposta')) {
    insercoes.push(
      escopo.inserir(eventosDeSaude, {
        vendedorId: vendedorPrincipalDa(escopo.contaId),
        id: `resposta:${conversaId}`,
        conexaoId: c.conexaoId,
        conversaId,
        tipo: 'resposta',
        criadoEm: depois,
      }),
    )
  }
  if (desfecho.includes('recusa')) {
    insercoes.push(
      escopo.inserir(eventosDeSaude, {
        vendedorId: vendedorPrincipalDa(escopo.contaId),
        id: `recusa:${conversaId}`,
        conexaoId: c.conexaoId,
        conversaId,
        tipo: 'recusa',
        // sem o detalhe: recusa gravada antes de 18/11/2026 (conta como explícita)
        detalhe:
          desfecho === 'resposta_e_recusa_explicita'
            ? { explicita: true }
            : desfecho === 'resposta_e_recusa_nao_explicita'
              ? { explicita: false }
              : null,
        criadoEm: depois,
      }),
    )
  }
  return { conversaId, insercoes }
}

/** Grava uma abordagem (com a conversa) e, se houver, a resposta e a recusa do lead. */
export async function abordar(
  c: CenarioDeSaude,
  instante: number,
  desfecho: Desfecho = 'nada',
): Promise<string> {
  const { conversaId, insercoes } = insercoesDaAbordagem(c, instante, desfecho)
  await daConta(c.d1, c.contaId).lote([insercoes[0], ...insercoes.slice(1)])
  return conversaId
}

/**
 * Grava várias abordagens com o mesmo desfecho, uma a cada 2 minutos a partir de `inicio`, num
 * lote só: uma ida ao banco em vez de uma por linha (gravadas uma a uma, 40 abordagens passavam
 * dos 5 s do teste no CI, #195).
 */
export async function abordarVarias(
  c: CenarioDeSaude,
  inicio: number,
  quantas: number,
  desfecho: Desfecho = 'nada',
): Promise<number> {
  const insercoes = Array.from(
    { length: quantas },
    (_, i) => insercoesDaAbordagem(c, inicio + i * 120_000, desfecho).insercoes,
  ).flat()
  const [primeira, ...demais] = insercoes
  if (primeira) await daConta(c.d1, c.contaId).lote([primeira, ...demais])
  return inicio + quantas * 120_000
}

export async function estadoDe(c: CenarioDeSaude) {
  return daConta(c.d1, c.contaId).primeiro(estadosDeEnvioDosVendedores)
}

export async function eventosDe(
  c: CenarioDeSaude,
  tipo: (typeof eventosDeSaude.$inferSelect)['tipo'],
) {
  const linhas = await daConta(c.d1, c.contaId).selecionar(eventosDeSaude)
  return linhas.filter((l) => l.tipo === tipo)
}
