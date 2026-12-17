// Trava de busca pelo estoque de leads (decisões do fundador, 18/11/2026): regras puras, sem banco.
// A leitura da fila, das buscas e da rampa fica em `uso.ts`.
//
// Uma busca rende em média uns 10 leads com WhatsApp e a rampa aborda de 15 a 30 por dia. Sem
// trava, o usuário busca sem parar (gastando chamadas ao Google) e as empresas ficam paradas. O
// estoque soma as empresas esperando nas campanhas e as livres das buscas dos últimos
// `DIAS_DAS_BUSCAS_NO_ESTOQUE` dias que ainda não foram para campanha. A busca nova só é recusada
// quando esse estoque já dá `DIAS_DE_ESTOQUE` dias de envio no ritmo de hoje. Não há número fixo
// por dia: o limite cresce com a fase da rampa (45, 45, 60 e 90).
// Arquivar a campanha não esvazia o estoque: a empresa que não chegou a ser abordada volta a ser
// livre e segue contando enquanto a busca dela for recente (`livre`, em `repos/leads/leads.ts`).
// Enquanto a busca está liberada, a tela não mostra nada; o aviso só aparece com a trava.
// A conta do fundador não tem trava, como na cota do mês.
import type { PapelDaConta } from '../contratos/conta'

/** Dias de envio que o estoque pode ter antes de a busca nova travar. */
export const DIAS_DE_ESTOQUE = 3

/** Buscas mais antigas que isto não entram no estoque (os leads livres delas ficam de fora). */
export const DIAS_DAS_BUSCAS_NO_ESTOQUE = 7

/** Situação do estoque de leads. É também o que a tela recebe (só números). */
export interface SituacaoDoEstoque {
  /** `true` quando a busca nova está travada. */
  travada: boolean
  /** Empresas esperando a abordagem em todas as campanhas (menos as arquivadas). */
  naFila: number
  /** Empresas livres de buscas recentes que ainda não foram para campanha. */
  emBuscas: number
  /** `naFila + emBuscas`: é o que conta para a trava. */
  total: number
  /** Mensagens iniciadas por dia no ritmo de hoje (limite do dia da rampa). */
  ritmo: number
  /** Dias de envio que o estoque dá no ritmo de hoje, arredondado para cima. */
  dias: number
  /** A partir de quantas empresas no estoque a busca trava. `null` na conta sem trava. */
  limite: number | null
}

export interface UsoDoEstoque {
  naFila: number
  emBuscas: number
  /** Limite do dia da rampa (`limiteDoDia`). */
  ritmo: number
  papel: PapelDaConta
}

const inteiro = (valor: number) => Math.max(0, Math.floor(valor))

/** Fila e ritmo de um vendedor ativo da conta, para a trava somada (seção 16). */
export interface FilaDoVendedor {
  /** Empresas esperando a abordagem nas campanhas do vendedor (menos as arquivadas). */
  naFila: number
  /** Limite do dia da rampa do vendedor. */
  ritmo: number
  /** O número do vendedor está conectado agora. */
  conectado: boolean
}

export interface UsoDoEstoqueDaConta {
  /** Os vendedores ativos da conta (o principal sempre; os adicionais em vigor). */
  vendedores: readonly FilaDoVendedor[]
  emBuscas: number
  papel: PapelDaConta
}

/**
 * A trava com vários vendedores (seção 16, "Cota de buscas única da conta"): o estoque é o da conta
 * (as filas de todos os vendedores mais as empresas livres das buscas recentes) e o ritmo é a soma
 * dos ritmos. Com mais de um vendedor, a busca fica liberada quando algum vendedor conectado tem
 * menos de 1 dia de fila, para o vendedor novo (ou o que esvaziou) não ficar parado pela fila dos
 * outros. Com um vendedor só, é a trava de sempre (`situacaoDoEstoque`).
 */
