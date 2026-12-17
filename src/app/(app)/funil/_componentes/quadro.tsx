'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { EllipsisIcon, EllipsisVerticalIcon } from 'lucide-react'
import { NOME_DO_ESTAGIO, type EstagioDoFunil } from '@shared/contratos/funil'

import { DadoDesatualizado, useUltimaAtualizacao } from '@/components/base/dado-desatualizado'
import { EstadoDeErro, EstadoVazio } from '@/components/base/estados'
import { Ficha, Fichas } from '@/components/base/pecas'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

import { JanelaDaAcao, type AcaoDaConversa } from '../../conversas/_componentes/acoes'
import { buscar, URL_DO_QUADRO } from '../../conversas/_componentes/cliente'
import {
  JanelaDeExcluirEmpresa,
  type AlvoDaExclusao,
} from '../../conversas/_componentes/excluir-empresa'
import { SeloChamouVoce, SeloDeQuemFala, SeloEsperaVoce } from '../../conversas/_componentes/selos'
import { useAgora } from '../../conversas/_componentes/use-agora'
import { fichaEmUmaLinha, formatarReais, haQuantoTempo } from '../../conversas/formato'
import {
  chamouVoce,
  type ColunaDoQuadro,
  type EmpresaNaFila,
  type ItemDeConversa,
  type RespostaDoQuadro,
} from '../../conversas/tipos'
import { ehEstagioDoUsuario, moverCartao, podeMoverPara, tirarCartao } from '../colunas'
import { EsqueletoDoQuadro } from './esqueleto'

const INTERVALO_DO_QUADRO_MS = 20_000

/** O que vai aparecer em cada coluna, para quando ela estiver vazia. */
const COLUNA_VAZIA: Record<EstagioDoFunil, string> = {
  na_fila: 'Empresas das suas campanhas que o PJ Closer ainda vai abordar.',
  abordado: 'Empresas que já receberam a primeira mensagem do PJ Closer.',
  respondeu: 'Quem responder ao PJ Closer aparece aqui.',
  interessado: 'Quem mostrar interesse. O PJ Closer passa a conversa para você.',
  fechado: 'As vendas que você fechar. Arraste o cartão para cá ou use o menu dele.',
  perdido: 'As empresas que você marcar como perdidas.',
}

/**
 * Coluna com muitos cartões rola por dentro, sem esticar a página: ela cabe na tela, abaixo do
 * cabeçalho (e acima da barra de navegação do celular).
 */
const ALTURA_DA_COLUNA =
  'max-h-[max(24rem,calc(100dvh-11rem-env(safe-area-inset-bottom)))] lg:max-h-[max(24rem,calc(100dvh-6rem))]'

type Pedido = { conversa: ItemDeConversa; acao: AcaoDaConversa }
/** A empresa que o usuário pediu para excluir: abre a confirmação. */
type Exclusao = { alvo: AlvoDaExclusao; empresa: string }

/** Os endereços da ficha que o menu do cartão abre (em outra aba). */
function enderecosDaFicha(conversa: ItemDeConversa): {
  mapsUrl: string | null
  siteUrl: string | null
} {
  return { mapsUrl: conversa.ficha?.mapsUrl ?? null, siteUrl: conversa.ficha?.siteUrl ?? null }
}

/** Venda fechada não se exclui: a empresa virou cliente. */
const podeExcluir = (conversa: ItemDeConversa) => conversa.estagio !== 'fechado'

/** O cartão tem o que pôr no menu além de fechado e perdido? */
function temMais(conversa: ItemDeConversa): boolean {
  const { mapsUrl, siteUrl } = enderecosDaFicha(conversa)
  return podeExcluir(conversa) || mapsUrl !== null || siteUrl !== null
}

const abrirEmOutraAba = (url: string) => window.open(url, '_blank', 'noopener,noreferrer')

