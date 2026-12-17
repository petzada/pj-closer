// Tela Contas do painel do fundador (`design/telas/admin-novo.html`, quadros 11 a 13): busca por
// nome ou e-mail (procura em todas), os filtros Pagantes, Aguardando pagamento, Saíram e Todas
// presos ao título, e a tabela de 5 colunas. No celular, só a busca e os resultados em linhas.
import Link from 'next/link'
import { SearchIcon, XIcon } from 'lucide-react'

import { buttonVariants } from '@/components/ui/button'
import type { ContaNaLista, Paginado } from '@shared/db/repos/admin/admin'
import { cn } from '@/lib/utils'
import { ASSINATURA, numero, plano } from './formatos'
import { Cabeca, Pilulas, Selo, Sinal, Vazio, type CorDoSinal } from './pecas'

export const FILTROS_DA_TELA = ['pagantes', 'aguardando_pagamento', 'sairam', 'todas'] as const
export type FiltroDaTela = (typeof FILTROS_DA_TELA)[number]

const ROTULO_DO_FILTRO: Record<FiltroDaTela, string> = {
  pagantes: 'Pagantes',
  aguardando_pagamento: 'Aguardando pagamento',
  sairam: 'Saíram',
  todas: 'Todas',
}

const FUSO = 'America/Sao_Paulo'
const diaDoAno = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, dateStyle: 'short' })
const hora = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO,
  hour: '2-digit',
  minute: '2-digit',
})
const diaEMes = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO,
  day: '2-digit',
  month: '2-digit',
})

/** "hoje, 13:48" no mesmo dia; antes, "06/12". */
export function quandoCurto(instante: number | null, agora: number): string {
  if (instante === null) return '—'
  return diaDoAno.format(instante) === diaDoAno.format(agora)
    ? `hoje, ${hora.format(instante)}`
    : diaEMes.format(instante)
}

/** O estado do número em sinal: conectado, pausado, sem número, bloqueado ou desconectado. */
export function sinalDoNumero(conta: Pick<ContaNaLista, 'estadoDoNumero' | 'pausa'>): {
  cor: CorDoSinal
  rotulo: string
} {
  const estado = conta.estadoDoNumero
  if (estado === 'banida') return { cor: 'vermelho', rotulo: 'Bloqueado' }
  if (estado === 'desconectada') return { cor: 'cinza', rotulo: 'Desconectado' }
  if (estado === null || estado === 'removida') return { cor: 'cinza', rotulo: 'Sem número' }
  if (estado !== 'conectada') return { cor: 'cinza', rotulo: 'Aguardando conexão' }
  if (conta.pausa) return { cor: 'ambar', rotulo: 'Pausado' }
  return { cor: 'verde', rotulo: 'Conectado' }
}

/**
 * "Meta · viral-04"; a fonte `direto` (chegou sem UTM, sem `fbclid` e sem site antes), "Direto".
 * Conta sem origem gravada (as de antes de 14/12/2026, quando quem chegava sem UTM ficava sem
 * origem), "Sem origem".
 */
export function origemCurta(conta: Pick<ContaNaLista, 'origem'>): string {
  const o = conta.origem
  if (!o) return 'Sem origem'
  if (o.fonte === 'direto' && !o.campanha && !o.conteudo) return 'Direto'
  const partes = [o.fonte, o.campanha ?? o.conteudo].filter(Boolean)
  return partes.length > 0 ? partes.join(' · ') : 'Direto'
}

/** Selos ao lado do nome: Fundador, Teste, Isenta e Cancelada. */
export function SelosDaConta({ conta }: { conta: ContaNaLista }) {
  return (
    <>
      {conta.papel === 'fundador' ? <Selo tom="escuro">Fundador</Selo> : null}
      {conta.teste ? <Selo>Teste</Selo> : null}
      {conta.papel !== 'fundador' && conta.assinatura === 'isenta' ? (
        <Selo tom="sucesso">Isenta</Selo>
      ) : null}
      {conta.canceladaEm !== null ? <Selo tom="perigo">Cancelada</Selo> : null}
    </>
  )
}

function hrefDaConta(id: string) {
  return `/admin/contas/${encodeURIComponent(id)}`
}

function CampoDeBusca({ busca }: { busca: string }) {
  return (
    <form action="/admin/contas" method="get" role="search" className="relative">
      <label htmlFor="busca-de-contas" className="sr-only">
        Buscar por nome ou e-mail
      </label>
      <SearchIcon
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-[22px] -translate-y-1/2"
      />
      <input
        id="busca-de-contas"
        name="busca"
        type="search"
        defaultValue={busca}
        enterKeyHint="search"
        autoComplete="off"
        placeholder="Buscar por nome ou e-mail"
        className="border-input placeholder:text-muted-foreground focus-visible:border-petroleo h-[52px] w-full rounded-2xl border-[1.5px] bg-white pr-12 pl-12 text-base outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {busca ? (
        <Link
          href="/admin/contas?filtro=todas"
          aria-label="Limpar busca"
          className="text-muted-foreground absolute top-1/2 right-2 grid size-11 -translate-y-1/2 place-items-center rounded-full"
        >
          <XIcon aria-hidden className="size-[22px]" />
        </Link>
      ) : null}
    </form>
  )
}

