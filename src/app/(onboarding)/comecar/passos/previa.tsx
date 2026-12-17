'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { CheckCheckIcon, MapPinIcon, StarIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { cardVariants } from '@/components/ui/card'
import { type EmpresaDaPrevia } from '@/app/api/onboarding/_lib/previa'
import { cn } from '@/lib/utils'
const MENOS_MOVIMENTO = '(prefers-reduced-motion: reduce)'

function assinarMovimento(aoMudar: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {}
  const consulta = window.matchMedia(MENOS_MOVIMENTO)
  consulta.addEventListener('change', aoMudar)
  return () => consulta.removeEventListener('change', aoMudar)
}

/** `true` só no navegador de quem não pediu menos movimento. No servidor, `false`. */
function useMovimentoPermitido(): boolean {
  return useSyncExternalStore(
    assinarMovimento,
    () => typeof window.matchMedia === 'function' && !window.matchMedia(MENOS_MOVIMENTO).matches,
    () => false,
  )
}

/** De quanto em quanto tempo a tela confere se a busca em andamento já terminou. */
export const INTERVALO_DA_BUSCA_EM_ANDAMENTO_MS = 4_000

const ROTULO_DO_SITE: Record<EmpresaDaPrevia['site'], string> = {
  sem_site: 'Sem site',
  so_rede_social: 'Só rede social',
  com_site: 'Com site',
}

/**
 * As empresas que a prévia achou, com a categoria, a cidade e o que elas têm de site (na prévia da
 * Receita, o selo diz que a empresa é recém-aberta).
 */
export function EmpresasDaPrevia({
  empresas,
  cidade,
}: {
  empresas: EmpresaDaPrevia[]
  cidade: string
}) {
  return (
    <ul className="grid gap-2">
      {empresas.map((empresa) => (
        <li
          key={empresa.nome}
          className={cardVariants({
            espaco: 'compacto',
            className: 'flex items-center justify-between gap-3',
          })}
        >
          <div className="min-w-0">
            <p className="font-semibold wrap-anywhere">{empresa.nome}</p>
            <p className="text-muted-foreground flex items-center gap-1 text-base">
              <MapPinIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">
                {[empresa.categoria, cidade].filter(Boolean).join(' · ')}
              </span>
              {empresa.avaliacoes > 0 ? (
                <span className="ml-2 inline-flex items-center gap-0.5">
                  <StarIcon aria-hidden="true" className="size-3.5" />
                  {empresa.avaliacoes}
                  <span className="sr-only"> avaliações no Google</span>
                </span>
              ) : null}
            </p>
          </div>
          <Badge variant="ouro">
            {empresa.origem === 'receita' ? 'Recém-aberta' : ROTULO_DO_SITE[empresa.site]}
          </Badge>
        </li>
      ))}
    </ul>
  )
}

/**
 * A primeira mensagem num celular desenhado: "digitando…" e depois o balão, como na página
 * pública. Com menos movimento pedido, o balão aparece direto.
 */
export function ConversaDaPrevia({
  empresa,
  texto,
  emNomeDe,
}: {
  empresa: string
  texto: string
  emNomeDe: string
}) {
  const animar = useMovimentoPermitido()
  const [chegou, setChegou] = useState(false)
  const mostrar = !animar || chegou

  useEffect(() => {
    if (!animar) return
    const relogio = setTimeout(() => setChegou(true), 900 + Math.min(1400, texto.length * 6))
    return () => clearTimeout(relogio)
  }, [animar, texto])

  return (
    <figure className="mx-auto mt-6 w-full max-w-sm">
      <div className="bg-terra rounded-[2rem] p-2.5">
        <div className="bg-terra-clara overflow-hidden rounded-[1.6rem]">
          <div className="text-terra-texto flex items-center gap-3 px-4 pt-4 pb-3">
            <span
              aria-hidden="true"
              className="bg-ouro text-ouro-tinta font-heading flex size-10 shrink-0 items-center justify-center rounded-full text-lg font-bold"
            >
              {empresa.trim().charAt(0).toUpperCase() || '?'}
            </span>
            <p className="min-w-0 leading-tight">
              <span className="block truncate font-semibold">{empresa}</span>
              <span className="text-terra-suave block truncate text-sm">
                {mostrar ? 'WhatsApp' : 'digitando…'}
              </span>
            </p>
          </div>
          <div className="bg-muted text-foreground px-3 py-4" aria-live="polite">
            <ol className="grid min-h-28 content-end gap-2.5">
              {mostrar ? (
                <li
                  className={cn(
                    'bg-sucesso-claro max-w-[92%] justify-self-end rounded-2xl rounded-br-md px-3.5 py-2.5 text-base leading-snug',
                    animar && 'balao-chega',
                  )}
                >
                  <span className="text-sucesso block text-xs font-semibold tracking-wide uppercase">
                    Como {emNomeDe}
                  </span>
                  <span className="whitespace-pre-line">{texto}</span>
                  <span className="text-muted-foreground mt-1 flex items-center justify-end gap-1 text-xs">
                    agora
                    <CheckCheckIcon aria-hidden="true" className="text-sucesso size-3.5" />
                  </span>
                </li>
              ) : (
                <li className="balao-chega bg-sucesso-claro flex items-center gap-1 justify-self-end rounded-2xl rounded-br-md px-4 py-3.5">
                  <span className="sr-only">digitando…</span>
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      aria-hidden="true"
                      className="ponto-digitando bg-muted-foreground size-1.5 rounded-full"
                    />
                  ))}
                </li>
              )}
            </ol>
          </div>
        </div>
      </div>
      <figcaption className="text-muted-foreground mt-3 px-1 text-base">
        A primeira mensagem que o PJ Closer mandaria para a {empresa}, escrita agora com o seu
        perfil.
      </figcaption>
    </figure>
  )
}
