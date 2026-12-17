'use client'

// Ritmo de envio escolhido pelo usuário (decisão do fundador, 08/12/2026; mockup em
// docs/telas/ritmo-de-envio/). Só reduz: vale o menor entre o ritmo e o limite por saúde. Tocar na
// opção já salva.
import { useState } from 'react'
import { ActivityIcon, LoaderCircleIcon } from 'lucide-react'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Sanfona } from '@/components/base/pecas'
import { cardVariants } from '@/components/ui/card'
import type { SituacaoDoNumero } from '@/app/api/numero/_lib/situacao'
import { RITMOS_DE_ENVIO, type RitmoDeEnvio } from '@shared/contratos/campanha'
import { limiteDoRitmo } from '@shared/regras/rampa'
import { mensagemDoErro, pedir } from './pedir'

const NOMES: Record<RitmoDeEnvio, string> = {
  automatico: 'Automático',
  equilibrado: 'Equilibrado',
  cuidadoso: 'Cuidadoso',
}

const RADIO = 'accent-petroleo size-5 shrink-0'

/** "Automático, até 40 por dia", "Equilibrado, até 25 por dia" ou "Equilibrado, hoje 15". */
export function resumoDoRitmo(ritmo: RitmoDeEnvio, limiteSemRitmo: number): string {
  if (ritmo === 'automatico') return `Automático, até ${limiteSemRitmo} por dia`
  const teto = limiteDoRitmo(ritmo)
  return teto > limiteSemRitmo
    ? `${NOMES[ritmo]}, hoje ${limiteSemRitmo}`
    : `${NOMES[ritmo]}, até ${teto} por dia`
}

export function RitmoDeEnvioDoNumero({
  envio,
  base,
  aoMudar,
}: {
  envio: SituacaoDoNumero['envio']
  /** As rotas do número deste vendedor. */
  base: string
  aoMudar: (nova: SituacaoDoNumero) => void
}) {
  const [salvando, setSalvando] = useState<RitmoDeEnvio | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const escolhido = salvando ?? envio.ritmo
  const acimaDeHoje =
    envio.ritmo !== 'automatico' && limiteDoRitmo(envio.ritmo) > envio.limiteSemRitmo

  async function escolher(ritmo: RitmoDeEnvio) {
    if (salvando || ritmo === envio.ritmo) return
    setSalvando(ritmo)
    setErro(null)
    try {
      aoMudar(await pedir<SituacaoDoNumero>(`${base}/ritmo`, 'POST', { ritmo }))
    } catch (falha) {
      setErro(`Não deu para mudar o ritmo. ${mensagemDoErro(falha)} Toque de novo na opção.`)
    } finally {
      setSalvando(null)
    }
  }

  return (
    <Sanfona
      className="px-3"
      pergunta={
        <span className="flex items-center gap-3.5">
          <span className="bg-pedra grid size-10 shrink-0 place-items-center rounded-full">
            <ActivityIcon aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0">
            Ritmo de envio
            <span className="text-muted-foreground block font-normal">
              {resumoDoRitmo(envio.ritmo, envio.limiteSemRitmo)}
            </span>
          </span>
        </span>
      }
    >
      <fieldset className="flex flex-col gap-2" disabled={salvando !== null}>
        <legend className="sr-only">Ritmo de envio</legend>
        {RITMOS_DE_ENVIO.map((ritmo) => (
          <label
            key={ritmo}
            className={cardVariants({
              variante: 'selecionavel',
              espaco: 'compacto',
              className: 'text-foreground flex items-center gap-3',
            })}
          >
            <span className="min-w-0 flex-1">
              <span className="block leading-snug font-semibold">
                {NOMES[ritmo]}
                {ritmo === 'automatico' ? (
                  <span className="bg-ouro text-ouro-tinta ml-1.5 inline-block rounded-full px-2 align-[2px] text-sm font-bold">
                    Recomendado
                  </span>
                ) : null}
              </span>
              <span className="text-muted-foreground block">
                {ritmo === 'automatico'
                  ? `O limite por saúde, hoje ${envio.limiteSemRitmo} por dia`
                  : `Até ${limiteDoRitmo(ritmo)} por dia`}
              </span>
            </span>
            {salvando === ritmo ? (
              <LoaderCircleIcon aria-label="Salvando…" className="size-5 shrink-0 animate-spin" />
            ) : null}
            <input
              type="radio"
              name="ritmo-de-envio"
              className={salvando === ritmo ? 'sr-only' : RADIO}
              checked={escolhido === ritmo}
              onChange={() => void escolher(ritmo)}
            />
          </label>
        ))}
      </fieldset>
      {acimaDeHoje && envio.emRecuperacao ? (
        <AvisoFixo className="text-foreground mt-3">
          Hoje valem {envio.limiteSemRitmo} por dia, porque os envios voltaram de uma pausa de
          proteção. O limite sobe aos poucos e o ritmo {NOMES[envio.ritmo]} volta a valer.
        </AvisoFixo>
      ) : null}
      {erro ? (
        <AvisoFixo tom="perigo" className="text-foreground mt-3">
          {erro}
        </AvisoFixo>
      ) : null}
      <p className="mt-3">
        Menos envios por dia diminuem o risco de bloqueio e trazem menos conversas. O PJ Closer
        nunca passa do limite por saúde.
      </p>
    </Sanfona>
  )
}
