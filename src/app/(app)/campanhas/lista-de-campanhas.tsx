'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FileSpreadsheetIcon,
  GripVerticalIcon,
  MegaphoneIcon,
  PauseIcon,
} from 'lucide-react'
import useSWR from 'swr'
import type { OrigemDaCampanha } from '@shared/contratos/campanha'
import type { CampanhaComProximoEnvio as CampanhaNaTela } from '@/app/api/campanhas/proximo-envio'
import { avisar } from '@/components/base/aviso'
import { BlocoEscuro } from '@/components/base/blocos'
import { Confirmacao } from '@/components/base/confirmacao'
import { DadoDesatualizado, useUltimaAtualizacao } from '@/components/base/dado-desatualizado'
import { EstadoVazio } from '@/components/base/estados'
import { FaixaDeAviso } from '@/components/base/faixa-de-aviso'
import { Fio, LinhaDeLista } from '@/components/base/linha-de-lista'
import { BarraDeProgresso, VagaLivre } from '@/components/base/pecas'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { mensagemDoErro, pedir } from '../buscar/pedir'
import { plural } from '../buscar/selecao'
import { textoDoProximoEnvio } from './proximo-envio'
import { LinhaDoProximoEnvio } from './proximo-envio-na-tela'
import {
  empresasDaCampanhaNoTotal,
  entraramEmFocoSozinhas,
  mover,
  reordenarDentro,
  situacaoDaCampanha,
  type Situacao,
} from './situacao'

interface Resposta {
  campanhas: CampanhaNaTela[]
}

const VAGAS_DE_FOCO = 2
/** Com mais campanhas que isto esperando vaga (ou paradas), o resto fica recolhido numa linha. */
const PREVIA_DA_LISTA = 3

/** As duas abas da tela (tema 7, item 2): campanhas de busca e de planilha importada. */
const ABAS: { origem: OrigemDaCampanha; rotulo: string }[] = [
  { origem: 'busca', rotulo: 'Buscas' },
  { origem: 'planilha', rotulo: 'Planilhas' },
]
const ROTA_DE_IMPORTAR = '/campanhas/importar'

type Acao = 'pausar' | 'retomar' | 'arquivar' | 'focar'

/** O link do nome cobre o cartão inteiro; os botões do cartão ficam por cima dele. */
const LINK_QUE_COBRE =
  'outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-ring'

/** "6 responderam", com o número em destaque. Sem resposta, diz isso em palavras. */
function Respostas({ quantas }: { quantas: number }) {
  if (quantas === 0) return <>Ninguém respondeu ainda</>
  return (
    <>
      <b className="font-extrabold text-white">{quantas}</b>{' '}
      {quantas === 1 ? 'respondeu' : 'responderam'}
    </>
  )
}

/**
 * Campanha em foco: o bloco escuro, com o progresso, as respostas, o "Pausar" e, no pé, a próxima
 * mensagem (a hora estimada ou o motivo da espera, com a saída).
 */
function CampanhaEmFoco({
  campanha,
  agora,
  ocupada,
  aoPausar,
}: {
  campanha: CampanhaNaTela
  /** A hora da última atualização da lista: a previsão é lida contra ela. */
  agora: number
  ocupada: boolean
  aoPausar: () => void
}) {
  const { andamento } = campanha
  const total = empresasDaCampanhaNoTotal(andamento)
  const espera = textoDoProximoEnvio(campanha.proximoEnvio, agora)
  return (
    <li>
      <BlocoEscuro className="active:bg-petroleo-claro relative gap-3 p-4.5">
        <div className="flex items-start gap-2.5">
          <h3 className="min-w-0 flex-1 text-xl leading-tight font-extrabold wrap-anywhere">
            <Link href={`/campanhas/${campanha.id}`} className={LINK_QUE_COBRE}>
              {campanha.nome}
            </Link>
          </h3>
          <Button
            variant="translucido"
            size="sm"
            className="relative z-10 -mt-1 -mr-1"
            aria-label={`Pausar ${campanha.nome}`}
            disabled={ocupada}
            onClick={aoPausar}
          >
            Pausar
          </Button>
        </div>
        <div>
          <BarraDeProgresso
            sobre="escuro"
            valor={andamento.abordados}
            maximo={total}
            rotulo={`Empresas abordadas de ${campanha.nome}`}
          />
          <p className="text-petroleo-apoio mt-1.5">
            {andamento.abordados} de {plural(total, 'empresa abordada', 'empresas abordadas')}
          </p>
        </div>
        <p className="text-petroleo-apoio">
          <Respostas quantas={andamento.responderam} />
        </p>
        {espera ? <LinhaDoProximoEnvio espera={espera} sobre="escuro" /> : null}
      </BlocoEscuro>
    </li>
  )
}

