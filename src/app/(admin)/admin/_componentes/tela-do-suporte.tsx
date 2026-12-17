'use client'

// Suporte do painel (`design/telas/admin-novo.html`, capítulo 4): as conversas do suporte ao vivo
// à esquerda e o chat aberto à direita, numa caixa de duas colunas; os filtros ficam presos ao
// título. "assistente" aqui é só o nome de quem respondeu, em texto (o painel não mostra a ilustração).
//
// Sem tempo real: a lista relê a cada 30 s e o chat aberto a cada 10 s, só com a aba visível
// (`fetch` sem cache). Chat novo ou mensagem nova de cliente toca um som curto (Web Audio) e o
// título da aba mostra as não lidas, por exemplo "(3) Suporte · PJ Closer".
//
// Mandar mensagem pelo painel põe o fundador no comando: o atendente de IA pausa nesta conversa
// até "Devolver à assistente". Se havia caso esperando o fundador, ele sai da espera.
//
// No celular (o fundador chega pelo link do aviso do Telegram) a lista ocupa a tela; a conversa
// aberta toma a tela inteira (`data-tela-cheia` esconde a barra de baixo), acompanha o teclado e
// leva as ações no botão ao lado do nome.
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  MessageCircleIcon,
  SendIcon,
} from 'lucide-react'

