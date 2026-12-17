// Regras puras das telas do ensino do vendedor e da exclusão da conta (temas 3, 5 e 11 das
// melhorias do feedback): para onde leva o atalho do medidor, o que o formulário manda à rota, em
// que campo cai cada erro e quando a palavra de confirmação confere. Sem React, para testar direto.
import {
  problemasDoEnsino,
  type IdDoItemDoMedidor,
  type MedidorDoVendedor,
} from '@shared/agente/ensino'
import type { PerguntaFrequente } from '@shared/contratos/agente'

/** Os campos que se ensinam na folha "O que seu vendedor sabe". */
export const CAMPOS_DO_ENSINO = [
  'comoEuFalo',
  'garantia',
  'condicoes',
  'materialParaEnviar',
  'perguntasFrequentes',
] as const
export type CampoDoEnsino = (typeof CAMPOS_DO_ENSINO)[number]

/** O nome de cada item do medidor na tela, no vocabulário do `DESIGN.md` ("perfil de venda"). */
export const NOMES_DOS_ITENS: Record<IdDoItemDoMedidor, string> = {
  perfil: 'Perfil de venda',
  perguntasFrequentes: 'Perguntas frequentes',
  diferenciais: 'Diferenciais',
  preco: 'Preço "a partir de"',
  condicoes: 'Condições',
  garantia: 'Garantia',
  materialParaEnviar: 'Material para enviar',
  portfolio: 'Link de portfólio',
  comoEuFalo: 'Como eu falo',
}

/** O que o botão do medidor diz para cada item que se ensina na Conta. */
const VERBO_DO_ATALHO: Record<CampoDoEnsino, string> = {
  perguntasFrequentes: 'Ensinar perguntas frequentes',
  condicoes: 'Ensinar as condições',
  garantia: 'Ensinar a garantia',
  materialParaEnviar: 'Pôr o material para enviar',
  comoEuFalo: 'Dizer como eu falo',
}

export function ehCampoDoEnsino(valor: unknown): valor is CampoDoEnsino {
  return (CAMPOS_DO_ENSINO as readonly unknown[]).includes(valor)
}

/** A página do vendedor com a folha "Sua oferta" aberta. */
export function caminhoDaOferta(vendedorId: string): string {
  return `/vendedores/${encodeURIComponent(vendedorId)}#oferta`
}

/** A Conta com a folha do ensino daquele vendedor aberta. */
export function caminhoDoEnsino(vendedorId: string): string {
  return `/conta?vendedor=${encodeURIComponent(vendedorId)}#ensino`
}

export interface AtalhoDoMedidor {
  /** O item que falta, com o nome da tela. */
  item: string
  rotulo: string
  href: string
  /** O campo a pôr em foco na folha do ensino; `null` quando o item fica em "Sua oferta". */
  campo: CampoDoEnsino | null
}

/**
 * O atalho para o próximo item do medidor. Perfil de venda, diferenciais, preço e link de portfólio
 * ficam em "Sua oferta", na página do vendedor; o resto se ensina na Conta. `null`: nada falta.
 */
export function atalhoDoMedidor(
  medidor: Pick<MedidorDoVendedor, 'proximo'>,
  vendedorId: string,
): AtalhoDoMedidor | null {
  const proximo = medidor.proximo
  if (!proximo) return null
  const item = NOMES_DOS_ITENS[proximo.id]
  if (!ehCampoDoEnsino(proximo.id)) {
    return {
      item,
      rotulo: 'Completar em Sua oferta',
      href: caminhoDaOferta(vendedorId),
      campo: null,
    }
  }
  return {
    item,
    rotulo: VERBO_DO_ATALHO[proximo.id],
    href: caminhoDoEnsino(vendedorId),
    campo: proximo.id,
  }
}

/** O que a pessoa tem na folha do ensino: os quatro textos e os pares de pergunta e resposta. */
export interface ValoresDoEnsino {
  comoEuFalo: string
  garantia: string
  condicoes: string
  materialParaEnviar: string
  perguntasFrequentes: PerguntaFrequente[]
}

const vazio = (par: PerguntaFrequente) => !par.pergunta.trim() && !par.resposta.trim()

/**
 * O corpo do `PUT /api/conta/ensino`: textos sem espaço nas pontas (em branco apaga) e só os pares
 * com algo escrito. `posicoes[i]` diz em que linha do formulário está o par `i` do corpo, para o
 * erro que a rota apontar voltar ao campo certo.
 */
export function corpoDoEnsino(valores: ValoresDoEnsino): {
  corpo: {
    comoEuFalo: string | null
    garantia: string | null
    condicoes: string | null
    materialParaEnviar: string | null
    perguntasFrequentes: PerguntaFrequente[]
  }
  posicoes: number[]
} {
  const texto = (valor: string) => valor.trim() || null
  const posicoes: number[] = []
  const perguntasFrequentes: PerguntaFrequente[] = []
  valores.perguntasFrequentes.forEach((par, posicao) => {
    if (vazio(par)) return
    posicoes.push(posicao)
    perguntasFrequentes.push({ pergunta: par.pergunta.trim(), resposta: par.resposta.trim() })
  })
  return {
    corpo: {
      comoEuFalo: texto(valores.comoEuFalo),
      garantia: texto(valores.garantia),
      condicoes: texto(valores.condicoes),
      materialParaEnviar: texto(valores.materialParaEnviar),
      perguntasFrequentes,
    },
    posicoes,
  }
}

/**
 * Leva os erros por campo da rota (`perguntasFrequentes.1.resposta`, contado no corpo enviado)
 * para os campos do formulário. O que não é de um campo (a lista com perguntas demais) sai em
 * `geral`.
 */
export function errosNoFormulario(
  campos: Record<string, string>,
  posicoes: number[],
): { campos: Record<string, string>; geral: string | null } {
  const noFormulario: Record<string, string> = {}
  let geral: string | null = null
  for (const [campo, mensagem] of Object.entries(campos)) {
    const par = /^perguntasFrequentes\.(\d+)\.(pergunta|resposta)$/.exec(campo)
    if (par) {
      const posicao = posicoes[Number(par[1])]
      if (posicao === undefined) geral ??= mensagem
      else noFormulario[`perguntasFrequentes.${posicao}.${par[2]}`] = mensagem
    } else if (campo !== 'perguntasFrequentes' && ehCampoDoEnsino(campo)) {
      noFormulario[campo] = mensagem
    } else {
      geral ??= mensagem
    }
  }
  return { campos: noFormulario, geral }
}

/**
 * A mesma conferência da rota (tamanhos, link, promessa de resultado), antes de enviar, já nos
 * campos do formulário. Objeto vazio: pode salvar.
 */
export function problemasNoFormulario(valores: ValoresDoEnsino): Record<string, string> {
  const { corpo, posicoes } = corpoDoEnsino(valores)
  return errosNoFormulario(problemasDoEnsino(corpo), posicoes).campos
}

/** A palavra digitada confere com a pedida ("EXCLUIR"), sem contar espaço nas pontas. */
export function confirmacaoConfere(digitado: string, palavra: string): boolean {
  return digitado.trim() === palavra
}

/** "1 pergunta", "3 perguntas". */
export function quantasPerguntas(quantas: number): string {
  return quantas === 1 ? '1 pergunta' : `${quantas} perguntas`
}
