// Devoluções de Pix feitas à mão pelo fundador (`devolucoes_de_pix`): a fila única. O Pix
// Automático da Woovi cobra sempre o valor da recorrência: desconto em Pix vira devolução. Quem tem
// o fato grava a pendência aqui (a oferta de permanência), o fundador devolve no painel da Woovi e
// marca "Já devolvi" na lista de Alertas.
//
// A oferta de permanência guarda o ciclo das parcelas em `descontos_de_permanencia` (prevista,
// aplicada, cancelada). A pendência da devolução da parcela do Pix mora só aqui, com a origem
// `desconto_de_permanencia` e a `referencia` no id da parcela; nada daqui muda a parcela.
//
// Regras que valem para toda origem:
// - Uma linha por fato (`origem` + `referencia`): repetir quem grava não duplica.
// - A devolução nunca é reembolso: não marca o pagamento como devolvido nem encerra a assinatura.
//   O aviso da Woovi dessa devolução fecha a linha (`fecharPeloAvisoDaWoovi`), sem Telegram.
// - Reembolso do pagamento inteiro pelo painel cancela as pendentes dele e desconta as já feitas
//   (`descontoJaDevolvido`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, inArray, sum, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type {
  EstadoDaDevolucaoDePix,
  FormaDaDevolucaoDePix,
  OrigemDaDevolucaoDePix,
} from '../../../contratos/devolucao'
import type { Instante } from '../../../contratos/tempo'
import { daConta, entreContas, global, type Linha } from '../../dono'
import {
  acoesAdministrativas,
  descontosDePermanencia,
  devolucoesDePix,
  pagamentos,
  usuarios,
} from '../../esquema'

export type DevolucaoDePix = Linha<typeof devolucoesDePix>

const PENDENTES: EstadoDaDevolucaoDePix[] = ['aguardando_parcela', 'a_devolver']

