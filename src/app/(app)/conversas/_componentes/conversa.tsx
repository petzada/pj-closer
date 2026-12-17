'use client'

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { ChevronLeftIcon, EllipsisIcon } from 'lucide-react'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EstadoDeErro, EstadoVazio } from '@/components/base/estados'
import { FaixaDeAviso } from '@/components/base/faixa-de-aviso'
import type { EstadoDoNumero } from '@/components/base/indicador-do-numero'
import { CampoDeMensagem, Ficha, Fichas, Marco } from '@/components/base/pecas'
import { agenteAindaFalaNela } from '@shared/agente/assumir'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'

import { diaEMes, fimDaPausa, formatarReais, formatarTelefone, iniciais } from '../formato'
import { pontoEmQuePassou } from '../marcos'
import {
  chamouVoce,
  estaNoFunil,
  MOTIVO_CURTO_DA_PASSAGEM,
  MOTIVO_DA_PASSAGEM,
  type ItemDeConversa,
  type MensagemDaTela,
  type PassagemDaTela,
  type RespostaDaConversa,
} from '../tipos'
import { JanelaDaAcao, type AcaoDaConversa } from './acoes'
import { EditorDeAnotacoes, useAnotacoes } from './anotacoes'
import { Baloes } from './baloes'
import { buscar, enviar, ErroDaTela, mensagemDoErro, urlDaConversa } from './cliente'
import { JanelaDeExcluirEmpresa } from './excluir-empresa'
import { OQueAEmpresaContou, SobreAEmpresa } from './ficha-da-empresa'
import {
  SeloChamouVoce,
  SeloDaPausa,
  SeloDeQuemFala,
  SeloDoEstagio,
  SeloDoVendedor,
  SeloEsperaVoce,
} from './selos'

/** A conversa aberta se atualiza a cada poucos segundos. */
const INTERVALO_DA_CONVERSA_MS = 4000
/** Distância do fim, em pixels, em que a tela ainda acompanha as mensagens novas. */
const PERTO_DO_FIM = 120
/** Em tela larga as mensagens e o rodapé não se espalham pela largura toda. */
const LARGURA_DO_MIOLO = 'mx-auto w-full max-w-3xl'

/** As folhas abertas pelas fichas acima do campo e pelo "···" do cabeçalho. */
type Folha = 'resumo' | 'anotacoes' | 'detalhes'

function telefoneECidade(conversa: ItemDeConversa): string[] {
  return [conversa.telefone ? formatarTelefone(conversa.telefone) : null, conversa.cidade].filter(
    (parte): parte is string => !!parte,
  )
}

/**
 * Fim da pausa de 24 horas (o usuário respondeu pelo celular), se ela ainda vale; senão `null`.
 * Passado o prazo, o PJ Closer só volta quando a empresa escrever: até lá a tela segue como "com
 * você".
 */
function pausaEmCurso(conversa: ItemDeConversa, agora: number): number | null {
  if (!estaNoFunil(conversa) || conversa.encerrada || conversa.falando !== 'usuario') return null
  return conversa.pausadoAte !== null && conversa.pausadoAte > agora ? conversa.pausadoAte : null
}

/** A linha pequena embaixo do nome, no cabeçalho: com quem a conversa está. */
function situacaoEmPoucasPalavras(
  conversa: ItemDeConversa,
  passagem: PassagemDaTela | null,
  agora: number,
): string {
  // Vendedor removido: a conversa é histórico, e o nome dele continua embaixo do nome da empresa.
  if (conversa.vendedor?.removidoEm != null) return conversa.vendedor.nome
  if (!estaNoFunil(conversa)) return 'Só você responde'
  if (conversa.estagio === 'fechado')
    return conversa.valorDaVendaCentavos === null
      ? 'Venda fechada'
      : `Venda fechada · ${formatarReais(conversa.valorDaVendaCentavos)}`
  if (conversa.estagio === 'perdido') return 'Perdida'
  if (conversa.encerrada) return 'Encerrada'
  if (conversa.precisaDoUsuario) return passagem ? `Espera você há ${passagem.ha}` : 'Espera você'
  if (pausaEmCurso(conversa, agora)) return 'Com você · PJ Closer pausado'
  return conversa.falando === 'usuario' ? 'Com você' : 'Com o PJ Closer'
}

