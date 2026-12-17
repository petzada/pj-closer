'use client'

// "Sua conta vai ser excluída": quem pediu a exclusão e entra de novo dentro do prazo para desistir
// (`PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS`). Antes, o login voltava para o próprio `/entrar` sem dizer
// nada. Aqui a pessoa vê quando a conta será apagada e escolhe: manter a conta (tira a marca e entra)
// ou sair. Mesmo desenho do "Abra no navegador" (`design/telas/entrar.html`, quadro 05).
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { useSair } from '@/components/base/hooks/use-sair'
import { Botao } from '@/components/entrada/botoes'
import {
  CaixaDoComputador,
  Doca,
  MeioDaTela,
  PeDaTela,
  TelaDeEntrada,
  TituloDaCaixa,
} from '@/components/entrada/tela'
import { manterConta } from './acoes'

const LINK_DISCRETO =
  'mx-auto inline-flex min-h-11 items-center rounded-sm text-sm underline underline-offset-4 outline-offset-2 focus-visible:outline-3 focus-visible:outline-(--entrada-ouro) disabled:opacity-35'

const DIA_E_MES = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

export function ContaEmExclusao({
  email,
  pedidaEm,
  apagaEm,
  destino,
}: {
  email: string
  pedidaEm: number
  apagaEm: number
  /** Para onde vai depois de manter a conta. */
  destino: string
}) {
  const roteador = useRouter()
  const { sair, saindo } = useSair()
  const [mantendo, iniciar] = useTransition()
  const [erro, setErro] = useState<string | null>(null)

  function manter() {
    setErro(null)
    iniciar(async () => {
      const resultado = await manterConta()
      if (!resultado.ok) {
        setErro(resultado.mensagem)
        return
      }
      roteador.replace(destino)
      roteador.refresh()
    })
  }

  const titulo = 'Sua conta vai ser excluída'
  const texto = `Você pediu a exclusão de ${email} em ${DIA_E_MES.format(pedidaEm)}. A conta e os dados dela serão apagados em ${DIA_E_MES.format(apagaEm)}.`

  const acoes = (
    <>
      <Botao
        tom="ouro"
        largura="cheia"
        onClick={manter}
        esperando={mantendo && 'Mantendo…'}
        disabled={saindo}
      >
        Manter minha conta
      </Botao>
      <p className="m-0 text-center text-sm text-(--entrada-apoio-no-escuro) lg:text-(--entrada-apoio)">
        Ao manter, a exclusão é cancelada e tudo continua como estava. Os envios seguem pausados até
        você retomar na tela Número.
      </p>
      {erro && (
        <p role="alert" className="m-0 text-center text-sm text-(--entrada-vermelho)">
          {erro}
        </p>
      )}
      <button type="button" className={LINK_DISCRETO} onClick={sair} disabled={saindo || mantendo}>
        Sair e deixar excluir
      </button>
    </>
  )

  return (
    <TelaDeEntrada tom="escuro" doca={<Doca pose="preocupada" titulo={titulo} texto={texto} />}>
      <div className="flex flex-1 flex-col lg:hidden">
        <MeioDaTela pose="preocupada" titulo={titulo} texto={texto} />
        <PeDaTela>{acoes}</PeDaTela>
      </div>
      <CaixaDoComputador>
        <TituloDaCaixa titulo={titulo} texto={texto} />
        {acoes}
      </CaixaDoComputador>
    </TelaDeEntrada>
  )
}
