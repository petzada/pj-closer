// Conciliação das cobranças no cartão que ficaram sem resposta (tempo esgotado, rede, 5xx ou a
// rotina interrompida entre registrar e enviar). Nunca cobra de novo às cegas: procura a cobrança na
// listagem da AbacatePay pela chave em `metadata`, paginando (a conta é compartilhada). Achou: aplica o status (consultando a cobrança
// completa). Não achou depois do prazo: a cobrança não saiu, registra como falha (a T15 abre a próxima
// nova tentativa, se ainda houver).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, lte } from 'drizzle-orm'
import type { Instante } from '../../../shared/contratos/tempo'
import { entreContas } from '../../../shared/db/dono'
import { pagamentos } from '../../../shared/db/esquema'
import {
  cobrancasDeAdicionaisSemResposta,
  repositorioDeCobrancaDosAdicionais,
} from '../../../shared/db/repos/adicionais/cobranca'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import {
  devolucoesDeTrocaPresas,
  repositorioDeTrocasDeCartao,
  trocasDeCartaoSemResposta,
} from '../../../shared/db/repos/assinaturas/trocas-de-cartao'
import {
  COBRANCA_SEM_RESPOSTA_APOS_MS,
  PROVEDOR,
  aplicarCobranca,
  aplicarCobrancaDaTroca,
  aplicarCobrancaDoAdicional,
  buscarCobrancasPorChave,
  chaveDaCobranca,
  retomarDevolucaoDaTroca,
  type ApiDaAbacatePay,
} from '../../../shared/pagamento/abacatepay'

/** Pendente há menos que isto ainda pode estar no meio do envio: não mexe. */
export const ESPERA_ANTES_DE_CONCILIAR_MS = 2 * 60_000
/**
 * Pendente há mais que isto e fora da listagem do provedor: a cobrança não saiu. O mesmo prazo vale
 * quando a pessoa tenta pagar de novo com uma cobrança ainda pendente (`assinarNoCartao`).
 */
export const SEM_RESPOSTA_APOS_MS = COBRANCA_SEM_RESPOSTA_APOS_MS

export interface ResumoDaConciliacao {
  conciliadas: number
  falhas: number
}

export async function conciliarPendentes(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  agora: Instante,
  limite = 50,
): Promise<ResumoDaConciliacao> {
  const { d1, api } = deps
  const pendentes = await entreContas(
    d1,
    'cobrador do cartão: conciliar cobranças sem resposta do provedor',
  )
    .selecionar(
      pagamentos,
      and(
        eq(pagamentos.provedor, PROVEDOR),
        eq(pagamentos.meio, 'cartao'),
        eq(pagamentos.estado, 'pendente'),
        lte(pagamentos.criadoEm, agora - ESPERA_ANTES_DE_CONCILIAR_MS),
      ),
    )
    .orderBy(asc(pagamentos.criadoEm))
    .limit(limite)

  const resumo: ResumoDaConciliacao = { conciliadas: 0, falhas: 0 }
  // Cobranças do vendedor adicional (`adicional:`), com pagamentos próprios: mesma busca.
  const doAdicional = await cobrancasDeAdicionaisSemResposta(
    d1,
    agora - ESPERA_ANTES_DE_CONCILIAR_MS,
    limite,
  )
  // Validações da troca de cartão (seção 20), fora de `pagamentos`: achou, fecha a troca e devolve
  // o valor; não saiu, fecha como sem resposta (o cartão de antes continua).
  const trocas = await trocasDeCartaoSemResposta(d1, agora - ESPERA_ANTES_DE_CONCILIAR_MS, limite)
  // Devolução da validação pedida e sem resposta (o Worker caiu no meio): pede de novo. O provedor
  // responde "já reembolsada" se a primeira saiu; se falhar, o fundador é avisado.
  for (const troca of await devolucoesDeTrocaPresas(d1, agora - SEM_RESPOSTA_APOS_MS, limite)) {
    if ((await retomarDevolucaoDaTroca({ d1, api }, troca, agora)) === 'devolvida') {
      resumo.conciliadas += 1
    } else {
      resumo.falhas += 1
    }
  }
  if (pendentes.length === 0 && doAdicional.length === 0 && trocas.length === 0) return resumo

  // Pagina a listagem (conta compartilhada com outros sistemas) desde a pendente mais antiga.
  const busca = await buscarCobrancasPorChave(api, [
    ...[...pendentes, ...doAdicional].flatMap((p) =>
      p.idNoProvedor ? [{ chave: p.idNoProvedor, criadoEm: p.criadoEm }] : [],
    ),
    ...trocas.map((t) => ({ chave: t.chave, criadoEm: t.criadoEm })),
  ])
  const porChave = busca.encontradas

  for (const pagamento of pendentes) {
    const chave = pagamento.idNoProvedor
    if (!chave) continue
    const listada = porChave.get(chave)
    if (listada) {
      // A listagem pode não trazer o token do cartão: a cobrança completa traz.
      const completa = await api.obterCobranca(listada.id)
      if (chaveDaCobranca(completa) !== chave) continue
      await aplicarCobranca(d1, pagamento.contaId, chave, completa, agora)
      resumo.conciliadas += 1
      continue
    }
    // Só com a ausência provada a cobrança conta como não enviada; sem prova, tenta na próxima.
    if (busca.naoSaiu(chave) && agora - pagamento.criadoEm >= SEM_RESPOSTA_APOS_MS) {
      await repositorioDeAssinaturas(d1, pagamento.contaId).registrarFalhaDeCobranca({
        provedor: PROVEDOR,
        idNoProvedor: chave,
        agora,
        erro: 'Sem confirmação da AbacatePay.',
      })
      resumo.falhas += 1
    }
  }
  for (const pagamento of doAdicional) {
    const chave = pagamento.idNoProvedor
    if (!chave) continue
    const listada = porChave.get(chave)
    if (listada) {
      const completa = await api.obterCobranca(listada.id)
      if (chaveDaCobranca(completa) !== chave) continue
      await aplicarCobrancaDoAdicional(d1, pagamento.contaId, chave, completa, agora)
      resumo.conciliadas += 1
      continue
    }
    if (busca.naoSaiu(chave) && agora - pagamento.criadoEm >= SEM_RESPOSTA_APOS_MS) {
      await repositorioDeCobrancaDosAdicionais(d1, pagamento.contaId).registrarFalhaDeCobranca({
        provedor: PROVEDOR,
        idNoProvedor: chave,
        adicionalId: pagamento.adicionalId,
        agora,
        erro: 'Sem confirmação da AbacatePay.',
      })
      resumo.falhas += 1
    }
  }
  for (const troca of trocas) {
    const listada = porChave.get(troca.chave)
    if (listada) {
      const completa = await api.obterCobranca(listada.id)
      if (chaveDaCobranca(completa) !== troca.chave) continue
      await aplicarCobrancaDaTroca({ d1, api }, troca.contaId, troca.chave, completa, agora)
      resumo.conciliadas += 1
      continue
    }
    if (busca.naoSaiu(troca.chave) && agora - troca.criadoEm >= SEM_RESPOSTA_APOS_MS) {
      await repositorioDeTrocasDeCartao(d1, troca.contaId).concluir(
        troca.chave,
        'sem_resposta',
        agora,
        'Sem confirmação da AbacatePay.',
      )
      resumo.falhas += 1
    }
  }
  return resumo
}
