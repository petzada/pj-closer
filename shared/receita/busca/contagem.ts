// Contagem ao vivo das etapas (R7.2, R8.5, R8.6): o tamanho do mercado, sem gastar cota e sem
// verificar WhatsApp. Só tira os CNPJs suprimidos; as exclusões da conta ficam para a busca. Como
// a base só muda uma vez por mês, a resposta fica num cache em memória (por isolate) até a próxima
// carga: a chave leva o mês da última carga `ok` e o dia de Brasília (as janelas contam a partir
// de hoje). Nada vai para o D1.
import type { D1Database } from '@cloudflare/workers-types'
import {
  JANELAS_DE_ABERTURA,
  type PedidoDeContagem,
  type PorteDaReceita,
  type RespostaDaContagem,
} from '../../contratos/receita'
import { HORA_MS, type Instante } from '../../contratos/tempo'
import { todosOsCnpjsSuprimidos } from '../../db/repos/protecao/cnpjs-suprimidos'
import {
  cidadesComMaisEmpresas,
  contarNoBrasil,
  contarNoMunicipio,
  contarPorJanela,
  inicioDaJanela,
  mesDaBase,
  municipioPorCodigo,
} from '../../db/repos/receita/base'
import {
  cnaesValidos,
  ErroDaBuscaDaReceita,
  MENSAGENS_DA_RECEITA,
  municipioValido,
  portesValidos,
} from './comum'

/** "No último ano": a maior janela. */
const UM_ANO = 365
const MAXIMO_NO_CACHE = 2_000
const cache = new Map<string, RespostaDaContagem>()

/** Esvazia o cache (testes). */
export function limparCacheDaContagem(): void {
  cache.clear()
}

function diaDeBrasilia(agora: Instante): string {
  return new Date(agora - 3 * HORA_MS).toISOString().slice(0, 10)
}

interface PedidoValido {
  cnaes: string[]
  municipio: string | null
  /** `null`: todos os portes. */
  portes: PorteDaReceita[] | null
}

function validar(pedido: PedidoDeContagem): PedidoValido {
  const cnaes = cnaesValidos(pedido?.cnaes)
  const municipio = pedido?.municipio === undefined ? null : municipioValido(pedido.municipio)
  const semPortes =
    pedido?.portes === undefined || (Array.isArray(pedido.portes) && pedido.portes.length === 0)
  const portes = semPortes ? null : portesValidos(pedido.portes)
  if (!cnaes || (pedido?.municipio !== undefined && !municipio) || (!semPortes && !portes)) {
    throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
  }
  return { cnaes: [...cnaes].sort(), municipio, portes }
}

/**
 * Conta as empresas do ramo: no Brasil (último ano, todos os portes); no município (o mesmo);
 * por janela no município, com os portes; e, quando o município não tem nenhuma no último ano com
 * os portes, as 3 cidades da mesma UF com mais. Município que não existe: `filtros_invalidos`.
 */
export async function contarMercado(
  dependencias: { d1: D1Database; receita: D1Database; agora?: () => number },
  pedido: PedidoDeContagem,
): Promise<RespostaDaContagem> {
  const { d1, receita } = dependencias
  const agora = (dependencias.agora ?? Date.now)()
  const valido = validar(pedido)
  const mes = await mesDaBase(receita)
  const chave = JSON.stringify([mes, diaDeBrasilia(agora), valido])
  const guardada = mes ? cache.get(chave) : undefined
  if (guardada) return guardada

  const cidade = valido.municipio ? await municipioPorCodigo(receita, valido.municipio) : null
  if (valido.municipio && !cidade) {
    throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
  }
  const suprimidos = await todosOsCnpjsSuprimidos(d1)
  const umAno = inicioDaJanela(agora, UM_ANO)
  const brasil = await contarNoBrasil(receita, valido.cnaes, umAno, suprimidos)

  let resposta: RespostaDaContagem = {
    brasil,
    municipio: null,
    porJanela: null,
    cidadesSugeridas: [],
    mesDaBase: mes,
  }
  if (cidade) {
    const [noMunicipio, porJanela] = await Promise.all([
      contarNoMunicipio(receita, valido.cnaes, cidade.codigo, umAno, null, suprimidos),
      contarPorJanela(
        receita,
        valido.cnaes,
        cidade.codigo,
        JANELAS_DE_ABERTURA,
        agora,
        valido.portes,
        suprimidos,
      ),
    ])
    const noAno = porJanela.find((janela) => janela.janelaDias === UM_ANO)?.total ?? 0
    const cidadesSugeridas =
      noAno === 0 && brasil > 0
        ? await cidadesComMaisEmpresas(
            receita,
            valido.cnaes,
            cidade.uf,
            umAno,
            valido.portes,
            suprimidos,
          )
        : []
    resposta = {
      ...resposta,
      municipio: noMunicipio,
      porJanela: porJanela.map((janela) => ({
        janelaDias: janela.janelaDias as (typeof JANELAS_DE_ABERTURA)[number],
        total: janela.total,
        comCelular: janela.comCelular,
      })),
      cidadesSugeridas,
    }
  }

  if (mes) {
    if (cache.size >= MAXIMO_NO_CACHE) cache.delete(cache.keys().next().value!)
    cache.set(chave, resposta)
  }
  return resposta
}
