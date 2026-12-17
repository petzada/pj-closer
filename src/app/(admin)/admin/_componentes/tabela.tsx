// Peças do painel administrativo: tabela densa (rola para o lado no celular), números em cartões
// e paginação por link. Tudo de servidor, sem estado.
import type { ReactNode } from 'react'
import Link from 'next/link'

import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface Coluna<T> {
  titulo: string
  celula: (linha: T) => ReactNode
  /** Números e datas: alinhados à direita. */
  aDireita?: boolean
  className?: string
  /**
   * Como a coluna aparece no cartão do celular (só com `cartoes`):
   * - `principal`: no topo do cartão, em texto maior e sem rótulo;
   * - `linha` (padrão): rótulo à esquerda e valor à direita;
   * - `bloco`: rótulo em cima e o valor embaixo, para texto longo;
   * - `acao`: botão em largura total, sem rótulo;
   * - `oculta`: fica fora do cartão (o dado está na tela de detalhe).
   */
  noCartao?: 'principal' | 'linha' | 'bloco' | 'acao' | 'oculta'
  /** Linha sem este dado: a coluna some do cartão (na tabela continua, com o traço). */
  vazia?: (linha: T) => boolean
}

// Rótulo de cada campo no cartão: sai do `data-rotulo` da célula, por CSS, só no celular.
const ROTULO_NO_CARTAO =
  'max-md:before:text-muted-foreground max-md:before:shrink-0 max-md:before:font-semibold max-md:before:content-[attr(data-rotulo)]'

const NO_CARTAO = {
  principal: 'max-md:order-first max-md:text-base max-md:font-semibold',
  linha: cn(
    'max-md:flex max-md:items-baseline max-md:justify-between max-md:gap-4',
    ROTULO_NO_CARTAO,
  ),
  bloco: cn('max-md:before:mb-0.5 max-md:before:block', ROTULO_NO_CARTAO),
  acao: 'max-md:mt-1 max-md:[&_button]:w-full',
  oculta: 'max-md:hidden',
} as const

/**
 * Tabela densa. `chave` identifica a linha. Com `cartoes`, abaixo de `md` cada linha vira um
 * cartão (o cabeçalho some e cada campo leva o próprio rótulo); de `md` para cima nada muda.
 */
