// A tela do número de um vendedor já conferido contra a conta da sessão: a de "Número" (o vendedor
// atual) e a de `/vendedores/<id>/numero`. Lê a situação no provedor e entrega ao painel as rotas
// daquele vendedor.
import type { ReactNode } from 'react'

import { Pagina } from '@/components/base/pagina'
import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { lerSituacaoDoNumero } from '@/app/api/numero/_lib/situacao'
import type { Sessao } from '@/lib/sessao'
import { repositorioDeVendedores, type Vendedor } from '@shared/db/repos/vendedores/vendedores'
import { PainelDoNumero } from './painel-do-numero'

export async function TelaDoNumero({
  sessao,
  vendedor,
  antes,
}: {
  sessao: Sessao
  vendedor: Vendedor
  /** O que vai acima do painel (o voltar da página do vendedor). */
  antes?: ReactNode
}) {
  const deps = { ...dependenciasDaSessao(sessao), vendedorId: vendedor.id }
  const [situacao, vendedores] = await Promise.all([
    lerSituacaoDoNumero(deps, { sincronizar: true }),
    repositorioDeVendedores(sessao.ambiente.DB, sessao.contaId).listar(),
  ])
  // Com um vendedor só, a tela fala "seu número", como sempre.
  const varios =
    vendedores.filter((v) => v.apagadoEm === null && v.estado !== 'encerrado').length > 1

  return (
    <Pagina largura="estreita">
      {antes}
      {/* O título muda com o estado (e com a conexão guiada): quem o desenha é o painel. */}
      <PainelDoNumero
        // Trocar de vendedor no seletor troca o painel inteiro.
        key={vendedor.id}
        inicial={situacao}
        base={`/api/vendedores/${vendedor.id}/numero`}
        nomeDoVendedor={varios ? vendedor.nome : undefined}
      />
    </Pagina>
  )
}