const SO_COM_ASSINATURA = 'Com a assinatura vencida, não dá para devolver a conversa ao PJ Closer.'

interface QuemRespondeAgora {
  /** A explicação inteira, na folha "Detalhes". */
  texto: ReactNode
  devolver: boolean
  rotuloDeDevolver: string
  colocar: boolean
}

/** Quem está respondendo a conversa e o que o usuário pode fazer a respeito. */
function quemResponde(
  conversa: ItemDeConversa,
  /** Assinatura vencida há menos de 3 dias: o PJ Closer está parado e não dá para devolver nem mover. */
  somenteLeitura: boolean,
  agora: number,
): QuemRespondeAgora {
  const pausa = pausaEmCurso(conversa, agora)
  let texto: ReactNode
  let devolver = false
  let rotuloDeDevolver = 'Devolver ao PJ Closer'
  let colocar = false

  if (!estaNoFunil(conversa)) {
    texto =
      'O PJ Closer não abordou este contato e não responde aqui: quem responde é você. Para acompanhar esta conversa junto das outras, coloque no fluxo.'
    colocar = !conversa.encerrada
    if (somenteLeitura && colocar) {
      texto =
        'O PJ Closer não abordou este contato e não responde aqui: quem responde é você. Para colocar esta conversa no fluxo, a assinatura precisa estar ativa.'
      colocar = false
    }
  } else if (conversa.estagio === 'fechado') {
    texto =
      conversa.valorDaVendaCentavos === null
        ? 'Venda fechada. O PJ Closer não escreve mais para esta empresa.'
        : `Venda fechada por ${formatarReais(conversa.valorDaVendaCentavos)}. O PJ Closer não escreve mais para esta empresa.`
  } else if (conversa.estagio === 'perdido') {
    texto = 'Marcada como perdida. O PJ Closer não escreve mais para esta empresa.'
  } else if (conversa.encerrada) {
    texto = 'Conversa encerrada. O PJ Closer não escreve mais para esta empresa.'
  } else if (conversa.precisaDoUsuario) {
    texto = 'O PJ Closer parou e está esperando você. Responda para assumir a conversa.'
    devolver = true
  } else if (pausa) {
    texto = (
      <>
        Você respondeu pelo celular, então o PJ Closer ficou quieto nesta conversa até{' '}
        <strong>{fimDaPausa(pausa, agora)}</strong>. Depois disso ele só volta se a empresa escrever
        de novo.
      </>
    )
    devolver = true
    rotuloDeDevolver = 'Devolver ao PJ Closer agora'
  } else if (conversa.falando === 'usuario') {
    texto = chamouVoce(conversa)
      ? 'Este contato chamou você, e é você quem responde. O PJ Closer só escreve aqui se você devolver a conversa a ele.'
      : 'Você assumiu esta conversa. O PJ Closer está calado aqui até você devolver.'
    devolver = true
  } else {
    texto =
      'O PJ Closer está respondendo esta conversa. Se você enviar uma mensagem, ele se cala aqui até você devolver.'
  }
  // Nos 3 dias depois do vencimento o PJ Closer está parado em todas as conversas, e devolver a
  // conversa a ele só volta com a assinatura ativa.
  if (somenteLeitura && estaNoFunil(conversa) && !conversa.encerrada) {
    if (devolver) {
      texto = (
        <>
          {texto} {SO_COM_ASSINATURA}
        </>
      )
      devolver = false
    } else {
      texto =
        'O PJ Closer está parado porque a assinatura venceu. Quem responde esta conversa agora é você.'
    }
  }

  return { texto, devolver, rotuloDeDevolver, colocar }
}

/**
 * A situação da conversa, na faixa amarela colada embaixo do cabeçalho. Sem faixa quando a conversa
 * é do usuário (esperando ou assumida): aí quem fala é o marco no meio das mensagens.
 */