export function TelaDeContas({
  contas,
  filtro,
  busca,
  totais,
  agora,
}: {
  contas: Paginado<ContaNaLista>
  /** Com busca, o filtro é sempre "Todas": a conta não se esconde atrás de um filtro. */
  filtro: FiltroDaTela
  busca: string
  totais: Record<FiltroDaTela, number>
  agora: number
}) {
  const { itens, pagina, paginas, total, limite } = contas
  const primeiro = total === 0 ? 0 : (pagina - 1) * limite + 1
  const ultimo = Math.min(pagina * limite, total)
  const linkDaPagina = (n: number) =>
    `/admin/contas?${new URLSearchParams({ filtro, ...(busca ? { busca } : {}), pagina: String(n) })}`

  const semResultado = busca && itens.length === 0
  return (
    <>
      <Cabeca
        titulo="Contas"
        direita={
          <Pilulas
            rotulo="Filtro das contas"
            className="max-lg:hidden"
            itens={FILTROS_DA_TELA.map((f) => ({
              href: `/admin/contas?filtro=${f}`,
              rotulo: `${ROTULO_DO_FILTRO[f]} · ${numero(totais[f])}`,
              ativo: f === filtro,
            }))}
          />
        }
      />
      <CampoDeBusca busca={busca} />

      {semResultado ? (
        <Vazio
          icone={SearchIcon}
          titulo={`Nenhuma conta com “${busca}”`}
          acao={
            <Link
              href="/admin/contas?filtro=todas"
              className={buttonVariants({ variant: 'secondary' })}
            >
              Limpar busca
            </Link>
          }
        >
          Confira o nome ou tente o e-mail. A busca olha todas as contas, também as que saíram.
        </Vazio>
      ) : (
        <>
          {/* Computador: a tabela de 5 colunas; a linha inteira abre a conta. */}
          <div role="table" aria-label="Contas" className="flex flex-col max-lg:hidden">
            <div
              role="row"
              className="text-muted-foreground grid grid-cols-[minmax(0,2.3fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)] gap-4 border-b pb-2.5 text-sm font-semibold"
            >
              <span role="columnheader">Conta</span>
              <span role="columnheader">Assinatura</span>
              <span role="columnheader">Número</span>
              <span role="columnheader">Última atividade</span>
              <span role="columnheader">Origem</span>
            </div>
            {itens.length === 0 ? (
              <p className="text-muted-foreground py-6">Nenhuma conta neste filtro.</p>
            ) : (
              itens.map((conta) => {
                const sinal = sinalDoNumero(conta)
                return (
                  <div
                    key={conta.contaId}
                    role="row"
                    className="hover:bg-pedra/50 relative grid grid-cols-[minmax(0,2.3fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)] items-center gap-4 border-b py-[13px]"
                  >
                    <div role="cell" className="min-w-0">
                      <p className="flex min-w-0 items-center gap-2 font-bold">
                        <Link
                          href={hrefDaConta(conta.contaId)}
                          className="truncate outline-none after:absolute after:inset-0 focus-visible:underline"
                        >
                          {conta.nome}
                        </Link>
                        <SelosDaConta conta={conta} />
                      </p>
                      <p className="text-muted-foreground truncate">{conta.email}</p>
                    </div>
                    <div role="cell" className="min-w-0">
                      <p className="truncate">{conta.plano ? plano(conta.plano) : '—'}</p>
                      <p className="text-muted-foreground truncate">
                        {ASSINATURA[conta.assinatura].rotulo}
                      </p>
                    </div>
                    <span role="cell" className="min-w-0">
                      <Sinal cor={sinal.cor}>{sinal.rotulo}</Sinal>
                    </span>
                    <span role="cell" className="truncate">
                      {quandoCurto(conta.ultimaAtividadeEm, agora)}
                    </span>
                    <span role="cell" className="truncate">
                      {origemCurta(conta)}
                    </span>
                  </div>
                )
              })
            )}
          </div>

          {/* Celular: só a busca, com os resultados em linhas. */}
          <ul aria-label="Contas encontradas" className={cn('lg:hidden', !busca && 'hidden')}>
            {itens.map((conta) => {
              const sinal = sinalDoNumero(conta)
              return (
                <li key={conta.contaId} className="relative border-b py-[13px]">
                  <p className="flex min-w-0 items-center gap-2 font-bold">
                    <Link
                      href={hrefDaConta(conta.contaId)}
                      className="truncate outline-none after:absolute after:inset-0"
                    >
                      {conta.nome}
                    </Link>
                    <SelosDaConta conta={conta} />
                  </p>
                  <p className="text-muted-foreground truncate">{conta.email}</p>
                  <p className="mt-1">
                    <Sinal cor={sinal.cor}>{sinal.rotulo}</Sinal>
                  </p>
                </li>
              )
            })}
          </ul>

          {itens.length > 0 ? (
            <nav aria-label="Páginas" className="mt-auto flex items-center gap-2 max-lg:hidden">
              <span className="text-muted-foreground mr-auto">
                {numero(primeiro)} a {numero(ultimo)} de {numero(total)}
              </span>
              {pagina > 1 ? (
                <Link
                  href={linkDaPagina(pagina - 1)}
                  className={buttonVariants({ variant: 'secondary', className: 'h-11' })}
                >
                  Anterior
                </Link>
              ) : (
                <span
                  aria-disabled="true"
                  className={buttonVariants({ variant: 'secondary', className: 'h-11 opacity-45' })}
                >
                  Anterior
                </span>
              )}
              {pagina < paginas ? (
                <Link
                  href={linkDaPagina(pagina + 1)}
                  className={buttonVariants({ variant: 'secondary', className: 'h-11' })}
                >
                  Próxima
                </Link>
              ) : (
                <span
                  aria-disabled="true"
                  className={buttonVariants({ variant: 'secondary', className: 'h-11 opacity-45' })}
                >
                  Próxima
                </span>
              )}
            </nav>
          ) : null}
        </>
      )}
    </>
  )
}
