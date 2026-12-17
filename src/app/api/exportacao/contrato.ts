// Contrato de `GET /api/exportacao`, sem dependência de servidor: a tela (botão "Exportar
// planilha") e a rota usam os mesmos nomes.

export const ENDERECO_DA_EXPORTACAO = '/api/exportacao'

/** Cabeçalho da resposta: `sim` quando havia mais empresas que o teto e saíram as mais recentes. */
export const CABECALHO_DO_CORTE = 'X-Exportacao-Cortada'

/** Cabeçalho da resposta: quantas empresas vieram no arquivo. */
export const CABECALHO_DAS_LINHAS = 'X-Exportacao-Linhas'

/** O filtro da tela que vai no endereço da exportação. */
export interface FiltroDoBotao {
  estagio?: string | null
  precisa?: boolean
  vendedor?: string | null
}

/** Endereço da exportação com o filtro e o vendedor escolhidos na tela. */
export function enderecoDaExportacao(filtro: FiltroDoBotao = {}): string {
  const parametros = new URLSearchParams()
  if (filtro.estagio) parametros.set('estagio', filtro.estagio)
  if (filtro.precisa) parametros.set('precisa', '1')
  if (filtro.vendedor) parametros.set('vendedor', filtro.vendedor)
  const consulta = parametros.toString()
  return consulta ? `${ENDERECO_DA_EXPORTACAO}?${consulta}` : ENDERECO_DA_EXPORTACAO
}