export function situacaoDoEstoqueDaConta({
  vendedores,
  emBuscas,
  papel,
}: UsoDoEstoqueDaConta): SituacaoDoEstoque {
  const situacao = situacaoDoEstoque({
    naFila: vendedores.reduce((soma, v) => soma + inteiro(v.naFila), 0),
    emBuscas,
    ritmo: vendedores.reduce((soma, v) => soma + inteiro(v.ritmo), 0),
    papel,
  })
  if (!situacao.travada || vendedores.length < 2) return situacao
  const algumComFilaCurta = vendedores.some(
    (v) => v.conectado && inteiro(v.naFila) < Math.max(1, Math.floor(v.ritmo)),
  )
  return algumComFilaCurta ? { ...situacao, travada: false } : situacao
}

/** Calcula se a busca nova trava pelo estoque de leads. */
export function situacaoDoEstoque({
  naFila,
  emBuscas,
  ritmo,
  papel,
}: UsoDoEstoque): SituacaoDoEstoque {
  const base = { naFila: inteiro(naFila), emBuscas: inteiro(emBuscas) }
  const total = base.naFila + base.emBuscas
  const ritmoValido = Math.max(1, Math.floor(ritmo))
  const dias = Math.ceil(total / ritmoValido)
  if (papel === 'fundador') {
    return { travada: false, ...base, total, ritmo: ritmoValido, dias, limite: null }
  }
  const limite = ritmoValido * DIAS_DE_ESTOQUE
  return { travada: total >= limite, ...base, total, ritmo: ritmoValido, dias, limite }
}

export const TITULO_DO_ESTOQUE_CHEIO = 'Você já tem empresas para os próximos dias'

/** "1 empresa", "52 empresas": o trecho que a tela destaca na explicação. */
export function empresasNoEstoque(total: number): string {
  return total === 1 ? '1 empresa' : `${total} empresas`
}

/** Explicação da trava, para a tela e para a resposta da rota. */
export function mensagemDeEstoqueCheio(
  situacao: Pick<SituacaoDoEstoque, 'naFila' | 'emBuscas' | 'total' | 'ritmo' | 'dias'>,
): string {
  const { naFila, emBuscas } = situacao
  const onde =
    naFila > 0 && emBuscas > 0
      ? `: ${naFila} nas campanhas e ${emBuscas} em buscas que ainda não foram para campanha`
      : emBuscas > 0
        ? ' em buscas que ainda não foram para campanha'
        : ' nas campanhas'
  const dias = situacao.dias === 1 ? '1 dia' : `uns ${situacao.dias} dias`
  return (
    `Você tem ${empresasNoEstoque(situacao.total)} esperando a vez${onde}. No seu ritmo de ` +
    `agora (${situacao.ritmo} mensagens por dia), isso dá ${dias} de envio. Buscar mais agora ` +
    'só deixaria empresas paradas.'
  )
}

/**
 * Dias de envio até o estoque baixar do limite e a busca liberar, no ritmo de hoje. Pelo menos 1.
 * Com o envio pausado a fila não anda, mas a conta é a mesma: vale quando o envio voltar.
 */
export function diasParaLiberar(
  situacao: Pick<SituacaoDoEstoque, 'total' | 'ritmo' | 'limite'>,
): number {
  if (situacao.limite === null) return 0
  const excesso = situacao.total - situacao.limite + 1
  return Math.max(1, Math.ceil(excesso / Math.max(1, situacao.ritmo)))
}

/** Quando a busca volta e o que fazer enquanto isso. */
export function complementoDoEstoqueCheio(
  situacao: Pick<SituacaoDoEstoque, 'emBuscas' | 'total' | 'ritmo' | 'limite'>,
): string {
  const dias = diasParaLiberar(situacao)
  const quando = dias <= 1 ? 'normalmente em um dia' : `em uns ${dias} dias de envio`
  const enquanto =
    situacao.emBuscas > 0
      ? 'ponha em campanha as empresas das buscas anteriores: elas não gastam busca nova'
      : 'as buscas anteriores continuam abertas e não gastam busca nova'
  return `A busca libera sozinha quando essas empresas forem saindo, ${quando}. Enquanto isso, ${enquanto}.`
}
