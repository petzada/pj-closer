'use client'

import { useState, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { ChevronLeftIcon, ChevronRightIcon, UsersRoundIcon } from 'lucide-react'
import { NOME_DO_ESTAGIO, type EstagioDoFunil } from '@shared/contratos/funil'

import { DadoDesatualizado } from '@/components/base/dado-desatualizado'
import { EstadoDeErro, EstadoVazio } from '@/components/base/estados'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

import { SEM_FILTRO, type FiltroDaLista } from '../endereco'
import { formatarReais, haQuantoTempo, iniciais } from '../formato'
import { chamouVoce, type ItemDeConversa } from '../tipos'
import { EsqueletoDasSecoes } from './esqueleto'
import { ExportarPlanilha } from './exportar-planilha'
import { SeloChamouVoce, SeloDoVendedor } from './selos'
import type { ListaCarregada } from './use-lista'

/** Quantas conversas "Com o PJ Closer" aparecem antes de "Ver todas". */
const PREVIA_DO_PJ_CLOSER = 5

/** A lista está sem filtro: é a tela separada por quem age. */
export function ehListaAgrupada(filtro: FiltroDaLista): boolean {
  return filtro.aba === 'abordadas' && filtro.estagio === null && !filtro.precisa
}

function CartaoDaConversa({
  conversa,
  selecionada,
  agora,
  esperaVoce = false,
  comVendedor = false,
  aoAbrir,
}: {
  conversa: ItemDeConversa
  selecionada: boolean
  agora: number
  /** Em "Todos" (conta com mais de um vendedor): a conversa leva o nome do vendedor dela. */
  comVendedor?: boolean
  /** Contorno de ouro: a conversa espera a resposta do usuário. */
  esperaVoce?: boolean
  aoAbrir: (id: string) => void
}) {
  const naoLida = conversa.naoLidas > 0
  const etiqueta = comVendedor ? (conversa.vendedor?.nome ?? null) : null
  const fechadaPor =
    conversa.estagio === 'fechado' && conversa.valorDaVendaCentavos !== null
      ? formatarReais(conversa.valorDaVendaCentavos)
      : null
  return (
    <li>
      <button
        type="button"
        aria-current={selecionada ? 'true' : undefined}
        onClick={() => aoAbrir(conversa.id)}
        className={cardVariants({
          variante: 'clicavel',
          espaco: 'compacto',
          className: cn(
            'flex w-full items-center gap-3 text-left',
            esperaVoce && 'border-ouro hover:border-ouro active:border-ouro border-[1.5px]',
            selecionada && 'bg-muted',
          ),
        })}
      >
        <span
          aria-hidden="true"
          className={cn(
            'grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold',
            // A linha escolhida já é de pedra: as iniciais passam para o branco, para não sumirem.
            selecionada ? 'bg-card' : 'bg-pedra',
          )}
        >
          {iniciais(conversa.empresa)}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate', naoLida ? 'font-bold' : 'font-semibold')}>
            {conversa.empresa}
          </span>
          <span
            className={cn('block truncate', naoLida ? 'text-foreground' : 'text-muted-foreground')}
          >
            {conversa.previa ?? 'Sem mensagens ainda'}
          </span>
          {fechadaPor || chamouVoce(conversa) || etiqueta ? (
            <span className="mt-1.5 flex min-w-0 flex-wrap gap-1.5">
              {fechadaPor ? <Badge variant="sucesso">{fechadaPor}</Badge> : null}
              {chamouVoce(conversa) ? <SeloChamouVoce /> : null}
              {etiqueta ? <SeloDoVendedor nome={etiqueta} /> : null}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          {conversa.ultimaMensagemEm !== null ? (
            <span className="text-muted-foreground text-sm">
              {haQuantoTempo(conversa.ultimaMensagemEm, agora)}
            </span>
          ) : null}
          {naoLida ? (
            <Badge variant="contador-ouro">
              {conversa.naoLidas > 99 ? '99+' : conversa.naoLidas}
              <span className="sr-only"> não lidas</span>
            </Badge>
          ) : null}
        </span>
      </button>
    </li>
  )
}

/** Linha que leva a outra lista (encerradas, outras conversas): cartão com o nome, a frase e a seta. */
function LinhaDeOutraLista({
  titulo,
  descricao,
  aoAbrir,
}: {
  titulo: string
  descricao: string
  aoAbrir: () => void
}) {
  return (
    <button
      type="button"
      onClick={aoAbrir}
      className={cardVariants({
        variante: 'clicavel',
        espaco: 'compacto',
        className: 'flex w-full items-center gap-3 text-left',
      })}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{titulo}</span>
        <span className="text-muted-foreground block">{descricao}</span>
      </span>
      <ChevronRightIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
    </button>
  )
}

function SecaoDaLista({
  titulo,
  contagem,
  acao,
  children,
}: {
  titulo: string
  /** O número ao lado do título (já como selo ou texto). */
  contagem?: ReactNode
  acao?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={titulo} className="grid gap-2">
      <div className="flex min-h-11 items-center gap-2">
        <h2>{titulo}</h2>
        {contagem}
        {acao ? <span className="ml-auto">{acao}</span> : null}
      </div>
      {children}
    </section>
  )
}

interface PropsComuns {
  selecionada: string | null
  agora: number
  aoAbrir: (id: string) => void
  aoFiltrar: (filtro: FiltroDaLista) => void
  /** O vendedor do filtro da pílula. `null`: "Todos" (ou conta de um vendedor só). */
  vendedor: { id: string; nome: string } | null
  /** Volta a "Todos", com o filtro de lista pedido. */
  aoVerTodosOsVendedores: (filtro: FiltroDaLista) => void
}

/** Com filtro de vendedor: quem espera você nos outros, numa linha que leva a "Todos". */
function EsperamEmOutros({
  quantas,
  temAqui,
  aoAbrir,
}: {
  quantas: number
  /** Este vendedor também tem conversa esperando: a linha diz "Mais N". */
  temAqui: boolean
  aoAbrir: () => void
}) {
  if (quantas <= 0) return null
  const frase = quantas === 1 ? 'espera você' : 'esperam você'
  return (
    <LinhaDeOutraLista
      titulo={temAqui ? `Mais ${quantas} ${frase}` : `${quantas} ${frase}`}
      descricao="Em outros vendedores"
      aoAbrir={aoAbrir}
    />
  )
}

/**
 * A lista sem filtro, separada por quem age: primeiro quem espera você (contorno de ouro), depois o
 * que está com você e com o PJ Closer, e as encerradas recolhidas numa linha.
 */
function ListaAgrupada({
  esperam,
  todas,
  somenteLeitura,
  selecionada,
  agora,
  aoAbrir,
  aoFiltrar,
  vendedor,
  aoVerTodosOsVendedores,
}: PropsComuns & {
  /** As conversas que esperam a resposta do usuário. */
  esperam: ListaCarregada
  /** Todas as conversas do fluxo, das mais recentes para as mais antigas. */
  todas: ListaCarregada
  somenteLeitura: boolean
}) {
  const [todasDoPjCloser, setTodasDoPjCloser] = useState(false)

  if (esperam.carregando || todas.carregando) return <EsqueletoDasSecoes />
  const semNada = esperam.conversas.length === 0 && todas.conversas.length === 0
  if (semNada && (esperam.erro || todas.erro))
    return (
      <EstadoDeErro
        aoTentarDeNovo={() => {
          esperam.atualizar()
          todas.atualizar()
        }}
      />
    )

  const outras = (
    <LinhaDeOutraLista
      titulo="Outras conversas"
      descricao="Quem escreveu sem ser abordado"
      aoAbrir={() => aoFiltrar({ ...SEM_FILTRO, aba: 'outras' })}
    />
  )
  const emOutros = vendedor ? (
    <EsperamEmOutros
      quantas={esperam.esperamEmOutros}
      temAqui={esperam.conversas.length > 0}
      aoAbrir={() => aoVerTodosOsVendedores({ ...SEM_FILTRO, precisa: true })}
    />
  ) : null
  if (semNada && vendedor)
    return (
      <>
        {emOutros}
        <EstadoVazio
          ilustracao
          titulo="Nenhuma conversa deste vendedor"
          descricao={`Quando uma empresa responder a ${vendedor.nome}, a conversa aparece aqui.`}
          acao={
            <Button variant="secondary" onClick={() => aoVerTodosOsVendedores(SEM_FILTRO)}>
              Ver todos os vendedores
            </Button>
          }
        />
      </>
    )
  if (semNada)
    return (
      <>
        <EstadoVazio
          ilustracao
          titulo="Nenhuma conversa ainda"
          descricao="Quando o PJ Closer abordar as empresas das suas campanhas, as conversas aparecem aqui, com tudo o que ele falou."
          acao={
            <Link href="/buscar" className={buttonVariants()}>
              Buscar empresas
            </Link>
          }
        />
        {outras}
      </>
    )

  // As que esperam você têm a lista delas; aqui ficam as abertas que não esperam.
  const abertas = todas.conversas.filter((c) => !c.encerrada && !c.precisaDoUsuario)
  const comVoce = abertas.filter((c) => c.falando === 'usuario')
  const comOPjCloser = abertas.filter((c) => c.falando === 'bot')
  const recolhida = !todasDoPjCloser && comOPjCloser.length > PREVIA_DO_PJ_CLOSER
  const cartao = (conversa: ItemDeConversa, esperaVoce = false) => (
    <CartaoDaConversa
      key={conversa.id}
      conversa={conversa}
      selecionada={conversa.id === selecionada}
      agora={agora}
      esperaVoce={esperaVoce}
      comVendedor={vendedor === null}
      aoAbrir={aoAbrir}
    />
  )

  return (
    <>
      <DadoDesatualizado
        falhou={esperam.erro || todas.erro}
        temDado
        ultimaEm={todas.ultimaEm ?? esperam.ultimaEm}
      />

      {esperam.conversas.length > 0 ? (
        <SecaoDaLista
          titulo="Esperam você"
          contagem={
            <Badge variant="contador-ouro">
              {esperam.esperamVoce ?? esperam.conversas.length}
              <span className="sr-only"> conversas</span>
            </Badge>
          }
        >
          <ul className="grid gap-2">{esperam.conversas.map((c) => cartao(c, true))}</ul>
          {esperam.temMais ? (
            <Button
              variant="secondary"
              carregando={esperam.carregandoMais && 'Carregando…'}
              onClick={esperam.carregarMais}
            >
              Ver mais conversas que esperam você
            </Button>
          ) : null}
        </SecaoDaLista>
      ) : null}
      {emOutros}

      {comVoce.length > 0 ? (
        <SecaoDaLista titulo="Com você">
          <ul className="grid gap-2">{comVoce.map((c) => cartao(c))}</ul>
        </SecaoDaLista>
      ) : null}

      {comOPjCloser.length > 0 || todas.temMais ? (
        <SecaoDaLista
          titulo="Com o PJ Closer"
          contagem={
            // O total só é certo quando a lista inteira já chegou.
            !todas.temMais ? (
              <span className="text-muted-foreground">{comOPjCloser.length}</span>
            ) : null
          }
          acao={
            recolhida ? (
              <Button variant="link" onClick={() => setTodasDoPjCloser(true)}>
                Ver todas
              </Button>
            ) : null
          }
        >
          {comOPjCloser.length > 0 ? (
            <ul className="grid gap-2">
              {(recolhida ? comOPjCloser.slice(0, PREVIA_DO_PJ_CLOSER) : comOPjCloser).map((c) =>
                cartao(c),
              )}
            </ul>
          ) : null}
          {!recolhida && todas.temMais ? (
            <Button
              variant="secondary"
              carregando={todas.carregandoMais && 'Carregando…'}
              onClick={todas.carregarMais}
            >
              Ver conversas mais antigas
            </Button>
          ) : null}
        </SecaoDaLista>
      ) : null}

      <div className="grid gap-2">
        <LinhaDeOutraLista
          titulo="Encerradas"
          descricao="Vendas fechadas e perdidas"
          aoAbrir={() => aoFiltrar({ ...SEM_FILTRO, estagio: 'fechado' })}
        />
        {outras}
      </div>

      {/* O funil precisa da assinatura ativa: nos dias de leitura o caminho não aparece. */}
      {somenteLeitura ? null : (
        <Link
          href="/funil"
          className={buttonVariants({ variant: 'link', className: 'self-center' })}
        >
          Ver o funil
        </Link>
      )}
    </>
  )
}

const ENCERRADAS: readonly EstagioDoFunil[] = ['fechado', 'perdido']

function tituloDoFiltro(filtro: FiltroDaLista): string {
  if (filtro.aba === 'outras') return 'Outras conversas'
  if (filtro.estagio && ENCERRADAS.includes(filtro.estagio)) return 'Encerradas'
  if (filtro.estagio) return NOME_DO_ESTAGIO[filtro.estagio]
  return 'Esperam você'
}

function VazioDoFiltro({ filtro, aoLimpar }: { filtro: FiltroDaLista; aoLimpar: () => void }) {
  const verTodas = (
    <Button variant="secondary" onClick={aoLimpar}>
      Ver todas as conversas
    </Button>
  )
  if (filtro.aba === 'outras')
    return (
      <EstadoVazio
        icone={UsersRoundIcon}
        titulo="Ninguém de fora escreveu ainda"
        descricao="Quem mandar mensagem para o seu número sem ter sido abordado pelo PJ Closer aparece aqui. O PJ Closer não responde essas pessoas: quem responde é você. Se virar oportunidade, abra a conversa e toque em Colocar no fluxo."
      />
    )
  if (filtro.estagio === 'fechado')
    return (
      <EstadoVazio
        titulo="Nenhuma venda fechada ainda"
        descricao="As vendas que você fechar aparecem aqui."
      />
    )
  if (filtro.estagio === 'perdido')
    return (
      <EstadoVazio
        titulo="Nenhuma conversa perdida"
        descricao="As empresas que você marcar como perdidas aparecem aqui."
      />
    )
  if (filtro.estagio)
    return (
      <EstadoVazio
        titulo="Nenhuma conversa aqui agora"
        descricao="Volte para ver todas as conversas."
        acao={verTodas}
      />
    )
  return (
    <EstadoVazio
      titulo="Nenhuma conversa esperando você"
      descricao="Quando uma empresa mostrar interesse ou perguntar algo que o PJ Closer não sabe, ele passa a conversa para você e ela aparece aqui."
      acao={verTodas}
    />
  )
}

/** Uma lista só, de um filtro: as encerradas, as outras conversas, um estágio, as que esperam você. */
function ListaFiltrada({
  filtro,
  lista,
  selecionada,
  agora,
  aoAbrir,
  aoFiltrar,
  vendedor,
}: PropsComuns & { filtro: FiltroDaLista; lista: ListaCarregada }) {
  const encerradas = !!filtro.estagio && ENCERRADAS.includes(filtro.estagio)
  return (
    <>
      {encerradas ? (
        <Tabs
          value={filtro.estagio}
          onValueChange={(estagio) =>
            aoFiltrar({ ...SEM_FILTRO, estagio: estagio as EstagioDoFunil })
          }
        >
          <TabsList aria-label="Quais encerradas mostrar">
            <TabsTrigger value="fechado">Fechadas</TabsTrigger>
            <TabsTrigger value="perdido">Perdidas</TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}

      {lista.carregando ? (
        <EsqueletoDasSecoes />
      ) : lista.erro && lista.conversas.length === 0 ? (
        <EstadoDeErro aoTentarDeNovo={lista.atualizar} />
      ) : lista.conversas.length === 0 ? (
        <VazioDoFiltro filtro={filtro} aoLimpar={() => aoFiltrar(SEM_FILTRO)} />
      ) : (
        <>
          <DadoDesatualizado falhou={lista.erro} temDado ultimaEm={lista.ultimaEm} />
          <ul aria-label={tituloDoFiltro(filtro)} className="grid gap-2">
            {lista.conversas.map((conversa) => (
              <CartaoDaConversa
                key={conversa.id}
                conversa={conversa}
                selecionada={conversa.id === selecionada}
                agora={agora}
                esperaVoce={conversa.precisaDoUsuario}
                comVendedor={vendedor === null}
                aoAbrir={aoAbrir}
              />
            ))}
          </ul>
          {lista.temMais ? (
            <Button
              variant="secondary"
              carregando={lista.carregandoMais && 'Carregando…'}
              onClick={lista.carregarMais}
            >
              Ver conversas mais antigas
            </Button>
          ) : null}
        </>
      )}
    </>
  )
}

/**
 * A coluna da lista: o título e, sem filtro, as seções por quem age; com filtro (encerradas,
 * outras conversas, um estágio vindo do funil, "esperam você" vindo do Início), uma lista só, com
 * a volta para todas.
 */
export function ListaDeConversas({
  refDaRolagem,
  filtro,
  lista,
  esperam,
  somenteLeitura,
  ...comuns
}: PropsComuns & {
  refDaRolagem: RefObject<HTMLDivElement | null>
  filtro: FiltroDaLista
  /** A lista do filtro do endereço (sem filtro: todas as conversas do fluxo). */
  lista: ListaCarregada
  /** As que esperam você; só é usada na lista agrupada. */
  esperam: ListaCarregada
  somenteLeitura: boolean
}) {
  const agrupada = ehListaAgrupada(filtro)
  // "Outras conversas" não entra: a planilha é das empresas abordadas (tema 7, item 9).
  const exportar =
    filtro.aba === 'outras' ? null : (
      <ExportarPlanilha
        className="-mr-3"
        filtro={{
          estagio: filtro.estagio,
          precisa: filtro.precisa,
          vendedor: comuns.vendedor?.id ?? null,
        }}
      />
    )
  return (
    <div
      ref={refDaRolagem}
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4.5 py-5"
    >
      {agrupada ? (
        <div className="flex items-center gap-2">
          <h1 className="min-w-0 flex-1 truncate">Conversas</h1>
          {exportar}
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="-ml-3 shrink-0"
            aria-label="Voltar para todas as conversas"
            onClick={() => comuns.aoFiltrar(SEM_FILTRO)}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <h1 className="min-w-0 flex-1 truncate">{tituloDoFiltro(filtro)}</h1>
          {exportar}
        </div>
      )}
      {agrupada ? (
        <ListaAgrupada
          esperam={esperam}
          todas={lista}
          somenteLeitura={somenteLeitura}
          {...comuns}
        />
      ) : (
        <ListaFiltrada filtro={filtro} lista={lista} {...comuns} />
      )}
    </div>
  )
}
