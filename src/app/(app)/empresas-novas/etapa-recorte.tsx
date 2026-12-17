'use client'

// Etapa 3, Recorte (mockup 04): a janela de abertura, com o número de cada opção, e o porte. O
// ganho mostra quantas abriram e quantas têm celular, e diz que a busca gasta 1 das 100. Antes do
// resultado, nunca "com WhatsApp" (R7.2).
import { useId } from 'react'
import { CheckIcon } from 'lucide-react'
import {
  CartaoDeGanho,
  formatarNumero,
  type PassoDoCaminho,
} from '@/components/base/busca-em-etapas'
import { cardVariants } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import {
  JANELAS_DE_ABERTURA,
  PORTES_DA_RECEITA,
  type CotaDaReceita,
  type JanelaDeAbertura,
  type Municipio,
  type PorteDaReceita,
} from '@shared/contratos/receita'
import type { Escolhas } from './estado'
import { NOME_DA_JANELA, NOME_DO_PORTE_NA_TELA, notaDaCota, tituloDoRecorte } from './textos'
import { respostaDa, type EstadoDaContagem } from './use-contagem'

const AJUDA_DA_JANELA: Partial<Record<JanelaDeAbertura, string>> = {
  30: 'Poucas: a Receita publica com semanas de atraso',
  90: 'Recomendado',
}

export function EtapaRecorte({
  escolhas,
  cidade,
  contagem,
  cota,
  aoMudar,
}: {
  escolhas: Escolhas
  cidade: Municipio | null
  /** A contagem com o município e os portes escolhidos. */
  contagem: EstadoDaContagem
  cota: CotaDaReceita
  aoMudar: (parcial: Partial<Escolhas>) => void
}) {
  const id = useId()
  const resposta = respostaDa(contagem)
  const porJanela = new Map((resposta?.porJanela ?? []).map((item) => [item.janelaDias, item]))
  const escolhida = porJanela.get(escolhas.janela)
  const carregando = contagem.tipo === 'contando'

  function alternarPorte(porte: PorteDaReceita) {
    const marcado = escolhas.portes.includes(porte)
    // Ao menos um porte fica marcado: a busca sem nenhum não existe.
    if (marcado && escolhas.portes.length === 1) return
    const portes = marcado
      ? escolhas.portes.filter((p) => p !== porte)
      : PORTES_DA_RECEITA.filter((p) => p === porte || escolhas.portes.includes(p))
    aoMudar({ portes })
  }

  const caminho: PassoDoCaminho[] =
    resposta && cidade && escolhida
      ? [
          { rotulo: 'Brasil', numero: resposta.brasil },
          { rotulo: cidade.nome, numero: resposta.municipio ?? 0 },
          { rotulo: NOME_DA_JANELA[escolhas.janela], numero: escolhida.total },
        ]
      : []

  return (
    <>
      <div className="grid gap-6">
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-base font-semibold">Aberta há até</legend>
          {JANELAS_DE_ABERTURA.map((janela) => {
            const numero = porJanela.get(janela)?.total
            const ajuda = AJUDA_DA_JANELA[janela]
            return (
              <label
                key={janela}
                className={cardVariants({
                  variante: 'selecionavel',
                  espaco: 'nenhum',
                  marcado: escolhas.janela === janela,
                  className: 'flex min-h-14 items-center gap-3 px-4 py-2.5',
                })}
              >
                <input
                  type="radio"
                  name={`${id}-janela`}
                  value={janela}
                  checked={escolhas.janela === janela}
                  onChange={() => aoMudar({ janela })}
                  className="accent-petroleo size-5 shrink-0"
                />
                <span className="grid min-w-0 flex-1">
                  <span className="font-semibold">{NOME_DA_JANELA[janela]}</span>
                  {ajuda ? <span className="text-muted-foreground text-base">{ajuda}</span> : null}
                </span>
                <span
                  className={cn(
                    'text-lg font-extrabold tabular-nums',
                    carregando && 'opacity-50 motion-safe:animate-pulse',
                  )}
                >
                  {numero === undefined ? '–' : formatarNumero(numero)}
                  <span className="sr-only"> empresas</span>
                </span>
              </label>
            )
          })}
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="mb-2 text-base font-semibold">Porte</legend>
          <div className="flex flex-wrap gap-2">
            {PORTES_DA_RECEITA.map((porte) => {
              const marcado = escolhas.portes.includes(porte)
              return (
                <button
                  key={porte}
                  type="button"
                  role="checkbox"
                  aria-checked={marcado}
                  onClick={() => alternarPorte(porte)}
                  className={cn(
                    'focus-visible:ring-ring inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-4 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
                    marcado ? 'bg-petroleo text-white' : 'bg-pedra text-foreground',
                  )}
                >
                  {marcado ? <CheckIcon aria-hidden="true" className="size-4" /> : null}
                  {NOME_DO_PORTE_NA_TELA[porte]}
                </button>
              )
            })}
          </div>
          <p className="text-muted-foreground text-base">
            MEI é o empreendedor individual: quase sempre o próprio dono atende.
          </p>
        </fieldset>
      </div>

      {escolhida ? (
        <CartaoDeGanho
          className="mt-4"
          numero={escolhida.total}
          titulo={tituloDoRecorte(escolhas.janela, escolhida.comCelular)}
          caminho={caminho}
          nota={`Na busca, o PJ Closer confere o WhatsApp de até 60 e mostra só quem tem. ${notaDaCota(cota)}`}
          carregando={carregando}
        />
      ) : null}
    </>
  )
}