function FaixaDaSituacao({
  conversa,
  somenteLeitura,
  pjCloserCaladoPorAssinatura,
  agora,
}: {
  conversa: ItemDeConversa
  somenteLeitura: boolean
  pjCloserCaladoPorAssinatura: boolean
  agora: number
}) {
  const removidoEm = conversa.vendedor?.removidoEm ?? null
  if (removidoEm !== null)
    return (
      <FaixaDeAviso titulo={`Este vendedor foi removido em ${diaEMes(removidoEm)}.`}>
        A conversa fica só para leitura.
      </FaixaDeAviso>
    )
  if (!estaNoFunil(conversa))
    return (
      <FaixaDeAviso titulo="Só você responde aqui.">
        {/* Com mais de um vendedor, diz em qual número o contato escreveu. */}
        {conversa.vendedor
          ? `Escreveu no número de ${conversa.vendedor.nome} sem ser abordado pelo PJ Closer.`
          : 'O PJ Closer não abordou este contato.'}
      </FaixaDeAviso>
    )
  if (conversa.encerrada)
    return (
      <FaixaDeAviso titulo="Conversa encerrada.">
        O PJ Closer não responde mais esta empresa.
      </FaixaDeAviso>
    )
  if (pjCloserCaladoPorAssinatura)
    return (
      <FaixaDeAviso
        titulo="O PJ Closer não respondeu."
        acao={
          <Link href="/assinar" className={buttonVariants({ size: 'sm' })}>
            Assinar de novo
          </Link>
        }
      >
        A assinatura venceu. Responda você, ou assine de novo para ele voltar a responder.
      </FaixaDeAviso>
    )
  if (somenteLeitura)
    return (
      <FaixaDeAviso titulo="O PJ Closer está parado.">
        A assinatura venceu: quem responde esta conversa agora é você.
      </FaixaDeAviso>
    )
  const pausa = pausaEmCurso(conversa, agora)
  if (pausa)
    return (
      <FaixaDeAviso titulo="O PJ Closer está pausado aqui.">
        Você respondeu pelo celular. Ele fica quieto até {fimDaPausa(pausa, agora)} e depois só
        volta se a empresa escrever.
      </FaixaDeAviso>
    )
  if (conversa.falando === 'bot')
    return (
      <FaixaDeAviso titulo="O PJ Closer está respondendo.">
        Para assumir, toque em “Assumir conversa” ou escreva: ele para e a conversa passa a ser sua.
      </FaixaDeAviso>
    )
  return null
}

/** O número não envia: o recado diz por quê e leva à saída. Ler e marcar continuam funcionando. */
function RecadoDoNumero({
  numero,
  vendedor,
}: {
  numero: EstadoDoNumero | null
  /** Nome do vendedor da conversa, na conta com mais de um: o recado diz de quem é o número. */
  vendedor?: string
}) {
  const de = vendedor ? `O número de ${vendedor}` : 'Seu número'
  const [titulo, rotulo] =
    numero === 'desconectado'
      ? [`${de} caiu`, 'Conectar de novo']
      : numero === 'bloqueado'
        ? [`${de} está bloqueado`, 'Ver o que fazer']
        : [`${de} não está conectado`, 'Conectar o número']
  return (
    <AvisoFixo
      tom="perigo"
      titulo={titulo}
      acao={
        <Link href="/numero" className={buttonVariants({ variant: 'branco', size: 'sm' })}>
          {rotulo}
        </Link>
      }
    >
      Não dá para enviar mensagens até ele voltar.
    </AvisoFixo>
  )
}

function Cabecalho({
  empresa,
  situacao,
  aoVoltar,
  aoVerDetalhes,
}: {
  empresa: string
  situacao: string
  aoVoltar: () => void
  aoVerDetalhes: () => void
}) {
  return (
    <header className="flex items-center gap-2.5 border-b px-1.5 py-2 md:px-4">
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0 md:hidden"
        aria-label="Voltar para a lista de conversas"
        onClick={aoVoltar}
      >
        <ChevronLeftIcon aria-hidden="true" />
      </Button>
      <span
        aria-hidden="true"
        className="bg-pedra grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold"
      >
        {iniciais(empresa)}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate leading-tight">{empresa}</h2>
        <p className="text-muted-foreground truncate text-sm">{situacao}</p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label="Detalhes da conversa"
        aria-haspopup="dialog"
        onClick={aoVerDetalhes}
      >
        <EllipsisIcon aria-hidden="true" />
      </Button>
    </header>
  )
}