/**
 * Campanha de vendedor fora de vigor (o pagamento dele não passou): em espera, sem o escuro e sem o
 * ouro, porque nada está sendo enviado. Sem ações: ela volta sozinha com o pagamento.
 */
function CampanhaEmEspera({ campanha }: { campanha: CampanhaNaTela }) {
  const { andamento } = campanha
  const total = empresasDaCampanhaNoTotal(andamento)
  return (
    <li
      className={cardVariants({
        variante: 'plano',
        className: 'relative grid gap-3',
      })}
    >
      <h3 className="text-xl leading-tight font-extrabold wrap-anywhere">
        <Link href={`/campanhas/${campanha.id}`} className={LINK_QUE_COBRE}>
          {campanha.nome}
        </Link>
      </h3>
      <div>
        <BarraDeProgresso
          className="bg-background [&>*]:bg-muted-foreground"
          valor={andamento.abordados}
          maximo={total}
          rotulo={`Empresas abordadas de ${campanha.nome}`}
        />
        <p className="text-muted-foreground mt-1.5">
          {andamento.abordados} de {plural(total, 'empresa abordada', 'empresas abordadas')}
        </p>
      </div>
      <p className="text-muted-foreground">
        {andamento.responderam === 0
          ? 'Ninguém respondeu ainda'
          : plural(andamento.responderam, 'respondeu', 'responderam')}
      </p>
    </li>
  )
}

