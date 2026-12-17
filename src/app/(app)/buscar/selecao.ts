// Lógica da lista da busca: seleção (uma empresa, todas) e os textos que dependem dos números.
// Funções puras, sem React, para a tela e para os testes. Desde a RF10 a lista não tem grupos de
// site: as empresas vêm na ordem do servidor, das mais avaliadas para as menos.
import { buscasDoLimite, type SituacaoDaCota } from '@shared/cotas/busca'
import type { BuscaNaTela, EmpresaDaBusca } from '@/app/api/busca/tipos'

/**
 * Ids das empresas que podem ser escolhidas: as já usadas e as que já têm vendedor (seção 16: uma
 * empresa, um vendedor) ficam de fora de qualquer seleção.
 */
export function idsLivres(empresas: EmpresaDaBusca[]): string[] {
  return empresas
    .filter((empresa) => !empresa.usada && !empresa.comVendedor)
    .map((empresa) => empresa.id)
}

/**
 * Na conta de um vendedor só, o dono da empresa não muda nada na tela (é sempre ele): a marca sai,
 * e a lista fica como sempre foi.
 */
export function semDonos<E extends Pick<EmpresaDaBusca, 'comVendedor'>>(empresas: E[]): E[] {
  return empresas.map((empresa) =>
    empresa.comVendedor ? { ...empresa, comVendedor: null } : empresa,
  )
}

/** Quantas empresas da lista estão com cada vendedor, do que tem mais para o que tem menos. */
export function comCadaVendedor(
  empresas: Pick<EmpresaDaBusca, 'comVendedor'>[],
): { nome: string; quantas: number }[] {
  const porVendedor = new Map<string, { nome: string; quantas: number }>()
  for (const { comVendedor } of empresas) {
    if (!comVendedor) continue
    const atual = porVendedor.get(comVendedor.id) ?? { nome: comVendedor.nome, quantas: 0 }
    porVendedor.set(comVendedor.id, { ...atual, quantas: atual.quantas + 1 })
  }
  return [...porVendedor.values()].sort((a, b) => b.quantas - a.quantas)
}

export type Marcacao = 'nenhuma' | 'algumas' | 'todas'

/** Como está a caixa de "selecionar todas" de um conjunto de empresas. */
export function marcacao(selecao: ReadonlySet<string>, ids: string[]): Marcacao {
  if (ids.length === 0) return 'nenhuma'
  const marcadas = ids.filter((id) => selecao.has(id)).length
  if (marcadas === 0) return 'nenhuma'
  return marcadas === ids.length ? 'todas' : 'algumas'
}

/** Marca ou desmarca uma empresa. Devolve uma seleção nova. */
export function alternar(selecao: ReadonlySet<string>, id: string): Set<string> {
  const nova = new Set(selecao)
  if (!nova.delete(id)) nova.add(id)
  return nova
}

/**
 * Clique em "selecionar todas" da lista inteira: se todas já estão
 * marcadas, desmarca todas; senão, marca as que faltam. O resto da seleção não muda.
 */
export function alternarConjunto(selecao: ReadonlySet<string>, ids: string[]): Set<string> {
  const nova = new Set(selecao)
  if (marcacao(selecao, ids) === 'todas') for (const id of ids) nova.delete(id)
  else for (const id of ids) nova.add(id)
  return nova
}

/** Tira da seleção o que não existe mais na lista ou já foi usado. */
export function manterSoLivres(
  selecao: ReadonlySet<string>,
  empresas: EmpresaDaBusca[],
): Set<string> {
  const livres = new Set(idsLivres(empresas))
  return new Set([...selecao].filter((id) => livres.has(id)))
}

/** Depois de pôr empresas numa campanha: elas passam a contar como usadas. */
export function marcarUsadas(
  empresas: EmpresaDaBusca[],
  ids: ReadonlySet<string>,
): EmpresaDaBusca[] {
  return empresas.map((empresa) => (ids.has(empresa.id) ? { ...empresa, usada: true } : empresa))
}

/** Nome sugerido da campanha: "Barbearia em Santo André". */
export function nomeSugerido(nicho: string, cidade: string): string {
  const n = nicho.trim()
  const c = cidade.trim()
  if (!n) return c
  const comMaiuscula = n.charAt(0).toLocaleUpperCase('pt-BR') + n.slice(1)
  return c ? `${comMaiuscula} em ${c}` : comMaiuscula
}

/** Nome sugerido, tipo de empresa e cidade da campanha das empresas da busca aberta. */
export function contextoDaCampanha(busca: Pick<BuscaNaTela, 'nicho' | 'cidade'>): {
  nome: string
  nicho: string | null
  cidade: string | null
} {
  return { nome: nomeSugerido(busca.nicho, busca.cidade), nicho: busca.nicho, cidade: busca.cidade }
}

export function plural(quantidade: number, um: string, varios: string): string {
  return `${quantidade} ${quantidade === 1 ? um : varios}`
}

