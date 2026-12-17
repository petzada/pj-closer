'use client'

import { useCallback, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { MessagesSquareIcon } from 'lucide-react'

import type { EstadoDoNumero } from '@/components/base/indicador-do-numero'
import { cn } from '@/lib/utils'

import { lerEndereco, montarEndereco, SEM_FILTRO, type FiltroDaLista } from '../endereco'
import { ConversaAberta } from './conversa'
import { COLUNA_DA_LISTA } from './esqueleto'
import { ehListaAgrupada, ListaDeConversas } from './lista'
import { useAgora } from './use-agora'
import { useListaDeConversas } from './use-lista'

/** A lista das que esperam a resposta do usuário: a primeira seção da tela sem filtro. */
const QUEM_ESPERA: FiltroDaLista = { ...SEM_FILTRO, precisa: true }

/** A entrada atual do histórico foi criada ao abrir uma conversa a partir da lista? */
function veioDaLista(): boolean {
  const estado: unknown = window.history.state
  return typeof estado === 'object' && estado !== null && 'daLista' in estado && !!estado.daLista
}

/**
 * O estado para um `replaceState` que não pode apagar a marca da lista. Sempre um objeto novo: o
 * estado atual traz os dados internos do Next e, devolvido como está, o endereço não seria relido.
 */
function marcaDaLista(): { daLista: true } | null {
  return veioDaLista() ? { daLista: true } : null
}

/**
 * Conversas: a lista à esquerda e a conversa aberta à direita. No celular são duas telas: a lista
 * e, ao tocar numa conversa, a conversa com o botão de voltar.
 *
 * No celular (abaixo de `md`) a conversa aberta toma a tela inteira, como no WhatsApp: fica fixa
 * por cima de tudo, e o marcador `data-slot="conversa-em-tela-cheia"` faz a casca tirar o cabeçalho
 * e a barra de baixo (`casca.tsx`). A seta do cabeçalho da conversa volta para a lista. Do `md`
 * para cima lista e conversa ficam lado a lado.
 */
export function CaixaDeEntrada({
  somenteLeitura = false,
  numero,
  vendedores = [],
}: {
  /**
   * Os vendedores da conta, quando há mais de um: o `?vendedor=` do endereço (a pílula) filtra a
   * lista, e sem ele a tela mostra "Todos". Vazio na conta de um vendedor só.
   */
  vendedores?: { id: string; nome: string }[]
  /**
   * A assinatura venceu há menos de 3 dias: dá para ler, responder, marcar a venda como fechada ou
   * perdida e anotar. Devolver ao PJ Closer, colocar no fluxo e o funil ficam indisponíveis.
   */
  somenteLeitura?: boolean
  /** O estado do número quando a tela abriu: caído ou bloqueado, trava o campo de resposta. */
  numero: EstadoDoNumero | null
}) {
  const router = useRouter()
  const parametros = useSearchParams()
  const {
    filtro,
    aberta,
    vendedor: pedido,
  } = useMemo(() => lerEndereco(new URLSearchParams(parametros.toString())), [parametros])
  // O id vem do endereço: só vale se for de um vendedor da conta (o servidor confere de novo).
  const vendedor = vendedores.find((v) => v.id === pedido) ?? null
  const vendedorId = vendedor?.id ?? null
  const agora = useAgora()

  const lista = useListaDeConversas(filtro, vendedorId)
  const esperam = useListaDeConversas(ehListaAgrupada(filtro) ? QUEM_ESPERA : null, vendedorId)

  // A posição da lista no celular: ela some da tela enquanto a conversa está aberta.
  const refDaLista = useRef<HTMLDivElement>(null)
  const posicaoDaLista = useRef(0)
  useLayoutEffect(() => {
    if (!aberta && refDaLista.current) refDaLista.current.scrollTop = posicaoDaLista.current
  }, [aberta])

  const abrir = useCallback(
    (id: string) => {
      if (aberta) {
        // Lado a lado (tela larga), trocar de conversa não empilha entradas no histórico.
        window.history.replaceState(marcaDaLista(), '', montarEndereco(filtro, id, vendedorId))
        return
      }
      posicaoDaLista.current = refDaLista.current?.scrollTop ?? 0
      // A marca diz que há uma entrada da lista logo atrás no histórico. Fica no próprio
      // histórico, então continua valendo depois de recarregar a página.
      window.history.pushState({ daLista: true }, '', montarEndereco(filtro, id, vendedorId))
    },
    [filtro, aberta, vendedorId],
  )
  const voltar = useCallback(() => {
    if (veioDaLista()) {
      // Volta para a entrada da lista: assim o "voltar" do aparelho não reabre a conversa.
      window.history.back()
      return
    }
    // Link direto: não há lista atrás, a seta troca o endereço.
    window.history.replaceState(null, '', montarEndereco(filtro, null, vendedorId))
  }, [filtro, vendedorId])
  const filtrar = useCallback(
    (novo: FiltroDaLista) => {
      posicaoDaLista.current = 0
      if (refDaLista.current) refDaLista.current.scrollTop = 0
      window.history.replaceState(marcaDaLista(), '', montarEndereco(novo, aberta, vendedorId))
    },
    [aberta, vendedorId],
  )
  /** Sai do filtro de vendedor e volta a "Todos" (com o filtro de lista pedido). */
  const verTodosOsVendedores = useCallback(
    (novo: FiltroDaLista) => {
      posicaoDaLista.current = 0
      if (refDaLista.current) refDaLista.current.scrollTop = 0
      window.history.replaceState(marcaDaLista(), '', montarEndereco(novo, aberta, null))
    },
    [aberta],
  )
  const atualizarLista = lista.atualizar
  const atualizarQuemEspera = esperam.atualizar
  /**
   * Algo mudou numa conversa (resposta enviada, marcada como lida, situação trocada): as listas
   * buscam de novo e o layout recarrega, para o selo de ouro da barra (contado lá) acompanhar.
   */
  const aoMudarUmaConversa = useCallback(() => {
    atualizarLista()
    atualizarQuemEspera()
    router.refresh()
  }, [atualizarLista, atualizarQuemEspera, router])

  // A tela ocupa o que sobra da tela abaixo dela. O que vem antes nem sempre é só o cabeçalho de
  // 4rem: a faixa da assinatura (teste, vencida, pagamento em nova tentativa) e a da Black Friday
  // entram por cima, e com a altura fixa o campo de resposta ia parar atrás da barra do celular.
  const refDaCaixa = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const caixa = refDaCaixa.current
    if (!caixa) return
    const medir = () => {
      const topo = Math.round(caixa.getBoundingClientRect().top + window.scrollY)
      caixa.style.setProperty('--topo-da-caixa', `${topo}px`)
    }
    medir()
    // O topo muda quando uma faixa entra, sai ou quebra linha: tudo isso mexe na altura do corpo.
    const observador = new ResizeObserver(medir)
    observador.observe(document.body)
    window.addEventListener('resize', medir)
    return () => {
      observador.disconnect()
      window.removeEventListener('resize', medir)
    }
  }, [])

  return (
    <div
      ref={refDaCaixa}
      style={{ '--topo-da-caixa': '4rem' } as CSSProperties}
      className="flex h-[calc(100dvh-var(--topo-da-caixa)-5rem-env(safe-area-inset-bottom))] lg:h-[calc(100dvh-var(--topo-da-caixa))]"
    >
      <section
        aria-label="Lista de conversas"
        className={cn(
          'min-w-0 flex-col md:flex',
          COLUNA_DA_LISTA,
          aberta ? 'hidden' : 'flex w-full',
        )}
      >
        <ListaDeConversas
          refDaRolagem={refDaLista}
          filtro={filtro}
          lista={lista}
          esperam={esperam}
          somenteLeitura={somenteLeitura}
          selecionada={aberta}
          agora={agora}
          aoAbrir={abrir}
          aoFiltrar={filtrar}
          vendedor={vendedor}
          aoVerTodosOsVendedores={verTodosOsVendedores}
        />
      </section>

      <section
        aria-label="Conversa aberta"
        data-slot={aberta ? 'conversa-em-tela-cheia' : undefined}
        className={cn(
          'min-w-0 flex-1 flex-col md:flex',
          aberta
            ? // `h-dvh`: a altura acompanha a barra do navegador. O topo respeita o recorte da
              // câmera; embaixo, quem respeita a área do gesto é o campo de resposta.
              'bg-background flex max-md:fixed max-md:inset-x-0 max-md:top-0 max-md:z-40 max-md:h-dvh max-md:pt-[env(safe-area-inset-top)]'
            : 'hidden',
        )}
      >
        {aberta ? (
          <ConversaAberta
            key={aberta}
            id={aberta}
            agora={agora}
            somenteLeitura={somenteLeitura}
            numero={numero}
            aoVoltar={voltar}
            aoMudar={aoMudarUmaConversa}
            aoEntrarNoFluxo={(id) => {
              // A conversa sai de "Outras conversas" e passa a valer com as demais.
              window.history.replaceState(
                marcaDaLista(),
                '',
                montarEndereco(SEM_FILTRO, id, vendedorId),
              )
            }}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
            {/* Sem ouro: aqui não há nada pedindo o olho. */}
            <span className="bg-pedra mb-4 flex size-18 items-center justify-center rounded-full">
              <MessagesSquareIcon aria-hidden="true" className="size-8" />
            </span>
            <p className="text-xl font-bold">Escolha uma conversa</p>
            <p className="text-muted-foreground mt-1.5 max-w-sm">
              Aqui você vê tudo o que o PJ Closer conversou, responde quando quiser e marca a venda
              como fechada ou perdida.
            </p>
          </div>
        )}
      </section>
    </div>
  )
}