/** Linha curta das campanhas que não estão em foco: o nome, uma linha de apoio e a ação. */
function LinhaDeCampanha({
  campanha,
  apoio,
  acao,
  posicao = 0,
  total = 1,
  posicaoNaFila = posicao,
  ocupada,
  aoMover,
  aoPausar,
  aoArquivar,
}: {
  campanha: CampanhaNaTela
  apoio: string
  /** "Pôr em foco" ou "Retomar"; sem ela, a linha mostra a seta. */
  acao?: { rotulo: string; aoClicar: () => void }
  /** Posição entre as que esperam vaga nesta aba (só elas mudam de ordem). */
  posicao?: number
  total?: number
  /** Posição na fila inteira do vendedor, que é a ordem em que entram em foco. */
  posicaoNaFila?: number
  ocupada: boolean
  aoMover?: (direcao: -1 | 1) => void
  aoPausar?: () => void
  aoArquivar?: () => void
}) {
  // Só muda de ordem quem espera vaga, e só quando há mais de uma esperando.
  const ordenavel = aoMover !== undefined && total > 1
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: campanha.id, disabled: !ordenavel })
  const [maisAberto, setMaisAberto] = useState(false)

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        cardVariants({
          variante: 'clicavel',
          espaco: 'compacto',
          className: 'relative flex flex-wrap items-center gap-x-3 gap-y-2',
        }),
        isDragging && 'z-10 opacity-90',
      )}
    >
      {ordenavel ? (
        <button
          ref={setActivatorNodeRef}
          type="button"
          aria-label={`Arrastar "${campanha.nome}" para mudar a ordem`}
          className="text-muted-foreground hover:bg-muted focus-visible:ring-ring relative z-10 -ml-2 hidden size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg outline-none focus-visible:ring-2 active:cursor-grabbing sm:flex"
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon aria-hidden="true" className="size-5" />
        </button>
      ) : null}

      <div className="min-w-40 flex-1">
        <h3 className="text-base leading-snug font-semibold wrap-anywhere">
          <Link href={`/campanhas/${campanha.id}`} className={LINK_QUE_COBRE}>
            {campanha.nome}
          </Link>
        </h3>
        <p className="text-muted-foreground">{apoio}</p>
      </div>

      {acao || ordenavel ? (
        <div className="relative z-10 ml-auto flex items-center gap-1">
          {acao ? (
            <Button
              variant="secondary"
              size="sm"
              aria-label={`${acao.rotulo}: ${campanha.nome}`}
              disabled={ocupada}
              onClick={acao.aoClicar}
            >
              {acao.rotulo}
            </Button>
          ) : null}
          {ordenavel ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Mais ações de ${campanha.nome}`}
              aria-haspopup="dialog"
              className="-mr-2 size-11"
              onClick={() => setMaisAberto(true)}
            >
              <EllipsisIcon aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ) : (
        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
      )}

      {ordenavel ? (
        <Sheet open={maisAberto} onOpenChange={setMaisAberto}>
          <SheetContent side="bottom" showCloseButton={false} className="gap-3 px-1.5 pb-4">
            <div className="px-3">
              <SheetTitle className="wrap-anywhere">{campanha.nome}</SheetTitle>
              {/* `aria-live`: quem usa leitor de tela ouve a posição nova ao subir ou descer. */}
              <SheetDescription aria-live="polite">
                Esperando vaga · {posicaoNaFila + 1}ª da fila
              </SheetDescription>
            </div>
            <div>
              {/*
                A folha fica aberta ao mover: dá para subir ou descer mais de uma posição. Por isso
                `aria-disabled` e não `disabled`: no fim da fila o botão que acabou de ser tocado
                desligaria com o foco nele, e o foco cairia fora da folha.
              */}
              <LinhaDeLista
                icone={ArrowUpIcon}
                titulo="Subir na fila"
                aria-disabled={posicao === 0 || ocupada}
                className="aria-disabled:opacity-50"
                onClick={() => {
                  if (posicao > 0 && !ocupada) aoMover?.(-1)
                }}
              />
              <Fio />
              <LinhaDeLista
                icone={ArrowDownIcon}
                titulo="Descer na fila"
                aria-disabled={posicao === total - 1 || ocupada}
                className="aria-disabled:opacity-50"
                onClick={() => {
                  if (posicao < total - 1 && !ocupada) aoMover?.(1)
                }}
              />
              <Fio />
              <LinhaDeLista
                icone={PauseIcon}
                titulo="Pausar"
                disabled={ocupada}
                onClick={() => {
                  setMaisAberto(false)
                  aoPausar?.()
                }}
              />
              {/* Por último e separada: não tem volta (a confirmação abre em seguida). */}
              <Fio afastado />
              <LinhaDeLista
                icone={ArchiveIcon}
                titulo="Arquivar"
                perigo
                disabled={ocupada}
                onClick={() => {
                  setMaisAberto(false)
                  aoArquivar?.()
                }}
              />
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
    </li>
  )
}

/** Linha que abre o resto de uma lista recolhida ("Ver as 9 esperando vaga"). */
function LinhaQueAbre({
  titulo,
  apoio,
  aoAbrir,
}: {
  titulo: string
  apoio: string
  aoAbrir: () => void
}) {
  return (
    <button
      type="button"
      className={cardVariants({
        variante: 'clicavel',
        espaco: 'compacto',
        className: 'flex w-full cursor-pointer items-center gap-3 text-left',
      })}
      onClick={aoAbrir}
    >
      <span className="min-w-0 flex-1">
        <span className="block leading-snug font-semibold">{titulo}</span>
        <span className="text-muted-foreground">{apoio}</span>
      </span>
      <ChevronDownIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
    </button>
  )
}

/** Título de seção com uma frase curta ao lado ("1 de 2 vagas"). */
function Secao({
  titulo,
  apoio,
  children,
}: {
  titulo: string
  apoio?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="grid gap-2">
      <div className="mb-1">
        <h2>{titulo}</h2>
        {apoio ? <p className="text-muted-foreground">{apoio}</p> : null}
      </div>
      {children}
    </section>
  )
}

/**
 * Campanhas por quem está rodando: cada campanha em foco (até 2, recebem as abordagens novas) é um
 * bloco escuro; as outras ficam em linhas curtas: esperando vaga (na ordem em que entram, que o
 * usuário muda), paradas e terminadas. Quantas ficam em foco e quando uma entra sozinha é regra do
 * servidor: a tela só mostra.
 */
export function ListaDeCampanhas({
  iniciais,
  agoraInicial,
  vendedor,
  variosVendedores = false,
  abaInicial = 'busca',
}: {
  iniciais: CampanhaNaTela[]
  /** A hora em que o servidor montou a lista: a previsão de cada campanha é lida contra ela. */
  agoraInicial: number
  /** O vendedor da pílula: a tela mostra só as campanhas dele (seção 16). */
  vendedor: { id: string; nome: string }
  /** A conta tem mais de um vendedor: a tela diz de quem são as campanhas. */
  variosVendedores?: boolean
  /** A aba que abre: quem acabou de importar chega pela de planilhas. */
  abaInicial?: OrigemDaCampanha
}) {
  const [aba, setAba] = useState<OrigemDaCampanha>(abaInicial)
  // A lista veio montada pelo servidor: isso conta como a primeira atualização.
  const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao(true)
  const [agora, setAgora] = useState(agoraInicial)
  const { data, error, mutate } = useSWR<Resposta>(
    `/api/campanhas?vendedor=${encodeURIComponent(vendedor.id)}`,
    (url: string) => pedir(url),
    {
      fallbackData: { campanhas: iniciais },
      revalidateOnMount: false,
      refreshInterval: 30_000,
      onSuccess: () => {
        marcarAtualizacao()
        // A previsão ("por volta das", "amanhã") é lida contra a hora em que a lista chegou.
        setAgora(Date.now())
      },
    },
  )
  // As rotas de mudança devolvem as campanhas da conta inteira: aqui ficam só as deste vendedor.
  const campanhas = (data?.campanhas ?? iniciais).filter((c) => c.vendedor.id === vendedor.id)
  const [esperandoAbertas, setEsperandoAbertas] = useState(false)
  const [pausadasAbertas, setPausadasAbertas] = useState(false)
  const [ocupada, setOcupada] = useState(false)
  const [paraArquivar, setParaArquivar] = useState<CampanhaNaTela | null>(null)
  const [paraFocar, setParaFocar] = useState<CampanhaNaTela | null>(null)
  const [quemSai, setQuemSai] = useState<string | null>(null)
  const [terminadasAbertas, setTerminadasAbertas] = useState(false)
  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const de = (situacao: Situacao) => campanhas.filter((c) => situacaoDaCampanha(c) === situacao)
  // O foco e a fila são do vendedor, das duas abas juntas (tema 7, item 2: a campanha de planilha
  // disputa as mesmas 2 vagas); cada aba mostra só as campanhas da sua origem.
  const todasEmFoco = de('em_foco')
  const filaInteira = de('na_fila')
  const todasPausadas = de('pausada')
  const todasTerminadas = de('terminou')
  const daAba = (lista: CampanhaNaTela[]) => lista.filter((c) => c.origem === aba)
  const emFoco = daAba(todasEmFoco)
  const esperando = daAba(filaInteira)
  const pausadas = daAba(todasPausadas)
  const terminadas = daAba(todasTerminadas)
  const emFocoNaOutraAba = todasEmFoco.length - emFoco.length
  const novasEmFoco = entraramEmFocoSozinhas(todasEmFoco, agora)

  /** Mostra a mudança na hora, grava no servidor e, se falhar, volta ao que o servidor tem. */
  async function gravar(
    otimista: CampanhaNaTela[] | null,
    pedido: () => Promise<Resposta>,
    sucesso?: string,
  ) {
    setOcupada(true)
    try {
      if (otimista) await mutate({ campanhas: otimista }, { revalidate: false })
      await mutate(await pedido(), { revalidate: false })
      if (sucesso) avisar.sucesso(sucesso)
    } catch (erro) {
      avisar.erro('Não deu certo.', mensagemDoErro(erro))
      await mutate()
    } finally {
      setOcupada(false)
    }
  }

  /**
   * Nova ordem de quem espera vaga nesta aba; as da outra aba e as outras seções mantêm o lugar.
   */
  function reordenar(novaDaAba: CampanhaNaTela[]) {
    if (novaDaAba.every((campanha, i) => campanha.id === esperando[i]?.id)) return
    const novaFila = reordenarDentro(filaInteira, novaDaAba)
    const nova = [...todasEmFoco, ...novaFila, ...todasPausadas, ...todasTerminadas]
    void gravar(nova, () =>
      pedir<Resposta>('/api/campanhas/ordem', {
        metodo: 'PUT',
        corpo: { ids: nova.map((campanha) => campanha.id) },
      }),
    )
  }

  function aoSoltar({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const de = esperando.findIndex((campanha) => campanha.id === active.id)
    const para = esperando.findIndex((campanha) => campanha.id === over.id)
    if (de >= 0 && para >= 0) reordenar(arrayMove(esperando, de, para))
  }

  function mudar(campanha: CampanhaNaTela, acao: Acao, tirar?: string) {
    const sucesso = {
      pausar: `"${campanha.nome}" pausada.`,
      retomar: `"${campanha.nome}" retomada.`,
      arquivar: `"${campanha.nome}" arquivada.`,
      focar: `"${campanha.nome}" está em foco.`,
    }[acao]
    return gravar(
      null,
      () =>
        pedir<Resposta>(`/api/campanhas/${campanha.id}`, {
          metodo: 'PATCH',
          corpo: tirar ? { acao, tirar } : { acao },
        }),
      sucesso,
    )
  }

  function focar(campanha: CampanhaNaTela) {
    if (todasEmFoco.length >= VAGAS_DE_FOCO) {
      setQuemSai(todasEmFoco[0]?.id ?? null)
      setParaFocar(campanha)
      return
    }
    void mudar(campanha, 'focar')
  }

  const vagasLivres = VAGAS_DE_FOCO - todasEmFoco.length
  // Vendedor fora de vigor (o pagamento dele não passou): as campanhas ativas ficam em espera.
  const emEspera = campanhas.some((c) => c.espera === 'vendedor_fora_de_vigor')
  const ativasEmEspera = emEspera ? [...emFoco, ...esperando] : []
  const abaVazia = daAba(campanhas).length === 0
  const esperandoRecolhida = !esperandoAbertas && esperando.length > PREVIA_DA_LISTA
  const pausadasRecolhidas = !pausadasAbertas && pausadas.length > PREVIA_DA_LISTA

  return (
    <div className="grid max-w-2xl gap-4">
      <DadoDesatualizado falhou={!!error} temDado ultimaEm={ultimaEm} />
      <Tabs value={aba} onValueChange={(nova) => setAba(nova as OrigemDaCampanha)}>
        <TabsList
          aria-label="De onde vieram as empresas"
          className="grid w-full grid-cols-2 sm:w-full"
        >
          {ABAS.map(({ origem, rotulo }) => (
            <TabsTrigger key={origem} value={origem} className="px-2 sm:flex-1">
              {rotulo}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {emEspera
        ? null
        : novasEmFoco.map((campanha) => (
            <FaixaDeAviso key={campanha.id} colada={false} titulo={campanha.nome}>
              entrou em foco: uma vaga abriu e ela era a primeira da fila.
            </FaixaDeAviso>
          ))}

      {abaVazia ? (
        aba === 'planilha' ? (
          <EstadoVazio
            icone={FileSpreadsheetIcon}
            titulo="Nenhuma planilha importada"
            descricao="Se você já tem uma lista de empresas com telefone, importe a planilha e o PJ Closer puxa conversa com cada uma."
            acao={
              <Link href={ROTA_DE_IMPORTAR} className={buttonVariants()}>
                Importar planilha
              </Link>
            }
          />
        ) : (
          <EstadoVazio
            icone={MegaphoneIcon}
            // Nenhuma campanha em aba nenhuma: o vazio que abre a tela leva a assistente.
            ilustracao={campanhas.length === 0}
            titulo={
              variosVendedores
                ? 'Este vendedor ainda não tem campanha'
                : 'Você ainda não tem campanhas'
            }
            descricao={
              variosVendedores
                ? `Busque empresas e, na hora de pôr para rodar, escolha ${vendedor.nome}. As empresas que você já buscou também servem.`
                : 'Uma campanha é um grupo de empresas que o PJ Closer aborda para você. Busque empresas, escolha as que quer e ponha para rodar.'
            }
            acao={
              <Link href="/buscar" className={buttonVariants()}>
                Buscar empresas
              </Link>
            }
          />
        )
      ) : (
        <>
          {ativasEmEspera.length > 0 ? (
            <Secao
              titulo="Em espera"
              apoio="O pagamento deste vendedor não passou. As campanhas voltam sozinhas com o pagamento; nada está sendo enviado."
            >
              <ul className="grid gap-2">
                {ativasEmEspera.map((campanha) => (
                  <CampanhaEmEspera key={campanha.id} campanha={campanha} />
                ))}
              </ul>
            </Secao>
          ) : null}

          {emEspera ? null : (
            <Secao
              titulo="Em foco"
              apoio={`${todasEmFoco.length} de ${VAGAS_DE_FOCO} vagas${
                emFocoNaOutraAba > 0
                  ? ` · ${emFocoNaOutraAba} em ${aba === 'busca' ? 'Planilhas' : 'Buscas'}`
                  : ''
              }`}
            >
              {emFoco.length > 0 ? (
                <ul className="grid gap-2">
                  {emFoco.map((campanha) => (
                    <CampanhaEmFoco
                      key={campanha.id}
                      campanha={campanha}
                      agora={agora}
                      ocupada={ocupada}
                      aoPausar={() => void mudar(campanha, 'pausar')}
                    />
                  ))}
                </ul>
              ) : null}
              {vagasLivres > 0 ? (
                <VagaLivre>
                  {variosVendedores
                    ? todasEmFoco.length > 0
                      ? 'Vaga livre. A próxima campanha deste vendedor já começa em foco.'
                      : 'Nenhuma campanha em foco. A próxima deste vendedor já começa a rodar.'
                    : todasEmFoco.length > 0
                      ? 'Vaga livre. A próxima campanha que você criar já começa a rodar.'
                      : 'Nenhuma campanha em foco. A próxima que você criar já começa a rodar.'}
                </VagaLivre>
              ) : null}
            </Secao>
          )}

          {esperando.length > 0 && !emEspera ? (
            <Secao
              titulo="Esperando vaga"
              apoio={
                esperandoRecolhida
                  ? plural(esperando.length, 'campanha', 'campanhas')
                  : esperando.length > 1
                    ? 'Entram sozinhas, nesta ordem.'
                    : 'Entra sozinha.'
              }
            >
              <DndContext
                id="campanhas"
                sensors={sensores}
                collisionDetection={closestCenter}
                onDragEnd={aoSoltar}
              >
                <SortableContext
                  items={(esperandoRecolhida ? esperando.slice(0, PREVIA_DA_LISTA) : esperando).map(
                    (campanha) => campanha.id,
                  )}
                  strategy={verticalListSortingStrategy}
                  disabled={ocupada}
                >
                  <ul className="grid gap-2">
                    {(esperandoRecolhida ? esperando.slice(0, PREVIA_DA_LISTA) : esperando).map(
                      (campanha, posicao) => {
                        // A ordem em que entram em foco é a da fila inteira, das duas abas.
                        const naFila = filaInteira.findIndex((c) => c.id === campanha.id)
                        return (
                          <LinhaDeCampanha
                            key={campanha.id}
                            campanha={campanha}
                            apoio={`${plural(campanha.andamento.naFila, 'empresa', 'empresas')} · ${naFila + 1}ª da fila`}
                            acao={{ rotulo: 'Pôr em foco', aoClicar: () => focar(campanha) }}
                            posicao={posicao}
                            total={esperando.length}
                            posicaoNaFila={naFila}
                            ocupada={ocupada}
                            aoMover={(direcao) => reordenar(mover(esperando, campanha.id, direcao))}
                            aoPausar={() => void mudar(campanha, 'pausar')}
                            aoArquivar={() => setParaArquivar(campanha)}
                          />
                        )
                      },
                    )}
                  </ul>
                </SortableContext>
              </DndContext>
              {esperandoRecolhida ? (
                <LinhaQueAbre
                  titulo={`Ver as ${esperando.length} esperando vaga`}
                  apoio="Mude a ordem ou ponha outra em foco"
                  aoAbrir={() => setEsperandoAbertas(true)}
                />
              ) : null}
            </Secao>
          ) : null}

          {pausadas.length > 0 || terminadas.length > 0 ? (
            <Secao titulo="Paradas">
              <ul className="grid gap-2">
                {pausadasRecolhidas ? (
                  <li>
                    <LinhaQueAbre
                      titulo="Paradas"
                      apoio={`${plural(pausadas.length, 'campanha', 'campanhas')} · ${plural(
                        pausadas.reduce((soma, c) => soma + c.andamento.naFila, 0),
                        'empresa',
                        'empresas',
                      )} na fila`}
                      aoAbrir={() => setPausadasAbertas(true)}
                    />
                  </li>
                ) : (
                  pausadas.map((campanha) => (
                    <LinhaDeCampanha
                      key={campanha.id}
                      campanha={campanha}
                      apoio={`Pausada · ${plural(campanha.andamento.naFila, 'empresa', 'empresas')} na fila`}
                      // Com o vendedor em espera não há o que retomar: a linha só abre a campanha.
                      acao={
                        emEspera
                          ? undefined
                          : { rotulo: 'Retomar', aoClicar: () => void mudar(campanha, 'retomar') }
                      }
                      ocupada={ocupada}
                    />
                  ))
                )}
                {terminadas.length > 0 ? (
                  <li>
                    <button
                      type="button"
                      aria-expanded={terminadasAbertas}
                      aria-controls="campanhas-terminadas"
                      className={cardVariants({
                        variante: 'clicavel',
                        espaco: 'compacto',
                        className: 'flex w-full cursor-pointer items-center gap-3 text-left',
                      })}
                      onClick={() => setTerminadasAbertas((abertas) => !abertas)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block leading-snug font-semibold">Terminadas</span>
                        <span className="text-muted-foreground">
                          {plural(terminadas.length, 'campanha', 'campanhas')}
                        </span>
                      </span>
                      <ChevronDownIcon
                        aria-hidden="true"
                        className={cn(
                          'text-muted-foreground size-5 shrink-0 transition-transform motion-reduce:transition-none',
                          terminadasAbertas && 'rotate-180',
                        )}
                      />
                    </button>
                  </li>
                ) : null}
              </ul>
              {terminadas.length > 0 && terminadasAbertas ? (
                <ul id="campanhas-terminadas" className="grid gap-2">
                  {terminadas.map((campanha) => (
                    <LinhaDeCampanha
                      key={campanha.id}
                      campanha={campanha}
                      apoio={`${plural(campanha.andamento.abordados, 'abordada', 'abordadas')} · ${
                        campanha.andamento.responderam === 1
                          ? '1 respondeu'
                          : `${campanha.andamento.responderam} responderam`
                      }`}
                      ocupada={ocupada}
                    />
                  ))}
                </ul>
              ) : null}
            </Secao>
          ) : null}

          {aba === 'planilha' ? (
            <Link href={ROTA_DE_IMPORTAR} className={buttonVariants({ variant: 'secondary' })}>
              Importar outra planilha
            </Link>
          ) : null}
        </>
      )}

      <Confirmacao
        aberta={paraFocar !== null}
        aoMudar={(aberta) => (aberta ? undefined : setParaFocar(null))}
        titulo="Qual campanha sai do foco?"
        descricao={`${paraFocar?.nome ?? ''} entra no lugar da campanha escolhida. A que sair volta a esperar vaga.`}
        textoConfirmar="Pôr em foco"
        textoCancelar="Agora não"
        textoTrabalhando="Trocando…"
        aoConfirmar={async () => {
          if (paraFocar && quemSai) await mudar(paraFocar, 'focar', quemSai)
        }}
      >
        <fieldset className="grid gap-2">
          <legend className="sr-only">Campanha que sai do foco</legend>
          {todasEmFoco.map((campanha) => (
            <label
              key={campanha.id}
              className={cardVariants({
                variante: 'selecionavel',
                espaco: 'compacto',
                className: 'flex items-center justify-between gap-3',
              })}
            >
              <span className="min-w-0">
                <strong className="block wrap-anywhere">{campanha.nome}</strong>
                <span className="text-muted-foreground">
                  {plural(campanha.andamento.naFila, 'empresa', 'empresas')} na fila
                </span>
              </span>
              <input
                type="radio"
                name="sai-do-foco"
                className="accent-petroleo size-5 shrink-0"
                checked={quemSai === campanha.id}
                onChange={() => setQuemSai(campanha.id)}
              />
            </label>
          ))}
        </fieldset>
      </Confirmacao>

      <Confirmacao
        aberta={paraArquivar !== null}
        aoMudar={(aberta) => (aberta ? undefined : setParaArquivar(null))}
        titulo={`Arquivar "${paraArquivar?.nome ?? ''}"?`}
        descricao="A campanha sai desta lista e as empresas que ainda estavam na fila não são mais abordadas. As conversas já iniciadas continuam. Não dá para desfazer."
        textoConfirmar="Sim, arquivar"
        textoCancelar="Agora não"
        textoTrabalhando="Arquivando…"
        perigosa
        aoConfirmar={async () => {
          if (paraArquivar) await mudar(paraArquivar, 'arquivar')
        }}
      />
    </div>
  )
}
