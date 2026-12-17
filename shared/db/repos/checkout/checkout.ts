// Pagamentos do checkout da fase A (RF7, RF52; E9.1) em `pagamentos_do_checkout`. Implementa
// `RegistroDoCheckout` (`shared/contratos/checkout.ts`); as regras (valor da tabela, mesmo pedido,
// confirmação repetida) ficam em `shared/pagamento/checkout.ts`. Fala com o banco só por `daConta`.
//
// As travas que a porta promete ficam no banco, não na leitura antes da escrita:
// - `abrir`: o novo entra na `posicao` seguinte à do anterior, e o índice único parcial
//   (`conta_id`, `posicao`, fora os `descartada`) recusa o segundo de dois cliques ao mesmo tempo;
//   no mesmo lote, um `update` que só casa se a conta já tiver um `paga` tenta pôr o novo em `paga`
//   e bate no índice `pagamentos_do_checkout_pago_uq`, desfazendo o lote inteiro;
// - `descartar`: grava fora da sequência (o índice da posição não vale para `descartada`), e o id
//   repetido não faz nada;
// - `trocarEstado`: o `update` só casa se o estado ainda for `de`, e para `paga` só sem outro `paga`
//   na conta (além do índice parcial `pagamentos_do_checkout_pago_uq`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, eq, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm'
import type {
  MandatosPendentesEntreContas,
  PagamentoDoCheckout,
  RegistroDoCheckout,
} from '../../../contratos/checkout'
import type { IdConta } from '../../../contratos/conta'
import { daConta, entreContas, type Linha } from '../../dono'
import { pagamentosDoCheckout } from '../../esquema'

type Linhas = Linha<typeof pagamentosDoCheckout>

function pagamento(linha: Linhas): PagamentoDoCheckout {
  return {
    id: linha.id,
    pedido: {
      plano: linha.plano,
      meio: linha.meio,
      agentesAdicionais: linha.agentesAdicionais,
      pacotesDeEmpresasExtras: linha.pacotesDeEmpresasExtras,
    },
    valorCentavos: linha.valorCentavos,
    estado: linha.estado,
    criadoEm: linha.criadoEm,
    pix:
      linha.pixCopiaECola !== null && linha.pixExpiraEm !== null && linha.pixIdNoProvedor !== null
        ? {
            idNoProvedor: linha.pixIdNoProvedor,
            copiaECola: linha.pixCopiaECola,
            expiraEm: linha.pixExpiraEm,
            mandatoCanceladoEm: linha.pixMandatoCanceladoEm,
          }
        : null,
    cobrancaNoCartao: linha.cobrancaNoCartao,
  }
}

/** O erro (ou a causa dele, o Drizzle embrulha o do D1) é de chave única ou primária. */
function violouChaveUnica(erro: unknown): boolean {
  for (let atual = erro, i = 0; atual && i < 5; atual = (atual as Error).cause, i += 1) {
    if (/UNIQUE constraint failed/i.test(String((atual as Error).message ?? atual))) return true
  }
  return false
}

/** O registro no D1, com o que a rotina que cancela mandatos usa além da porta. */
export interface RegistroDoCheckoutNoBanco extends RegistroDoCheckout {
  /**
   * Os pagamentos com Pix cujo mandato ainda vale no provedor (não cancelado), inclusive os
   * `descartada`, do mais antigo ao mais novo.
   */
  mandatosVivos(): Promise<PagamentoDoCheckout[]>
}

