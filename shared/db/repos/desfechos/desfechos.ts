// Desfechos (RF32 a RF34, RF39 a RF41, RF75): as reuniões que o agente marca. Base da M0.3; o E6
// (agenda) e o E7 (responsáveis) completam. Fala com o banco só por `daConta`.
//
// Duas visões (RF2): a do gestor, que vê tudo da conta, e a do responsável, que vê e conduz só o
// que é dele. Na visão do responsável, toda leitura e alteração sai com `responsavel_id = ?`
// embutido, como o filtro de conta da camada com dono.
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, inArray, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdVendedor } from '../../../contratos/vendedor'
import {
  ESTADOS_ABERTOS_DO_DESFECHO,
  type MotivoDaReuniaoRuim,
  type ResultadoDoDesfecho,
} from '../../../contratos/desfecho'
import type { IdUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import { daConta, type Linha, type NovaLinhaDaConta } from '../../dono'
import { desfechos } from '../../esquema'
import { exigirDaConta } from '../referencias/referencias'

export type Desfecho = Linha<typeof desfechos>

/** Quem está olhando: o gestor (tudo da conta) ou um responsável (só o dele). */
export type VisaoDosDesfechos = { gestor: true } | { responsavelId: IdUsuarioDaConta }

export type NovoDesfecho = Omit<
  NovaLinhaDaConta<typeof desfechos>,
  'id' | 'criadoEm' | 'atualizadoEm'
> & { vendedorId: IdVendedor }

export interface ResultadoMarcado {
  resultado: ResultadoDoDesfecho
  /** Obrigatório em `reuniao_ruim` (RF75). */
  motivoDaReuniaoRuim?: MotivoDaReuniaoRuim | null
  /** Obrigatório em `perdeu` (RF41). */
  motivoDaPerda?: string | null
}

export class ResultadoInvalido extends Error {}

/** Confere o motivo que cada resultado exige. */
export function conferirResultado(marcado: ResultadoMarcado): void {
  if (marcado.resultado === 'reuniao_ruim' && !marcado.motivoDaReuniaoRuim) {
    throw new ResultadoInvalido('Reunião ruim exige o motivo.')
  }
  if (marcado.resultado === 'perdeu' && !marcado.motivoDaPerda?.trim()) {
    throw new ResultadoInvalido('Perdeu exige o motivo.')
  }
}

export function repositorioDeDesfechos(d1: D1Database, contaId: IdConta, visao: VisaoDosDesfechos) {
  const escopo = daConta(d1, contaId)

  /** Junta o filtro da visão: na do responsável, só o que é dele. */
  function daVisao(onde?: SQL): SQL | undefined {
    if ('gestor' in visao) return onde
    const dele = eq(desfechos.responsavelId, visao.responsavelId)
    return onde ? (and(dele, onde) as SQL) : dele
  }

  return {
    /** Do mais novo ao mais antigo pela hora marcada. */
    async listar(): Promise<Desfecho[]> {
      return escopo.selecionar(desfechos, daVisao()).orderBy(desc(desfechos.inicioEm))
    },

    async obter(id: string): Promise<Desfecho | null> {
      return escopo.primeiro(desfechos, daVisao(eq(desfechos.id, id)))
    },

    /**
     * Grava o desfecho. Só o gestor (ou o motor, que age pela conta) cria: o responsável recebe o
     * que a roleta lhe dá. Todo id informado precisa ser desta conta (`ReferenciaForaDaConta`).
     *
     * Idempotente (o evento do motor chega "pelo menos uma vez"): se a conversa já tem um desfecho
     * aberto, ou o evento da agenda já foi gravado, devolve o que existe sem gravar outro.
     */
    async criar(novo: NovoDesfecho, agora: Instante): Promise<Desfecho> {
      if (!('gestor' in visao)) throw new Error('Só a conta cria desfechos.')
      await exigirDaConta(escopo, {
        vendedorId: novo.vendedorId,
        leadId: novo.leadId,
        conversaId: novo.conversaId,
        agendaId: novo.agendaId,
        desfechoId: novo.remarcadoDe,
        usuarios: [novo.responsavelId, novo.resultadoPor],
      })
      const [linha] = await escopo
        .inserir(desfechos, {
          ...novo,
          id: crypto.randomUUID(),
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      if (linha) return linha
      const existente =
        (novo.conversaId
          ? await escopo.primeiro(
              desfechos,
              and(
                eq(desfechos.conversaId, novo.conversaId),
                inArray(desfechos.estado, [...ESTADOS_ABERTOS_DO_DESFECHO]),
              ),
            )
          : null) ??
        (novo.eventoExternoId
          ? await escopo.primeiro(desfechos, eq(desfechos.eventoExternoId, novo.eventoExternoId))
          : null)
      if (!existente) throw new Error('O desfecho não foi gravado.')
      return existente
    },

    /** Marca o resultado (RF41, RF75). `false` se o desfecho não existe nesta visão. */
    async marcarResultado(
      id: string,
      marcado: ResultadoMarcado,
      por: IdUsuarioDaConta,
      agora: Instante,
    ): Promise<boolean> {
      conferirResultado(marcado)
      await exigirDaConta(escopo, { usuarios: [por] })
      const linhas = await escopo
        .atualizar(
          desfechos,
          {
            resultado: marcado.resultado,
            motivoDaReuniaoRuim:
              marcado.resultado === 'reuniao_ruim' ? (marcado.motivoDaReuniaoRuim ?? null) : null,
            motivoDaPerda: marcado.resultado === 'perdeu' ? (marcado.motivoDaPerda ?? null) : null,
            resultadoEm: agora,
            resultadoPor: por,
            estado: 'encerrado',
            atualizadoEm: agora,
          },
          daVisao(eq(desfechos.id, id)),
        )
        .returning({ id: desfechos.id })
      return linhas.length > 0
    },
  }
}
