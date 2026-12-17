'use client'

// A contagem ao vivo das etapas (`POST /api/receita/contagem`, R7.2): só leitura, sem cota. Espera
// a pessoa parar de mexer, descarta respostas fora de ordem e guarda as respostas desta visita
// (voltar uma etapa não pede de novo).
import { useEffect, useState } from 'react'
import type { PedidoDeContagem, RespostaDaContagem } from '@shared/contratos/receita'
import { pedirReceita } from './api'

const ESPERA_MS = 250

export type EstadoDaContagem =
  | { tipo: 'vazia' }
  | { tipo: 'contando'; anterior: RespostaDaContagem | null }
  | { tipo: 'pronta'; resposta: RespostaDaContagem }
  | { tipo: 'falhou' }

const guardadas = new Map<string, RespostaDaContagem>()

/** Esvazia as contagens guardadas (testes). */
export function esquecerContagens(): void {
  guardadas.clear()
}

export function useContagem(pedido: PedidoDeContagem | null): EstadoDaContagem {
  const chave = pedido ? JSON.stringify(pedido) : null
  // A última resposta que chegou (para o número não sumir enquanto reconta) e a chave que falhou.
  const [ultima, setUltima] = useState<RespostaDaContagem | null>(null)
  const [falhou, setFalhou] = useState<string | null>(null)

  useEffect(() => {
    if (!chave || guardadas.has(chave)) return
    const controle = new AbortController()
    const espera = setTimeout(() => {
      pedirReceita<RespostaDaContagem>('/api/receita/contagem', {
        metodo: 'POST',
        corpo: JSON.parse(chave),
        sinal: controle.signal,
      })
        .then((resposta) => {
          guardadas.set(chave, resposta)
          setUltima(resposta)
        })
        .catch(() => {
          if (!controle.signal.aborted) setFalhou(chave)
        })
    }, ESPERA_MS)
    return () => {
      clearTimeout(espera)
      controle.abort()
    }
  }, [chave])

  if (!chave) return { tipo: 'vazia' }
  const pronta = guardadas.get(chave)
  if (pronta) return { tipo: 'pronta', resposta: pronta }
  if (falhou === chave) return { tipo: 'falhou' }
  return { tipo: 'contando', anterior: ultima }
}

/** A resposta para mostrar: a pronta ou, enquanto reconta, a anterior. */
export function respostaDa(estado: EstadoDaContagem): RespostaDaContagem | null {
  if (estado.tipo === 'pronta') return estado.resposta
  if (estado.tipo === 'contando') return estado.anterior
  return null
}
