'use client'

// O desenho da tela de login (`design/telas/entrar.html`, quadros 01 a 04 e 06), sem a guarda de
// sessão (que fica em page.tsx).
import Link from 'next/link'

import type { PoseDaIlustracao } from '@/components/base/ilustracao'
import { FOCO_DE_ENTRADA } from '@/components/entrada/botoes'
import {
  CaixaDoComputador,
  Doca,
  ErroDoPe,
  MeioDaTela,
  PeDaTela,
  TelaDeEntrada,
  TituloDaCaixa,
} from '@/components/entrada/tela'
import { BotaoEntrar, MENSAGEM_DE_ERRO, useEntrarComGoogle } from './botao-entrar'

const TITULO = 'Seu vendedor no WhatsApp'
const TEXTO = 'O PJ Closer aborda empresas por você e avisa quando alguém se interessa.'

/**
 * Os termos e a privacidade embaixo do botão: obrigação legal no login, por isso fica fora do
 * desenho, discreta (14 px, cor de apoio).
 */
function NotaLegal() {
  const link = `rounded-sm underline underline-offset-4 ${FOCO_DE_ENTRADA}`
  return (
    <p className="m-0 text-center text-sm text-(--entrada-apoio-no-escuro) lg:text-(--entrada-apoio)">
      Antes de entrar, vale ler os{' '}
      <Link href="/termos" className={link}>
        termos de uso
      </Link>{' '}
      e a{' '}
      <Link href="/privacidade" className={link}>
        política de privacidade
      </Link>
      .
    </p>
  )
}

/**
 * `destino` é para onde o usuário vai depois de entrar. `aviso` é a frase que explica por que a
 * pessoa voltou para cá (o acesso dela à conta foi removido, o resultado do convite: E1);
 * `avisoBom` quando a frase é uma boa notícia (convite aceito), sem o tom de erro.
 */
export function TelaDeEntrar({
  destino,
  aviso = null,
  avisoBom = false,
}: {
  destino: string
  aviso?: string | null
  avisoBom?: boolean
}) {
  const { abrindo, erro, entrar } = useEntrarComGoogle(destino)
  const pose: PoseDaIlustracao = erro || (aviso && !avisoBom) ? 'preocupada' : 'curiosa'
  const avisoNoPe = aviso ? (
    avisoBom ? (
      <p role="status" className="m-0 text-center text-sm text-(--entrada-apoio-no-escuro)">
        {aviso}
      </p>
    ) : (
      <ErroDoPe>{aviso}</ErroDoPe>
    )
  ) : null

  return (
    <TelaDeEntrada tom="escuro" doca={<Doca pose={pose} titulo={TITULO} texto={TEXTO} />}>
      {/* Celular: tela escura, a assistente no centro e o botão no pé. */}
      <div className="flex flex-1 flex-col lg:hidden">
        <MeioDaTela pose={pose} titulo={TITULO} texto={TEXTO} />
        <PeDaTela>
          {avisoNoPe}
          <BotaoEntrar abrindo={abrindo} aoEntrar={entrar} />
          {erro && <ErroDoPe>{MENSAGEM_DE_ERRO}</ErroDoPe>}
          <NotaLegal />
        </PeDaTela>
      </div>

      {/* Computador: a ação no lado claro (quadro 06). */}
      <CaixaDoComputador>
        <TituloDaCaixa titulo="Entrar" texto="Use a sua conta do Google. Não precisa de senha." />
        {aviso && (
          <p
            role={avisoBom ? 'status' : 'alert'}
            className={`m-0 text-sm ${avisoBom ? 'text-(--entrada-apoio)' : 'text-(--entrada-vermelho)'}`}
          >
            {aviso}
          </p>
        )}
        <BotaoEntrar abrindo={abrindo} aoEntrar={entrar} />
        {erro && (
          <p role="alert" className="m-0 text-center text-sm text-(--entrada-vermelho)">
            {MENSAGEM_DE_ERRO}
          </p>
        )}
        <NotaLegal />
      </CaixaDoComputador>
    </TelaDeEntrada>
  )
}
