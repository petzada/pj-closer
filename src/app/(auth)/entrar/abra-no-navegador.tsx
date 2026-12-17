'use client'

// "Abra no navegador": a tela de quem abriu o PJ Closer dentro do Instagram ou do Facebook, onde o
// Google recusa o login (`design/telas/entrar.html`, quadro 05). A saída é copiar o link; um link
// pequeno deixa entrar ali mesmo, para quem foi reconhecido por engano.
import { CopyIcon } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import { Botao } from '@/components/entrada/botoes'
import {
  CaixaDoComputador,
  Doca,
  MeioDaTela,
  PeDaTela,
  TelaDeEntrada,
  TituloDaCaixa,
} from '@/components/entrada/tela'
import type { AppComNavegadorEmbutido } from './navegador-embutido'

const LINK_DISCRETO =
  'mx-auto inline-flex min-h-11 items-center rounded-sm text-sm underline underline-offset-4 outline-offset-2 focus-visible:outline-3 focus-visible:outline-(--entrada-ouro)'

export function AbraNoNavegador({
  app,
  caminho,
  entrarAqui,
}: {
  app: AppComNavegadorEmbutido
  /** O caminho a abrir no navegador (o login, com o destino). */
  caminho: string
  /** O login nesta mesma janela, para quem foi reconhecido por engano. */
  entrarAqui: string
}) {
  const [recado, setRecado] = useState<string | null>(null)

  async function copiar() {
    const texto = new URL(caminho, window.location.origin).toString()
    try {
      await navigator.clipboard.writeText(texto)
      setRecado('Link copiado. Cole no Chrome ou no Safari.')
    } catch {
      setRecado(`Não deu para copiar sozinho. O link é ${texto}`)
    }
  }

  const titulo = 'Abra no navegador'
  const texto = `O Google não deixa entrar por dentro do ${app}.`

  const acoes = (
    <>
      <Botao tom="ouro" largura="cheia" onClick={copiar}>
        Copiar o link
        <CopyIcon aria-hidden="true" />
      </Botao>
      {recado && (
        <p
          role="status"
          className="m-0 text-center text-sm wrap-anywhere text-(--entrada-apoio-no-escuro) lg:text-(--entrada-apoio)"
        >
          {recado}
        </p>
      )}
      <Link href={entrarAqui} className={LINK_DISCRETO}>
        Tentar entrar por aqui mesmo
      </Link>
    </>
  )

  return (
    <TelaDeEntrada tom="escuro" doca={<Doca pose="espiando" titulo={titulo} texto={texto} />}>
      <div className="flex flex-1 flex-col lg:hidden">
        <MeioDaTela pose="espiando" titulo={titulo} texto={texto} />
        <PeDaTela>{acoes}</PeDaTela>
      </div>
      <CaixaDoComputador>
        <TituloDaCaixa titulo="Entrar" texto="Copie o link e abra no Chrome ou no Safari." />
        {acoes}
      </CaixaDoComputador>
    </TelaDeEntrada>
  )
}
