// Formato dos textos legais: dados puros, renderizados por `src/app/(legal)/documento.tsx`.
// Assim os testes leem o texto inteiro sem montar a página.

/** Um parágrafo ou uma lista de itens. */
export type Bloco = string | { lista: string[] }

export interface SecaoDoDocumento {
  /** Âncora na página (`/termos#pagamento`). */
  id: string
  titulo: string
  blocos: Bloco[]
}

export interface DocumentoLegal {
  titulo: string
  versao: string
  vigencia: string
  /** Resumo em poucas linhas, antes das seções. */
  resumo: string[]
  secoes: SecaoDoDocumento[]
}

/** Todo o texto do documento numa string só (para testes e busca). */
export function textoCorrido(documento: DocumentoLegal): string {
  const blocos = documento.secoes.flatMap((secao) => [
    secao.titulo,
    ...secao.blocos.flatMap((bloco) => (typeof bloco === 'string' ? [bloco] : bloco.lista)),
  ])
  return [documento.titulo, ...documento.resumo, ...blocos].join('\n')
}