export function Tabela<T>({
  rotulo,
  colunas,
  linhas,
  chave,
  primeiraFixa = false,
  cartoes = false,
}: {
  /** No celular, um cartão por linha no lugar da tabela que rola para o lado. */
  cartoes?: boolean
  /** Diz ao leitor de tela o que a tabela lista. */
  rotulo: string
  colunas: Coluna<T>[]
  linhas: T[]
  chave: (linha: T) => string
  /**
   * Tabelas numéricas curtas: a primeira coluna fica parada enquanto as outras rolam para o lado
   * no celular. Só para primeira coluna estreita (em coluna larga ela tomaria a tela).
   */
  primeiraFixa?: boolean
}) {
  const fixa = (indice: number) =>
    primeiraFixa &&
    indice === 0 &&
    'max-md:bg-card max-md:sticky max-md:left-0 max-md:z-10 max-md:shadow-[1px_0_0_var(--border)]'
  if (cartoes) {
    return (
      <div className="md:bg-card md:ring-foreground/10 md:overflow-x-auto md:rounded-xl md:ring-1">
        <table
          aria-label={rotulo}
          className="w-full border-collapse text-left text-sm max-md:block"
        >
          <thead className="max-md:hidden">
            <tr className="text-muted-foreground border-b">
              {colunas.map((coluna) => (
                <th
                  key={coluna.titulo}
                  scope="col"
                  className={cn(
                    'px-3 py-2.5 font-semibold whitespace-nowrap',
                    coluna.aDireita && 'text-right',
                  )}
                >
                  {coluna.titulo}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="max-md:grid max-md:gap-3">
            {linhas.map((linha) => (
              <tr
                key={chave(linha)}
                className="hover:bg-muted/50 max-md:bg-card max-md:ring-foreground/10 max-md:relative max-md:grid max-md:gap-2 max-md:rounded-xl max-md:px-4 max-md:py-3.5 max-md:ring-1 md:border-b md:last:border-b-0"
              >
                {colunas.map((coluna) => {
                  const tipo = coluna.noCartao ?? 'linha'
                  const conteudo = coluna.celula(linha)
                  // Sem conteúdo, o campo some do cartão (senão sobraria o rótulo sozinho).
                  const semConteudo = conteudo == null || conteudo === '' || conteudo === false
                  return (
                    <td
                      key={coluna.titulo}
                      data-rotulo={tipo === 'linha' || tipo === 'bloco' ? coluna.titulo : undefined}
                      className={cn(
                        'align-middle max-md:block max-md:min-w-0 max-md:empty:hidden md:px-3 md:py-2.5',
                        coluna.aDireita && 'whitespace-nowrap tabular-nums md:text-right',
                        NO_CARTAO[tipo],
                        (semConteudo || coluna.vazia?.(linha)) && 'max-md:hidden',
                        coluna.className,
                      )}
                    >
                      {tipo === 'linha' ? (
                        // No cartão o valor fica à direita do rótulo; na tabela a caixa não aparece.
                        <div className="min-w-0 max-md:text-right">{conteudo}</div>
                      ) : (
                        conteudo
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <div className="bg-card ring-foreground/10 max-w-full min-w-0 overflow-x-auto rounded-xl ring-1">
      <table aria-label={rotulo} className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="text-muted-foreground border-b">
            {colunas.map((coluna, indice) => (
              <th
                key={coluna.titulo}
                scope="col"
                className={cn(
                  'px-3 py-2.5 font-semibold whitespace-nowrap',
                  coluna.aDireita && 'text-right',
                  fixa(indice),
                )}
              >
                {coluna.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha) => (
            <tr key={chave(linha)} className="hover:bg-muted/50 border-b last:border-b-0">
              {colunas.map((coluna, indice) => (
                <td
                  key={coluna.titulo}
                  className={cn(
                    'px-3 py-2.5 align-middle',
                    coluna.aDireita && 'text-right whitespace-nowrap tabular-nums',
                    fixa(indice),
                    coluna.className,
                  )}
                >
                  {coluna.celula(linha)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Recado curto no lugar de uma tabela vazia. */
export function Nada({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground border-input/70 rounded-xl border border-dashed px-4 py-6 text-center text-base">
      {children}
    </p>
  )
}

/** Um número do painel, com o que ele conta e um detalhe opcional. */
export function Numero({
  rotulo,
  valor,
  detalhe,
  tom,
  href,
}: {
  rotulo: string
  valor: ReactNode
  detalhe?: ReactNode
  tom?: 'atencao' | 'perigo'
  href?: string
}) {
  const conteudo = (
    <>
      <p className="text-muted-foreground text-sm font-medium">{rotulo}</p>
      <p
        className={cn(
          // Menor e com quebra no celular: "R$ 2.940,00" não cabe em meia tela a 30 px.
          'font-heading mt-1 text-2xl leading-none font-bold break-words tabular-nums sm:text-3xl',
          tom === 'perigo' && 'text-perigo',
          tom === 'atencao' && 'text-atencao',
        )}
      >
        {valor}
      </p>
      {detalhe ? <p className="text-muted-foreground mt-1.5 text-sm">{detalhe}</p> : null}
    </>
  )
  const classes = 'bg-card ring-foreground/10 block min-w-0 rounded-xl p-4 ring-1'
  return href ? (
    <Link
      href={href}
      className={cn(
        classes,
        'hover:ring-foreground/25 focus-visible:ring-ring/50 outline-none focus-visible:ring-3',
      )}
    >
      {conteudo}
    </Link>
  ) : (
    <div className={classes}>{conteudo}</div>
  )
}

export function GradeDeNumeros({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{children}</div>
}

/** "Página 2 de 7" com os links de anterior e próxima. Some quando há uma página só. */
export function Paginacao({
  caminho,
  pagina,
  paginas,
  total,
}: {
  caminho: string
  pagina: number
  paginas: number
  total: number
}) {
  if (paginas <= 1) return null
  const link = (para: number) => `${caminho}${caminho.includes('?') ? '&' : '?'}pagina=${para}`
  // 44 px só no celular; de `md` para cima, o botão pequeno de antes.
  const botao = buttonVariants({ variant: 'outline', size: 'sm', className: 'max-md:h-11' })
  return (
    <nav
      aria-label="Páginas"
      className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm"
    >
      <p className="text-muted-foreground">
        Página {pagina} de {paginas} ({total} no total)
      </p>
      <div className="flex gap-2">
        {pagina > 1 ? (
          <Link href={link(pagina - 1)} className={botao}>
            Anterior
          </Link>
        ) : null}
        {pagina < paginas ? (
          <Link href={link(pagina + 1)} className={botao}>
            Próxima
          </Link>
        ) : null}
      </div>
    </nav>
  )
}
