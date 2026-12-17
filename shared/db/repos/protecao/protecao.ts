// Proteção dos leads: lista de bloqueio global e reserva de lead. As duas tabelas são globais (sem
// dono): valem para todas as contas, e a unicidade é garantida pelo banco (chave primária no
// telefone). Ninguém vê quem reservou o quê: as funções respondem só "livre", "sua" ou "de outra".
// Reutilizado pela busca (T13), campanha (T20), conversas (T21) e ciclo da reserva (T43).
//
// Regras (`docs/prd.md`, seção 4):
// - Os 7 dias completos da abordagem (`reservadaEm`) seguram o lead em qualquer situação: nem
//   `liberar` nem um prazo menor soltam o lead antes disso (decisão do fundador, T43).
// - `ativa`: 7 dias para quem abordou primeiro (`expiraEm`). Vencida e sem resposta, volta à busca.
// - `em_conversa`: segue reservada enquanto a conversa estiver ativa. Com `expiraEm` nulo, não
//   vence; quem cuida da conversa pode pôr um prazo ou liberar quando ela acabar.
// - `fechada`: sai da busca de todos (inclusive de quem fechou) por 30 dias contados da venda;
//   depois, vence como as demais. Reserva fechada antiga, sem prazo, ganha os 30 dias na rotina de
//   manutenção.
//
// Telefones: só dígitos, com DDI (celular `5511987654321`, fixo `551133334444`). Toda entrada passa por `telefoneDeComparacao`,
// para que bloqueio, reserva e busca comparem o número no mesmo formato, venha ele do Google Maps
// (`+55 11 98765-4321`), do aviso do WhatsApp (às vezes sem o nono dígito) ou do banco.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, gt, inArray, isNotNull, isNull, lte, ne, or, type SQL } from 'drizzle-orm'
import type { EstadoDaReserva, MotivoDeBloqueio } from '../../../contratos/campanha'
import type { IdConta } from '../../../contratos/conta'
import type { MotivoDaSupressao } from '../../../contratos/receita'
import { daConta as escopoDaConta, global } from '../../dono'
import {
  DURACAO_DA_RESERVA_MS,
  fimDaReservaFechada,
  fimDosSeteDias,
  novaReserva,
} from '../../../regras/reserva'
import { normalizarTelefone } from '../../../places/telefone'
import { normalizarCelular } from '../../../regras/telefone'
import { bloqueios, cnpjsSuprimidos, conversas, reservas } from '../../esquema'

/** Duração da reserva de quem abordou primeiro (regra oficial em `shared/regras/reserva.ts`). */
export { DURACAO_DA_RESERVA_MS }

/**
 * Formato único de comparação, igual para celular e fixo: só dígitos, com DDI.
 * - Celular brasileiro: o formato da regra oficial (`normalizarCelular`), `55` + DDD + 9 dígitos.
 *   O que o WhatsApp devolve sem o nono dígito (`55` + DDD + 8 dígitos fora da faixa dos fixos,
 *   que começam em 2 a 5) ganha o 9.
 * - Fixo brasileiro: `55` + DDD + 8 dígitos, venha ele com ou sem DDI, com pontuação ou com o zero
 *   de discagem (`normalizarTelefone` em `shared/places/telefone.ts`, o mesmo formato que a busca
 *   grava no lead). Assim o fixo bloqueado ou reservado casa com o fixo da busca.
 * - Qualquer outro número fica só com os dígitos.
 */
export function telefoneDeComparacao(telefone: string): string {
  const celular = normalizarCelular(telefone)
  if (celular) return celular
  const digitos = telefone.replace(/\D/g, '')
  const semNono = /^55(\d{2})([016-9]\d{7})$/.exec(digitos)
  if (semNono) {
    const comNono = normalizarCelular(`55${semNono[1]}9${semNono[2]}`)
    if (comNono) return comNono
  }
  return normalizarTelefone(telefone) ?? digitos
}

/** D1 aceita no máximo 100 parâmetros por consulta: listas maiores vão em partes. */
const PARTE = 90

function emPartes<T>(lista: T[]): T[][] {
  const partes: T[][] = []
  for (let i = 0; i < lista.length; i += PARTE) partes.push(lista.slice(i, i + PARTE))
  return partes
}

/** Formatos de comparação, sem repetir, e de volta para os telefones como foram pedidos. */
function normalizados(telefones: string[]): { unicos: string[]; pedidos: Map<string, string[]> } {
  const pedidos = new Map<string, string[]>()
  for (const telefone of telefones) {
    if (!telefone) continue
    const chave = telefoneDeComparacao(telefone)
    if (!chave) continue
    pedidos.set(chave, [...(pedidos.get(chave) ?? []), telefone])
  }
  return { unicos: [...pedidos.keys()], pedidos }
}

/**
 * Reserva que ainda segura o lead no instante `agora`: sem prazo, com prazo no futuro ou dentro
 * dos 7 dias completos da abordagem (nesse período nada solta o lead).
 */