import { Button, buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import type { ConversaDoPainel, ListaDoSuporte } from '@/app/api/admin/suporte/servico'
import {
  ROTULO_DO_MOTIVO_DO_CASO,
  TAMANHO_MAXIMO_NO_SUPORTE,
  type ConversaNoPainel,
  type DetalheDaConversaNoPainel,
  type MensagemDeSuporteNaTela,
  type SituacaoNoPainel,
} from '@shared/contratos/suporte'
import { haQuanto, quando } from './formatos'
import { Cabeca, Selo, Vazio, type TomDoSelo } from './pecas'
import { tocarSomDeAviso } from './som-de-aviso'

export const ATUALIZAR_LISTA_MS = 30_000
export const ATUALIZAR_CHAT_MS = 10_000
const TITULO = 'Suporte · PJ Closer'

export const SITUACAO: Record<SituacaoNoPainel, { rotulo: string; tom: TomDoSelo }> = {
  esperando_voce: { rotulo: 'Esperando você', tom: 'ouro' },
  com_bot: { rotulo: 'Com a assistente', tom: 'neutro' },
  voce_no_comando: { rotulo: 'Você no comando', tom: 'escuro' },
  encerrada: { rotulo: 'Encerrada', tom: 'neutro' },
}

/** Os filtros presos ao título; "Encerradas" fica sem número (são as dos últimos 7 dias). */
const FILTROS: { valor: SituacaoNoPainel; rotulo: string; contar: boolean }[] = [
  { valor: 'esperando_voce', rotulo: 'Esperando você', contar: true },
  { valor: 'com_bot', rotulo: 'Com a assistente', contar: true },
  { valor: 'voce_no_comando', rotulo: 'Você no comando', contar: true },
  { valor: 'encerrada', rotulo: 'Encerradas', contar: false },
]

/** Abaixo de `lg` a lista some e o chat ocupa a tela inteira. */
const TELA_CHEIA = '(max-width: 1023.98px)'

/** Aparelho de toque (sem mouse): o Enter do teclado virtual não manda a mensagem. */
function telaDeToque(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
}

/** Desde quando a conversa espera resposta: a última mensagem do cliente. */
const esperaDesde = (c: ConversaNoPainel) => c.ultimaDoClienteEm ?? c.ultimaMensagemEm

/**
 * Quem espera você no topo, de quem espera há mais tempo para quem chegou agora; o resto fica na
 * ordem que veio do servidor.
 */
export function porEspera(itens: ConversaNoPainel[]): ConversaNoPainel[] {
  const esperando = itens
    .filter((c) => c.situacao === 'esperando_voce')
    .sort((a, b) => esperaDesde(a) - esperaDesde(b))
  return [...esperando, ...itens.filter((c) => c.situacao !== 'esperando_voce')]
}

/** O título da aba com as não lidas. */
export function tituloDaAba(naoLidas: number): string {
  return naoLidas > 0 ? `(${naoLidas}) ${TITULO}` : TITULO
}

async function pedir<T>(caminho: string, corpo?: unknown): Promise<T> {
  const resposta = await fetch(caminho, {
    method: corpo === undefined ? 'GET' : 'POST',
    headers: corpo === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    cache: 'no-store',
  })
  const json = (await resposta.json().catch(() => ({}))) as T & { erro?: string }
  if (!resposta.ok) throw new Error(json.erro ?? 'Não foi possível falar com o servidor agora.')
  return json
}

/** Repete `tarefa` a cada `intervalo` só com a aba visível, e de novo assim que ela volta. */
function useComAbaVisivel(tarefa: (() => void) | null, intervalo: number) {
  const atual = useRef(tarefa)
  useEffect(() => {
    atual.current = tarefa
  }, [tarefa])
  const ligado = tarefa !== null
  useEffect(() => {
    if (!ligado) return
    const rodar = () => {
      if (document.visibilityState === 'visible') atual.current?.()
    }
    const relogio = window.setInterval(rodar, intervalo)
    document.addEventListener('visibilitychange', rodar)
    return () => {
      window.clearInterval(relogio)
      document.removeEventListener('visibilitychange', rodar)
    }
  }, [ligado, intervalo])
}

/** A segunda linha de cada conversa: o caso, a tela de origem ou a avaliação. */
function apoioDaConversa(c: ConversaNoPainel): string {
  if (c.caso) return `Caso ${c.caso}`
  if (c.situacao === 'encerrada' && c.nota !== null) {
    return `Avaliação ${c.nota}/5${c.resolvido === null ? '' : c.resolvido ? ', resolveu' : ', não resolveu'}`
  }
  return c.pagina ? `Abriu em ${c.pagina}` : SITUACAO[c.situacao].rotulo
}

function Lista({
  itens,
  aberta,
  agora,
  aoAbrir,
}: {
  itens: ConversaNoPainel[]
  aberta: string | null
  agora: number
  aoAbrir: (id: string) => void
}) {
  if (itens.length === 0) {
    return <p className="text-muted-foreground px-4 py-6">Nenhuma conversa neste filtro.</p>
  }
  return (
    <ul aria-label="Conversas do suporte" className="flex flex-col">
      {itens.map((c) => (
        <li key={c.id} data-conversa={c.id}>
          <button
            type="button"
            onClick={() => aoAbrir(c.id)}
            aria-current={aberta === c.id ? 'true' : undefined}
            className={cn(
              'focus-visible:ring-ring flex w-full min-w-0 flex-col gap-0.5 border-b px-4 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset',
              aberta === c.id ? 'bg-pedra' : 'hover:bg-pedra/60',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                data-nome
                className={cn('min-w-0 flex-1 truncate', c.naoLida ? 'font-bold' : 'font-semibold')}
              >
                {c.nomeDoCliente || 'Cliente sem nome'}
              </span>
              <span
                className={cn(
                  'shrink-0 text-sm',
                  c.situacao === 'esperando_voce'
                    ? 'text-foreground font-semibold'
                    : 'text-muted-foreground',
                )}
              >
                {c.situacao === 'esperando_voce'
                  ? haQuanto(esperaDesde(c), agora)
                  : quando(c.ultimaMensagemEm)}
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-2">
              <span className="text-muted-foreground min-w-0 flex-1 truncate">
                {apoioDaConversa(c)}
              </span>
              {c.naoLida ? (
                <span className="bg-ouro text-ouro-tinta grid h-[22px] min-w-[22px] shrink-0 place-items-center rounded-full px-1.5 text-xs font-bold">
                  <span aria-hidden>•</span>
                  <span className="sr-only">Não lida</span>
                </span>
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const AUTOR: Record<MensagemDeSuporteNaTela['autor'], string> = {
  cliente: 'Cliente',
  atendente: 'Assistente',
  fundador: 'Você',
  sistema: 'Sistema',
}

function horaCurta(instante: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
  }).format(instante)
}

function Mensagem({ mensagem, nome }: { mensagem: MensagemDeSuporteNaTela; nome: string }) {
  if (mensagem.autor === 'sistema') {
    return (
      <p className="text-muted-foreground mx-auto max-w-[90%] text-center text-sm">
        {mensagem.texto}
      </p>
    )
  }
  const doFundador = mensagem.autor === 'fundador'
  return (
    <div
      className={cn(
        'flex max-w-[76%] flex-col gap-[3px] max-lg:max-w-[88%]',
        doFundador ? 'items-end self-end' : 'items-start',
      )}
    >
      <div
        className={cn(
          'px-[15px] py-[11px] break-words whitespace-pre-wrap',
          doFundador
            ? 'bg-petroleo rounded-[20px_20px_6px_20px] text-white'
            : 'rounded-[20px_20px_20px_6px]',
          mensagem.autor === 'cliente' && 'bg-pedra',
          mensagem.autor === 'atendente' && 'text-foreground border bg-white',
        )}
      >
        {mensagem.texto}
      </div>
      <span className="text-muted-foreground px-1 text-sm">
        {mensagem.autor === 'cliente' ? nome : AUTOR[mensagem.autor]} ·{' '}
        {horaCurta(mensagem.criadoEm)}
      </span>
    </div>
  )
}

/** A mensagem que não saiu: fica no lugar, em vermelho claro, com "Tentar de novo". */
function NaoEnviada({
  texto,
  ocupado,
  aoTentar,
}: {
  texto: string
  ocupado: boolean
  aoTentar: () => void
}) {
  return (
    <div className="flex max-w-[76%] flex-col items-end gap-[3px] self-end max-lg:max-w-[88%]">
      <div className="bg-perigo-claro text-foreground rounded-[20px_20px_6px_20px] px-[15px] py-[11px] break-words whitespace-pre-wrap">
        {texto}
      </div>
      <span className="text-perigo px-1 text-sm font-semibold">
        Não enviada ·{' '}
        <button
          type="button"
          disabled={ocupado}
          onClick={aoTentar}
          className="text-foreground underline underline-offset-2"
        >
          Tentar de novo
        </button>
      </span>
    </div>
  )
}

function FichaDaConta({
  contaId,
  aberta,
  aoFechar,
}: {
  contaId: string
  aberta: boolean
  aoFechar: () => void
}) {
  const [ficha, setFicha] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    if (!aberta) return
    let vivo = true
    pedir<{ ficha: string }>(`/api/admin/contas/${encodeURIComponent(contaId)}/ficha-de-suporte`)
      .then((r) => {
        if (vivo) setFicha(r.ficha)
      })
      .catch((falha: unknown) => {
        if (vivo) setErro(falha instanceof Error ? falha.message : 'Não foi possível ler a ficha.')
      })
    return () => {
      vivo = false
    }
  }, [aberta, contaId])
  return (
    <Sheet open={aberta} onOpenChange={(abrir) => (abrir ? null : aoFechar())}>
      <SheetContent side="right" className="flex flex-col overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Ficha da conta</SheetTitle>
          <SheetDescription>O mesmo resumo que a assistente recebe.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 px-4">
          {erro ? <p className="text-perigo">{erro}</p> : null}
          {ficha === null && !erro ? <p className="text-muted-foreground">Carregando…</p> : null}
          {ficha ? (
            <pre className="font-sans text-sm break-words whitespace-pre-wrap">{ficha}</pre>
          ) : null}
        </div>
        <div className="px-4 pb-6">
          <Link
            href={`/admin/contas/${encodeURIComponent(contaId)}`}
            className={buttonVariants({ className: 'h-11 w-full' })}
          >
            Abrir a conta
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  )
}

function Chat({
  conversa,
  aoVoltar,
  aoMudar,
  aoMarcarNaoLida,
}: {
  conversa: DetalheDaConversaNoPainel
  aoVoltar: () => void
  aoMudar: (nova: DetalheDaConversaNoPainel) => void
  aoMarcarNaoLida: () => void
}) {
  const [texto, setTexto] = useState('')
  const [naoEnviada, setNaoEnviada] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [confirmandoFim, setConfirmandoFim] = useState(false)
  const [vendoFicha, setVendoFicha] = useState(false)
  const mensagens = useRef<HTMLDivElement>(null)
  const secao = useRef<HTMLElement>(null)
  const ultima = conversa.mensagens.at(-1)?.id

  // Abaixo de `lg` o chat é tela cheia. A altura acompanha a área visível de verdade (com o
  // teclado aberto, o iOS não encolhe o `dvh`), para o campo de mensagem não ficar atrás do
  // teclado; e a página de trás não rola enquanto o chat está aberto.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    if (!window.matchMedia(TELA_CHEIA).matches) return
    const rolagemAnterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const visivel = window.visualViewport
    const medir = () => {
      if (!visivel) return
      secao.current?.style.setProperty('--altura-visivel', `${visivel.height}px`)
      secao.current?.style.setProperty('--topo-visivel', `${visivel.offsetTop}px`)
    }
    medir()
    visivel?.addEventListener('resize', medir)
    visivel?.addEventListener('scroll', medir)
    return () => {
      document.body.style.overflow = rolagemAnterior
      visivel?.removeEventListener('resize', medir)
      visivel?.removeEventListener('scroll', medir)
    }
  }, [])

  // Mensagem nova: desce só a lista de mensagens. `scrollIntoView` rolaria a página junto, e no
  // celular ela pulava a cada releitura.
  useEffect(() => {
    const lista = mensagens.current
    if (lista) lista.scrollTop = lista.scrollHeight
  }, [ultima, naoEnviada])

  const agir = async (acao: string, corpo: unknown = {}, mostrarErro = true) => {
    setOcupado(true)
    setErro(null)
    try {
      const resposta = await pedir<ConversaDoPainel>(
        `/api/admin/suporte/${encodeURIComponent(conversa.id)}/${acao}`,
        corpo,
      )
      aoMudar(resposta.conversa)
      return true
    } catch (falha) {
      if (mostrarErro) {
        setErro(falha instanceof Error ? falha.message : 'Não deu certo. Tente de novo.')
      }
      return false
    } finally {
      setOcupado(false)
    }
  }

  /** Manda o texto; se não sair, ele fica na conversa como "Não enviada", sem se perder. */
  const enviar = async (limpo: string) => {
    if (!limpo || ocupado) return
    setNaoEnviada(null)
    setTexto('')
    if (!(await agir('mensagens', { texto: limpo }, false))) setNaoEnviada(limpo)
  }

  const encerrada = conversa.estado === 'encerrada'
  const situacao = SITUACAO[conversa.situacao]
  const nome = conversa.nomeDoCliente || 'Cliente'
  const primeiroNome = nome.split(' ')[0] ?? nome
  const noComando = conversa.situacao === 'voce_no_comando'
  const devolver = () => void agir('devolver')
  const marcarNaoLida = async () => {
    if (await agir('leitura', { lida: false })) aoMarcarNaoLida()
  }

  return (
    <section
      ref={secao}
      data-tela-cheia
      aria-label={`Conversa com ${nome}`}
      className="bg-card flex min-h-0 min-w-0 flex-col max-lg:fixed max-lg:inset-x-0 max-lg:top-[var(--topo-visivel,0px)] max-lg:z-40 max-lg:h-[var(--altura-visivel,100dvh)] lg:h-full"
    >
      <header className="flex flex-col gap-3 border-b px-5 py-4 max-lg:gap-2 max-lg:px-2 max-lg:pt-[max(0.5rem,env(safe-area-inset-top))] max-lg:pb-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={aoVoltar}
            aria-label="Voltar à lista"
            className="text-foreground inline-flex size-11 shrink-0 items-center justify-center rounded-xl lg:hidden"
          >
            <ArrowLeftIcon className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold">{nome}</h2>
            <p className="text-muted-foreground truncate text-sm max-lg:hidden">
              {conversa.emailDoCliente ?? ''}
              {conversa.pagina ? ` · abriu em ${conversa.pagina}` : ''}
            </p>
          </div>
          <Selo tom={situacao.tom} className="max-lg:hidden">
            {situacao.rotulo}
          </Selo>
          {/* No celular as ações ficam no botão ao lado do nome. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="secondary"
                  size="icon"
                  className="size-11 lg:hidden"
                  aria-label="Ações da conversa"
                />
              }
            >
              <ChevronDownIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-60">
              <DropdownMenuItem onClick={() => setVendoFicha(true)}>
                Ver a ficha da conta
              </DropdownMenuItem>
              {noComando ? (
                <DropdownMenuItem disabled={ocupado} onClick={devolver}>
                  Devolver à assistente
                </DropdownMenuItem>
              ) : null}
              {!conversa.naoLida ? (
                <DropdownMenuItem disabled={ocupado} onClick={() => void marcarNaoLida()}>
                  Marcar como não lida
                </DropdownMenuItem>
              ) : null}
              {!encerrada ? (
                <DropdownMenuItem
                  variant="destructive"
                  disabled={ocupado}
                  onClick={() => setConfirmandoFim(true)}
                >
                  Encerrar conversa
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="flex flex-wrap gap-2 max-lg:hidden">
          <Button variant="secondary" onClick={() => setVendoFicha(true)}>
            Ver a ficha da conta
          </Button>
          {noComando ? (
            <Button variant="secondary" disabled={ocupado} onClick={devolver}>
              Devolver à assistente
            </Button>
          ) : null}
          {!encerrada ? (
            <Button variant="secondary" disabled={ocupado} onClick={() => setConfirmandoFim(true)}>
              Encerrar conversa
            </Button>
          ) : null}
          {!conversa.naoLida ? (
            <Button variant="ghost" disabled={ocupado} onClick={() => void marcarNaoLida()}>
              Marcar como não lida
            </Button>
          ) : null}
        </div>
        {confirmandoFim ? (
          <div
            role="alertdialog"
            aria-label="Confirmar o encerramento"
            className="bg-pedra flex flex-col gap-2 rounded-2xl p-3.5"
          >
            <p>Encerrar esta conversa? O cliente vê que você encerrou o atendimento.</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button
                variant="secondary"
                className="max-lg:h-11"
                onClick={() => setConfirmandoFim(false)}
              >
                Agora não
              </Button>
              <Button
                className="max-lg:h-11"
                disabled={ocupado}
                onClick={async () => {
                  setConfirmandoFim(false)
                  await agir('encerrar')
                }}
              >
                Sim, encerrar
              </Button>
            </div>
          </div>
        ) : null}
        {conversa.situacao === 'esperando_voce' && conversa.caso ? (
          // No celular o recado do caso não passa de umas quatro linhas (rola por dentro): com o
          // teclado aberto, as mensagens e o campo precisam caber na tela.
          <p className="bg-ouro-claro text-ouro-tinta rounded-2xl px-3.5 py-2.5 wrap-anywhere max-lg:max-h-28 max-lg:overflow-y-auto">
            <b>Caso {conversa.caso}</b>
            {conversa.motivoDoCaso ? ` (${ROTULO_DO_MOTIVO_DO_CASO[conversa.motivoDoCaso]})` : ''}
            {conversa.perguntaDoCaso ? `: ${conversa.perguntaDoCaso}` : ''}
            <span className="mt-1 block">
              Responder aqui tira o caso da espera e para os lembretes do Telegram.
            </span>
          </p>
        ) : null}
      </header>

      <div
        ref={mensagens}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-[18px] max-lg:px-[18px]"
        aria-live="polite"
      >
        <div className="mt-auto" aria-hidden />
        {conversa.mensagens.map((mensagem) => (
          <Mensagem key={mensagem.id} mensagem={mensagem} nome={primeiroNome} />
        ))}
        {naoEnviada ? (
          <NaoEnviada
            texto={naoEnviada}
            ocupado={ocupado}
            aoTentar={() => void enviar(naoEnviada)}
          />
        ) : null}
        {encerrada && conversa.nota !== null ? (
          <p className="text-muted-foreground text-center text-sm">
            Avaliação: {conversa.nota}/5
            {conversa.resolvido !== null
              ? conversa.resolvido
                ? ', resolveu'
                : ', não resolveu'
              : ''}
            {conversa.comentario ? ` · “${conversa.comentario}”` : ''}
          </p>
        ) : null}
      </div>

      <footer className="border-t px-5 pt-3.5 pb-[18px] max-lg:px-[18px] max-lg:pb-[max(1.125rem,env(safe-area-inset-bottom))]">
        {erro ? <p className="text-perigo mb-2">{erro}</p> : null}
        {encerrada ? (
          <p className="text-muted-foreground">
            Conversa encerrada: não dá para mandar mensagem. O cliente abre outra quando escrever.
          </p>
        ) : (
          <form
            className="flex items-end gap-2.5"
            onSubmit={(evento) => {
              evento.preventDefault()
              void enviar(texto.trim())
            }}
          >
            <Textarea
              value={texto}
              onChange={(evento) =>
                setTexto(evento.target.value.slice(0, TAMANHO_MAXIMO_NO_SUPORTE))
              }
              onKeyDown={(evento) => {
                // No toque não há Shift+Enter: lá o Enter quebra a linha e quem manda é o botão.
                if (
                  evento.key === 'Enter' &&
                  !evento.shiftKey &&
                  !evento.nativeEvent.isComposing &&
                  !telaDeToque()
                ) {
                  evento.preventDefault()
                  void enviar(texto.trim())
                }
              }}
              placeholder={`Escreva para ${primeiroNome}`}
              aria-label="Mensagem para o cliente"
              enterKeyHint="enter"
              autoCapitalize="sentences"
              rows={1}
              className="max-h-40 min-h-12 resize-none"
            />
            <Button
              type="submit"
              className="h-12 max-lg:w-12 max-lg:px-0"
              disabled={ocupado || !texto.trim()}
              aria-label="Enviar"
            >
              <SendIcon aria-hidden="true" />
              <span className="max-lg:hidden">Enviar</span>
            </Button>
          </form>
        )}
      </footer>
      <FichaDaConta
        contaId={conversa.contaId}
        aberta={vendoFicha}
        aoFechar={() => setVendoFicha(false)}
      />
    </section>
  )
}

export function TelaDoSuporte({
  inicial,
  agora: agoraInicial,
}: {
  inicial: ListaDoSuporte
  /** O relógio do servidor na montagem; a cada releitura da lista, passa a ser o do navegador. */
  agora: number
}) {
  const [lista, setLista] = useState(inicial)
  const [agora, setAgora] = useState(agoraInicial)
  const [filtro, setFiltro] = useState<SituacaoNoPainel>('esperando_voce')
  const [aberta, setAberta] = useState<string | null>(null)
  const [conversa, setConversa] = useState<DetalheDaConversaNoPainel | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  /** O fundador pediu "não lida" nesta conversa: a releitura de 10 s não marca como lida. */
  const manterNaoLida = useRef(false)
  /** Última mensagem do cliente já conhecida em cada conversa (para o som). */
  const conhecidas = useRef(
    new Map(inicial.itens.map((c) => [c.id, c.ultimaDoClienteEm ?? 0] as const)),
  )
  const abertaRef = useRef<string | null>(null)

  useEffect(() => {
    abertaRef.current = aberta
  }, [aberta])

  // Título da aba com as não lidas; volta ao anterior ao sair da tela.
  useEffect(() => {
    document.title = tituloDaAba(lista.naoLidas)
  }, [lista.naoLidas])
  useEffect(() => {
    const anterior = document.title
    return () => {
      document.title = anterior
    }
  }, [])

  const aplicarLista = useCallback((nova: ListaDoSuporte) => {
    let novidade = false
    for (const c of nova.itens) {
      const antes = conhecidas.current.get(c.id)
      const agora = c.ultimaDoClienteEm ?? 0
      // Chat novo ou mensagem nova do cliente; a conversa aberta já mostra a mensagem na tela.
      if ((antes === undefined || agora > antes) && c.id !== abertaRef.current) novidade = true
      conhecidas.current.set(c.id, Math.max(agora, antes ?? 0))
    }
    if (novidade) tocarSomDeAviso()
    setLista(nova)
    setAgora(Date.now())
  }, [])

  const atualizarLista = useCallback(async () => {
    try {
      aplicarLista(await pedir<ListaDoSuporte>('/api/admin/suporte'))
    } catch {
      // Falha passageira: tenta de novo na próxima volta.
    }
  }, [aplicarLista])

  useComAbaVisivel(atualizarLista, ATUALIZAR_LISTA_MS)

  /** A conversa aberta mudou: atualiza o chat e a linha da lista (leitura, situação). */
  const aplicarConversa = useCallback((nova: DetalheDaConversaNoPainel) => {
    setConversa(nova)
    if (nova.ultimaDoClienteEm !== null) {
      conhecidas.current.set(
        nova.id,
        Math.max(nova.ultimaDoClienteEm, conhecidas.current.get(nova.id) ?? 0),
      )
    }
    setLista((antes) => {
      const itens = antes.itens.map((c) =>
        c.id === nova.id
          ? {
              ...c,
              situacao: nova.situacao,
              naoLida: nova.naoLida,
              ultimaMensagemEm: nova.ultimaMensagemEm,
              ultimaDoClienteEm: nova.ultimaDoClienteEm,
              nota: nova.nota,
              resolvido: nova.resolvido,
            }
          : c,
      )
      return { itens, naoLidas: itens.filter((c) => c.naoLida).length }
    })
  }, [])

  const lerConversa = useCallback(
    async (id: string) => {
      try {
        const resposta = await pedir<ConversaDoPainel>(
          `/api/admin/suporte/${encodeURIComponent(id)}/abrir`,
          { marcarLida: !manterNaoLida.current },
        )
        if (abertaRef.current === id) aplicarConversa(resposta.conversa)
        setErro(null)
      } catch (falha) {
        if (abertaRef.current === id) {
          setErro(falha instanceof Error ? falha.message : 'Não foi possível abrir a conversa.')
        }
      }
    },
    [aplicarConversa],
  )

  const abrir = (id: string) => {
    manterNaoLida.current = false
    abertaRef.current = id
    setAberta(id)
    setConversa(null)
    void lerConversa(id)
  }

  useComAbaVisivel(aberta ? () => void lerConversa(aberta) : null, ATUALIZAR_CHAT_MS)

  const voltar = () => {
    abertaRef.current = null
    setAberta(null)
    setConversa(null)
    setErro(null)
  }

  const contagem = (valor: SituacaoNoPainel) =>
    lista.itens.filter((c) => c.situacao === valor).length
  const visiveis = porEspera(lista.itens.filter((c) => c.situacao === filtro))
  const comAAssistente = contagem('com_bot')

  const filtros = (
    <div
      role="group"
      aria-label="Filtro"
      className="flex [scrollbar-width:none] gap-2 max-lg:-mx-[18px] max-lg:overflow-x-auto max-lg:px-[18px] [&::-webkit-scrollbar]:hidden"
    >
      {FILTROS.map((f) => {
        const total = contagem(f.valor)
        const ativo = filtro === f.valor
        return (
          <button
            key={f.valor}
            type="button"
            aria-pressed={ativo}
            onClick={() => setFiltro(f.valor)}
            className={cn(
              'focus-visible:ring-ring inline-flex h-10 shrink-0 items-center rounded-full px-4 font-semibold whitespace-nowrap outline-none focus-visible:ring-2 max-lg:h-11',
              ativo ? 'bg-petroleo text-white' : 'bg-pedra text-foreground hover:brightness-95',
            )}
          >
            {f.rotulo}
            {f.contar && total > 0 ? ` · ${total}` : ''}
          </button>
        )
      })}
    </div>
  )

  return (
    <>
      <Cabeca titulo="Suporte" direita={filtros} />
      {visiveis.length === 0 && !aberta ? (
        filtro === 'esperando_voce' ? (
          <Vazio icone={CheckIcon} ok titulo="Ninguém esperando você" className="mt-10">
            {comAAssistente > 0
              ? `A assistente está cuidando de ${comAAssistente === 1 ? '1 conversa' : `${comAAssistente} conversas`}. `
              : ''}
            Quando uma precisar de você, ela aparece aqui e na fila Para fazer.
          </Vazio>
        ) : (
          <Vazio icone={MessageCircleIcon} titulo="Nenhuma conversa aqui" className="mt-10">
            Troque o filtro para ver as outras conversas.
          </Vazio>
        )
      ) : (
        <div className="grid min-h-0 max-lg:-mx-[18px] max-lg:border-t lg:h-[calc(100dvh-170px)] lg:min-h-[520px] lg:grid-cols-[330px_minmax(0,1fr)] lg:overflow-hidden lg:rounded-[20px] lg:border">
          <div className="min-w-0 overflow-y-auto lg:border-r">
            <Lista itens={visiveis} aberta={aberta} agora={agora} aoAbrir={abrir} />
          </div>
          {aberta ? (
            conversa && conversa.id === aberta ? (
              <Chat
                key={conversa.id}
                conversa={conversa}
                aoVoltar={voltar}
                aoMudar={(nova) => {
                  manterNaoLida.current = false
                  aplicarConversa(nova)
                }}
                aoMarcarNaoLida={() => {
                  manterNaoLida.current = true
                }}
              />
            ) : (
              // No celular a lista some atrás da conversa que abre: sem este botão, uma falha ao
              // abrir deixava a tela sem saída.
              <div
                data-tela-cheia
                className="bg-card flex flex-col items-center justify-center gap-3 px-4 py-8 text-center max-lg:fixed max-lg:inset-0 max-lg:z-40"
              >
                {erro ? (
                  <p className="text-perigo">{erro}</p>
                ) : (
                  <p className="text-muted-foreground">Abrindo a conversa…</p>
                )}
                <Button variant="secondary" className="h-11 lg:hidden" onClick={voltar}>
                  Voltar à lista
                </Button>
              </div>
            )
          ) : (
            <div className="text-muted-foreground grid place-items-center p-8 text-center max-lg:hidden">
              Abra uma conversa da lista para responder.
            </div>
          )}
        </div>
      )}
    </>
  )
}