export function registroDoCheckout(d1: D1Database, contaId: IdConta): RegistroDoCheckoutNoBanco {
  const escopo = daConta(d1, contaId)

  function linhaDe(p: PagamentoDoCheckout, posicao: number) {
    return {
      id: p.id,
      posicao,
      plano: p.pedido.plano,
      meio: p.pedido.meio,
      agentesAdicionais: p.pedido.agentesAdicionais,
      pacotesDeEmpresasExtras: p.pedido.pacotesDeEmpresasExtras,
      valorCentavos: p.valorCentavos,
      estado: p.estado,
      pixCopiaECola: p.pix?.copiaECola ?? null,
      pixExpiraEm: p.pix?.expiraEm ?? null,
      pixIdNoProvedor: p.pix?.idNoProvedor ?? null,
      pixMandatoCanceladoEm: p.pix?.mandatoCanceladoEm ?? null,
      cobrancaNoCartao: p.cobrancaNoCartao,
      criadoEm: p.criadoEm,
      atualizadoEm: p.criadoEm,
    }
  }

  return {
    async listar() {
      const linhas = await escopo
        .selecionar(pagamentosDoCheckout)
        .orderBy(asc(pagamentosDoCheckout.posicao), asc(pagamentosDoCheckout.criadoEm))
      return linhas.map(pagamento)
    },

    async abrir(novo, anteriorId) {
      let posicao = 1
      if (anteriorId !== null) {
        const anterior = await escopo.primeiro(
          pagamentosDoCheckout,
          eq(pagamentosDoCheckout.id, anteriorId),
        )
        // Um `descartada` nunca é "o mais novo".
        if (!anterior || anterior.estado === 'descartada') return false
        posicao = anterior.posicao + 1
      }
      // Se a conta já tem um `paga`, este `update` tenta pôr o novo em `paga` também e o índice
      // único parcial desfaz o lote inteiro: a trava não depende de ler antes.
      const comPagoNaConta = escopo.atualizar(
        pagamentosDoCheckout,
        { estado: 'paga' },
        and(
          eq(pagamentosDoCheckout.id, novo.id),
          sql`exists (select 1 from ${pagamentosDoCheckout} p
            where p.conta_id = ${contaId} and p.estado = 'paga')`,
        ) as SQL,
      )
      try {
        await escopo.lote([
          escopo.inserir(pagamentosDoCheckout, linhaDe(novo, posicao)),
          comPagoNaConta,
          // Na mesma escrita: o anterior ainda aberto vira `substituida`.
          ...(anteriorId === null
            ? []
            : [
                escopo.atualizar(
                  pagamentosDoCheckout,
                  { estado: 'substituida', atualizadoEm: novo.criadoEm },
                  and(
                    eq(pagamentosDoCheckout.id, anteriorId),
                    eq(pagamentosDoCheckout.estado, 'aguardando'),
                  ) as SQL,
                ),
              ]),
        ])
      } catch (erro) {
        // Outro pedido passou na frente (mesma posição) ou o id já existe.
        if (violouChaveUnica(erro)) return false
        throw erro
      }
      return true
    },

    async descartar(descartado) {
      // Fora da sequência: fica na posição do mais novo de agora, só para a ordem de `listar`.
      const [ultimo] = await escopo
        .selecionar(pagamentosDoCheckout)
        .orderBy(desc(pagamentosDoCheckout.posicao))
        .limit(1)
      await escopo
        .inserir(pagamentosDoCheckout, {
          ...linhaDe(descartado, ultimo?.posicao ?? 0),
          estado: 'descartada',
        })
        .onConflictDoNothing()
    },

    async trocarEstado(id, de, para) {
      const condicoes: SQL[] = [
        eq(pagamentosDoCheckout.id, id),
        eq(pagamentosDoCheckout.estado, de),
      ]
      if (para === 'paga') {
        condicoes.push(
          sql`not exists (select 1 from ${pagamentosDoCheckout} p
            where p.conta_id = ${contaId} and p.estado = 'paga')`,
        )
      }
      try {
        const trocados = await escopo
          .atualizar(
            pagamentosDoCheckout,
            { estado: para, atualizadoEm: Date.now() },
            and(...condicoes) as SQL,
          )
          .returning({ id: pagamentosDoCheckout.id })
        return trocados.length > 0
      } catch (erro) {
        if (violouChaveUnica(erro)) return false
        throw erro
      }
    },

    async mandatosVivos() {
      const linhas = await escopo
        .selecionar(
          pagamentosDoCheckout,
          and(
            isNotNull(pagamentosDoCheckout.pixIdNoProvedor),
            isNull(pagamentosDoCheckout.pixMandatoCanceladoEm),
          ) as SQL,
        )
        .orderBy(asc(pagamentosDoCheckout.posicao))
      return linhas.map(pagamento)
    },

    async registrarCobrancaNoCartao(id, idNoProvedor) {
      // Só a primeira vez: a resposta e o aviso podem chegar os dois.
      await escopo.atualizar(
        pagamentosDoCheckout,
        { cobrancaNoCartao: idNoProvedor, atualizadoEm: Date.now() },
        and(eq(pagamentosDoCheckout.id, id), isNull(pagamentosDoCheckout.cobrancaNoCartao)) as SQL,
      )
    },

    async marcarMandatoCancelado(id, em) {
      // Só a primeira vez: repetir não troca a data.
      await escopo.atualizar(
        pagamentosDoCheckout,
        { pixMandatoCanceladoEm: em, atualizadoEm: em },
        and(
          eq(pagamentosDoCheckout.id, id),
          isNotNull(pagamentosDoCheckout.pixIdNoProvedor),
          isNull(pagamentosDoCheckout.pixMandatoCanceladoEm),
        ) as SQL,
      )
    },
  }
}

/**
 * A conta dona de um pagamento do checkout, pelo id (que vai ao provedor como identificador). Só em
 * rotina da plataforma (aviso do provedor no motor), por `entreContas`.
 */
export async function contaDoPagamentoDoCheckout(
  d1: D1Database,
  pagamentoId: string,
): Promise<IdConta | null> {
  const [linha] = await entreContas(d1, 'cobrança: conta dona do pagamento do checkout')
    .selecionarCampos(
      { contaId: pagamentosDoCheckout.contaId },
      pagamentosDoCheckout,
      eq(pagamentosDoCheckout.id, pagamentoId),
    )
    .limit(1)
  return linha ? (linha.contaId as IdConta) : null
}

/**
 * As contas com mandato do Pix do checkout ainda não cancelado, para a rotina de cobrança conciliar
 * (`entreContas`). Usa o índice parcial `pagamentos_do_checkout_mandato_idx`.
 */
export function mandatosPendentesEntreContas(d1: D1Database): MandatosPendentesEntreContas {
  return {
    async contasComMandatoVivo() {
      const linhas = await entreContas(d1, 'cobrança: contas com mandato do Pix do checkout vivo')
        .selecionarCampos(
          { contaId: pagamentosDoCheckout.contaId },
          pagamentosDoCheckout,
          and(
            isNotNull(pagamentosDoCheckout.pixIdNoProvedor),
            isNull(pagamentosDoCheckout.pixMandatoCanceladoEm),
            ne(pagamentosDoCheckout.estado, 'paga'),
          ) as SQL,
        )
        .groupBy(pagamentosDoCheckout.contaId)
      return linhas.map((l) => l.contaId as IdConta)
    },
  }
}
