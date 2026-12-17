// /admin: "Para fazer", a tela inicial do painel do fundador (`design/telas/admin-novo.html`,
// quadros 01 a 10). A fila única do que pede ação, "Para acompanhar" e os quatro números do
// negócio. Só o fundador (para as demais contas a página não existe).
import { filaParaFazer } from '@shared/db/repos/admin/fila'
import { exigirFundador } from '@/lib/sessao'
import { TentarDeNovo } from './_componentes/atualizador'
import { painel } from './_componentes/painel'
import { TelaParaFazer } from './_componentes/para-fazer'
import { Cabeca, RecadoDeErro } from './_componentes/pecas'

/** Só a origem do endereço do WhatsMiau (sem caminho de API nem credencial). */
function origem(endereco: string | undefined): string | null {
  try {
    return endereco ? new URL(endereco).origin : null
  } catch {
    return null
  }
}

export default async function ParaFazer() {
  const { ambiente } = await exigirFundador()
  const { repo, agora } = painel(ambiente.DB)
  const dados = await Promise.all([
    filaParaFazer(ambiente.DB, agora),
    repo.paraAcompanhar(agora),
    repo.visaoGeral(agora),
  ]).catch((erro: unknown) => {
    console.error('painel: a fila "Para fazer" não carregou', erro)
    return null
  })
  if (!dados) {
    return (
      <>
        <Cabeca titulo="Para fazer" />
        <RecadoDeErro titulo="Não deu para carregar a fila" acao={<TentarDeNovo />}>
          Pode ser a sua internet ou um problema do nosso lado.
        </RecadoDeErro>
      </>
    )
  }
  const [fila, acompanhar, geral] = dados
  return (
    <TelaParaFazer
      fila={fila}
      acompanhar={acompanhar}
      geral={geral}
      agora={agora}
      enderecoDoWhatsmiau={origem(ambiente.WHATSMIAU_BASE_URL)}
    />
  )
}
