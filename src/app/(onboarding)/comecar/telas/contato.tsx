'use client'

import { useId, useState } from 'react'

import { Botao } from '@/components/entrada/botoes'
import { Toque, Toques } from '@/components/entrada/campos'
import type { JanelaDeEnvio } from '@shared/contratos/conta'
import { DIAS_PERMITIDOS, errosDaJanela } from '@shared/regras/janela'
import { formatarHora } from '@/app/api/numero/_lib/textos'
import { HORAS, NOMES_DOS_DIAS } from '../passos/contato'

/*
 * Depois de pagar, a conversa pede o WhatsApp de aviso e os dias e o horário. "Escolher outros"
 * abre esta escolha dentro da conversa: os dias em toques e as horas de início e de fim.
 */

const CLASSES_DA_HORA =
  'h-11 min-w-0 flex-1 cursor-pointer rounded-full bg-white px-4 text-base shadow-[inset_0_0_0_1.5px_var(--entrada-petroleo)] outline-offset-2 focus-visible:outline-3 focus-visible:outline-(--entrada-ouro) lg:text-[15px]'

/** Os dias e as horas da janela de envio, com o "Pronto" que devolve a janela escolhida. */
export function EscolhaDaJanela({
  inicial,
  aoEscolher,
  desligada,
}: {
  inicial: JanelaDeEnvio
  aoEscolher: (janela: JanelaDeEnvio) => void
  desligada?: boolean
}) {
  const idDoInicio = useId()
  const idDoFim = useId()
  const [dias, setDias] = useState<number[]>(inicial.dias)
  const [inicio, setInicio] = useState(inicial.inicioMinutos)
  const [fim, setFim] = useState(inicial.fimMinutos)
  const [erro, setErro] = useState<string | null>(null)

  function pronto() {
    const janela = { dias, inicioMinutos: inicio, fimMinutos: fim }
    const [primeiro] = errosDaJanela(janela)
    if (primeiro) {
      setErro(primeiro)
      return
    }
    aoEscolher(janela)
  }

  return (
    <div className="grid gap-3 rounded-[22px] bg-white px-5 py-[18px]">
      <Toques rotulo="Dias">
        {DIAS_PERMITIDOS.map((dia) => {
          const marcado = dias.includes(dia)
          return (
            <Toque
              key={dia}
              escolhido={marcado}
              disabled={desligada}
              onClick={() => {
                setErro(null)
                setDias(
                  marcado
                    ? dias.filter((outro) => outro !== dia)
                    : [...dias, dia].sort((a, b) => a - b),
                )
              }}
            >
              {NOMES_DOS_DIAS[dia]}
            </Toque>
          )
        })}
      </Toques>
      <div className="flex items-center gap-2">
        <label htmlFor={idDoInicio} className="sr-only">
          Começa às
        </label>
        <select
          id={idDoInicio}
          value={inicio}
          disabled={desligada}
          onChange={(evento) => {
            setErro(null)
            setInicio(Number(evento.target.value))
          }}
          className={CLASSES_DA_HORA}
        >
          {HORAS.slice(0, -1).map((minutos) => (
            <option key={minutos} value={minutos}>
              {formatarHora(minutos)}
            </option>
          ))}
        </select>
        <span aria-hidden="true">às</span>
        <label htmlFor={idDoFim} className="sr-only">
          Termina às
        </label>
        <select
          id={idDoFim}
          value={fim}
          disabled={desligada}
          onChange={(evento) => {
            setErro(null)
            setFim(Number(evento.target.value))
          }}
          className={CLASSES_DA_HORA}
        >
          {HORAS.slice(1).map((minutos) => (
            <option key={minutos} value={minutos}>
              {formatarHora(minutos)}
            </option>
          ))}
        </select>
      </div>
      {erro && (
        <p role="alert" className="text-sm text-(--entrada-vermelho)">
          {erro}
        </p>
      )}
      <p className="text-sm text-(--entrada-apoio)">
        Horário de Brasília. Domingo nunca. Se uma empresa responder fora dele, eu respondo mesmo
        assim.
      </p>
      <Botao
        tom="escuro"
        tamanho="pequeno"
        onClick={pronto}
        esperando={desligada && 'Salvando…'}
        className="w-fit"
      >
        Pronto
      </Botao>
    </div>
  )
}
