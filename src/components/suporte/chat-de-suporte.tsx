'use client'
// Chat de suporte da área logada: quem responde é o PJ Closer, que passa o caso a uma pessoa (o
// fundador) quando precisa. Com a pessoa cuidando, a tela troca a promessa (até 4 horas úteis; fora
// do horário, o próximo dia útil, `textos.ts`) e mostra "Falar no WhatsApp" como saída secundária,
// com o resumo do caso já escrito (melhorias do feedback, tema 10). Quando o cliente encerra ou
// pede uma pessoa, a tela pede a avaliação e mostra o mesmo botão.
//
// Não tem botão próprio: nada flutua por cima do conteúdo (DESIGN.md, 05/12/2026). Qualquer link
// para `#suporte` abre o chat: a tela Suporte (por "Mais" no celular e pelo pé da barra lateral no
// computador) e as telas de erro. No celular ele toma a tela inteira, no desenho das conversas, e
// é um diálogo de verdade (foco preso, Esc fecha e devolve o foco); no computador é um painel no
// canto, que não prende o foco.
//
// Sem tempo real: enquanto o PJ Closer escreve ou o caso está com uma pessoa, a tela consulta
// `/api/suporte` a cada poucos segundos. Se a consulta não sai, a faixa amarela avisa.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowLeftIcon, ArrowUpRightIcon, StarIcon, UserRoundIcon, XIcon } from 'lucide-react'

import { Button, buttonVariants } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { DadoDesatualizado, useUltimaAtualizacao } from '@/components/base/dado-desatualizado'
import { Balao, CampoDeMensagem, Ficha, Fichas, Marco } from '@/components/base/pecas'
import { Ilustracao } from '@/components/base/ilustracao'
import { LINK_DO_WHATSAPP_DE_SUPORTE } from '@/components/base/suporte'
import { cn } from '@/lib/utils'
import type { ConversaNoChat } from '@/app/api/suporte/servico'
import { TAMANHO_MAXIMO_NO_SUPORTE, type MensagemDeSuporteNaTela } from '@shared/contratos/suporte'
import { textosDoChat } from './textos'

const ESPERA_RAPIDA_MS = 2_500
const ESPERA_ABERTO_MS = 15_000
const ESPERA_FECHADO_MS = 30_000

/** Link terciário: tinta sublinhada, com 44 px de toque. */
const LINK_TERCIARIO =
  'text-foreground focus-visible:ring-ring inline-flex min-h-11 cursor-pointer items-center rounded-md font-semibold underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2'

/** Um link com o desenho da ficha (`Ficha` é sempre botão). */
const FICHA_DE_LINK =
  'bg-pedra text-foreground focus-visible:ring-ring inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-base font-semibold whitespace-nowrap outline-none select-none focus-visible:ring-2 active:scale-[0.98] active:brightness-95'

/** A partir desta largura o chat é um painel no canto; abaixo dela, toma a tela inteira. */
const TELA_LARGA = '(min-width: 640px)'
const BALAO_DO_SUPORTE = 'self-start rounded-br-[1.25rem] rounded-bl-md'

const FOCAVEIS =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'

const SUGESTOES = [
  'Por que meus envios estão pausados?',
  'Como conecto meu número?',
  'Como funciona a cobrança?',
]

interface RespostaDaApi {
  conversa?: ConversaNoChat | null
  erro?: string
}

const SEM_CONEXAO = 'Sem conexão. Confira a internet e tente de novo.'

async function pedir(caminho: string, corpo?: unknown): Promise<RespostaDaApi> {
  // O pedido que nem sai (sem rede) falha com uma mensagem do navegador, em inglês: troca pela nossa.
  const resposta = await fetch(caminho, {
    method: corpo === undefined ? 'GET' : 'POST',
    headers: corpo === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    cache: 'no-store',
  }).catch(() => {
    throw new Error(SEM_CONEXAO)
  })
  const json = (await resposta.json().catch(() => ({}))) as RespostaDaApi
  if (!resposta.ok) throw new Error(json.erro ?? 'Não foi possível falar com o suporte agora.')
  return json
}

