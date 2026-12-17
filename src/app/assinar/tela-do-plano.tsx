'use client'

// A escolha do plano nas telas de entrada (`design/telas/assinar.html`, quadros 01 a 03 e 13): as
// abas Mensal e Anual, os dois blocos e o botão de ouro. Os preços são os da conta, vindos do
// servidor (`PlanosNoAssinar`); os itens saem das capacidades de `shared/assinatura/planos.ts`.
import type { ReactNode } from 'react'
import { ArrowRightIcon } from 'lucide-react'

import { EscolhaDePlano } from '@/components/entrada/blocos'
import { Botao, Selo } from '@/components/entrada/botoes'
import { formatarReais } from '@shared/agente/regras'
import { descontoDoAnual } from '@shared/assinatura/anual'
import {
  CAPACIDADES_DOS_PLANOS,
  type PlanoDaAssinatura,
  type PlanoDaTrocaHerdada,
} from '@shared/assinatura/planos'
import type { CicloDaAssinatura } from '@shared/contratos/assinatura'
import { ORDEM_DOS_PLANOS, PLANOS_NA_VITRINE, type PrecosDaConta } from './vitrine'
import { TelaClaraDoAssinar, type VoltarDoAssinar } from './tela-clara'

/** As buscas do Google Maps por mês no Essencial (a cota de `shared/cotas/busca.ts`, em buscas). */
export const BUSCAS_DO_GOOGLE_POR_MES = 100

/** Até três itens curtos de cada bloco, tirados das capacidades do plano. */
export function itensNoBloco(plano: PlanoDaAssinatura): string[] {
  const capacidades = CAPACIDADES_DOS_PLANOS[plano]
  const itens: string[] = []
  if (plano === 'crescimento') {
    itens.push(
      capacidades.multiplicadorDeBusca === 3
        ? 'O triplo de buscas'
        : `${capacidades.multiplicadorDeBusca}x mais buscas`,
    )
    itens.push('Suporte prioritário')
  } else {
    itens.push(`${BUSCAS_DO_GOOGLE_POR_MES * capacidades.multiplicadorDeBusca} buscas por mês`)
  }
  return itens
}

/**
 * O preço que o bloco mostra no ciclo. Com a oferta de recuperação da conta, o preço cheio vai
 * riscado em cima (`precoDaContaNoCartao`).
 */
export function precoNoBloco(
  precos: PrecosDaConta,
  ciclo: CicloDaAssinatura,
): { preco: string; periodo: string; riscado?: string } {
  if (ciclo === 'anual') {
    return { preco: formatarReais(precos.anualCentavos), periodo: 'por ano' }
  }
  const cheio = precos.desconto?.cheioCentavos ?? null
  return {
    preco: formatarReais(precos.mensalCentavos),
    periodo: 'por mês',
    ...(cheio !== null && cheio > precos.mensalCentavos ? { riscado: formatarReais(cheio) } : {}),
  }
}

export function TelaDoPlano({
  precos,
  plano,
  aoEscolherPlano,
  ciclo,
  aoMudarCiclo,
  comAnual,
  apoio,
  voltar,
  recados,
  nota,
  aoContinuar,
  abrindo,
}: {
  precos: Record<PlanoDaTrocaHerdada, PrecosDaConta>
  plano: PlanoDaTrocaHerdada
  aoEscolherPlano: (plano: PlanoDaTrocaHerdada) => void
  ciclo: CicloDaAssinatura
  aoMudarCiclo: (ciclo: CicloDaAssinatura) => void
  /** O anual à venda para a conta: só aí aparecem as abas. */
  comAnual: boolean
  /** A linha de apoio do topo ("O PJ Closer começa hoje.", o convite). */
  apoio: ReactNode
  voltar?: VoltarDoAssinar
  /** Recados acima dos blocos (vaga guardada, plano que mudou). */
  recados?: ReactNode
  /** As notas embaixo do botão (o preço depois do convite, a garantia). */
  nota?: ReactNode
  aoContinuar: () => void
  abrindo: boolean
}) {
  // O desconto do anual em %, sobre o mensal que esta conta pagaria no plano marcado.
  const desconto = descontoDoAnual(precos[plano].mensalCentavos, precos[plano].anualCentavos)

  return (
    <TelaClaraDoAssinar
      titulo="Escolha seu plano"
      apoio={apoio}
      voltar={voltar}
      abas={
        comAnual
          ? {
              rotulo: 'Assinatura mensal ou anual',
              valor: ciclo,
              aoEscolher: aoMudarCiclo,
              opcoes: [
                { valor: 'mensal', rotulo: 'Mensal' },
                {
                  valor: 'anual',
                  rotulo: (
                    <>
                      Anual
                      {desconto > 0 ? (
                        <>
                          <span aria-hidden="true" className="ml-2">
                            <Selo className="h-5 px-2">−{desconto}%</Selo>
                          </span>
                          <span className="sr-only">, {desconto}% de desconto</span>
                        </>
                      ) : null}
                    </>
                  ),
                },
              ],
            }
          : undefined
      }
    >
      {recados}
      <EscolhaDePlano
        opcoes={ORDEM_DOS_PLANOS.map((p) => ({
          valor: p,
          nome: PLANOS_NA_VITRINE[p].nome,
          ...precoNoBloco(precos[p], ciclo),
          itens: itensNoBloco(p),
        }))}
        valor={plano}
        aoEscolher={aoEscolherPlano}
      />
      <Botao tom="ouro" largura="cheia" onClick={aoContinuar} esperando={abrindo && 'Abrindo…'}>
        Continuar com o {PLANOS_NA_VITRINE[plano].nome}
        <ArrowRightIcon aria-hidden="true" />
      </Botao>
      {nota ? <div className="-mt-2 grid gap-1">{nota}</div> : null}
    </TelaClaraDoAssinar>
  )
}