function lista(partes: string[]): string {
  if (partes.length <= 1) return partes.join('')
  return `${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}`
}

/**
 * Por que a busca não trouxe nenhuma empresa para abordar, com os números, e o que tentar. Ex.:
 * "15 empresas, mas nenhuma com WhatsApp confirmado".
 */
export function explicarBuscaVazia(
  busca: Pick<
    BuscaNaTela,
    'nicho' | 'cidade' | 'resultadosBrutos' | 'funil' | 'reaberta' | 'semSite'
  >,
): { titulo: string; descricao: string } {
  if (busca.reaberta || !busca.funil) {
    return {
      titulo: 'Nenhuma empresa livre nesta busca',
      descricao:
        'Todas as empresas desta busca já foram abordadas ou já estão em alguma campanha. Faça uma busca nova, em outra cidade ou com outro tipo de empresa.',
    }
  }
  if (busca.resultadosBrutos === 0) {
    return {
      titulo: `O Google Maps não achou "${busca.nicho}" em ${busca.cidade}`,
      descricao:
        'Confira a escrita, troque o tipo de empresa por um nome mais comum ou tente uma cidade vizinha.',
    }
  }

  const { funil } = busca
  // Com a opção "Só empresas sem site", a primeira saída é desmarcá-la.
  const oQueTentar = busca.semSite
    ? 'O que tentar: desmarque "Só empresas sem site" para ver também quem tem site próprio, ou tente uma cidade vizinha ou outro tipo de empresa.'
    : 'O que tentar: uma cidade vizinha ou outro tipo de empresa.'
  const comSite =
    busca.semSite && funil.comSite > 0
      ? ` ${plural(funil.comSite, 'tem', 'têm')} site próprio e ${funil.comSite === 1 ? 'ficou' : 'ficaram'} de fora.`
      : ''
  const trouxe = `O Google trouxe ${plural(busca.resultadosBrutos, 'empresa', 'empresas')}.${comSite}`

  if (funil.noFiltro === 0) {
    return {
      titulo: comSite
        ? 'Nenhuma empresa sem site nesta busca'
        : 'Nenhuma empresa para abordar nesta busca',
      descricao: `${trouxe} ${oQueTentar}`,
    }
  }

  const alvo = busca.semSite
    ? plural(funil.noFiltro, 'empresa sem site', 'empresas sem site')
    : plural(funil.noFiltro, 'empresa', 'empresas')
  const motivos = [
    ...(funil.semWhatsapp > 0
      ? [
          `${plural(funil.semWhatsapp, 'não tem', 'não têm')} WhatsApp em nenhum número que o Google mostra`,
        ]
      : []),
    ...(funil.semTelefone > 0
      ? [`${plural(funil.semTelefone, 'não tem', 'não têm')} telefone no Google`]
      : []),
    ...(funil.indisponiveis > 0
      ? [
          `${plural(funil.indisponiveis, 'já está', 'já estão')} em contato com outra pessoa no PJ Closer ou ${funil.indisponiveis === 1 ? 'pediu' : 'pediram'} para não receber mensagens`,
        ]
      : []),
  ]
  return {
    titulo: `${alvo}, mas nenhuma com WhatsApp confirmado`,
    descricao: `${trouxe}${motivos.length > 0 ? ` Por quê: ${lista(motivos)}.` : ''} ${oQueTentar}`,
  }
}

/** Recado depois de pôr empresas numa campanha: quantas entraram e quantas foram ignoradas. */
export function resumoDoEnvio(adicionados: number, ignorados: number): string {
  const entraram =
    adicionados === 1 ? '1 empresa entrou na fila' : `${adicionados} empresas entraram na fila`
  if (ignorados === 0) return `${entraram}.`
  const fora =
    ignorados === 1
      ? '1 foi ignorada porque já tinha sido abordada ou já estava em outra campanha'
      : `${ignorados} foram ignoradas porque já tinham sido abordadas ou já estavam em outra campanha`
  return `${entraram}; ${fora}.`
}

/**
 * O que a busca gasta, no ganho da etapa Lugar (mockup 08): "Gasta 1 das suas 100 buscas do mês
 * (23% usadas)". A cota é contada em chamadas ao Google; o texto fala em buscas, como a página de
 * assinatura (`buscasDoLimite`).
 */
export function cotaDoGanho(cota: Pick<SituacaoDaCota, 'nivel' | 'limite' | 'percentual'>): string {
  const buscas = buscasDoLimite(cota)
  if (cota.nivel === 'ilimitada' || buscas === null) return 'Sua conta não tem limite de buscas.'
  if (cota.nivel === 'esgotada') return 'As buscas deste mês acabaram.'
  return `Gasta 1 das suas ${buscas} buscas do mês (${cota.percentual ?? 0}% usadas).`
}

