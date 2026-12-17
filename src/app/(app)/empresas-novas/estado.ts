// O estado das etapas fica todo no endereço (`?etapa=lugar&nicho=...&cnaes=...`), para o "Voltar"
// do navegador e a recarga da página não perderem as escolhas. Funções puras: leem e escrevem os
// parâmetros, sem React.
import {
  JANELA_PADRAO,
  JANELAS_DE_ABERTURA,
  MAXIMO_DE_CNAES_POR_BUSCA,
  PORTES_DA_RECEITA,
  type FiltrosDaReceita,
  type JanelaDeAbertura,
  type PorteDaReceita,
} from '@shared/contratos/receita'

export const ETAPAS = ['ramo', 'lugar', 'recorte'] as const
export type Etapa = (typeof ETAPAS)[number]
/** Os nomes que o indicador mostra, na ordem das etapas. */
export const NOMES_DAS_ETAPAS = ['Tipo', 'Cidade', 'Recorte']

/** Onde a pessoa está: a entrada, uma das etapas ou o resultado de uma busca. */
export type Tela =
  { tipo: 'entrada' } | { tipo: 'etapa'; etapa: Etapa } | { tipo: 'resultado'; buscaId: string }

export interface Escolhas {
  nicho: string
  /** Até 6 CNAEs, só dígitos. */
  cnaes: string[]
  /** Código do município da Receita. */
  municipio: string | null
  janela: JanelaDeAbertura
  portes: PorteDaReceita[]
}

export const ESCOLHAS_INICIAIS: Escolhas = {
  nicho: '',
  cnaes: [],
  municipio: null,
  janela: JANELA_PADRAO,
  portes: [...PORTES_DA_RECEITA],
}

/** Leitura mínima de `URLSearchParams` (também serve o `ReadonlyURLSearchParams` do Next). */
interface Parametros {
  get(nome: string): string | null
}

const SO_DIGITOS = /^\d{1,7}$/

function lista(valor: string | null): string[] {
  return (valor ?? '')
    .split(',')
    .map((parte) => parte.trim())
    .filter(Boolean)
}

/** As escolhas que estão no endereço; o que falta ou não serve volta ao padrão. */
export function lerEscolhas(parametros: Parametros): Escolhas {
  const cnaes = [...new Set(lista(parametros.get('cnaes')).filter((c) => SO_DIGITOS.test(c)))]
  const municipio = parametros.get('municipio')
  const janela = Number(parametros.get('janela'))
  const portes = lista(parametros.get('portes'))
  const portesValidos = PORTES_DA_RECEITA.filter((porte) => portes.includes(porte))
  return {
    nicho: (parametros.get('nicho') ?? '').slice(0, 80),
    cnaes: cnaes.slice(0, MAXIMO_DE_CNAES_POR_BUSCA),
    municipio: municipio && SO_DIGITOS.test(municipio) ? municipio : null,
    janela: (JANELAS_DE_ABERTURA as readonly number[]).includes(janela)
      ? (janela as JanelaDeAbertura)
      : JANELA_PADRAO,
    portes: portesValidos.length > 0 ? portesValidos : [...PORTES_DA_RECEITA],
  }
}

/** O ramo está pronto para seguir: nicho com 2 letras ou mais e ao menos uma atividade. */
export function ramoCompleto(escolhas: Escolhas): boolean {
  return escolhas.nicho.trim().length >= 2 && escolhas.cnaes.length > 0
}

/**
 * A tela do endereço. Uma etapa pedida sem as escolhas das anteriores volta para a primeira que
 * falta (um link velho ou editado à mão nunca abre o recorte sem cidade).
 */
export function lerTela(parametros: Parametros): Tela {
  const buscaId = parametros.get('busca')
  if (buscaId) return { tipo: 'resultado', buscaId }
  const etapa = parametros.get('etapa')
  if (!(ETAPAS as readonly (string | null)[]).includes(etapa)) return { tipo: 'entrada' }
  const escolhas = lerEscolhas(parametros)
  if (etapa === 'ramo' || !ramoCompleto(escolhas)) return { tipo: 'etapa', etapa: 'ramo' }
  if (etapa === 'lugar' || !escolhas.municipio) return { tipo: 'etapa', etapa: 'lugar' }
  return { tipo: 'etapa', etapa: 'recorte' }
}

/** O endereço (só a parte depois de `?`, sem ela) de uma tela com as escolhas. */
export function enderecoDa(tela: Tela, escolhas: Escolhas = ESCOLHAS_INICIAIS): string {
  const parametros = new URLSearchParams()
  if (tela.tipo === 'resultado') {
    parametros.set('busca', tela.buscaId)
    return parametros.toString()
  }
  if (tela.tipo === 'entrada') return ''
  parametros.set('etapa', tela.etapa)
  if (escolhas.nicho) parametros.set('nicho', escolhas.nicho)
  if (escolhas.cnaes.length > 0) parametros.set('cnaes', escolhas.cnaes.join(','))
  if (escolhas.municipio) parametros.set('municipio', escolhas.municipio)
  if (escolhas.janela !== JANELA_PADRAO) parametros.set('janela', String(escolhas.janela))
  if (escolhas.portes.length !== PORTES_DA_RECEITA.length) {
    parametros.set('portes', escolhas.portes.join(','))
  }
  return parametros.toString()
}

/** Os filtros da busca de verdade, ou `null` se falta alguma escolha. */
export function filtrosDas(escolhas: Escolhas): FiltrosDaReceita | null {
  if (!ramoCompleto(escolhas) || !escolhas.municipio || escolhas.portes.length === 0) return null
  return {
    fonte: 'receita',
    cnaes: escolhas.cnaes,
    municipio: escolhas.municipio,
    janelaDias: escolhas.janela,
    portes: escolhas.portes,
  }
}

/** As escolhas de uma busca anterior (para "Ampliar para 6 meses" e "Mudar a cidade"). */
export function escolhasDos(nicho: string, filtros: FiltrosDaReceita): Escolhas {
  return {
    nicho,
    cnaes: filtros.cnaes,
    municipio: filtros.municipio,
    janela: filtros.janelaDias,
    portes: filtros.portes,
  }
}

/** A próxima janela maior que a da busca, ou `null` se já é a de 1 ano. */
export function janelaMaior(janela: JanelaDeAbertura): JanelaDeAbertura | null {
  return JANELAS_DE_ABERTURA.find((opcao) => opcao > janela) ?? null
}
