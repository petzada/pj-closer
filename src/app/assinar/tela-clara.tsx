'use client'

// A moldura das duas telas claras do Assinar (`design/telas/assinar.html`): no celular, o topo
// escuro com o voltar, a assistente, o título, a linha de apoio e as abas (quadros 01 a 07 e 11); no
// computador, a doca escura à esquerda e o conteúdo numa caixa de 520 px (quadro 13).
import Link from 'next/link'
import type { ReactNode } from 'react'

import { Botao, classesDoBotao } from '@/components/entrada/botoes'
import { Abas, type OpcaoDaAba } from '@/components/entrada/campos'
import { Doca, TelaDeEntrada, TopoDeEntrada } from '@/components/entrada/tela'

/** Volta: um link (`href`) ou uma ação (`aoVoltar`). */
export type VoltarDoAssinar =
  { href: string; aoVoltar?: never } | { aoVoltar: () => void; href?: never }

export interface AbasDoAssinar<V extends string> {
  opcoes: readonly OpcaoDaAba<V>[]
  valor: V
  aoEscolher: (valor: V) => void
  rotulo: string
}

/**
 * A tela clara do Assinar. As abas aparecem duas vezes no código (no topo escuro do celular e sobre
 * a caixa do computador), mas só uma de cada vez na tela; o conteúdo vem uma vez só.
 */
export function TelaClaraDoAssinar<V extends string>({
  titulo,
  apoio,
  voltar,
  abas,
  children,
}: {
  titulo: string
  apoio?: ReactNode
  voltar?: VoltarDoAssinar
  abas?: AbasDoAssinar<V>
  children: ReactNode
}) {
  return (
    <TelaDeEntrada doca={<Doca pose="espiando" titulo={titulo} texto={apoio} />}>
      <div className="lg:hidden">
        <TopoDeEntrada voltar={voltar} titulo={titulo} apoio={apoio}>
          {abas ? <Abas {...abas} /> : null}
        </TopoDeEntrada>
      </div>
      <div className="flex flex-1 flex-col gap-[22px] px-[26px] pt-[30px] pb-[max(26px,env(safe-area-inset-bottom))] lg:mx-auto lg:w-full lg:max-w-[520px] lg:justify-center lg:gap-5 lg:px-0 lg:py-10">
        {voltar || abas ? (
          <div className="hidden items-center justify-between gap-3 lg:flex">
            {abas ? <Abas {...abas} tom="claro" /> : <span />}
            {voltar?.href ? (
              <Link
                href={voltar.href}
                className={classesDoBotao({ tom: 'contorno', tamanho: 'pequeno' })}
              >
                Voltar
              </Link>
            ) : voltar?.aoVoltar ? (
              <Botao tom="contorno" tamanho="pequeno" onClick={voltar.aoVoltar}>
                Voltar
              </Botao>
            ) : null}
          </div>
        ) : null}
        {children}
      </div>
    </TelaDeEntrada>
  )
}

/**
 * Um recado no corpo claro (a vaga guardada, o plano que mudou, a forma de pagamento fora do ar):
 * bloco branco com o título e a frase. `erro` leva o contorno vermelho.
 */
export function RecadoClaro({
  titulo,
  erro = false,
  acao,
  children,
}: {
  titulo: string
  erro?: boolean
  acao?: ReactNode
  children?: ReactNode
}) {
  return (
    <div
      role={erro ? 'alert' : undefined}
      className={
        erro
          ? 'grid gap-1 rounded-[22px] bg-white px-[22px] py-4 shadow-[inset_0_0_0_1.5px_var(--entrada-vermelho)]'
          : 'grid gap-1 rounded-[22px] bg-white px-[22px] py-4'
      }
    >
      <p className="font-medium">{titulo}</p>
      {children ? <p className="text-(--entrada-apoio)">{children}</p> : null}
      {acao ? <div className="mt-2">{acao}</div> : null}
    </div>
  )
}
