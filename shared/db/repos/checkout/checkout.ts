// Pagamentos do checkout da fase A (RF7, RF52; E9.1) em `pagamentos_do_checkout`. Implementa
// `RegistroDoCheckout` (`shared/contratos/checkout.ts`); as regras (valor da tabela, mesmo pedido,
// confirmação repetida) ficam em `shared/pagamento/checkout.ts`. Fala com o banco só por `daConta`.
//
// As travas que a porta promete ficam no banco, não na leitura antes da escrita:
// - `abrir`: o novo entra na `posicao` seguinte à do anterior, e o índice único
//   (`conta_id`, `posicao`) recusa o segundo de dois cliques ao mesmo tempo;
// - `trocarEstado`: o `update` só casa se o estado ainda for `de`, e para `paga` só sem outro `paga`
//   na conta (além do índice parcial `pagamentos_do_checkout_pago_uq`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm'
import type { PagamentoDoCheckout, RegistroDoCheckout } from '../../../contratos/checkout'
import type { IdConta } from '../../../contratos/conta'
import { daConta, type Linha } from '../../dono'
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
  }
}

/** O erro (ou a causa dele, o Drizzle embrulha o do D1) é de chave única ou primária. */
function violouChaveUnica(erro: unknown): boolean {
  for (let atual = erro, i = 0; atual && i < 5; atual = (atual as Error).cause, i += 1) {
    if (/UNIQUE constraint failed/i.test(String((atual as Error).message ?? atual))) return true
  }
  return false
}

export function registroDoCheckout(d1: D1Database, contaId: IdConta): RegistroDoCheckout {
  const escopo = daConta(d1, contaId)

  return {
    async listar() {
      const linhas = await escopo
        .selecionar(pagamentosDoCheckout)
        .orderBy(asc(pagamentosDoCheckout.posicao))
      return linhas.map(pagamento)
    },

    async abrir(novo, anteriorId) {
      let posicao = 1
      if (anteriorId !== null) {
        const anterior = await escopo.primeiro(
          pagamentosDoCheckout,
          eq(pagamentosDoCheckout.id, anteriorId),
        )
        if (!anterior) return false
        posicao = anterior.posicao + 1
      }
      const insercao = escopo.inserir(pagamentosDoCheckout, {
        id: novo.id,
        posicao,
        plano: novo.pedido.plano,
        meio: novo.pedido.meio,
        agentesAdicionais: novo.pedido.agentesAdicionais,
        pacotesDeEmpresasExtras: novo.pedido.pacotesDeEmpresasExtras,
        valorCentavos: novo.valorCentavos,
        estado: novo.estado,
        pixCopiaECola: novo.pix?.copiaECola ?? null,
        pixExpiraEm: novo.pix?.expiraEm ?? null,
        pixIdNoProvedor: novo.pix?.idNoProvedor ?? null,
        pixMandatoCanceladoEm: novo.pix?.mandatoCanceladoEm ?? null,
        criadoEm: novo.criadoEm,
        atualizadoEm: novo.criadoEm,
      })
      try {
        if (anteriorId === null) {
          await insercao
        } else {
          // Na mesma escrita: o anterior ainda aberto vira `substituida`.
          await escopo.lote([
            insercao,
            escopo.atualizar(
              pagamentosDoCheckout,
              { estado: 'substituida', atualizadoEm: novo.criadoEm },
              and(
                eq(pagamentosDoCheckout.id, anteriorId),
                eq(pagamentosDoCheckout.estado, 'aguardando'),
              ) as SQL,
            ),
          ])
        }
      } catch (erro) {
        // Outro pedido passou na frente (mesma posição) ou o id já existe.
        if (violouChaveUnica(erro)) return false
        throw erro
      }
      return true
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

    async marcarMandatoCancelado(id, em) {
      const marcados = await escopo
        .atualizar(
          pagamentosDoCheckout,
          { pixMandatoCanceladoEm: em, atualizadoEm: em },
          and(
            eq(pagamentosDoCheckout.id, id),
            isNotNull(pagamentosDoCheckout.pixIdNoProvedor),
            isNull(pagamentosDoCheckout.pixMandatoCanceladoEm),
          ) as SQL,
        )
        .returning({ id: pagamentosDoCheckout.id })
      return marcados.length > 0
    },
  }
}