/** Texto do suporte com o pouco de formatação que ele usa: **negrito**, [links](/tela) e linhas. */
function TextoFormatado({ texto }: { texto: string }) {
  const linhas = texto.split('\n')
  return (
    <>
      {linhas.map((linha, i) => (
        <span key={i} className="block min-h-[1em]">
          {trechos(linha)}
        </span>
      ))}
    </>
  )
}

function trechos(linha: string): ReactNode[] {
  const partes: ReactNode[] = []
  const padrao = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((\/[^)\s]*)\)/g
  let inicio = 0
  for (const achado of linha.matchAll(padrao)) {
    if (achado.index > inicio) partes.push(linha.slice(inicio, achado.index))
    if (achado[1]) {
      partes.push(<strong key={achado.index}>{achado[1]}</strong>)
    } else if (achado[3] && !achado[3].startsWith('//')) {
      partes.push(
        <Link
          key={achado.index}
          href={achado[3]}
          className="font-semibold underline underline-offset-4"
        >
          {achado[2]}
        </Link>,
      )
    } else {
      partes.push(achado[0])
    }
    inicio = achado.index + achado[0].length
  }
  if (inicio < linha.length) partes.push(linha.slice(inicio))
  return partes
}

/**
 * O rosto de quem atende, ao lado do balão (`design/telas/ilustracao-no-app.html`, quadro 11): a assistente
 * curiosa num círculo ouro-claro de 40 px; quando o fundador assume, as iniciais dele. Decorativo:
 * quem escreve já está dito no texto.
 */
function ComRosto({ fundador = false, children }: { fundador?: boolean; children: ReactNode }) {
  return (
    <div data-slot="com-rosto" className="flex max-w-[92%] items-end gap-2.5 self-start">
      <span
        aria-hidden="true"
        className="bg-ouro-claro text-ouro-tinta grid size-10 shrink-0 place-items-center overflow-hidden rounded-full text-sm font-bold"
      >
        {fundador ? 'M' : <Ilustracao pose="curiosa" tamanho={36} movimento="nenhum" />}
      </span>
      {children}
    </div>
  )
}

function Mensagem({ mensagem }: { mensagem: MensagemDeSuporteNaTela }) {
  if (mensagem.autor === 'sistema') return <Marco>{mensagem.texto}</Marco>
  if (mensagem.autor === 'cliente') {
    return (
      <Balao de="voce" data-autor="cliente">
        {mensagem.texto}
      </Balao>
    )
  }
  // O fundador escreve pelo painel do /admin: o balão ganha o destaque suave de ouro (é a resposta
  // que o cliente esperava), com o selo acima e o nome antes do texto (o texto é gravado puro; o
  // "Marcio:" é só da tela).
  if (mensagem.autor === 'fundador') {
    return (
      <>
        <span
          aria-hidden="true"
          className="-mb-1 self-start pr-1 pl-[3.375rem] text-sm font-semibold"
        >
          Marcio · equipe PJ Closer
        </span>
        <ComRosto fundador>
          <Balao de="empresa" data-autor="fundador" className="max-w-full">
            <strong>Marcio:</strong> {mensagem.texto}
          </Balao>
        </ComRosto>
      </>
    )
  }
  return (
    <ComRosto>
      <Balao
        de="pj-closer"
        data-autor={mensagem.autor}
        className={cn(BALAO_DO_SUPORTE, 'max-w-full whitespace-normal')}
      >
        <TextoFormatado texto={mensagem.texto} />
      </Balao>
    </ComRosto>
  )
}

function Escrevendo() {
  return (
    <ComRosto>
      <Balao de="pj-closer" className={cn(BALAO_DO_SUPORTE, 'flex h-11 items-center gap-1')}>
        <span className="sr-only">A assistente está escrevendo</span>
        {[0, 150, 300].map((atraso) => (
          <span
            key={atraso}
            aria-hidden="true"
            className="bg-muted-foreground/60 size-1.5 animate-bounce rounded-full motion-reduce:animate-none"
            style={{ animationDelay: `${atraso}ms` }}
          />
        ))}
      </Balao>
    </ComRosto>
  )
}