/**
 * O que ficou de fora do número do resultado, em partes curtas para uma linha só: "12 com site
 * próprio" (opção "Só empresas sem site"), "16 sem WhatsApp", "2 sem telefone", "3 já estão em
 * campanha", "1 tirada por você". Vazio quando nada
 * ficou de fora. `tiradas` são as que a pessoa desmarcou na folha "Tirar algumas".
 */
export function ficaramDeFora(
  busca: Pick<BuscaNaTela, 'empresas' | 'funil'>,
  tiradas: number,
): string[] {
  const { funil } = busca
  // Quem já tem vendedor aparece com o nome dele, não como "em campanha".
  const usadas = busca.empresas.filter((empresa) => empresa.usada && !empresa.comVendedor).length
  return [
    ...comCadaVendedor(busca.empresas).map(
      ({ nome, quantas }) => `${plural(quantas, 'já está', 'já estão')} com o vendedor ${nome}`,
    ),
    ...(funil && funil.comSite > 0 ? [`${funil.comSite} com site próprio`] : []),
    ...(funil && funil.semWhatsapp > 0 ? [`${funil.semWhatsapp} sem WhatsApp`] : []),
    ...(funil && funil.semTelefone > 0 ? [`${funil.semTelefone} sem telefone`] : []),
    ...(funil && funil.indisponiveis > 0
      ? [`${plural(funil.indisponiveis, 'não pode', 'não podem')} receber mensagens pelo PJ Closer`]
      : []),
    ...(usadas > 0 ? [`${plural(usadas, 'já está', 'já estão')} em campanha`] : []),
    ...(tiradas > 0 ? [`${plural(tiradas, 'tirada', 'tiradas')} por você`] : []),
  ]
}

/** O botão do rodapé do resultado: "Abordar 1 empresa", "Abordar as 31". */
export function rotuloDeAbordar(quantas: number): string {
  return quantas === 1 ? 'Abordar 1 empresa' : `Abordar as ${quantas}`
}

/**
 * Empresas que o PJ Closer separou por não parecerem do tipo pedido (tema 2, item 1 das melhorias do
 * feedback), entre as que podem ser escolhidas: aparecem no grupo "Não parecem do ramo".
 */
export function separadasPelaTriagem(empresas: EmpresaDaBusca[]): EmpresaDaBusca[] {
  return empresas.filter(
    (empresa) => !empresa.usada && !empresa.comVendedor && empresa.triagem === 'fora_do_ramo',
  )
}

/**
 * Ids das empresas que já vêm marcadas (tema 2, item 5): as livres que passaram na conferência do
 * tipo de empresa ou que não foram conferidas. As separadas ficam à vista, desmarcadas.
 */
export function idsProntos(empresas: EmpresaDaBusca[]): string[] {
  return idsLivres(empresas.filter((empresa) => empresa.triagem !== 'fora_do_ramo'))
}

/** O nome que vai na conversa: o editado, o tratado pelo PJ Closer ou, sem eles, o do Google. */
export function nomeNaLista(empresa: Pick<EmpresaDaBusca, 'nome' | 'nomeNaConversa'>): string {
  return empresa.nomeNaConversa?.trim() || empresa.nome
}

/** Depois de salvar o nome na conversa: a empresa passa a mostrar o nome novo. */
export function comNomeEditado(
  empresas: EmpresaDaBusca[],
  id: string,
  nomeNaConversa: string,
): EmpresaDaBusca[] {
  return empresas.map((empresa) =>
    empresa.id === id ? { ...empresa, nomeNaConversa, nomeEditado: true } : empresa,
  )
}

/** A nota e as avaliações no Google, numa linha: "4,6 · 132 avaliações", "Sem avaliações". */
export function notaEAvaliacoes(empresa: Pick<EmpresaDaBusca, 'nota' | 'avaliacoes'>): string {
  if (empresa.avaliacoes === 0) return 'Sem avaliações'
  const avaliacoes = plural(empresa.avaliacoes, 'avaliação', 'avaliações')
  if (empresa.nota === null || empresa.nota === undefined) return avaliacoes
  const nota = empresa.nota.toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })
  return `${nota} · ${avaliacoes}`
}

/** Quantos exemplos de empresa separada, com o motivo, o resumo do resultado mostra. */
const EXEMPLOS_DE_SEPARADAS = 2

/**
 * O "por quê" do resumo (tema 2, item 5): até dois exemplos de empresa separada com o motivo, e
 * quantas ficaram sem exemplo. Só entra quem tem motivo; o resto conta em `outras`.
 */
export function exemplosDeSeparadas(separadas: EmpresaDaBusca[]): {
  exemplos: { id: string; texto: string }[]
  outras: number
} {
  const exemplos = separadas
    .filter((empresa) => empresa.motivoDaTriagem?.trim())
    .slice(0, EXEMPLOS_DE_SEPARADAS)
    .map((empresa) => ({
      id: empresa.id,
      texto: `${nomeNaLista(empresa)}: ${empresa.motivoDaTriagem?.trim()}`,
    }))
  return { exemplos, outras: separadas.length - exemplos.length }
}
