// Onde a Receita publica os dados abertos do CNPJ e como ler a listagem (decisões, seção 1.1).
//
// O compartilhamento público do Nextcloud da Receita responde por WebDAV: o usuário é o token do
// compartilhamento e a senha fica vazia. `https://arquivos.receitafederal.gov.br/` redireciona
// para `/index.php/s/<token>`; o WebDAV fica em `/public.php/webdav/`. Cada mês é uma pasta
// `Dados/Cadastros/CNPJ/AAAA-MM` com 37 ZIPs (Estabelecimentos0..9, Empresas0..9, Socios0..9 —
// que a carga não lê —, Simples e as tabelas auxiliares).
//
// Sem importações em tempo de execução: o script da VPS carrega este arquivo direto com o Node.

export const WEBDAV_DA_RECEITA = 'https://arquivos.receitafederal.gov.br/public.php/webdav'
export const COMPARTILHAMENTO_DA_RECEITA = 'gn672Ad4CF8N6TK'
export const PASTA_DO_CNPJ = 'Dados/Cadastros/CNPJ'

/** Corpo do PROPFIND com as propriedades que a carga usa. */
export const CORPO_DO_PROPFIND = `<?xml version="1.0"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:getlastmodified/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>`

export interface ItemDoWebdav {
  /** Último trecho do caminho, sem a barra final (`2026-11`, `Simples.zip`). */
  nome: string
  pasta: boolean
  tamanho: number | null
  modificadoEm: number | null
}

const decodificar = (s: string) =>
  decodeURIComponent(s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))

/** Lê a resposta `multistatus` de um PROPFIND de profundidade 1. O primeiro item é a pasta pedida. */
export function lerPropfind(xml: string): ItemDoWebdav[] {
  const itens: ItemDoWebdav[] = []
  for (const bloco of xml.split(/<d:response>/).slice(1)) {
    const href = /<d:href>([^<]*)<\/d:href>/.exec(bloco)?.[1]
    if (!href) continue
    const pasta = /<d:collection\s*\/>/.test(bloco)
    const partes = decodificar(href).replace(/\/+$/, '').split('/')
    const tamanho = /<d:getcontentlength>([0-9]+)<\/d:getcontentlength>/.exec(bloco)?.[1]
    const data = /<d:getlastmodified>([^<]+)<\/d:getlastmodified>/.exec(bloco)?.[1]
    const modificadoEm = data ? Date.parse(data) : NaN
    itens.push({
      nome: partes[partes.length - 1],
      pasta,
      tamanho: tamanho ? Number(tamanho) : null,
      modificadoEm: Number.isNaN(modificadoEm) ? null : modificadoEm,
    })
  }
  return itens
}

/** Meses publicados (`AAAA-MM`), do mais antigo ao mais novo. */
export function mesesPublicados(itens: ItemDoWebdav[]): string[] {
  return itens
    .filter((i) => i.pasta && /^[0-9]{4}-[0-9]{2}$/.test(i.nome))
    .map((i) => i.nome)
    .sort()
}

/** Os ZIPs que a carga lê. O arquivo de Sócios fica de fora (R1.7). */
export const GRUPOS_DE_ARQUIVOS = [
  'Estabelecimentos',
  'Empresas',
  'Simples',
  'Municipios',
  'Cnaes',
] as const
export type GrupoDeArquivos = (typeof GRUPOS_DE_ARQUIVOS)[number]

export function grupoDoArquivo(nome: string): GrupoDeArquivos | null {
  const m = /^([A-Za-z]+?)[0-9]*\.zip$/.exec(nome)
  return (GRUPOS_DE_ARQUIVOS as readonly string[]).includes(m?.[1] ?? '')
    ? (m![1] as GrupoDeArquivos)
    : null
}

/** Os ZIPs do mês que a carga lê, na ordem do processamento (Estabelecimentos primeiro). */
export function arquivosDaCarga(itens: ItemDoWebdav[]): ItemDoWebdav[] {
  const ordem = (i: ItemDoWebdav) => GRUPOS_DE_ARQUIVOS.indexOf(grupoDoArquivo(i.nome)!)
  return itens
    .filter((i) => !i.pasta && grupoDoArquivo(i.nome) !== null)
    .sort((a, b) => ordem(a) - ordem(b) || a.nome.localeCompare(b.nome, 'en', { numeric: true }))
}

/** A Receita sobe os ZIPs um a um, em cerca de 10 minutos. Pasta mexida há menos que isto: espera. */
export const QUIETUDE_DA_PASTA_MS = 2 * 60 * 60 * 1000

export type SituacaoDoMes = { completo: true } | { completo: false; motivo: string }

/** O mês só é processado com todos os grupos presentes e a pasta parada há duas horas. */
export function situacaoDoMes(itens: ItemDoWebdav[], agora: number): SituacaoDoMes {
  const arquivos = arquivosDaCarga(itens)
  const faltando = GRUPOS_DE_ARQUIVOS.filter(
    (g) => !arquivos.some((a) => grupoDoArquivo(a.nome) === g),
  )
  if (faltando.length)
    return { completo: false, motivo: `Faltam arquivos: ${faltando.join(', ')}.` }
  if (arquivos.some((a) => !a.tamanho))
    return { completo: false, motivo: 'Há arquivo vazio na pasta.' }
  const ultima = Math.max(...itens.filter((i) => !i.pasta).map((i) => i.modificadoEm ?? agora))
  if (agora - ultima < QUIETUDE_DA_PASTA_MS) {
    return { completo: false, motivo: 'A pasta ainda está recebendo arquivos.' }
  }
  return { completo: true }
}

/** O mês a processar: o publicado mais novo, se for mais novo que o último carregado. */
export function mesNovo(publicados: string[], ultimoCarregado: string | null): string | null {
  const maisNovo = publicados[publicados.length - 1] ?? null
  if (!maisNovo) return null
  return ultimoCarregado === null || maisNovo > ultimoCarregado ? maisNovo : null
}