function CampoDeResposta({
  empresa,
  travado,
  aoEnviar,
}: {
  empresa: string
  /** O número não envia: o campo fica desligado. */
  travado: boolean
  aoEnviar: (texto: string) => Promise<boolean>
}) {
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)

  async function mandar(evento?: FormEvent) {
    evento?.preventDefault()
    if (travado || texto.trim().length === 0 || enviando) return
    setEnviando(true)
    const enviada = await aoEnviar(texto.trim())
    if (enviada) setTexto('')
    setEnviando(false)
  }

  function aoTeclar(evento: KeyboardEvent<HTMLTextAreaElement>) {
    // No computador, Enter envia e Shift+Enter quebra a linha. No celular, Enter quebra a linha.
    if (evento.key !== 'Enter' || evento.shiftKey || evento.nativeEvent.isComposing) return
    if (!window.matchMedia('(pointer: fine)').matches) return
    evento.preventDefault()
    void mandar()
  }

  return (
    <form onSubmit={mandar}>
      <CampoDeMensagem
        rotulo={`Sua resposta para ${empresa}`}
        rotuloDoEnviar="Enviar mensagem"
        value={texto}
        maxLength={4000}
        disabled={travado}
        podeEnviar={travado ? false : undefined}
        enviando={enviando}
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={aoTeclar}
        placeholder="Escreva sua resposta"
        enterKeyHint="enter"
        autoComplete="off"
      />
    </form>
  )
}

/** A conversa enquanto carrega: o cabeçalho, alguns balões e o campo, no tamanho dos de verdade. */
function EsqueletoDaConversa({ aoVoltar }: { aoVoltar: () => void }) {
  return (
    <>
      <header className="flex items-center gap-2.5 border-b px-1.5 py-2 md:px-4">
        {/* No celular a conversa toma a tela inteira: a volta para a lista precisa estar aqui. */}
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0 md:hidden"
          aria-label="Voltar para a lista de conversas"
          onClick={aoVoltar}
        >
          <ChevronLeftIcon aria-hidden="true" />
        </Button>
        <Skeleton className="size-10 shrink-0 rounded-full" />
        <div className="grid flex-1 gap-1.5">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3.5 w-1/4" />
        </div>
      </header>
      <div
        role="status"
        aria-label="Abrindo a conversa"
        className={`${LARGURA_DO_MIOLO} flex flex-1 flex-col justify-end gap-2 px-3.5 py-4`}
      >
        <Skeleton className="h-16 w-3/4 self-end rounded-[1.25rem]" />
        <Skeleton className="h-11 w-3/5 self-start rounded-[1.25rem]" />
        <Skeleton className="h-16 w-2/3 self-end rounded-[1.25rem]" />
        <Skeleton className="h-11 w-1/2 self-start rounded-[1.25rem]" />
      </div>
      <div className="border-t px-4.5 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:pb-3">
        <Skeleton className={`${LARGURA_DO_MIOLO} h-12 rounded-full`} />
      </div>
    </>
  )
}

/**
 * A conversa aberta, igual no celular (tela cheia) e na tela larga: cabeçalho de uma linha, a
 * faixa amarela com a situação, as mensagens em balões e, embaixo, as fichas de atalho ("Resumo",
 * "Fechei a venda", "Perdi", "Anotações") logo acima do campo. Marca como lida ao abrir e se
 * atualiza sozinha. `aoMudar` avisa a tela de que algo mudou nesta conversa.
 */
