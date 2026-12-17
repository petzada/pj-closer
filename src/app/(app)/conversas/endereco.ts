// O endereço da caixa de entrada guarda a conversa aberta e os filtros: voltar do navegador
// funciona e um link pode abrir a caixa já filtrada. Funções puras.
import { ESTAGIOS_DO_FUNIL, type EstagioDoFunil } from '@shared/contratos/funil'

import { ABAS_DA_CAIXA, type AbaDaCaixa } from './tipos'

/**
 * Estágios que a caixa de entrada filtra. "Na fila" fica de fora: a empresa que ainda espera a
 * primeira mensagem do bot não tem conversa, então só aparece no quadro (`/funil`).
 */
export const ESTAGIOS_DA_CAIXA: readonly EstagioDoFunil[] = ESTAGIOS_DO_FUNIL.filter(
  (estagio) => estagio !== 'na_fila',
)

export function ehEstagioDaCaixa(valor: string | null | undefined): valor is EstagioDoFunil {
  return ESTAGIOS_DA_CAIXA.some((estagio) => estagio === valor)
}

export interface FiltroDaLista {
  aba: AbaDaCaixa
  estagio: EstagioDoFunil | null
  precisa: boolean
}

export const SEM_FILTRO: FiltroDaLista = { aba: 'abordadas', estagio: null, precisa: false }

/** Lê os filtros e a conversa aberta do endereço. O que não for reconhecido é ignorado. */
export function lerEndereco(parametros: URLSearchParams): {
  filtro: FiltroDaLista
  aberta: string | null
  /** Vendedor escolhido na pílula (seção 16). `null`: "Todos". A tela confere contra os da conta. */
  vendedor: string | null
} {
  const aba = parametros.get('aba')
  const estagio = parametros.get('estagio')
  return {
    filtro: {
      aba: ABAS_DA_CAIXA.some((a) => a === aba) ? (aba as AbaDaCaixa) : 'abordadas',
      estagio: ehEstagioDaCaixa(estagio) ? estagio : null,
      precisa: parametros.get('precisa') === '1',
    },
    aberta: parametros.get('conversa') || parametros.get('c') || null,
    vendedor: parametros.get('vendedor') || null,
  }
}

export function montarEndereco(
  filtro: FiltroDaLista,
  aberta: string | null,
  vendedor: string | null = null,
): string {
  const parametros = new URLSearchParams()
  if (vendedor) parametros.set('vendedor', vendedor)
  if (filtro.aba !== 'abordadas') parametros.set('aba', filtro.aba)
  if (filtro.estagio) parametros.set('estagio', filtro.estagio)
  if (filtro.precisa) parametros.set('precisa', '1')
  if (aberta) parametros.set('conversa', aberta)
  const consulta = parametros.toString()
  return consulta ? `/conversas?${consulta}` : '/conversas'
}
