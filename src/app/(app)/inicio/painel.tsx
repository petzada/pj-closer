'use client'

// Conteúdo da tela inicial (DESIGN.md, enquete 5 e "Padrão de estados"). Recebe os dados já
// montados pelo servidor e os atualiza de tempos em tempos pela rota /api/inicio (uma chamada só
// traz tudo). De cima para baixo: o problema do número (recado), o bloco de ouro (quem espera você
// ou o próximo passo; no máximo um), o que o PJ Closer fez (bloco escuro) e a linha do número.
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import useSWR from 'swr'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, BlocoEscuro, NumeroDeDestaque } from '@/components/base/blocos'
import { DadoDesatualizado, useUltimaAtualizacao } from '@/components/base/dado-desatualizado'
import { EstadoDeErro } from '@/components/base/estados'
import { Ilustracao } from '@/components/base/ilustracao'
import { BarraDeProgresso, NumerosDoBloco } from '@/components/base/pecas'
import { emAberto, sairParaODestinoDaRecusa } from '@/components/base/recusa'
import { buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import type {
  DadosDoInicio,
  ItemQuePrecisaDeVoce,
  NumeroHoje,
  NumerosDoPeriodo,
} from '@/app/api/inicio/dados'
import { EsqueletoDoInicio } from './esqueleto'
import {
  NOME_DO_PERIODO,
  PERIODOS,
  type Acao,
  type Periodo,
  type ProximoPasso,
  type TipoDeProximoPasso,
} from './regras'

/** De quanto em quanto tempo a tela busca os dados de novo. */
const ATUALIZAR_A_CADA_MS = 30_000

async function buscar(url: string): Promise<DadosDoInicio> {
  const resposta = await fetch(url, { headers: { accept: 'application/json' } })
  if (!resposta.ok) {
    // Falta assinatura, onboarding ou aceite: a tela leva a pessoa ao destino da recusa.
    const corpo: unknown = await resposta.json().catch(() => null)
    if (sairParaODestinoDaRecusa(resposta.status, corpo)) return emAberto<DadosDoInicio>()
    throw new Error(`Falha ao carregar o início (${resposta.status}).`)
  }
  return (await resposta.json()) as DadosDoInicio
}

/**
 * Passos que são "o que fazer a seguir" e não um problema: só estes podem ocupar o bloco de ouro.
 * Os outros (reconectar, rever a abordagem, assinatura, retomar os envios...) já têm a saída no
 * recado do número, e repetir o botão seria ter duas ações para a mesma coisa.
 */
const PASSOS_SEM_RECADO: readonly TipoDeProximoPasso[] = [
  'conectar',
  'buscar',
  'retomar_campanha',
  'fila_acabando',
]

export function PainelDoInicio({
  inicial,
  semHistorico = false,
  depoisDoQueEspera = null,
  noFim = null,
}: {
  /** No fim da tela: a oferta de mais um vendedor, quando aparece. */
  noFim?: ReactNode
  inicial: DadosDoInicio
  /** Conta nova: sem número e sem nenhuma empresa abordada até hoje. */
  semHistorico?: boolean
  /** Logo abaixo de quem espera você: o pedido de indicação, quando aparece. */
  depoisDoQueEspera?: ReactNode
}) {
  const [periodo, setPeriodo] = useState<Periodo>(inicial.periodo)
  // Os dados vieram montados pelo servidor: isso conta como a primeira atualização.
  const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao(true)
  // Com mais de um vendedor, os números são os do vendedor da tela: o pedido diz qual (o servidor
  // confere contra a conta).
  const doVendedor = inicial.vendedor ? `&vendedor=${encodeURIComponent(inicial.vendedor.id)}` : ''
  const { data, error, mutate } = useSWR(`/api/inicio?periodo=${periodo}${doVendedor}`, buscar, {
    fallbackData: periodo === inicial.periodo ? inicial : undefined,
    refreshInterval: ATUALIZAR_A_CADA_MS,
    keepPreviousData: true,
    onSuccess: marcarAtualizacao,
  })

  if (!data) {
    return error ? <EstadoDeErro aoTentarDeNovo={() => void mutate()} /> : <EsqueletoDoInicio />
  }

  // Ao trocar de período, os números antigos ficam na tela (esmaecidos) até os novos chegarem.
  const trocandoDePeriodo = data.periodo !== periodo
  const { numero, proximoPasso, precisaDeVoce: esperam } = data
  const alguemEspera = esperam.total > 0
  // Com mais de um vendedor: de quem são os números, e o vendedor que ainda não tem número.
  const vendedor = data.vendedor ?? null
  const vendedorSemNumero = vendedor !== null && numero.situacao === 'sem_numero'
  // "Conectar" já está no recado do vendedor sem número: não repete em ouro.
  const passo =
    PASSOS_SEM_RECADO.includes(proximoPasso.tipo) &&
    !(vendedorSemNumero && proximoPasso.tipo === 'conectar')
      ? proximoPasso
      : null
  // O ouro é para o que pede o olho: conectar o número, ou buscar empresas quando ainda não há
  // nada rodando. Campanha que a pessoa pausou, ou busca com campanhas em curso, vai em cartão.
  const passoPedeOOlho =
    passo !== null &&
    (passo.tipo === 'conectar' ||
      passo.tipo === 'fila_acabando' ||
      (passo.tipo === 'buscar' && semNumeros(data.numeros)))
  // Conta nova de verdade: ainda sem número e sem nada feito. Some assim que algo acontecer.
  const contaNova =
    semHistorico && numero.situacao === 'sem_numero' && semNumeros(data.numeros) && !alguemEspera
  // O vendedor da tela ainda não abordou ninguém (os outros podem ter conversas esperando).
  const vendedorNovo = vendedor !== null && semHistorico && semNumeros(data.numeros)
  // Com o recado do número fora do ar (assistente preocupada), o "Ninguém esperando" volta ao visto: a
  // assistente não aparece duas vezes na tela (`design/telas/ilustracao-no-app.html`, quadro 03).
  const numeroForaDoAr = numero.situacao === 'desconectado' || numero.situacao === 'banido'

  return (
    <div className="flex flex-col gap-4">
      {/* Ao trocar de período com falha, quem avisa é o próprio bloco dos números. */}
      <DadoDesatualizado falhou={!!error && !trocandoDePeriodo} temDado ultimaEm={ultimaEm} />

      <NumeroForaDoAr situacao={numero.situacao} />
      {vendedor && vendedorSemNumero ? <VendedorSemNumero vendedor={vendedor} /> : null}

      {/* O ouro é um só: quem espera você vem antes do próximo passo. Sem nada para olhar, sem ouro. */}
      {alguemEspera ? (
        <EsperamVoce
          itens={esperam.itens}
          total={esperam.total}
          haMais={esperam.haMais}
          porVendedor={esperam.porVendedor}
        />
      ) : passo && passoPedeOOlho ? (
        <PassoEmOuro passo={passo} comIlustracao={contaNova} />
      ) : (
        <NinguemEsperando
          pjCloserEmAcao={numero.situacao === 'conectado'}
          comIlustracao={!numeroForaDoAr}
        />
      )}

      {depoisDoQueEspera}

      {/* O ouro soma todos os vendedores; daqui para baixo, só o da pílula. */}
      {vendedor ? (
        <p className="text-muted-foreground -mb-1 wrap-anywhere">
          Números do vendedor <strong className="text-foreground font-bold">{vendedor.nome}</strong>
        </p>
      ) : null}

      <OQueOPjCloserFez
        numeros={data.numeros}
        periodo={periodo}
        aoMudarPeriodo={setPeriodo}
        esmaecido={trocandoDePeriodo}
        falhou={!!error && trocandoDePeriodo}
        aoTentarDeNovo={() => void mutate()}
        contaNova={contaNova}
        vendedorNovo={vendedorNovo ? { semNumero: vendedorSemNumero } : null}
      />

      <NumeroHojeEmLinha numero={numero} />

      {passo && (alguemEspera || !passoPedeOOlho) ? <PassoEmCartao passo={passo} /> : null}

      {noFim}
    </div>
  )
}

function semNumeros(numeros: NumerosDoPeriodo): boolean {
  return (
    numeros.abordados === 0 &&
    numeros.responderam === 0 &&
    numeros.interessados === 0 &&
    numeros.fechados === 0
  )
}

/** Link com cara de botão. `#suporte` abre o chat de suporte (a casca escuta o endereço). */
function BotaoDeAcao({
  acao,
  variant = 'default',
  className,
}: {
  acao: Acao
  variant?: 'default' | 'secondary' | 'branco'
  className?: string
}) {
  return (
    <Link href={acao.href} className={buttonVariants({ variant, className })}>
      {acao.rotulo}
    </Link>
  )
}

// ---------------------------------------------------------------------------------------------
// Problema do número: recado no topo, com a saída
// ---------------------------------------------------------------------------------------------

const NUMERO_FORA_DO_AR = {
  desconectado: {
    titulo: 'Seu número caiu',
    texto:
      'O PJ Closer não envia nem responde até você conectar de novo. Suas conversas estão guardadas.',
    acao: { href: '/numero', rotulo: 'Conectar de novo' },
  },
  banido: {
    titulo: 'O WhatsApp bloqueou este número',
    texto: 'Conecte outro para continuar. Suas empresas e conversas ficam guardadas.',
    acao: { href: '/numero', rotulo: 'Conectar outro número' },
  },
} as const

function NumeroForaDoAr({ situacao }: { situacao: NumeroHoje['situacao'] }) {
  if (situacao !== 'desconectado' && situacao !== 'banido') return null
  const { titulo, texto, acao } = NUMERO_FORA_DO_AR[situacao]
  return (
    <AvisoFixo
      tom="perigo"
      ilustracao="preocupada"
      titulo={titulo}
      acao={<BotaoDeAcao acao={acao} variant="branco" className="w-full sm:w-auto" />}
    >
      {texto}
    </AvisoFixo>
  )
}

/** Vendedor adicional recém-criado, ainda sem número: o problema vem primeiro, com a saída. */
function VendedorSemNumero({ vendedor }: { vendedor: { id: string; nome: string } }) {
  return (
    <AvisoFixo
      tom="atencao"
      titulo="Este vendedor ainda não tem número"
      acao={
        <BotaoDeAcao
          acao={{
            href: `/numero?vendedor=${encodeURIComponent(vendedor.id)}`,
            rotulo: 'Conectar o número dele',
          }}
          variant="branco"
          className="w-full sm:w-auto"
        />
      }
    >
      Conecte um WhatsApp só de {vendedor.nome}. Não pode ser o número de outro vendedor seu.
    </AvisoFixo>
  )
}

// ---------------------------------------------------------------------------------------------
// O bloco de ouro: quem espera você, ou o próximo passo
// ---------------------------------------------------------------------------------------------

function EsperamVoce({
  itens,
  total,
  haMais,
  porVendedor,
}: {
  itens: ItemQuePrecisaDeVoce[]
  total: number
  haMais: boolean
  /** Com mais de um vendedor: de quem são as conversas que esperam. */
  porVendedor?: { nome: string; total: number }[]
}) {
  // A lista vem da mais antiga para a mais nova.
  const maisAntiga = itens[0]
  const umaSo = total === 1 && !haMais
  return (
    <BlocoDeOuro data-bloco="esperam-voce" className="flex flex-col gap-4">
      <div>
        <NumeroDeDestaque grande aria-hidden="true">
          {total}
          {haMais ? '+' : ''}
        </NumeroDeDestaque>
        <h2 className="mt-2.5 text-xl font-extrabold">
          <span className="sr-only">
            {total}
            {haMais ? ' ou mais ' : ' '}
          </span>
          {umaSo ? 'empresa espera você' : 'empresas esperam você'}
        </h2>
        {porVendedor && porVendedor.length > 0 ? (
          <p className="mt-1 wrap-anywhere">
            {porVendedor.map(({ nome, total: quantas }) => `${quantas} de ${nome}`).join(' · ')}
          </p>
        ) : maisAntiga ? (
          <p className="mt-1 wrap-anywhere">
            {umaSo
              ? `${maisAntiga.empresa} espera há ${maisAntiga.espera}.`
              : `A mais antiga espera há ${maisAntiga.espera}.`}
          </p>
        ) : null}
      </div>
      {/* Uma só: abre direto a conversa dela. Mais de uma: a lista "Esperam você", em Conversas. */}
      <Link
        href={umaSo && maisAntiga ? maisAntiga.href : '/conversas?precisa=1'}
        className={buttonVariants({ className: 'w-full sm:w-fit' })}
      >
        Responder agora
      </Link>
    </BlocoDeOuro>
  )
}

/** `comIlustracao`: só na conta nova, a assistente curiosa à direita do texto (quadro 02 da folha da assistente). */
function PassoEmOuro({
  passo,
  comIlustracao = false,
}: {
  passo: ProximoPasso
  comIlustracao?: boolean
}) {
  return (
    <BlocoDeOuro data-passo={passo.tipo} className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{passo.chapeu ?? 'Próximo passo'}</p>
          <h2 className="mt-1 text-xl leading-tight font-extrabold">{passo.titulo}</h2>
          <p className="mt-1.5">{passo.descricao}</p>
        </div>
        {passo.pose ? (
          <Ilustracao pose={passo.pose} tamanho={96} sombra className="-mr-1" />
        ) : comIlustracao ? (
          <Ilustracao pose="curiosa" tamanho={108} sombra className="-mr-1" />
        ) : null}
      </div>
      {passo.acao ? <BotaoDeAcao acao={passo.acao} className="w-full sm:w-fit" /> : null}
    </BlocoDeOuro>
  )
}

/** O próximo passo quando o ouro já está com quem espera você: um cartão comum, botão secundário. */
function PassoEmCartao({ passo }: { passo: ProximoPasso }) {
  return (
    <section data-passo={passo.tipo} className={cardVariants({ className: 'flex flex-col gap-3' })}>
      <div>
        <p className="text-muted-foreground text-sm">{passo.chapeu ?? 'Próximo passo'}</p>
        <h2 className="mt-0.5">{passo.titulo}</h2>
        <p className="text-muted-foreground mt-1">{passo.descricao}</p>
      </div>
      {passo.acao ? (
        <BotaoDeAcao acao={passo.acao} variant="secondary" className="w-full sm:w-fit" />
      ) : null}
    </section>
  )
}

/**
 * `comIlustracao`: a assistente esperando (96 px, flutuando) no lugar do visto verde (quadro 01 da folha da
 * assistente). Com um problema na tela, volta o visto.
 */
function NinguemEsperando({
  pjCloserEmAcao,
  comIlustracao,
}: {
  pjCloserEmAcao: boolean
  comIlustracao: boolean
}) {
  return (
    <section
      data-slot="tudo-em-dia"
      className={cardVariants({
        className: cn('flex gap-3.5', comIlustracao ? 'items-center' : 'items-start'),
      })}
    >
      {comIlustracao ? (
        <Ilustracao pose="esperando" tamanho={96} movimento="flutua" sombra />
      ) : (
        <span className="bg-sucesso-claro text-sucesso flex size-11 shrink-0 items-center justify-center rounded-full">
          <CheckIcon aria-hidden="true" className="size-6" />
        </span>
      )}
      <div className="min-w-0">
        <h2 className="leading-snug">Ninguém esperando você</h2>
        <p className="text-muted-foreground mt-0.5">
          {pjCloserEmAcao
            ? 'O PJ Closer está cuidando das conversas. Quando alguém quiser falar com você, aparece aqui e chega um aviso no seu WhatsApp.'
            : 'Quando o PJ Closer estiver conversando e alguém quiser falar com você, aparece aqui e chega um aviso no seu WhatsApp.'}
        </p>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------
// O que o PJ Closer fez: os quatro números do período, num bloco escuro só
// ---------------------------------------------------------------------------------------------

function SeletorDePeriodo({
  periodo,
  aoMudar,
}: {
  periodo: Periodo
  aoMudar: (periodo: Periodo) => void
}) {
  return (
    // O <select> do aparelho, com cara de pílula: 44 px de toque e a lista nativa do celular.
    <span className="relative inline-flex shrink-0">
      <select
        aria-label="Período"
        value={periodo}
        onChange={(evento) => aoMudar(evento.target.value as Periodo)}
        className="[&>option]:text-foreground h-11 cursor-pointer appearance-none rounded-full bg-white/14 pr-9 pl-4 text-base font-semibold text-white outline-none hover:bg-white/22 focus-visible:ring-2 focus-visible:ring-white [&>option]:bg-white"
      >
        {PERIODOS.map((opcao) => (
          <option key={opcao} value={opcao}>
            {NOME_DO_PERIODO[opcao]}
          </option>
        ))}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2"
      />
    </span>
  )
}

function OQueOPjCloserFez({
  numeros,
  periodo,
  aoMudarPeriodo,
  esmaecido,
  falhou,
  aoTentarDeNovo,
  contaNova,
  vendedorNovo = null,
}: {
  /** O vendedor da tela ainda não abordou ninguém (conta com mais de um vendedor). */
  vendedorNovo?: { semNumero: boolean } | null
  numeros: NumerosDoPeriodo
  periodo: Periodo
  aoMudarPeriodo: (periodo: Periodo) => void
  /** Trocando de período: os números na tela ainda são os do período anterior. */
  esmaecido: boolean
  /** A troca de período falhou. */
  falhou: boolean
  aoTentarDeNovo: () => void
  contaNova: boolean
}) {
  const emNumero = (valor: number) => valor.toLocaleString('pt-BR')
  return (
    <BlocoEscuro data-bloco="o-que-o-pj-closer-fez" className="gap-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-base font-semibold">O que o PJ Closer fez</h2>
        {contaNova || vendedorNovo ? null : (
          <SeletorDePeriodo periodo={periodo} aoMudar={aoMudarPeriodo} />
        )}
      </div>

      {vendedorNovo ? (
        vendedorNovo.semNumero ? (
          <p className="text-petroleo-apoio">
            Nada ainda. Os números aparecem depois que ele tiver número e a primeira campanha.
          </p>
        ) : (
          <>
            <p className="text-petroleo-apoio">
              Nada ainda. Depois da primeira campanha deste vendedor, aparecem aqui as empresas
              abordadas, as respostas e as vendas.
            </p>
            <BotaoDeAcao
              acao={{ href: '/buscar', rotulo: 'Buscar empresas' }}
              variant="branco"
              className="w-full sm:w-fit"
            />
          </>
        )
      ) : contaNova ? (
        <p className="text-petroleo-apoio">
          Nada ainda. Depois da sua primeira campanha, aparecem aqui as empresas abordadas, as
          respostas e as vendas.
        </p>
      ) : (
        <>
          <div
            aria-busy={esmaecido && !falhou}
            className={cn(
              'flex flex-col gap-3 transition-opacity motion-reduce:transition-none',
              esmaecido && 'opacity-45',
            )}
          >
            {/* Com falha, os números na tela são do período anterior: saem, para não mentir. */}
            {falhou ? null : (
              <NumerosDoBloco
                className="grid grid-cols-2 gap-3 sm:grid-cols-4"
                itens={[
                  { valor: emNumero(numeros.abordados), rotulo: 'abordadas' },
                  { valor: emNumero(numeros.responderam), rotulo: 'responderam' },
                  { valor: emNumero(numeros.interessados), rotulo: 'interessadas' },
                  { valor: emNumero(numeros.fechados), rotulo: 'fechadas', ouro: true },
                ]}
              />
            )}
            {falhou ? null : <p className="text-petroleo-apoio">{numeros.taxaDeResposta}</p>}
          </div>
          {falhou ? (
            <p role="alert">
              Não deu para carregar este período.{' '}
              <button
                type="button"
                onClick={aoTentarDeNovo}
                className="-my-2.5 inline-flex min-h-11 cursor-pointer items-center rounded-md font-semibold underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Tentar de novo
              </button>
            </p>
          ) : null}
        </>
      )}
    </BlocoEscuro>
  )
}

// ---------------------------------------------------------------------------------------------
// O número hoje: uma linha com barra; envios pausados trocam a linha pelo recado
// ---------------------------------------------------------------------------------------------

function NumeroHojeEmLinha({ numero }: { numero: NumeroHoje }) {
  // Sem número funcionando não há o que medir: quem fala é o recado do topo ou o próximo passo.
  if (numero.situacao !== 'conectado') return null

  if (numero.pausa) {
    return (
      <AvisoFixo
        tom="atencao"
        titulo={numero.pausa.titulo}
        acao={
          <BotaoDeAcao acao={numero.pausa.acao} variant="branco" className="w-full sm:w-auto" />
        }
      >
        <p>{numero.pausa.explicacao}</p>
        <p className="mt-1.5">{numero.pausa.oQueFazer}</p>
      </AvisoFixo>
    )
  }

  const limiteUsado = numero.feitasHoje >= numero.limiteDeHoje
  // Trocou de número no meio do dia: a contagem do dia pode passar do teto da conexão nova (#158).
  const feitasNoLimite = Math.min(numero.feitasHoje, numero.limiteDeHoje)
  const quando = numero.proximoEnvio
    ? `${limiteUsado ? 'limite usado, ' : ''}próximo envio ${numero.proximoEnvio}`
    : limiteUsado
      ? 'limite de hoje usado'
      : 'nenhum envio previsto agora'

  return (
    <section data-slot="numero-hoje" className={cardVariants()}>
      <p>
        <strong className="font-semibold tabular-nums">
          {feitasNoLimite} de {numero.limiteDeHoje} envios hoje
        </strong>{' '}
        <span className="text-muted-foreground">· {quando}</span>
      </p>
      <BarraDeProgresso
        className="mt-2.5"
        valor={feitasNoLimite}
        maximo={numero.limiteDeHoje}
        rotulo="Envios de hoje"
      />
    </section>
  )
}
