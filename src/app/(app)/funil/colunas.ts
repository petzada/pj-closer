// Regras do quadro por estágio. Funções puras, usadas pela rota `/api/funil` e pela tela.
import {
  ESTAGIOS_DO_FUNIL,
  ESTAGIOS_DO_USUARIO,
  type EstagioDoFunil,
} from '@shared/contratos/funil'
import type { ColunaDoQuadro, EmpresaNaFila, ItemDeConversa } from '../conversas/tipos'

export type EstagioDoUsuario = (typeof ESTAGIOS_DO_USUARIO)[number]

/** `fechado` e `perdido`: os únicos estágios que o usuário marca. */
export function ehEstagioDoUsuario(
  estagio: string | null | undefined,
): estagio is EstagioDoUsuario {
  return ESTAGIOS_DO_USUARIO.some((e) => e === estagio)
}

/**
 * Agrupa as conversas nas seis colunas do quadro, na ordem do funil. Dentro da coluna, a de
 * atividade mais recente vem primeiro. Conversa sem estágio (quem o bot não abordou e o usuário
 * não pôs no fluxo) fica de fora. O total da coluna é o do banco (`contagem`), nunca menor que os
 * cartões que ela mostra.
 *
 * Com `fila`, a coluna "Na fila" mostra as empresas das campanhas que ainda esperam a primeira
 * mensagem (não são conversas ainda) e o total passa a ser o da fila.
 */
export function montarColunas(
  conversas: ItemDeConversa[],
  contagem: Partial<Record<EstagioDoFunil, number>> = {},
  fila?: { total: number; empresas: EmpresaNaFila[] },
): ColunaDoQuadro[] {
  const porEstagio = new Map<EstagioDoFunil, ItemDeConversa[]>(
    ESTAGIOS_DO_FUNIL.map((estagio) => [estagio, []]),
  )
  const vistas = new Set<string>()
  for (const conversa of conversas) {
    if (!conversa.estagio || vistas.has(conversa.id)) continue
    vistas.add(conversa.id)
    porEstagio.get(conversa.estagio)?.push(conversa)
  }
  return ESTAGIOS_DO_FUNIL.map((estagio) => {
    const daColuna = (porEstagio.get(estagio) ?? []).sort(
      (a, b) => (b.ultimaMensagemEm ?? 0) - (a.ultimaMensagemEm ?? 0) || a.id.localeCompare(b.id),
    )
    if (estagio === 'na_fila' && fila)
      return {
        estagio,
        total: Math.max(fila.total, fila.empresas.length) + daColuna.length,
        conversas: daColuna,
        naFila: fila.empresas,
      }
    return {
      estagio,
      total: Math.max(contagem[estagio] ?? 0, daColuna.length),
      conversas: daColuna,
    }
  })
}

/**
 * O usuário pode levar um cartão para esta coluna? Só para `fechado` ou `perdido`, e só se o cartão
 * ainda não estiver nela. Entre os quatro primeiros estágios quem move é o bot.
 */
export function podeMoverPara(
  de: EstagioDoFunil | null,
  para: string | null | undefined,
): para is EstagioDoUsuario {
  return ehEstagioDoUsuario(para) && de !== null && de !== para
}

/** Tira o cartão de onde está e o põe no topo da coluna de destino (resposta imediata na tela). */
export function moverCartao(
  colunas: ColunaDoQuadro[],
  conversaId: string,
  para: EstagioDoUsuario,
  valorDaVendaCentavos: number | null = null,
): ColunaDoQuadro[] {
  const origem = colunas.find((c) => c.conversas.some((item) => item.id === conversaId))
  const cartao = origem?.conversas.find((item) => item.id === conversaId)
  if (!origem || !cartao || origem.estagio === para) return colunas
  const movido: ItemDeConversa = {
    ...cartao,
    estagio: para,
    encerrada: true,
    precisaDoUsuario: false,
    valorDaVendaCentavos: para === 'fechado' ? valorDaVendaCentavos : cartao.valorDaVendaCentavos,
  }
  return colunas.map((coluna) => {
    if (coluna.estagio === origem.estagio)
      return {
        ...coluna,
        total: Math.max(0, coluna.total - 1),
        conversas: coluna.conversas.filter((item) => item.id !== conversaId),
      }
    if (coluna.estagio === para)
      return { ...coluna, total: coluna.total + 1, conversas: [movido, ...coluna.conversas] }
    return coluna
  })
}

/**
 * Tira do quadro a empresa excluída (resposta imediata na tela): o cartão da conversa, ou o da
 * fila pelo `leadId`, e baixa o total da coluna. Sem o cartão, o quadro fica como está.
 */
export function tirarCartao(
  colunas: ColunaDoQuadro[],
  alvo: { conversaId: string } | { leadId: string },
): ColunaDoQuadro[] {
  return colunas.map((coluna) => {
    const conversas =
      'conversaId' in alvo
        ? coluna.conversas.filter((item) => item.id !== alvo.conversaId)
        : coluna.conversas
    const naFila =
      'leadId' in alvo ? coluna.naFila?.filter((e) => e.leadId !== alvo.leadId) : coluna.naFila
    const saiu =
      coluna.conversas.length -
      conversas.length +
      (coluna.naFila?.length ?? 0) -
      (naFila?.length ?? 0)
    if (saiu === 0) return coluna
    return {
      ...coluna,
      total: Math.max(0, coluna.total - saiu),
      conversas,
      ...(naFila ? { naFila } : {}),
    }
  })
}
