'use client'

import { useEffect, useState } from 'react'

import { IconeGoogle } from '@/components/base/icone-google'
import { Botao } from '@/components/entrada/botoes'
import { clienteDeLogin } from '@/lib/login-cliente'
import { cn } from '@/lib/utils'

export const MENSAGEM_DE_ERRO = 'Não deu para entrar. Tente de novo.'

/**
 * O login com o Google, com o estado que a tela inteira usa: `abrindo` apaga o botão e `erro` troca
 * a assistente pela preocupada e mostra a frase embaixo do botão (quadros 03 e 04 de `entrar.html`).
 */
export function useEntrarComGoogle(destino: string) {
  const [abrindo, setAbrindo] = useState(false)
  const [erro, setErro] = useState(false)

  // Quem volta do Google pelo "voltar" recebe a página do cache do navegador, com o botão ainda
  // travado em "Abrindo o Google…": destrava.
  useEffect(() => {
    function aoVoltar(evento: PageTransitionEvent) {
      if (evento.persisted) setAbrindo(false)
    }
    window.addEventListener('pageshow', aoVoltar)
    return () => window.removeEventListener('pageshow', aoVoltar)
  }, [])

  async function entrar() {
    setAbrindo(true)
    setErro(false)
    try {
      const resultado = await clienteDeLogin.signIn.social({
        provider: 'google',
        callbackURL: destino,
      })
      // Sem erro, o navegador já está indo para o Google: o botão continua travado.
      if (!resultado.error) return
    } catch {
      // Cai no erro abaixo.
    }
    setErro(true)
    setAbrindo(false)
  }

  return { abrindo, erro, entrar }
}

/** O botão branco "Entrar com Google" (`.pb.wh.bl`, centralizado). */
export function BotaoEntrar({ abrindo, aoEntrar }: { abrindo: boolean; aoEntrar: () => void }) {
  return (
    <Botao
      tom="branco"
      largura="cheia"
      // Enquanto abre o Google o botão fica apagado (quadro 03), não com a cor cheia da espera.
      className={cn('justify-center', abrindo && 'disabled:opacity-35')}
      esperando={abrindo && 'Abrindo o Google…'}
      onClick={aoEntrar}
    >
      <IconeGoogle aria-hidden="true" />
      Entrar com Google
    </Botao>
  )
}
