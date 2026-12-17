'use client'

// Formulário seguro do cartão da AbacatePay (checkout transparente, `abacatepay.js`). Os campos do
// cartão ficam num iframe da AbacatePay: o número, a validade e o código nunca passam pelo PJ Closer.
// A tela só recebe o token `ctok_` (uso único, vale 60 s), que a rota `/api/pagamento/cartao`
// troca pela cobrança. Formato conferido na integração do repositório barbearia
// (`src/components/club/card-form.tsx`), que roda com a mesma biblioteca:
//   AbacatePay.create({ publicKey, amount, locale, theme }) -> mount('#id') -> tokenize(pagador)
import { useEffect, useRef, useState, type RefObject } from 'react'
import Script from 'next/script'
import { CreditCardIcon, LoaderCircleIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export const URL_DO_ABACATEPAY_JS = 'https://abacatepay.com/abacatepay.js'

/** Quem paga, como o abacatepay.js pede (vai direto para a AbacatePay, junto com o cartão). */
export interface PagadorDoCartao {
  name: string
  email: string
  /** CPF, só dígitos. */
  taxId: string
  cellphone: string
}

/**
 * Estado do quadro do cartão, como o `onCardChange` do abacatepay.js entrega (repassado do Rinne):
 * `errors` tem uma chave por campo (`name`, `number`, `expiry`, `cvc`), preenchida quando o
 * campo tem problema.
 */
export interface MudancaNoCartao {
  isComplete: boolean
  isValid: boolean
  errors?: Record<string, unknown>
  canTokenize?: boolean
}

/** Os campos do quadro da AbacatePay, na ordem em que aparecem, como a pessoa lê. */
export const CAMPOS_DO_CARTAO = {
  name: 'o nome impresso',
  number: 'o número',
  expiry: 'a validade',
  cvc: 'o código de segurança',
} as const
export type CampoDoCartao = keyof typeof CAMPOS_DO_CARTAO

/** O que falta ou está errado no quadro do cartão, com a frase para a tela. */
export interface FaltaNoCartao {
  campos: CampoDoCartao[]
  mensagem: string
}

function emLista(itens: string[]): string {
  return itens.length <= 1 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`
}

/**
 * O que impede o cartão de virar token, pelo último `onCardChange`. Só barra o cartão que a própria
 * biblioteca diz incompleto (`isComplete === false`, a mesma condição do `CARD_INCOMPLETE` dela):
 * cartão completo, ou sem notícia do quadro, segue para o `tokenize`, que decide. Assim um formato
 * inesperado do `onCardChange` nunca trava o pagamento.
 */
export function faltaNoCartao(estado: MudancaNoCartao | null): FaltaNoCartao | null {
  if (!estado || estado.isComplete !== false) return null
  const erros = estado.errors ?? {}
  const campos = (Object.keys(CAMPOS_DO_CARTAO) as CampoDoCartao[]).filter((c) => Boolean(erros[c]))
  if (campos.length > 0) {
    return {
      campos,
      mensagem: `Confira no cartão: ${emLista(campos.map((c) => CAMPOS_DO_CARTAO[c]))}.`,
    }
  }
  return {
    campos: [],
    mensagem: `Preencha todos os dados do cartão: ${emLista(Object.values(CAMPOS_DO_CARTAO))}.`,
  }
}

interface CheckoutDaAbacatePay {
  mount(seletor: string): Promise<void>
  tokenize(pagador: PagadorDoCartao): Promise<{ token: string; brand?: string; lastFour?: string }>
  destroy?: () => void
  unmount?: () => void
}

declare global {
  interface Window {
    AbacatePay?: {
      create(opcoes: {
        publicKey: string
        /** Em centavos: o valor que o servidor vai cobrar. */
        amount: number
        /** A biblioteca aceita "pt", "en" ou "es" ("pt-BR" cai no inglês). */
        locale?: 'pt' | 'en' | 'es'
        theme?: 'light' | 'dark'
        /** Mostra a bandeira ao lado do número enquanto a pessoa digita. */
        icons?: boolean
        /** A cada mudança no quadro: completo, válido e o erro de cada campo. */
        onCardChange?: (estado: MudancaNoCartao) => void
      }): CheckoutDaAbacatePay
    }
  }
}

const MENSAGENS: Record<string, string> = {
  THREE_DS_FAILED:
    'O banco não confirmou a verificação de segurança. Tente de novo ou use outro cartão.',
  CARD_INVALID: 'Cartão inválido. Confira o número, a validade e o código.',
  CARD_INCOMPLETE:
    'Preencha todos os dados do cartão: o nome impresso no cartão, o número, a validade e o código de segurança.',
  PAYER_INVALID: 'Confira o CPF e o celular informados.',
}

/** O `code` dos erros do abacatepay.js (vazio quando não há). */
export function codigoDoErroDoCartao(falha: unknown): string {
  return typeof falha === 'object' && falha !== null && 'code' in falha
    ? String((falha as { code: unknown }).code).slice(0, 40)
    : ''
}

/** Erro com código conhecido: dado do cartão ou de quem paga, não defeito. */
export function ehErroConhecidoDoCartao(falha: unknown): boolean {
  return codigoDoErroDoCartao(falha) in MENSAGENS
}

/** Mensagem para os erros do abacatepay.js (eles trazem `code`). */
export function mensagemDoErroDoCartao(falha: unknown): string {
  return (
    MENSAGENS[codigoDoErroDoCartao(falha)] ??
    'Não foi possível validar o cartão. Confira os dados e tente de novo.'
  )
}

/** O que o formulário do pagamento usa: trocar o cartão digitado por um token de uso único. */
export interface ControleDoCartao {
  tokenizar(pagador: PagadorDoCartao): Promise<string>
  /** O que falta no quadro antes de tokenizar (`null`: nada, ou ainda sem notícia do quadro). */
  falta(): FaltaNoCartao | null
  /** Os 4 últimos números do cartão do último token, se a biblioteca disse (para o resumo). */
  final?(): string | null
}

const ID_DO_QUADRO = 'abacatepay-cartao'

export function CartaoSeguro({
  chavePublica,
  valorCentavos,
  controleRef,
  aoMudarPronto,
  aoFalhar,
  aviso,
  aoMudarCartao,
  semPix = false,
  classeDoQuadro,
  classeDosAvisos,
  aoComecar,
}: {
  /**
   * A pessoa começou a preencher o quadro (medição, #676): o foco entrou no iframe da AbacatePay,
   * ou o quadro ficou completo (preenchimento automático). Pode vir mais de uma vez.
   */
  aoComecar?: () => void
  /** A moldura do quadro (nas telas de entrada, o campo branco no lugar do cartão com contorno). */
  classeDoQuadro?: string
  /** Os avisos embaixo do quadro (nas telas de entrada, 14 px no vermelho delas). */
  classeDosAvisos?: string
  /** No plano anual não há Pix Automático: o recado de erro não manda para ele. */
  semPix?: boolean
  /** O que falta no cartão, mostrado logo abaixo do quadro (o formulário decide quando). */
  aviso?: string | null
  /** A cada mudança no quadro (para apagar o aviso quando a pessoa completa o cartão). */
  aoMudarCartao?: (falta: FaltaNoCartao | null) => void
  chavePublica: string
  valorCentavos: number
  controleRef: RefObject<ControleDoCartao | null>
  aoMudarPronto?: (pronto: boolean) => void
  /** O formulário seguro não carregou (medição): o motivo curto e o erro, se houver. */
  aoFalhar?: (motivo: string, falha?: unknown) => void
}) {
  const checkout = useRef<CheckoutDaAbacatePay | null>(null)
  const estadoDoCartao = useRef<MudancaNoCartao | null>(null)
  const finalDoCartao = useRef<string | null>(null)
  // Em ref: trocar a função não monta o quadro de novo (o cartão digitado se perderia).
  const aoMudarCartaoRef = useRef(aoMudarCartao)
  useEffect(() => {
    aoMudarCartaoRef.current = aoMudarCartao
  }, [aoMudarCartao])
  const aoComecarRef = useRef(aoComecar)
  useEffect(() => {
    aoComecarRef.current = aoComecar
  }, [aoComecar])

  // O foco dentro do iframe não chega a esta página: quando ele entra no quadro, a janela perde o
  // foco e o elemento ativo passa a ser o iframe, que fica dentro da moldura.
  useEffect(() => {
    function aoSairDaJanela() {
      setTimeout(() => {
        const ativo = document.activeElement
        if (ativo?.tagName === 'IFRAME' && document.getElementById(ID_DO_QUADRO)?.contains(ativo)) {
          aoComecarRef.current?.()
        }
      }, 0)
    }
    window.addEventListener('blur', aoSairDaJanela)
    return () => window.removeEventListener('blur', aoSairDaJanela)
  }, [])
  const [scriptPronto, setScriptPronto] = useState(
    () => typeof window !== 'undefined' && Boolean(window.AbacatePay),
  )
  const [estado, setEstado] = useState<'carregando' | 'pronto' | 'erro'>('carregando')

  useEffect(() => {
    const biblioteca = window.AbacatePay
    if (!scriptPronto || !biblioteca) return
    let cancelado = false
    // Criar e montar dentro da promessa: um erro da biblioteca (chave inválida, por exemplo) vira
    // o aviso de "não foi possível carregar", sem quebrar a tela.
    Promise.resolve()
      .then(() => {
        // Desmontado antes de começar (o React monta duas vezes em desenvolvimento): não cria.
        if (cancelado) return
        const atual = biblioteca.create({
          publicKey: chavePublica,
          amount: valorCentavos,
          locale: 'pt',
          theme: 'light',
          icons: true,
          onCardChange: (mudanca) => {
            if (cancelado) return
            estadoDoCartao.current = mudanca
            if (mudanca?.isComplete === true) aoComecarRef.current?.()
            aoMudarCartaoRef.current?.(faltaNoCartao(mudanca))
          },
        })
        checkout.current = atual
        return atual.mount(`#${ID_DO_QUADRO}`)
      })
      .then(() => {
        if (cancelado) return
        setEstado('pronto')
        aoMudarPronto?.(true)
      })
      .catch((falha: unknown) => {
        if (cancelado) return
        setEstado('erro')
        aoMudarPronto?.(false)
        aoFalhar?.('montagem', falha)
      })
    controleRef.current = {
      async tokenizar(pagador) {
        if (!checkout.current) throw new Error('Formulário do cartão indisponível.')
        const { token, lastFour } = await checkout.current.tokenize(pagador)
        finalDoCartao.current = typeof lastFour === 'string' && lastFour ? lastFour : null
        return token
      },
      falta: () => faltaNoCartao(estadoDoCartao.current),
      final: () => finalDoCartao.current,
    }
    return () => {
      cancelado = true
      controleRef.current = null
      aoMudarPronto?.(false)
      const atual = checkout.current
      if (atual) (atual.destroy ?? atual.unmount)?.call(atual)
      checkout.current = null
      estadoDoCartao.current = null
    }
  }, [scriptPronto, chavePublica, valorCentavos, controleRef, aoMudarPronto, aoFalhar])

  return (
    <div className="grid gap-2">
      <Script
        src={URL_DO_ABACATEPAY_JS}
        strategy="afterInteractive"
        onReady={() => setScriptPronto(true)}
        onError={() => {
          setEstado('erro')
          aoFalhar?.('script')
        }}
      />
      <div
        id={ID_DO_QUADRO}
        data-testid="cartao-seguro"
        className={classeDoQuadro ?? 'bg-card min-h-40 rounded-xl border p-2.5 sm:p-4'}
      />
      {aviso && estado === 'pronto' ? (
        <p
          className={classeDosAvisos ?? 'text-destructive font-semibold'}
          role="alert"
          data-testid="falta-no-cartao"
        >
          {aviso}
        </p>
      ) : null}
      {estado === 'carregando' ? (
        <p className="text-muted-foreground flex items-center gap-2" aria-live="polite">
          <LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin" />
          Carregando o formulário seguro do cartão…
        </p>
      ) : null}
      {estado === 'erro' ? (
        <p
          className={cn(
            'flex items-center gap-2',
            classeDosAvisos ?? 'text-destructive font-semibold',
          )}
          role="alert"
        >
          <CreditCardIcon aria-hidden="true" className="size-4" />
          Não foi possível carregar o formulário do cartão. Recarregue a página
          {semPix ? '.' : ' ou pague com o Pix Automático.'}
        </p>
      ) : null}
    </div>
  )
}