export function ConversaAberta({
  id,
  agora,
  somenteLeitura = false,
  numero: numeroDaPilula,
  aoVoltar,
  aoMudar,
  aoEntrarNoFluxo,
}: {
  id: string
  agora: number
  /** Assinatura vencida há menos de 3 dias: sem devolver ao PJ Closer e sem colocar no fluxo. */
  somenteLeitura?: boolean
  /** O estado do número quando a tela abriu. */
  numero: EstadoDoNumero | null
  aoVoltar: () => void
  aoMudar: () => void
  /** A conversa saiu de "Outras conversas" e entrou no fluxo. */
  aoEntrarNoFluxo?: (id: string) => void
}) {
  const url = urlDaConversa(id)
  const { data, error, isLoading, mutate } = useSWR<RespostaDaConversa, ErroDaTela>(url, buscar, {
    refreshInterval: INTERVALO_DA_CONVERSA_MS,
  })
  const [pedido, setPedido] = useState<AcaoDaConversa | null>(null)
  const [folha, setFolha] = useState<Folha | null>(null)
  const [excluindo, setExcluindo] = useState(false)
  const [assumindo, setAssumindo] = useState(false)

  // As anotações moram aqui, não na folha: fechar não joga fora o que foi escrito, e dá para
  // salvar antes de fechar.
  const anotacoesDaFolha = useAnotacoes({
    conversaId: id,
    inicial: data?.anotacoes ?? '',
    aoSalvar: (salvas) =>
      void mutate((atual) => (atual ? { ...atual, anotacoes: salvas } : atual), {
        revalidate: false,
      }),
  })
  const insistiuEmFechar = useRef(false)

  // Marca como lida ao abrir e sempre que chegar mensagem nova com a conversa aberta.
  const naoLidas = data?.conversa.naoLidas ?? 0
  const avisarQueMudou = useRef(aoMudar)
  useEffect(() => {
    avisarQueMudou.current = aoMudar
  })
  useEffect(() => {
    if (naoLidas === 0) return
    enviar(`${url}/lida`)
      .then(() => {
        void mutate()
        avisarQueMudou.current()
      })
      .catch(() => {
        // Sem conseguir marcar, a conversa só continua aparecendo como não lida.
      })
  }, [naoLidas, url, mutate])

  // Rolagem: começa no fim e acompanha as mensagens novas só se o usuário já estava no fim.
  const rolagem = useRef<HTMLDivElement>(null)
  const noFim = useRef(true)
  const quantidade = data?.mensagens.length ?? 0
  useLayoutEffect(() => {
    const area = rolagem.current
    if (area && noFim.current) area.scrollTop = area.scrollHeight
  }, [quantidade])

  if (isLoading) return <EsqueletoDaConversa aoVoltar={aoVoltar} />
  if (!data) {
    const sumiu = error?.status === 404
    return (
      <div className="flex-1 overflow-y-auto p-4.5">
        <Button variant="ghost" className="mb-3 -ml-3 md:hidden" onClick={aoVoltar}>
          <ChevronLeftIcon aria-hidden="true" />
          Voltar para a lista
        </Button>
        <EstadoDeErro
          titulo={sumiu ? 'Esta conversa não existe mais' : undefined}
          descricao={sumiu ? 'Escolha outra conversa na lista.' : undefined}
          aoTentarDeNovo={sumiu ? undefined : () => void mutate()}
        />
      </div>
    )
  }

  const { conversa, mensagens, passagem, anotacoes, limiteDasAnotacoes, botCaladoPorAssinatura } =
    data
  // Respostas guardadas de antes desta versão podem não trazer os campos novos.
  const ficha = data.ficha ?? null
  const resumoDoLead = data.resumoDoLead ?? null
  const fatosDoLead = data.fatosDoLead ?? []
  // A folha "Resumo" vale com a passagem em aberto, com o resumo escrito numa passagem anterior ou
  // só com o que a empresa já contou.
  const temResumo = passagem !== null || resumoDoLead !== null || fatosDoLead.length > 0
  // Vendedor removido (seção 16): só leitura, sem campo e sem atalhos de fechar, perder ou devolver.
  const soLeitura = conversa.vendedor?.removidoEm != null
  // Com mais de um vendedor, quem envia é o número do vendedor desta conversa.
  const numero = data.numeroDoVendedor === undefined ? numeroDaPilula : data.numeroDoVendedor
  const doFunil = estaNoFunil(conversa)
  const fechada = conversa.estagio === 'fechado'
  const quem = quemResponde(conversa, somenteLeitura, agora)
  const detalhe = telefoneECidade(conversa)
  const pausa = pausaEmCurso(conversa, agora)
  const temAnotacoes = anotacoes.trim().length > 0 || anotacoesDaFolha.mudou
  // Só o que se sabe com certeza trava o campo: número caído, bloqueado ou nunca conectado.
  const numeroNaoEnvia = numero === null || numero === 'desconectado' || numero === 'bloqueado'
  const fecharFolha = () => setFolha(null)

  // O marco no meio das mensagens: de ouro onde o PJ Closer passou a conversa; neutro quando foi o
  // usuário que assumiu escrevendo.
  const ponto =
    doFunil && !conversa.encerrada && conversa.falando === 'usuario'
      ? pontoEmQuePassou(mensagens)
      : null
  const marco =
    ponto === null
      ? null
      : passagem
        ? {
            antesDe: ponto,
            conteudo: (
              <Marco role="listitem" tom="ouro">
                O PJ Closer passou para você · {MOTIVO_CURTO_DA_PASSAGEM[passagem.motivo]}
              </Marco>
            ),
          }
        : ponto < mensagens.length
          ? {
              antesDe: ponto,
              conteudo: <Marco role="listitem">Você assumiu esta conversa</Marco>,
            }
          : null

  /** Fechar a folha de anotações (fundo, Esc ou X) salva antes; se não salvar, avisa e segura. */
  async function fecharAnotacoes() {
    if (await anotacoesDaFolha.salvar()) {
      insistiuEmFechar.current = false
      fecharFolha()
      return
    }
    if (insistiuEmFechar.current) {
      // Segunda tentativa: fecha. O texto continua na folha até a conversa ser fechada.
      insistiuEmFechar.current = false
      fecharFolha()
      return
    }
    insistiuEmFechar.current = true
    avisar.erro(
      'As anotações não foram salvas.',
      'Tente salvar de novo. Se fechar assim mesmo, o texto fica aqui só enquanto esta conversa estiver aberta.',
    )
  }

  async function responder(texto: string): Promise<boolean> {
    const pjCloserEstavaRespondendo = doFunil && !conversa.encerrada && conversa.falando === 'bot'
    try {
      const { mensagem } = await enviar<{ mensagem: MensagemDaTela }>(`${url}/mensagens`, { texto })
      noFim.current = true
      await mutate(
        (atual) =>
          atual && !atual.mensagens.some((m) => m.id === mensagem.id)
            ? { ...atual, mensagens: [...atual.mensagens, mensagem] }
            : atual,
        { revalidate: true },
      )
      if (pjCloserEstavaRespondendo)
        avisar.info(
          'Você assumiu esta conversa.',
          'O PJ Closer fica calado aqui até você devolver a conversa.',
        )
      aoMudar()
      return true
    } catch (falha) {
      avisar.erro('A mensagem não foi enviada.', mensagemDoErro(falha))
      void mutate()
      return false
    }
  }

  /** "Assumir conversa" (RF70): o PJ Closer para aqui até a conversa ser devolvida. */
  async function assumir() {
    setAssumindo(true)
    try {
      const { conversa: atualizada } = await enviar<{ conversa: ItemDeConversa }>(`${url}/assumir`)
      await mutate((atual) => (atual ? { ...atual, conversa: atualizada } : atual), {
        revalidate: true,
      })
      avisar.info(
        'Você assumiu esta conversa.',
        'O PJ Closer fica calado aqui até você devolver a conversa.',
      )
      aoMudar()
    } catch (falha) {
      avisar.erro('Não deu para assumir a conversa.', mensagemDoErro(falha))
    } finally {
      setAssumindo(false)
    }
  }

  return (
    <>
      <Cabecalho
        empresa={conversa.empresa}
        situacao={situacaoEmPoucasPalavras(conversa, passagem, agora)}
        aoVoltar={aoVoltar}
        aoVerDetalhes={() => setFolha('detalhes')}
      />
      <FaixaDaSituacao
        conversa={conversa}
        somenteLeitura={somenteLeitura}
        pjCloserCaladoPorAssinatura={botCaladoPorAssinatura}
        agora={agora}
      />
      <div
        ref={rolagem}
        onScroll={(e) => {
          const area = e.currentTarget
          noFim.current = area.scrollHeight - area.scrollTop - area.clientHeight < PERTO_DO_FIM
        }}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-5"
      >
        <div className={`${LARGURA_DO_MIOLO} flex flex-col gap-2`}>
          {mensagens.length === 0 ? (
            <EstadoVazio
              titulo="Nenhuma mensagem ainda"
              descricao="Assim que alguém escrever, as mensagens aparecem aqui."
            />
          ) : (
            <Baloes
              mensagens={mensagens}
              agora={agora}
              marco={marco}
              aoTentarDeNovo={
                numeroNaoEnvia || soLeitura ? undefined : (texto) => void responder(texto)
              }
            />
          )}
          {fechada ? (
            <Marco tom="sucesso">
              {conversa.valorDaVendaCentavos === null
                ? 'Venda fechada'
                : `Venda fechada · ${formatarReais(conversa.valorDaVendaCentavos)}`}
            </Marco>
          ) : conversa.estagio === 'perdido' ? (
            <Marco>Marcada como perdida</Marco>
          ) : null}
        </div>
      </div>

      {/* No celular a conversa vai até o fim da tela (sem a barra de navegação): o rodapé respeita
          a área do gesto do aparelho. */}
      <div className="border-t px-4.5 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:pb-3">
        <div className={`${LARGURA_DO_MIOLO} flex flex-col gap-2`}>
          {/* Quadro 04 de `desfechos.html`: um toque, largo, enquanto o PJ Closer fala (ou só
              está pausado por 24 horas). O critério é o mesmo da rota e do motor. */}
          {!soLeitura &&
          agenteAindaFalaNela({ ...conversa, encerradaEm: conversa.encerrada ? 1 : null }) ? (
            <Button className="w-full" disabled={assumindo} onClick={() => void assumir()}>
              Assumir conversa
            </Button>
          ) : null}
          <Fichas role="group" aria-label="Atalhos desta conversa">
            {temResumo ? <Ficha onClick={() => setFolha('resumo')}>Resumo</Ficha> : null}
            {quem.devolver && !soLeitura ? (
              <Ficha onClick={() => setPedido('devolver')}>{quem.rotuloDeDevolver}</Ficha>
            ) : null}
            {quem.colocar && !soLeitura ? (
              <Ficha onClick={() => setPedido('fluxo')}>Colocar no fluxo</Ficha>
            ) : null}
            {doFunil && !soLeitura ? (
              <Ficha onClick={() => setPedido('fechado')}>
                {fechada ? 'Alterar o valor' : 'Fechei a venda'}
              </Ficha>
            ) : null}
            {doFunil && !soLeitura && conversa.estagio !== 'perdido' ? (
              <Ficha onClick={() => setPedido('perdido')}>Perdi</Ficha>
            ) : null}
            <Ficha onClick={() => setFolha('anotacoes')}>
              Anotações
              {temAnotacoes ? (
                <span className="bg-petroleo size-2 rounded-full">
                  <span className="sr-only">(há anotações)</span>
                </span>
              ) : null}
            </Ficha>
            {/* Por último: é a ação mais rara, e não tem volta. Venda fechada não se exclui. */}
            {doFunil && !soLeitura && !fechada ? (
              <Ficha onClick={() => setExcluindo(true)}>Excluir empresa</Ficha>
            ) : null}
          </Fichas>
          {soLeitura ? (
            <p className="text-muted-foreground">
              Esta empresa continua sendo de {conversa.vendedor?.nome}: os outros vendedores não
              abordam.
            </p>
          ) : (
            <>
              {numeroNaoEnvia ? (
                <RecadoDoNumero numero={numero} vendedor={conversa.vendedor?.nome} />
              ) : null}
              <CampoDeResposta
                empresa={conversa.empresa}
                travado={numeroNaoEnvia}
                aoEnviar={responder}
              />
            </>
          )}
        </div>
      </div>

      {folha === 'resumo' && temResumo ? (
        <Dialog open onOpenChange={(aberta) => (aberta ? undefined : fecharFolha())}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Resumo do PJ Closer</DialogTitle>
              <DialogDescription>
                {passagem
                  ? `O PJ Closer passou para você há ${passagem.ha}.`
                  : resumoDoLead
                    ? 'O que o PJ Closer escreveu quando passou esta conversa para você.'
                    : 'O que o PJ Closer já sabe desta conversa.'}
              </DialogDescription>
            </DialogHeader>
            {passagem || resumoDoLead ? (
              <div className="min-w-0">
                {passagem ? (
                  <p className="font-semibold">{MOTIVO_DA_PASSAGEM[passagem.motivo]}.</p>
                ) : null}
                {/* O resumo escrito na passagem (3 a 5 linhas) entra no lugar da frase curta. */}
                <p className="mt-1 wrap-anywhere whitespace-pre-wrap">
                  {resumoDoLead ?? passagem?.resumo}
                </p>
              </div>
            ) : null}
            <OQueAEmpresaContou fatos={fatosDoLead} />
          </DialogContent>
        </Dialog>
      ) : null}

      {folha === 'anotacoes' ? (
        <Dialog open onOpenChange={(aberta) => (aberta ? undefined : void fecharAnotacoes())}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Anotações</DialogTitle>
              <DialogDescription className="wrap-anywhere">{conversa.empresa}</DialogDescription>
            </DialogHeader>
            <EditorDeAnotacoes estado={anotacoesDaFolha} limite={limiteDasAnotacoes} />
          </DialogContent>
        </Dialog>
      ) : null}

      {folha === 'detalhes' ? (
        <Dialog open onOpenChange={(aberta) => (aberta ? undefined : fecharFolha())}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="wrap-anywhere">{conversa.empresa}</DialogTitle>
              <DialogDescription>
                {detalhe.length ? detalhe.join(' · ') : 'Sem telefone nem cidade.'}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap items-center gap-1.5">
              {conversa.precisaDoUsuario ? <SeloEsperaVoce /> : null}
              {conversa.estagio ? <SeloDoEstagio estagio={conversa.estagio} /> : null}
              {doFunil && !conversa.encerrada ? (
                <SeloDeQuemFala falando={conversa.falando} />
              ) : null}
              {chamouVoce(conversa) ? <SeloChamouVoce /> : null}
              {conversa.vendedor ? <SeloDoVendedor nome={conversa.vendedor.nome} /> : null}
              {pausa ? <SeloDaPausa quando={fimDaPausa(pausa, agora)} /> : null}
            </div>
            {ficha ? <SobreAEmpresa ficha={ficha} /> : null}
            <div>
              <p className="font-semibold">Quem responde</p>
              <p className="text-muted-foreground mt-1">{quem.texto}</p>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      <JanelaDaAcao
        pedido={pedido ? { conversa, acao: pedido } : null}
        aoFechar={() => setPedido(null)}
        aoConcluir={(atualizada, acao) => {
          void mutate((atual) => (atual ? { ...atual, conversa: atualizada } : atual), {
            revalidate: true,
          })
          if (acao === 'fluxo') aoEntrarNoFluxo?.(atualizada.id)
          aoMudar()
        }}
      />
      <JanelaDeExcluirEmpresa
        alvo={{ conversaId: conversa.id }}
        empresa={conversa.empresa}
        aberta={excluindo}
        aoMudar={setExcluindo}
        aoConcluir={() => {
          // A empresa saiu das listas: a tela volta para a lista, que busca de novo.
          aoMudar()
          aoVoltar()
        }}
      />
    </>
  )
}