/** O WhatsApp de suporte em nova aba; `link` já traz o resumo do caso escrito na mensagem. */
function BotaoDoWhatsapp({ link }: { link: string | null }) {
  return (
    <a
      href={link ?? LINK_DO_WHATSAPP_DE_SUPORTE}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonVariants({ variant: 'secondary', className: 'w-full' })}
    >
      Falar no WhatsApp
    </a>
  )
}

function Avaliacao({
  conversa,
  aoAvaliar,
  aoRecomecar,
}: {
  conversa: ConversaNoChat
  aoAvaliar: (dados: {
    nota: number
    resolvido: boolean | null
    comentario: string
  }) => Promise<void>
  aoRecomecar: () => void
}) {
  const [nota, setNota] = useState(0)
  const [resolvido, setResolvido] = useState<boolean | null>(null)
  const [comentario, setComentario] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  if (conversa.avaliada) {
    return (
      <div className="flex flex-col gap-3 px-4.5 py-4">
        <p className="font-bold">Obrigado pela avaliação!</p>
        <p className="text-muted-foreground">
          Se ainda precisar de ajuda, fale com a gente pelo WhatsApp ou comece outro chat.
        </p>
        <Button onClick={aoRecomecar}>Começar outro chat</Button>
        <BotaoDoWhatsapp link={conversa.linkDoWhatsapp} />
      </div>
    )
  }

  const enviar = async () => {
    if (!nota) {
      setErro('Escolha uma nota de 1 a 5.')
      return
    }
    setEnviando(true)
    setErro(null)
    try {
      await aoAvaliar({ nota, resolvido, comentario })
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Não foi possível enviar.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 px-4.5 py-4">
      <div className="flex flex-col gap-1">
        <p className="font-bold">Como foi o suporte?</p>
        <div className="-ml-2 flex gap-0.5" role="radiogroup" aria-label="Nota de 1 a 5">
          {[1, 2, 3, 4, 5].map((valor) => (
            <button
              key={valor}
              type="button"
              role="radio"
              aria-checked={nota === valor}
              aria-label={`${valor} de 5`}
              onClick={() => setNota(valor)}
              className="focus-visible:ring-ring cursor-pointer rounded-full p-2 outline-none focus-visible:ring-2"
            >
              <StarIcon
                aria-hidden="true"
                className={cn(
                  'size-7',
                  valor <= nota ? 'fill-ouro text-ouro-escuro' : 'text-muted-foreground',
                )}
              />
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <p className="font-bold">Sua dúvida foi resolvida?</p>
        <div className="flex gap-2">
          {[
            { valor: true, rotulo: 'Sim' },
            { valor: false, rotulo: 'Não' },
          ].map((opcao) => (
            <Ficha
              key={opcao.rotulo}
              escolhida={resolvido === opcao.valor}
              onClick={() => setResolvido(opcao.valor)}
            >
              {opcao.rotulo}
            </Ficha>
          ))}
        </div>
      </div>
      <Textarea
        value={comentario}
        onChange={(evento) => setComentario(evento.target.value.slice(0, 1000))}
        placeholder="Quer contar algo mais? (opcional)"
        aria-label="Comentário (opcional)"
        rows={2}
      />
      {erro ? (
        <p role="alert" className="text-destructive">
          {erro}
        </p>
      ) : null}
      <Button onClick={enviar} carregando={enviando && 'Enviando…'}>
        Enviar avaliação
      </Button>
      <div className="flex flex-col gap-2 border-t pt-4">
        <p className="text-muted-foreground">
          Prefere falar com uma pessoa? O resumo da conversa já vai escrito.
        </p>
        <BotaoDoWhatsapp link={conversa.linkDoWhatsapp} />
      </div>
    </div>
  )
}

export function ChatDeSuporte() {
  const pagina = usePathname()
  const idDoTitulo = useId()
  const [aberto, setAberto] = useState(false)
  const [conversa, setConversa] = useState<ConversaNoChat | null>(null)
  const [carregou, setCarregou] = useState(false)
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  /** A última consulta não saiu: a tela mostra o que já tinha e avisa na faixa amarela. */
  const [semConexao, setSemConexao] = useState(false)
  const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao()
  /** Última mensagem que o cliente viu; `undefined` antes da primeira leitura. */
  const [vista, setVista] = useState<string | null | undefined>(undefined)
  /** No celular o chat toma a tela inteira e é um diálogo modal; no computador é um painel. */
  const [telaInteira, setTelaInteira] = useState(true)
  const fimDaLista = useRef<HTMLDivElement>(null)
  const painel = useRef<HTMLElement>(null)
  const campo = useRef<HTMLTextAreaElement>(null)
  const continuarAqui = useRef<HTMLButtonElement>(null)
  /** Quem tinha o foco quando o chat abriu: é para onde o foco volta ao fechar. */
  const quemAbriu = useRef<HTMLElement | null>(null)

  const aplicar = useCallback(
    (nova: ConversaNoChat | null | undefined) => {
      setConversa(nova ?? null)
      setCarregou(true)
      setSemConexao(false)
      marcarAtualizacao()
      // Na primeira leitura, o que já existia conta como visto: a bolinha não acende à toa.
      setVista((antes) => (antes === undefined ? (nova?.mensagens.at(-1)?.id ?? null) : antes))
    },
    [marcarAtualizacao],
  )

  const abrir = useCallback((origem?: Element | null) => {
    const foco = origem ?? document.activeElement
    quemAbriu.current = foco instanceof HTMLElement && foco !== document.body ? foco : null
    if (painel.current) painel.current.focus()
    setAberto(true)
  }, [])

  const atualizar = useCallback(async () => {
    try {
      aplicar((await pedir('/api/suporte')).conversa)
    } catch {
      // Tenta de novo na próxima volta; até lá, a faixa avisa que a tela pode estar atrasada.
      setSemConexao(true)
    }
  }, [aplicar])

  // Primeira leitura: uma conversa já aberta (ou esperando o fundador) continua de onde parou.
  useEffect(() => {
    let vivo = true
    pedir('/api/suporte')
      .then((resposta) => {
        if (vivo) aplicar(resposta.conversa)
      })
      .catch(() => {
        // Sem a primeira leitura, o chat abre vazio e a próxima volta tenta de novo.
      })
    return () => {
      vivo = false
    }
  }, [aplicar])

  // Links para `#suporte` abrem o chat.
  useEffect(() => {
    const abrirPelaAncora = () => {
      if (window.location.hash === '#suporte') {
        abrir()
        history.replaceState(null, '', window.location.pathname + window.location.search)
      }
    }
    const aoClicar = (evento: MouseEvent) => {
      const link = (evento.target as Element | null)?.closest?.('a[href$="#suporte"]')
      if (!link) return
      evento.preventDefault()
      abrir(link)
    }
    abrirPelaAncora()
    window.addEventListener('hashchange', abrirPelaAncora)
    document.addEventListener('click', aoClicar, true)
    return () => {
      window.removeEventListener('hashchange', abrirPelaAncora)
      document.removeEventListener('click', aoClicar, true)
    }
  }, [abrir])

  // Consulta periódica: rápida enquanto o PJ Closer escreve ou o caso foi aberto para uma pessoa.
  // Com a pessoa cuidando (caso aberto ou o fundador no comando pelo painel), a consulta continua
  // com o chat fechado, para a resposta acender a bolinha.
  const esperandoResposta = conversa?.respondendo || conversa?.estado === 'com_fundador'
  const pessoaCuidando = !!conversa?.pessoaCuidando
  useEffect(() => {
    if (!conversa && !aberto) return
    const espera = aberto
      ? esperandoResposta
        ? ESPERA_RAPIDA_MS
        : ESPERA_ABERTO_MS
      : pessoaCuidando
        ? ESPERA_FECHADO_MS
        : null
    if (espera === null) return
    const relogio = window.setInterval(() => {
      if (document.visibilityState === 'visible') void atualizar()
    }, espera)
    return () => window.clearInterval(relogio)
  }, [aberto, conversa, esperandoResposta, pessoaCuidando, atualizar])

  // Mensagem nova do suporte com o chat fechado: a bolinha acende.
  const ultima = conversa?.mensagens.at(-1)
  const naoLida =
    !aberto && vista !== undefined && !!ultima && ultima.id !== vista && ultima.autor !== 'cliente'

  // A bolinha de "mensagem nova" fica na casca (em "Mais" e na linha Suporte, `PontoDoSuporte`):
  // ela acende por este atributo no <html>, sem estado compartilhado.
  useEffect(() => {
    document.documentElement.toggleAttribute('data-suporte-nao-lido', naoLida)
    return () => document.documentElement.removeAttribute('data-suporte-nao-lido')
  }, [naoLida])

  const fechar = () => {
    setAberto(false)
    setVista(ultima?.id ?? null)
    // O foco volta para quem abriu o chat (o botão "Abrir o chat", a linha Suporte).
    const origem = quemAbriu.current
    quemAbriu.current = null
    if (origem?.isConnected) origem.focus()
  }

  useEffect(() => {
    if (!aberto) return
    const largura = window.matchMedia?.(TELA_LARGA)
    if (!largura) {
      painel.current?.focus()
      return
    }
    const focoInicial = largura.matches ? (campo.current ?? painel.current) : painel.current
    focoInicial?.focus()
    const conferir = () => setTelaInteira(!largura.matches)
    conferir()
    largura.addEventListener('change', conferir)
    return () => largura.removeEventListener('change', conferir)
  }, [aberto])

  useEffect(() => {
    if (aberto) fimDaLista.current?.scrollIntoView?.({ block: 'end' })
  }, [aberto, ultima?.id, conversa?.respondendo])

  const enviar = async (mensagem: string) => {
    const limpo = mensagem.trim()
    if (!limpo || enviando) return
    setEnviando(true)
    setErro(null)
    try {
      aplicar((await pedir('/api/suporte/mensagens', { texto: limpo, pagina })).conversa)
      setTexto('')
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Não foi possível enviar.')
    } finally {
      setEnviando(false)
    }
  }

  /** Encerrar sempre pede confirmação: o clique por engano perdia a resposta da pessoa. */
  const [confirmando, setConfirmando] = useState<'cliente' | 'pediu_humano' | null>(null)
  const [encerrando, setEncerrando] = useState(false)
  const encerrada = conversa?.estado === 'encerrada'

  useEffect(() => {
    const dialogo = painel.current
    if (!aberto || !dialogo) return
    if (confirmando && !encerrando) {
      continuarAqui.current?.focus()
    } else if (document.activeElement === document.body) {
      dialogo.focus()
    }
  }, [aberto, confirmando, encerrando, encerrada, conversa?.id, conversa?.avaliada])

  useEffect(() => {
    const dialogo = painel.current
    if (!aberto || !telaInteira || !dialogo) return
    const raiz = document.documentElement
    const overflowAnterior = raiz.style.overflow
    const area = window.visualViewport
    const ajustarAltura = () => {
      if (area) dialogo.style.height = `${area.height}px`
    }
    raiz.style.overflow = 'hidden'
    ajustarAltura()
    area?.addEventListener('resize', ajustarAltura)
    return () => {
      area?.removeEventListener('resize', ajustarAltura)
      dialogo.style.removeProperty('height')
      raiz.style.overflow = overflowAnterior
    }
  }, [aberto, telaInteira])

  const encerrar = async (motivo: 'cliente' | 'pediu_humano') => {
    setEncerrando(true)
    setErro(null)
    try {
      aplicar((await pedir('/api/suporte/encerrar', { motivo })).conversa)
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Não foi possível encerrar.')
    } finally {
      setEncerrando(false)
      setConfirmando(null)
    }
  }

  const avaliar = async (dados: {
    nota: number
    resolvido: boolean | null
    comentario: string
  }) => {
    if (!conversa) return
    const resposta = await pedir('/api/suporte/avaliacao', {
      conversaId: conversa.id,
      nota: dados.nota,
      resolvido: dados.resolvido,
      comentario: dados.comentario || null,
    })
    // Avaliada, a API não devolve mais a conversa: a tela mostra o agradecimento até recomeçar.
    setConversa(resposta.conversa ?? { ...conversa, avaliada: true })
  }

  /** Esc fecha (antes, desfaz a pergunta de encerrar); em tela inteira, o Tab não sai do chat. */
  const aoTeclar = (evento: KeyboardEvent<HTMLElement>) => {
    if (evento.key === 'Escape') {
      evento.stopPropagation()
      if (encerrando) return
      if (confirmando) setConfirmando(null)
      else fechar()
      return
    }
    if (evento.key !== 'Tab' || !telaInteira || !painel.current) return
    const focaveis = [...painel.current.querySelectorAll<HTMLElement>(FOCAVEIS)]
    const primeiro = focaveis[0]
    const ultimo = focaveis.at(-1)
    if (!primeiro || !ultimo) {
      evento.preventDefault()
      return
    }
    const atual = document.activeElement
    if (evento.shiftKey && (atual === primeiro || atual === painel.current)) {
      evento.preventDefault()
      ultimo.focus()
    } else if (!evento.shiftKey && atual === ultimo) {
      evento.preventDefault()
      primeiro.focus()
    }
  }

  const { subtitulo, recado } = textosDoChat(conversa)
  // Só com o PJ Closer: com uma pessoa cuidando, o WhatsApp já está à mão sem encerrar o chat.
  const podePedirPessoa = conversa?.estado === 'com_atendente' && !pessoaCuidando
  const linkDoWhatsapp = pessoaCuidando ? (conversa?.linkDoWhatsapp ?? null) : null

  if (!aberto) return null

  return (
    <section
      ref={painel}
      role="dialog"
      aria-modal={telaInteira || undefined}
      aria-labelledby={idDoTitulo}
      tabIndex={-1}
      onKeyDown={aoTeclar}
      className="bg-background sm:border-input fixed inset-0 z-50 flex flex-col outline-none sm:inset-auto sm:right-6 sm:bottom-6 sm:h-[min(36rem,calc(100dvh-3rem))] sm:w-96 sm:overflow-hidden sm:rounded-2xl sm:border"
    >
      {/* O cabeçalho das conversas: voltar de 44 px à esquerda, o título e quem está respondendo. */}
      <header className="flex items-center gap-1 border-b px-1.5 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2 sm:pt-2">
        <button
          type="button"
          onClick={fechar}
          aria-label="Fechar o chat"
          className="active:bg-pedra focus-visible:ring-ring grid size-11 shrink-0 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-6 sm:hidden" />
          <XIcon aria-hidden="true" className="hidden size-5 sm:block" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 id={idDoTitulo} className="text-[1.0625rem] leading-tight font-bold">
            Suporte do PJ Closer
          </h2>
          <p className="text-muted-foreground text-sm">{subtitulo}</p>
        </div>
      </header>
      {/* Faixa amarela colada no cabeçalho: a situação da tela inteira (DESIGN.md, "Avisos"). */}
      <DadoDesatualizado falhou={semConexao} temDado={carregou} ultimaEm={ultimaEm} colada />

      <div className="flex-1 overflow-y-auto overscroll-contain">
        {encerrada && conversa ? (
          <>
            <div className="flex flex-col gap-2 px-4.5 pt-4">
              {conversa.mensagens.slice(-4).map((mensagem) => (
                <Mensagem key={mensagem.id} mensagem={mensagem} />
              ))}
            </div>
            <Avaliacao
              conversa={conversa}
              aoAvaliar={avaliar}
              aoRecomecar={() => setConversa(null)}
            />
          </>
        ) : (
          <div className="flex min-h-full flex-col justify-end gap-2 px-4.5 py-4">
            {!conversa?.mensagens.length ? (
              <>
                <ComRosto>
                  <Balao de="pj-closer" className={cn(BALAO_DO_SUPORTE, 'max-w-full')}>
                    Oi! Sou a assistente, do suporte do PJ Closer. Posso ajudar com o número, as
                    campanhas, as conversas e a assinatura. Se precisar, passo o seu caso para uma
                    pessoa.
                  </Balao>
                </ComRosto>
                {carregou ? (
                  <div className="mt-1 flex flex-wrap gap-2">
                    {SUGESTOES.map((sugestao) => (
                      <Ficha
                        key={sugestao}
                        className="h-auto min-h-11 shrink py-2 text-left whitespace-normal"
                        onClick={() => void enviar(sugestao)}
                        disabled={enviando}
                      >
                        {sugestao}
                      </Ficha>
                    ))}
                  </div>
                ) : null}
                {/* As dúvidas comuns respondem sem esperar ninguém. Ao tocar, o chat fecha para a
                    tela Suporte aparecer (no celular ele cobre a tela inteira). */}
                <Link href="/ajuda" onClick={fechar} className={cn(LINK_TERCIARIO, 'self-start')}>
                  Ver as dúvidas comuns
                </Link>
              </>
            ) : null}
            {conversa?.mensagens.length || conversa?.respondendo ? (
              <div aria-live="polite" className="flex flex-col gap-2">
                {conversa.mensagens.map((mensagem) => (
                  <Mensagem key={mensagem.id} mensagem={mensagem} />
                ))}
                {conversa.respondendo ? <Escrevendo /> : null}
              </div>
            ) : null}
            <div ref={fimDaLista} />
          </div>
        )}
      </div>

      {!encerrada ? (
        <footer className="flex flex-col gap-2 border-t px-3.5 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:pb-2.5">
          {erro ? (
            <p role="alert" className="text-destructive px-1">
              {erro}
            </p>
          ) : null}
          {recado && !confirmando ? (
            <div role="status" className="bg-pedra flex gap-2.5 rounded-xl p-3.5">
              <UserRoundIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              <p className="min-w-0">
                <strong className="block">{recado.titulo}</strong>
                {recado.texto}
              </p>
            </div>
          ) : null}
          {confirmando ? (
            <div
              role="alertdialog"
              aria-label="Confirmar o encerramento"
              className="bg-pedra flex flex-col gap-3 rounded-xl p-3.5"
            >
              <p>
                {confirmando === 'pediu_humano'
                  ? 'Encerrar este chat e falar com uma pessoa pelo WhatsApp?'
                  : pessoaCuidando
                    ? 'Uma pessoa está cuidando do seu caso. Se encerrar agora, a resposta dela não chega aqui. Encerrar mesmo?'
                    : 'Encerrar este chat?'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={confirmando === 'pediu_humano' ? 'default' : 'destructive'}
                  carregando={encerrando && 'Encerrando…'}
                  onClick={() => void encerrar(confirmando)}
                >
                  {confirmando === 'pediu_humano'
                    ? 'Encerrar e ir para o WhatsApp'
                    : 'Sim, encerrar'}
                </Button>
                <Button
                  ref={continuarAqui}
                  variant="outline"
                  disabled={encerrando}
                  onClick={() => setConfirmando(null)}
                >
                  Continuar aqui
                </Button>
              </div>
            </div>
          ) : conversa ? (
            // Os atalhos ficam em fichas acima do campo, como nas conversas.
            <Fichas className="-mx-3.5 px-3.5">
              {podePedirPessoa ? (
                <Ficha
                  onClick={() => setConfirmando('pediu_humano')}
                  title="Encerrar este chat e falar com uma pessoa pelo WhatsApp"
                >
                  <UserRoundIcon aria-hidden="true" className="size-4.5" />
                  Falar com uma pessoa
                </Ficha>
              ) : null}
              {linkDoWhatsapp ? (
                // Saída secundária: uma ficha ao lado de "Encerrar", não o chamado principal. O
                // chat continua aberto e a resposta da pessoa chega aqui do mesmo jeito.
                <a
                  href={linkDoWhatsapp}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={FICHA_DE_LINK}
                >
                  Falar no WhatsApp
                  <ArrowUpRightIcon aria-hidden="true" className="size-4.5" />
                </a>
              ) : null}
              <Ficha onClick={() => setConfirmando('cliente')}>Encerrar o chat</Ficha>
            </Fichas>
          ) : null}
          <form
            onSubmit={(evento) => {
              evento.preventDefault()
              void enviar(texto)
            }}
          >
            <CampoDeMensagem
              ref={campo}
              rotulo="Mensagem para o suporte"
              value={texto}
              enviando={enviando}
              onChange={(evento) =>
                setTexto(evento.target.value.slice(0, TAMANHO_MAXIMO_NO_SUPORTE))
              }
              onKeyDown={(evento) => {
                if (evento.key === 'Enter' && !evento.shiftKey) {
                  evento.preventDefault()
                  void enviar(texto)
                }
              }}
              placeholder="Escreva sua dúvida"
            />
          </form>
        </footer>
      ) : null}
    </section>
  )
}