function vigente(agora: number): SQL {
  return or(
    isNull(reservas.expiraEm),
    gt(reservas.expiraEm, agora),
    gt(reservas.reservadaEm, agora - DURACAO_DA_RESERVA_MS),
  ) as SQL
}

/**
 * Reserva vencida: pode passar para outra conta (ou ser renovada pela mesma). Vale também para a
 * `fechada` depois dos 30 dias; a fechada antiga, sem prazo, não vence.
 */
function vencida(agora: number): SQL {
  return and(
    isNotNull(reservas.expiraEm),
    lte(reservas.expiraEm, agora),
    lte(reservas.reservadaEm, agora - DURACAO_DA_RESERVA_MS),
  ) as SQL
}

export function repositorioDeBloqueios(d1: D1Database) {
  const escopo = global(d1)

  return {
    /**
     * Põe o número na lista de bloqueio. Permanente e idempotente: se já estava bloqueado, nada
     * muda e devolve `false`.
     *
     * Com `cnpj` (o lead tem CNPJ: veio da Receita ou foi enriquecido por ela), o CNPJ entra em
     * `cnpjs_suprimidos` no mesmo lote, atômico (R5.4): o pedido de parar tira a empresa da busca
     * da Receita de todas as contas. Repetir não muda o motivo nem a data da primeira supressão.
     */
    async bloquear(
      telefone: string,
      motivo: MotivoDeBloqueio,
      origemConta: IdConta | null,
      agora: number,
      supressao?: { cnpj: string; motivo: MotivoDaSupressao },
    ): Promise<boolean> {
      const insercao = escopo
        .inserir(bloqueios, {
          telefone: telefoneDeComparacao(telefone),
          motivo,
          origemConta,
          criadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      if (!supressao) return (await insercao).length > 0
      const [inseridas] = await escopo.lote([
        insercao,
        escopo
          .inserir(cnpjsSuprimidos, {
            cnpj: supressao.cnpj,
            motivo: supressao.motivo,
            criadoEm: agora,
          })
          .onConflictDoNothing(),
      ])
      return inseridas.length > 0
    },

    /**
     * Tira o número da lista, só se o bloqueio foi gerado por `origemConta` (o lead que recusou
     * aquela conta voltou com interesse claro na oferta dela). Bloqueio de outra conta, pedido de
     * remoção ou administrativo de outra origem não é desfeito. Devolve se tirou.
     */
    async desbloquear(telefone: string, origemConta: IdConta): Promise<boolean> {
      const apagadas = await escopo
        .apagar(
          bloqueios,
          and(
            eq(bloqueios.telefone, telefoneDeComparacao(telefone)),
            eq(bloqueios.origemConta, origemConta),
            eq(bloqueios.motivo, 'recusa'),
          ) as SQL,
        )
        .returning()
      return apagadas.length > 0
    },

    async estaBloqueado(telefone: string): Promise<boolean> {
      return (
        (await escopo.contar(bloqueios, eq(bloqueios.telefone, telefoneDeComparacao(telefone)))) > 0
      )
    },

    /** Quais dos números estão bloqueados (como foram pedidos). */
    async bloqueados(telefones: string[]): Promise<Set<string>> {
      const { unicos, pedidos } = normalizados(telefones)
      const achados = new Set<string>()
      for (const parte of emPartes(unicos)) {
        const linhas = await escopo.selecionarCampos(
          { telefone: bloqueios.telefone },
          bloqueios,
          inArray(bloqueios.telefone, parte),
        )
        for (const linha of linhas)
          for (const pedido of pedidos.get(linha.telefone) ?? []) achados.add(pedido)
      }
      return achados
    },
  }
}

export type SituacaoDaReserva = 'livre' | 'sua' | 'de_outra'

export function repositorioDeReservas(d1: D1Database) {
  const escopo = global(d1)

  async function dono(telefone: string, agora: number): Promise<IdConta | null> {
    const reserva = await escopo.primeiro(
      reservas,
      and(eq(reservas.telefone, telefoneDeComparacao(telefone)), vigente(agora)),
    )
    return reserva?.reservadaPor ?? null
  }

  /** Altera só a reserva da própria conta; devolve se alguma linha mudou. */
  async function alterarASua(
    telefone: string,
    contaId: IdConta,
    valores: { estado: EstadoDaReserva; expiraEm: number | null },
  ): Promise<boolean> {
    const alteradas = await escopo
      .atualizar(
        reservas,
        valores,
        and(
          eq(reservas.telefone, telefoneDeComparacao(telefone)),
          eq(reservas.reservadaPor, contaId),
        ) as SQL,
      )
      .returning()
    return alteradas.length > 0
  }

  return {
    /**
     * Reserva o lead para a conta por 7 dias, de forma atômica. Devolve `true` se, ao final, a
     * reserva vigente é da conta (nova, renovada depois de vencer, ou já era dela) e `false` se
     * outra conta o segura. Duas contas tentando ao mesmo tempo: só uma fica com ele (a chave
     * primária no telefone e o `on conflict ... where` resolvem dentro do banco).
     */
    async reservar(telefone: string, contaId: IdConta, agora: number): Promise<boolean> {
      const nova = {
        telefone: telefoneDeComparacao(telefone),
        reservadaPor: contaId,
        ...novaReserva(agora),
      }
      await escopo.inserir(reservas, nova).onConflictDoUpdate({
        target: reservas.telefone,
        set: {
          reservadaPor: nova.reservadaPor,
          estado: nova.estado,
          reservadaEm: nova.reservadaEm,
          expiraEm: nova.expiraEm,
        },
        setWhere: vencida(agora),
      })
      return (await dono(telefone, agora)) === contaId
    },

    /** Situação do número para a conta, sem revelar quem reservou. */
    async situacao(telefone: string, contaId: IdConta, agora: number): Promise<SituacaoDaReserva> {
      const quem = await dono(telefone, agora)
      if (quem === null) return 'livre'
      return quem === contaId ? 'sua' : 'de_outra'
    },

    /**
     * Números que não podem aparecer na busca da conta: reservados por outra conta (vigentes) e
     * fechados por qualquer conta, inclusive ela mesma, enquanto a reserva fechada não vence.
     */
    async foraDaBuscaDa(
      contaId: IdConta,
      telefones: string[],
      agora: number,
    ): Promise<Set<string>> {
      const { unicos, pedidos } = normalizados(telefones)
      const achados = new Set<string>()
      for (const parte of emPartes(unicos)) {
        const linhas = await escopo.selecionarCampos(
          { telefone: reservas.telefone },
          reservas,
          and(
            inArray(reservas.telefone, parte),
            or(
              and(eq(reservas.estado, 'fechada'), vigente(agora)),
              and(ne(reservas.reservadaPor, contaId), vigente(agora)),
            ),
          ),
        )
        for (const linha of linhas)
          for (const pedido of pedidos.get(linha.telefone) ?? []) achados.add(pedido)
      }
      return achados
    },

    /** O lead respondeu: a reserva segue enquanto a conversa estiver ativa (`expiraEm` nulo = sem prazo). */
    marcarEmConversa(telefone: string, contaId: IdConta, expiraEm: number | null = null) {
      return alterarASua(telefone, contaId, { estado: 'em_conversa', expiraEm })
    },

    /** Venda fechada: o lead sai da busca de todos por 30 dias, contados de `agora`. */
    fechar(telefone: string, contaId: IdConta, agora: number) {
      return alterarASua(telefone, contaId, {
        estado: 'fechada',
        expiraEm: fimDaReservaFechada(agora),
      })
    },

    /**
     * A conta abre mão do lead (conversa encerrada por silêncio, recusa, lead perdido). A reserva
     * vale sempre os 7 dias completos da abordagem: se a abordagem aconteceu (a conversa da conta
     * tem `abordadoEm`), a reserva passa a `ativa` com prazo no fim dos 7 dias e só então volta à
     * busca (a rotina de manutenção apaga a vencida). Se a abordagem nunca saiu (o motor soltando a
     * reserva que fez no ciclo), a reserva é apagada na hora. Devolve se algo mudou.
     */
    async liberar(telefone: string, contaId: IdConta): Promise<boolean> {
      const numero = telefoneDeComparacao(telefone)
      const daConta = and(eq(reservas.telefone, numero), eq(reservas.reservadaPor, contaId)) as SQL
      const reserva = await escopo.primeiro(reservas, daConta)
      if (!reserva) return false
      const conversa = await escopoDaConta(d1, contaId).primeiro(
        conversas,
        and(eq(conversas.telefone, numero), isNotNull(conversas.abordadoEm)) as SQL,
      )
      const comoFoiLida = and(
        daConta,
        eq(reservas.estado, reserva.estado),
        eq(reservas.reservadaEm, reserva.reservadaEm),
      ) as SQL
      if (!conversa?.abordadoEm) {
        return (await escopo.apagar(reservas, comoFoiLida).returning()).length > 0
      }
      const prazo = Math.max(fimDosSeteDias(reserva), conversa.abordadoEm + DURACAO_DA_RESERVA_MS)
      // Quem solta acabou de mexer na conversa (encerrou por silêncio, recusa ou perdido): esse
      // horário diz se os 7 dias já passaram. Se passaram, a reserva sai na hora.
      const mexidaEm = Math.max(conversa.encerradaEm ?? 0, conversa.atualizadoEm)
      if (mexidaEm >= prazo) {
        return (await escopo.apagar(reservas, comoFoiLida).returning()).length > 0
      }
      if (reserva.estado === 'ativa' && reserva.expiraEm === prazo) return false
      const alteradas = await escopo
        .atualizar(reservas, { estado: 'ativa', expiraEm: prazo }, comoFoiLida)
        .returning()
      return alteradas.length > 0
    },
  }
}