export function repositorioDeDevolucoes(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  /** As devoluções das parcelas da permanência deste adicional, nos estados pedidos. */
  async function doAdicional(
    adicionalId: string,
    estados: EstadoDaDevolucaoDePix[],
  ): Promise<DevolucaoDePix[]> {
    const parcelas = await escopo.selecionarCampos(
      { id: descontosDePermanencia.id },
      descontosDePermanencia,
      eq(descontosDePermanencia.adicionalId, adicionalId),
    )
    if (parcelas.length === 0) return []
    return escopo.selecionar(
      devolucoesDePix,
      and(
        eq(devolucoesDePix.origem, 'desconto_de_permanencia'),
        inArray(
          devolucoesDePix.referencia,
          parcelas.map((p) => p.id),
        ),
        inArray(devolucoesDePix.estado, estados),
      ) as SQL,
    )
  }

  return {
    /** Grava a pendência. `true` se entrou agora; `false` se o fato já tinha linha. */
    async registrar(dados: {
      origem: OrigemDaDevolucaoDePix
      referencia: string
      estado: 'aguardando_parcela' | 'a_devolver'
      valorCentavos: number | null
      pagamentoId: string | null
      agora: Instante
    }): Promise<boolean> {
      const novas = await escopo
        .inserir(devolucoesDePix, {
          id: crypto.randomUUID(),
          origem: dados.origem,
          referencia: dados.referencia,
          estado: dados.estado,
          valorCentavos: dados.valorCentavos,
          pagamentoId: dados.pagamentoId,
          criadoEm: dados.agora,
          atualizadoEm: dados.agora,
        })
        .onConflictDoNothing()
        .returning()
      return novas.length > 0
    },

    obter(origem: OrigemDaDevolucaoDePix, referencia: string): Promise<DevolucaoDePix | null> {
      return escopo.primeiro(
        devolucoesDePix,
        and(eq(devolucoesDePix.origem, origem), eq(devolucoesDePix.referencia, referencia)),
      )
    },

    /** A parcela que esperava cair caiu: passa a "a devolver", com o valor dela. */
    async parcelaCaiu(
      id: string,
      pagamento: { id: string; valorCentavos: number },
      agora: Instante,
    ): Promise<boolean> {
      const feitas = await escopo
        .atualizar(
          devolucoesDePix,
          {
            estado: 'a_devolver',
            pagamentoId: pagamento.id,
            valorCentavos: pagamento.valorCentavos,
            atualizadoEm: agora,
          },
          and(eq(devolucoesDePix.id, id), eq(devolucoesDePix.estado, 'aguardando_parcela')),
        )
        .returning({ id: devolucoesDePix.id })
      return feitas.length > 0
    },

    /**
     * Soma do que já foi devolvido à mão de um pagamento, de todas as origens (o reembolso devolve
     * só o resto).
     */
    async descontoJaDevolvido(pagamentoId: string): Promise<number> {
      const [linha] = await escopo.selecionarCampos(
        { total: sum(devolucoesDePix.valorCentavos) },
        devolucoesDePix,
        and(eq(devolucoesDePix.pagamentoId, pagamentoId), eq(devolucoesDePix.estado, 'devolvida')),
      )
      return Number(linha?.total ?? 0)
    },

    /**
     * O pagamento foi reembolsado inteiro: as pendências dele (de todas as origens, inclusive a
     * parcela da permanência) não têm mais o que devolver.
     */
    async cancelarDoPagamento(pagamentoId: string, agora: Instante): Promise<number> {
      const feitas = await escopo
        .atualizar(
          devolucoesDePix,
          { estado: 'cancelada', atualizadoEm: agora },
          and(
            eq(devolucoesDePix.pagamentoId, pagamentoId),
            inArray(devolucoesDePix.estado, PENDENTES),
          ),
        )
        .returning({ id: devolucoesDePix.id })
      return feitas.length
    },

    /**
     * Aviso de devolução da Woovi para um pagamento desta conta: se o valor bate com uma devolução
     * pendente (ou já marcada) desse pagamento, é ela. Fecha a pendente e devolve `true`; o aviso
     * não é reembolso. `false`: não é devolução de desconto (segue o caminho de sempre).
     */
    async fecharPeloAvisoDaWoovi(
      pagamento: { id: string; valorCentavos: number },
      valorDevolvidoCentavos: number | null,
      agora: Instante,
    ): Promise<boolean> {
      // Sem o valor não dá para saber se é o desconto: segue o caminho de sempre (o fundador confere).
      if (valorDevolvidoCentavos === null) return false
      const linhas = await escopo.selecionar(
        devolucoesDePix,
        and(
          eq(devolucoesDePix.pagamentoId, pagamento.id),
          inArray(devolucoesDePix.estado, ['a_devolver', 'devolvida']),
        ),
      )
      const casada = linhas.find((l) => l.valorCentavos === valorDevolvidoCentavos)
      if (!casada) return false
      // Devolver o valor inteiro do pagamento é reembolso, não desconto.
      if (valorDevolvidoCentavos >= pagamento.valorCentavos) return false
      if (casada.estado === 'a_devolver') {
        await escopo.atualizar(
          devolucoesDePix,
          { estado: 'devolvida', forma: 'aviso_da_woovi', devolvidaEm: agora, atualizadoEm: agora },
          and(eq(devolucoesDePix.id, casada.id), eq(devolucoesDePix.estado, 'a_devolver')),
        )
      }
      return true
    },

    /**
     * Aviso de devolução da Woovi para um pagamento de vendedor adicional: se o valor é o de uma
     * devolução do desconto de permanência desse adicional (pendente ou já marcada pelo painel), é
     * a devolução esperada. Fecha a pendência e devolve `true`, sem alerta. A pendência do
     * adicional não aponta para o pagamento (a chave estrangeira é de `pagamentos`): o casamento é
     * pelas parcelas do adicional e pelo valor.
     */
    async fecharDescontoDoAdicionalPeloAviso(
      pagamento: { adicionalId: string; valorCentavos: number },
      valorDevolvidoCentavos: number | null,
      agora: Instante,
    ): Promise<boolean> {
      // Sem o valor, ou devolvendo tudo (é reembolso), segue o caminho de sempre.
      if (valorDevolvidoCentavos === null || valorDevolvidoCentavos >= pagamento.valorCentavos)
        return false
      const casadas = (
        await doAdicional(pagamento.adicionalId, ['a_devolver', 'devolvida'])
      ).filter((l) => l.valorCentavos === valorDevolvidoCentavos)
      const casada = casadas.find((l) => l.estado === 'a_devolver') ?? casadas[0]
      if (!casada) return false
      if (casada.estado === 'a_devolver') {
        await escopo.atualizar(
          devolucoesDePix,
          { estado: 'devolvida', forma: 'aviso_da_woovi', devolvidaEm: agora, atualizadoEm: agora },
          and(eq(devolucoesDePix.id, casada.id), eq(devolucoesDePix.estado, 'a_devolver')),
        )
      }
      return true
    },

    /**
     * Desconto de permanência deste adicional já devolvido à mão depois de `pagoEm` (o maior, nunca
     * a soma): a ligação com o pagamento do adicional é pela data, então na dúvida devolve menos,
     * nunca a mais.
     */
    async descontoDoAdicionalJaDevolvido(adicionalId: string, pagoEm: Instante): Promise<number> {
      const devolvidas = await doAdicional(adicionalId, ['devolvida'])
      return devolvidas
        .filter((l) => l.devolvidaEm !== null && l.devolvidaEm >= pagoEm)
        .reduce((maior, l) => Math.max(maior, l.valorCentavos ?? 0), 0)
    },

    async listar(): Promise<DevolucaoDePix[]> {
      return escopo.selecionar(devolucoesDePix).orderBy(asc(devolucoesDePix.criadoEm))
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Painel administrativo e rotinas (todas as contas)
// ---------------------------------------------------------------------------------------------

export interface DevolucaoNoPainel {
  id: string
  contaId: IdConta
  nome: string | null
  email: string | null
  origem: OrigemDaDevolucaoDePix
  referencia: string
  estado: 'aguardando_parcela' | 'a_devolver'
  valorCentavos: number | null
  pagamentoId: string | null
  /** Quanto o pagamento a devolver custou ao cliente. */
  pagoCentavos: number | null
  /** Quando a parcela a devolver foi paga. */
  pagoEm: Instante | null
  criadoEm: Instante
  /** Desde quando está nesse estado (para o selo de atraso dos 2 dias úteis). */
  desde: Instante
}

/**
 * Pendências de devolução, da mais antiga para a mais nova. `estados`: por padrão as duas; os alertas
 * pedem só `a_devolver`.
 */
export async function devolucoesPendentes(
  d1: D1Database,
  opcoes: { limite?: number; estados?: EstadoDaDevolucaoDePix[] } = {},
): Promise<DevolucaoNoPainel[]> {
  const plataforma = entreContas(d1, 'painel administrativo: devoluções de Pix a fazer à mão')
  const linhas = await plataforma
    .selecionar(devolucoesDePix, inArray(devolucoesDePix.estado, opcoes.estados ?? PENDENTES))
    .orderBy(asc(devolucoesDePix.criadoEm))
    .limit(opcoes.limite ?? 100)
  if (linhas.length === 0) return []
  const ids = [...new Set(linhas.map((l) => l.contaId))]
  const pagamentosIds = linhas.map((l) => l.pagamentoId).filter((id): id is string => id !== null)
  const [pessoas, pagos] = await Promise.all([
    global(d1).selecionarCampos(
      { id: usuarios.id, nome: usuarios.nome, email: usuarios.email },
      usuarios,
      inArray(usuarios.id, ids),
    ),
    pagamentosIds.length
      ? plataforma.selecionarCampos(
          { id: pagamentos.id, pagoEm: pagamentos.pagoEm, valorCentavos: pagamentos.valorCentavos },
          pagamentos,
          inArray(pagamentos.id, pagamentosIds),
        )
      : Promise.resolve([]),
  ])
  const pessoa = new Map(pessoas.map((p) => [p.id, p]))
  const pago = new Map(pagos.map((p) => [p.id, p]))
  return linhas.map((l) => ({
    id: l.id,
    contaId: l.contaId,
    nome: pessoa.get(l.contaId)?.nome ?? null,
    email: pessoa.get(l.contaId)?.email ?? null,
    origem: l.origem,
    referencia: l.referencia,
    estado: l.estado as DevolucaoNoPainel['estado'],
    valorCentavos: l.valorCentavos,
    pagamentoId: l.pagamentoId,
    pagoCentavos: l.pagamentoId ? (pago.get(l.pagamentoId)?.valorCentavos ?? null) : null,
    pagoEm: l.pagamentoId ? (pago.get(l.pagamentoId)?.pagoEm ?? null) : null,
    criadoEm: l.criadoEm,
    desde: l.atualizadoEm,
  }))
}

export type ResultadoDaMarcacao = 'devolvida' | 'ja_devolvida' | 'nao_encontrada' | 'ainda_nao_caiu'

/**
 * "Já devolvi" no painel: a linha passa a devolvida e a ação fica na auditoria, no mesmo lote. Só
 * a pendente "a devolver" (a parcela já caiu) aceita; repetir não muda nada.
 */
export async function marcarDevolvida(
  d1: D1Database,
  dados: {
    id: string
    autor: IdConta
    agora: Instante
    justificativa?: string
    /** `pela_woovi`: o botão do painel já devolveu na Woovi. Padrão: `manual` ("Já devolvi"). */
    forma?: Extract<FormaDaDevolucaoDePix, 'manual' | 'pela_woovi'>
  },
): Promise<ResultadoDaMarcacao> {
  const plataforma = entreContas(d1, 'painel administrativo: "Já devolvi" numa devolução de Pix')
  const [linha] = await plataforma
    .selecionar(devolucoesDePix, eq(devolucoesDePix.id, dados.id))
    .limit(1)
  if (!linha) return 'nao_encontrada'
  if (linha.estado === 'devolvida') return 'ja_devolvida'
  if (linha.estado !== 'a_devolver') return 'ainda_nao_caiu'
  const condicao = and(
    eq(devolucoesDePix.id, linha.id),
    eq(devolucoesDePix.estado, 'a_devolver'),
  ) as SQL
  const idDaAcao = crypto.randomUUID()
  const [alteradas] = await plataforma.lote([
    plataforma
      .atualizar(
        devolucoesDePix,
        {
          estado: 'devolvida',
          forma: dados.forma ?? 'manual',
          devolvidaEm: dados.agora,
          devolvidaPor: dados.autor,
          atualizadoEm: dados.agora,
        },
        condicao,
      )
      .returning({ id: devolucoesDePix.id }),
    global(d1).inserir(acoesAdministrativas, {
      id: idDaAcao,
      tipo: 'registrar_devolucao_de_pix',
      contaAlvo: linha.contaId,
      detalhe: {
        ...(dados.justificativa ? { justificativa: dados.justificativa } : {}),
        ...(dados.forma === 'pela_woovi' ? { pelaWoovi: true } : {}),
        origem: linha.origem,
        referencia: linha.referencia,
        valorCentavos: linha.valorCentavos,
        pagamentoId: linha.pagamentoId,
      },
      autor: dados.autor,
      criadoEm: dados.agora,
    }),
  ])
  if ((alteradas as unknown[]).length === 0) {
    // Outro clique passou na frente: a auditoria deste não vale.
    await global(d1).apagar(acoesAdministrativas, eq(acoesAdministrativas.id, idDaAcao))
    return 'ja_devolvida'
  }
  return 'devolvida'
}