/**
 * Os itens do menu que vêm da ficha e a exclusão: "Ver no Google Maps", "Abrir o site" e, separado
 * e em vermelho, "Excluir empresa". No cartão os endereços não viram link solto: o cartão inteiro
 * já é o link da conversa.
 */
function ItensDeMais({
  conversa,
  aoExcluir,
}: {
  conversa: ItemDeConversa
  aoExcluir: (exclusao: Exclusao) => void
}) {
  const { mapsUrl, siteUrl } = enderecosDaFicha(conversa)
  const temEndereco = mapsUrl !== null || siteUrl !== null
  return (
    <>
      {mapsUrl ? (
        <DropdownMenuItem onClick={() => abrirEmOutraAba(mapsUrl)}>
          Ver no Google Maps
        </DropdownMenuItem>
      ) : null}
      {siteUrl ? (
        <DropdownMenuItem onClick={() => abrirEmOutraAba(siteUrl)}>Abrir o site</DropdownMenuItem>
      ) : null}
      {podeExcluir(conversa) ? (
        <>
          {temEndereco ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem
            variant="destructive"
            onClick={() =>
              aoExcluir({ alvo: { conversaId: conversa.id }, empresa: conversa.empresa })
            }
          >
            Excluir empresa
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  )
}

function ConteudoDoCartao({ conversa, agora }: { conversa: ItemDeConversa; agora: number }) {
  const ficha = fichaEmUmaLinha(conversa.ficha)
  return (
    <>
      {/* A ficha da empresa numa linha: tipo de empresa, nota (avaliações) e site. */}
      {ficha ? <p className="line-clamp-2 text-sm wrap-anywhere">{ficha}</p> : null}
      <p className="text-muted-foreground line-clamp-2 text-base wrap-anywhere">
        {conversa.previa ?? 'Sem mensagens ainda'}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {conversa.precisaDoUsuario ? <SeloEsperaVoce /> : null}
        {!conversa.encerrada ? <SeloDeQuemFala falando={conversa.falando} /> : null}
        {chamouVoce(conversa) ? <SeloChamouVoce /> : null}
        {conversa.estagio === 'fechado' && conversa.valorDaVendaCentavos !== null ? (
          <span className="text-sucesso text-sm font-bold">
            {formatarReais(conversa.valorDaVendaCentavos)}
          </span>
        ) : null}
        {conversa.ultimaMensagemEm !== null ? (
          <span className="text-muted-foreground ml-auto text-sm">
            {haQuantoTempo(conversa.ultimaMensagemEm, agora)}
          </span>
        ) : null}
      </div>
    </>
  )
}

/** O cartão que pede o olho: contorno de ouro (a palavra vem junto, no selo "Espera você"). */
const CONTORNO_DE_QUEM_ESPERA = 'border-ouro hover:border-ouro active:border-ouro border-[1.5px]'

// `grid-cols-1` (trilha `minmax(0, 1fr)`) e `min-w-0`: o cartão tem sempre a largura da coluna. Com
// a trilha automática do grid, uma linha sem quebra (o nome da campanha) alargava o cartão inteiro.
const CLASSES_DO_CARTAO = cardVariants({
  espaco: 'compacto',
  className: 'relative grid min-w-0 grid-cols-1 gap-2',
})

function Cartao({
  conversa,
  agora,
  aoPedir,
  aoExcluir,
}: {
  conversa: ItemDeConversa
  agora: number
  aoPedir: (pedido: Pedido) => void
  aoExcluir: (exclusao: Exclusao) => void
}) {
  // Arrastar é um atalho de mouse e de toque; pelo teclado, as mesmas ações estão no menu do cartão.
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: conversa.id,
    data: { conversa },
  })
  return (
    <li
      ref={setNodeRef}
      {...listeners}
      className={cn(
        CLASSES_DO_CARTAO,
        // Sem seleção de texto nem menu do link ao segurar o cartão: segurar é o começo do arrasto.
        'hover:border-input active:border-input touch-manipulation select-none [-webkit-touch-callout:none]',
        conversa.precisaDoUsuario && CONTORNO_DE_QUEM_ESPERA,
        isDragging && 'opacity-40',
      )}
    >
      <div className="flex items-start gap-1">
        <Link
          href={`/conversas?conversa=${encodeURIComponent(conversa.id)}`}
          draggable={false}
          className="text-foreground focus-visible:ring-ring min-w-0 flex-1 rounded-md leading-snug font-semibold no-underline outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:ring-2"
        >
          <span className="line-clamp-2 wrap-anywhere">{conversa.empresa}</span>
          <span className="sr-only">: abrir a conversa</span>
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="relative z-10 -mt-2 -mr-2 shrink-0"
                aria-label={`Ações para ${conversa.empresa}`}
              />
            }
          >
            <EllipsisVerticalIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-60">
            <DropdownMenuItem onClick={() => aoPedir({ conversa, acao: 'fechado' })}>
              {conversa.estagio === 'fechado' ? 'Alterar o valor da venda' : 'Fechei a venda'}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={conversa.estagio === 'perdido'}
              onClick={() => aoPedir({ conversa, acao: 'perdido' })}
            >
              Perdi
            </DropdownMenuItem>
            {temMais(conversa) ? (
              <>
                <DropdownMenuSeparator />
                <ItensDeMais conversa={conversa} aoExcluir={aoExcluir} />
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ConteudoDoCartao conversa={conversa} agora={agora} />
    </li>
  )
}

/**
 * O cartão no celular: sem arrastar. Tocar abre a conversa, e "Fechei a venda" e "Perdi" ficam em dois
 * botões no rodapé, que abrem as mesmas janelas do menu da tela larga.
 */
function CartaoDoCelular({
  conversa,
  agora,
  aoPedir,
  aoExcluir,
}: {
  conversa: ItemDeConversa
  agora: number
  aoPedir: (pedido: Pedido) => void
  aoExcluir: (exclusao: Exclusao) => void
}) {
  const fechada = conversa.estagio === 'fechado'
  const comMais = temMais(conversa)
  return (
    <li
      className={cn(
        CLASSES_DO_CARTAO,
        'active:border-input',
        conversa.precisaDoUsuario && CONTORNO_DE_QUEM_ESPERA,
      )}
    >
      <Link
        href={`/conversas?conversa=${encodeURIComponent(conversa.id)}`}
        className="text-foreground focus-visible:ring-ring min-w-0 rounded-md leading-snug font-semibold no-underline outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:ring-2"
      >
        <span className="line-clamp-2 wrap-anywhere">{conversa.empresa}</span>
        <span className="sr-only">: abrir a conversa</span>
      </Link>
      <ConteudoDoCartao conversa={conversa} agora={agora} />
      <div
        className={cn(
          'relative z-10 mt-1 grid gap-2',
          comMais ? 'grid-cols-[1fr_1fr_auto]' : 'grid-cols-2',
        )}
      >
        <Button
          variant="secondary"
          size="sm"
          className="px-3"
          aria-label={
            fechada
              ? `Alterar o valor da venda com ${conversa.empresa}`
              : `Fechei a venda com ${conversa.empresa}`
          }
          onClick={() => aoPedir({ conversa, acao: 'fechado' })}
        >
          {fechada ? 'Alterar o valor' : 'Fechei a venda'}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="px-3"
          aria-label={`Perdi a venda com ${conversa.empresa}`}
          disabled={conversa.estagio === 'perdido'}
          onClick={() => aoPedir({ conversa, acao: 'perdido' })}
        >
          Perdi
        </Button>
        {comMais ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="secondary"
                  size="icon"
                  // Da altura dos dois botões ao lado (44 px).
                  className="size-11"
                  aria-label={`Mais ações para ${conversa.empresa}`}
                />
              }
            >
              <EllipsisIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-60">
              <ItensDeMais conversa={conversa} aoExcluir={aoExcluir} />
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </li>
  )
}

/** Empresa de uma campanha que ainda espera a primeira mensagem: ainda não há conversa para abrir. */
function CartaoDaFila({
  empresa,
  aoExcluir,
}: {
  empresa: EmpresaNaFila
  aoExcluir: (exclusao: Exclusao) => void
}) {
  const detalhe = [empresa.cidade, empresa.categoria].filter(Boolean).join(' · ')
  return (
    <li className={CLASSES_DO_CARTAO}>
      <div className="flex items-start gap-1">
        <p className="line-clamp-2 min-w-0 flex-1 leading-snug font-semibold wrap-anywhere">
          {empresa.empresa}
        </p>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="-mt-2 -mr-2 shrink-0"
                aria-label={`Ações para ${empresa.empresa}`}
              />
            }
          >
            <EllipsisVerticalIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-60">
            <DropdownMenuItem
              variant="destructive"
              onClick={() =>
                aoExcluir({ alvo: { leadId: empresa.leadId }, empresa: empresa.empresa })
              }
            >
              Excluir empresa
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {detalhe ? (
        <p className="text-muted-foreground line-clamp-2 text-base wrap-anywhere">{detalhe}</p>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground line-clamp-2 max-w-full min-w-0 text-base wrap-anywhere">
          Campanha: {empresa.campanha}
        </span>
        {empresa.campanhaPausada ? <Badge variant="atencao">Campanha pausada</Badge> : null}
      </div>
    </li>
  )
}

function Coluna({
  coluna,
  agora,
  arrastando,
  aoPedir,
  aoExcluir,
}: {
  coluna: ColunaDoQuadro
  agora: number
  /** O cartão que está sendo arrastado, se houver. */
  arrastando: ItemDeConversa | null
  aoPedir: (pedido: Pedido) => void
  aoExcluir: (exclusao: Exclusao) => void
}) {
  const { estagio, total, conversas } = coluna
  const naFila = coluna.naFila ?? []
  const semCartoes = conversas.length === 0 && naFila.length === 0
  const doUsuario = ehEstagioDoUsuario(estagio)
  const aceita = !!arrastando && podeMoverPara(arrastando.estagio, estagio)
  const { setNodeRef, isOver } = useDroppable({ id: estagio, disabled: !doUsuario })
  const aMais = total - conversas.length - naFila.length

  return (
    <section
      ref={setNodeRef}
      aria-label={`${NOME_DO_ESTAGIO[estagio]}: ${total}`}
      className={cn(
        'bg-pedra flex w-[84vw] max-w-80 min-w-0 shrink-0 snap-center flex-col rounded-2xl border border-transparent p-2.5 transition-colors sm:w-72 2xl:w-auto 2xl:max-w-none 2xl:flex-1',
        ALTURA_DA_COLUNA,
        arrastando && !aceita && 'opacity-55',
        aceita && 'border-petroleo bg-ouro-claro border-dashed',
        aceita && isOver && 'ring-ouro ring-3',
      )}
    >
      <header className="flex items-center gap-2 px-1.5 pt-1 pb-2.5">
        <h2 className="min-w-0 flex-1 truncate">{NOME_DO_ESTAGIO[estagio]}</h2>
        <Badge aria-hidden="true" variant="contador" className="bg-card">
          {total}
        </Badge>
      </header>

      {aceita ? (
        <p className="px-1.5 pb-2 font-semibold">
          Solte aqui para marcar como {NOME_DO_ESTAGIO[estagio].toLowerCase()}
        </p>
      ) : null}

      {semCartoes ? (
        <p className="text-muted-foreground px-1.5 pb-3 text-base">
          {estagio === 'na_fila' && total > 0
            ? `${total} ${total === 1 ? 'empresa esperando' : 'empresas esperando'} a primeira mensagem do PJ Closer.`
            : COLUNA_VAZIA[estagio]}
        </p>
      ) : (
        <ul
          // A lista rola dentro da coluna. `tabIndex`: dá para rolar pelo teclado também na coluna
          // "Na fila", em que os cartões não têm nada focável.
          tabIndex={0}
          aria-label={`Cartões de ${NOME_DO_ESTAGIO[estagio]}`}
          className="focus-visible:ring-ring -mx-1 grid min-h-0 flex-1 grid-cols-1 content-start gap-2 overflow-y-auto overscroll-y-contain rounded-xl px-1 pb-1 outline-none focus-visible:ring-2"
        >
          {conversas.map((conversa) => (
            <Cartao
              key={conversa.id}
              conversa={conversa}
              agora={agora}
              aoPedir={aoPedir}
              aoExcluir={aoExcluir}
            />
          ))}
          {naFila.map((empresa) => (
            <CartaoDaFila key={empresa.leadId} empresa={empresa} aoExcluir={aoExcluir} />
          ))}
        </ul>
      )}

      {!semCartoes && aMais > 0 ? (
        estagio === 'na_fila' ? (
          <p className="text-muted-foreground px-1.5 pt-3 text-base">
            E mais {aMais} esperando a primeira mensagem do PJ Closer.
          </p>
        ) : (
          <Link
            href={`/conversas?estagio=${estagio}`}
            className={cn(
              buttonVariants({ variant: 'link' }),
              'mt-2 h-auto min-h-11 w-full py-2 text-center whitespace-normal',
            )}
          >
            Ver as outras {aMais} em Conversas
          </Link>
        )
      ) : null}
    </section>
  )
}

/** O estágio que abre no celular: o primeiro com conversa esperando o usuário; senão, o primeiro com cartões. */
function estagioInicial(colunas: ColunaDoQuadro[]): EstagioDoFunil {
  const comPendencia = colunas.find((coluna) => coluna.conversas.some((c) => c.precisaDoUsuario))
  const comCartoes = colunas.find((coluna) => coluna.total > 0)
  return (comPendencia ?? comCartoes ?? colunas[0])?.estagio ?? 'na_fila'
}

/**
 * O quadro abaixo de `lg`: fichas de estágio com a contagem (rolam para o lado e ficam presas
 * abaixo do cabeçalho) e uma lista só, do estágio escolhido, que rola com a página. Sem arrastar:
 * fechado e perdido ficam nos botões de cada cartão.
 */
function EstagiosNoCelular({
  colunas,
  agora,
  aoPedir,
  aoExcluir,
}: {
  colunas: ColunaDoQuadro[]
  agora: number
  aoPedir: (pedido: Pedido) => void
  aoExcluir: (exclusao: Exclusao) => void
}) {
  // Escolhido uma vez, ao montar: a atualização automática não troca o estágio na mão do usuário.
  const [escolhido, setEscolhido] = useState(() => estagioInicial(colunas))
  const coluna = colunas.find((c) => c.estagio === escolhido) ?? colunas[0]
  if (!coluna) return null
  const { estagio, total, conversas } = coluna
  const naFila = coluna.naFila ?? []
  const semCartoes = conversas.length === 0 && naFila.length === 0
  const aMais = total - conversas.length - naFila.length

  return (
    <div className="lg:hidden">
      <div className="bg-background sticky top-16 z-10 -mx-4.5 px-4.5 py-1 sm:-mx-6 sm:px-6">
        <Fichas role="group" aria-label="Estágios">
          {colunas.map((opcao) => {
            const ligada = opcao.estagio === estagio
            return (
              <Ficha
                key={opcao.estagio}
                escolhida={ligada}
                onClick={() => setEscolhido(opcao.estagio)}
              >
                {NOME_DO_ESTAGIO[opcao.estagio]}
                <Badge
                  variant={ligada ? 'contador-ligado' : 'contador'}
                  className={ligada ? undefined : 'bg-card'}
                >
                  {opcao.total}
                </Badge>
              </Ficha>
            )
          })}
        </Fichas>
      </div>

      {/* Sem título aqui: a ficha ligada já diz o estágio e a contagem. */}
      <section aria-label={`${NOME_DO_ESTAGIO[estagio]}: ${total}`} className="mt-1">
        {semCartoes ? (
          <p className="text-muted-foreground bg-pedra rounded-xl px-4 py-6">
            {estagio === 'na_fila' && total > 0
              ? `${total} ${total === 1 ? 'empresa esperando' : 'empresas esperando'} a primeira mensagem do PJ Closer.`
              : estagio === 'fechado'
                ? 'As vendas que você fechar aparecem aqui.'
                : COLUNA_VAZIA[estagio]}
          </p>
        ) : (
          <ul
            aria-label={`Cartões de ${NOME_DO_ESTAGIO[estagio]}`}
            className="grid grid-cols-1 gap-2"
          >
            {conversas.map((conversa) => (
              <CartaoDoCelular
                key={conversa.id}
                conversa={conversa}
                agora={agora}
                aoPedir={aoPedir}
                aoExcluir={aoExcluir}
              />
            ))}
            {naFila.map((empresa) => (
              <CartaoDaFila key={empresa.leadId} empresa={empresa} aoExcluir={aoExcluir} />
            ))}
          </ul>
        )}

        {!semCartoes && aMais > 0 ? (
          estagio === 'na_fila' ? (
            <p className="text-muted-foreground pt-3 text-base">
              E mais {aMais} esperando a primeira mensagem do PJ Closer.
            </p>
          ) : (
            <Link
              href={`/conversas?estagio=${estagio}`}
              className={cn(
                buttonVariants({ variant: 'link' }),
                'mt-2 h-auto min-h-11 w-full py-2 text-center whitespace-normal',
              )}
            >
              Ver as outras {aMais} em Conversas
            </Link>
          )
        ) : null}
      </section>
    </div>
  )
}

/**
 * O funil por estágio: as mesmas conversas de Conversas, em seis colunas. O PJ Closer move os
 * cartões pelos quatro primeiros estágios; o usuário só marca fechado ou perdido, pelo menu do
 * cartão ou arrastando para uma dessas duas colunas, e pode excluir a empresa pelo mesmo menu. Abaixo de `lg` o quadro dá lugar a
 * `EstagiosNoCelular`: um estágio por vez, sem arrastar.
 */
export function Quadro() {
  const router = useRouter()
  const agora = useAgora()
  const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao()
  const { data, error, isLoading, mutate } = useSWR<RespostaDoQuadro>(URL_DO_QUADRO, buscar, {
    refreshInterval: INTERVALO_DO_QUADRO_MS,
    onSuccess: marcarAtualizacao,
  })
  const [arrastando, setArrastando] = useState<ItemDeConversa | null>(null)
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const [exclusao, setExclusao] = useState<Exclusao | null>(null)

  const sensores = useSensors(
    // O mouse precisa andar um pouco antes de arrastar, senão o clique que abre a conversa se perde.
    // `MouseSensor`, não `PointerSensor`: o de ponteiro também pega o toque (o `pointerdown` chega
    // antes do `touchstart`) e o sensor de toque abaixo, com a espera, nunca era usado.
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    // No toque, segurar o cartão um instante: assim rolar a tela não arrasta nada.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  )

  if (isLoading) return <EsqueletoDoQuadro />
  if (!data) return <EstadoDeErro aoTentarDeNovo={() => void mutate()} />

  const { colunas } = data
  if (colunas.every((coluna) => coluna.total === 0))
    return (
      <EstadoVazio
        ilustracao
        titulo="Seu funil ainda está vazio"
        descricao="Quando você criar uma campanha, cada empresa vira um cartão aqui e anda sozinha pelos estágios: na fila, abordado, respondeu, interessado."
        acao={
          <Link href="/buscar" className={buttonVariants()}>
            Buscar empresas
          </Link>
        }
      />
    )

  function aoComecar(evento: DragStartEvent) {
    const conversa = evento.active.data.current?.conversa as ItemDeConversa | undefined
    setArrastando(conversa ?? null)
  }

  function aoSoltar(evento: DragEndEvent) {
    const conversa = evento.active.data.current?.conversa as ItemDeConversa | undefined
    const destino = evento.over ? String(evento.over.id) : null
    setArrastando(null)
    if (conversa && podeMoverPara(conversa.estagio, destino)) setPedido({ conversa, acao: destino })
  }

  return (
    <>
      <DadoDesatualizado falhou={!!error} temDado ultimaEm={ultimaEm} className="mb-3" />
      {/* A partir de `lg`: o quadro de colunas. Vem antes no documento, e o do celular depois. */}
      <div className="hidden lg:block">
        <p className="text-muted-foreground mb-4 max-w-prose text-base">
          O PJ Closer move as empresas pelas quatro primeiras colunas. Você só marca{' '}
          <strong className="text-foreground">Fechado</strong> ou{' '}
          <strong className="text-foreground">Perdido</strong>: pelo menu do cartão ou arrastando o
          cartão para uma dessas colunas.
          {/* Em tela larga as seis colunas cabem lado a lado; abaixo disso o quadro rola de lado. */}
          <span className="2xl:hidden"> Role para o lado para ver as seis colunas.</span>
        </p>
        <DndContext
          sensors={sensores}
          onDragStart={aoComecar}
          onDragEnd={aoSoltar}
          onDragCancel={() => setArrastando(null)}
        >
          <div
            role="group"
            aria-label="Funil por estágio"
            className="-mx-4 flex snap-x snap-mandatory scroll-px-4 items-stretch gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:-mx-10 lg:snap-none lg:px-10"
          >
            {colunas.map((coluna) => (
              <Coluna
                key={coluna.estagio}
                coluna={coluna}
                agora={agora}
                arrastando={arrastando}
                aoPedir={setPedido}
                aoExcluir={setExclusao}
              />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {arrastando ? (
              <div
                className={cn(CLASSES_DO_CARTAO, 'border-petroleo w-72 rotate-2 cursor-grabbing')}
              >
                <p className="line-clamp-2 leading-snug font-semibold wrap-anywhere">
                  {arrastando.empresa}
                </p>
                <ConteudoDoCartao conversa={arrastando} agora={agora} />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>
      <EstagiosNoCelular
        colunas={colunas}
        agora={agora}
        aoPedir={setPedido}
        aoExcluir={setExclusao}
      />
      <JanelaDaAcao
        pedido={pedido}
        aoFechar={() => setPedido(null)}
        aoConcluir={(atualizada, acao) => {
          void mutate(
            (atual) =>
              atual && ehEstagioDoUsuario(acao)
                ? {
                    colunas: moverCartao(
                      atual.colunas,
                      atualizada.id,
                      acao,
                      atualizada.valorDaVendaCentavos,
                    ),
                  }
                : atual,
            { revalidate: true },
          )
          // O selo de ouro da barra é contado no layout: recarrega para acompanhar.
          router.refresh()
        }}
      />
      {exclusao ? (
        <JanelaDeExcluirEmpresa
          alvo={exclusao.alvo}
          empresa={exclusao.empresa}
          aberta
          aoMudar={(aberta) => (aberta ? undefined : setExclusao(null))}
          aoConcluir={() => {
            const { alvo } = exclusao
            // O cartão sai na hora; a leitura seguinte confirma (e traz o próximo da fila).
            void mutate(
              (atual) => (atual ? { colunas: tirarCartao(atual.colunas, alvo) } : atual),
              {
                revalidate: true,
              },
            )
            router.refresh()
          }}
        />
      ) : null}
    </>
  )
}
