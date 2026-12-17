// Empresas recém-abertas (RF4): a busca na base da Receita, em 3 etapas com o ganho ao vivo
// (mockups 01 a 06). Não tem item no menu: chega-se por "Buscar", pela escolha da fonte no topo.
// Fica escondida (404) enquanto a chave `receita_ligada` estiver desligada (R7.9). Exige
// assinatura ativa, como a busca do Google.
import { notFound } from 'next/navigation'
import { instanciaConectada } from '@/app/api/busca/servico'
import { paraPorEmCampanha } from '@/app/(app)/buscar/para-por-em-campanha'
import { caminhoComQuery } from '@/lib/acesso'
import { exigirContaPronta } from '@/lib/sessao'
import { mesDaCota } from '@shared/cotas/busca'
import { estoqueDaConta } from '@shared/cotas/uso'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { cnaesPorCodigos, municipioPorCodigo } from '@shared/db/repos/receita/base'
import { receitaLigada } from '@shared/db/repos/receita/chave'
import { buscasAnterioresDaReceita } from '@shared/receita/busca/anteriores'
import { lerEscolhas } from './estado'
import { TelaDeEmpresasNovas } from './tela-de-empresas-novas'
import { dataCurta } from './textos'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

export const metadata = { title: 'Empresas recém-abertas' }

type Parametros = Record<string, string | string[] | undefined>

function primeiro(valor: string | string[] | undefined): string | null {
  return (Array.isArray(valor) ? valor[0] : valor) ?? null
}

/** Tudo o que a tela precisa, lido de uma vez. As escolhas do endereço voltam com nome e UF. */
async function carregar(
  sessao: Awaited<ReturnType<typeof exigirContaPronta>>,
  escolhas: ReturnType<typeof lerEscolhas>,
) {
  const { contaId, ambiente } = sessao
  const agora = Date.now()
  const [entrada, estoque, instancia, { campanhas, vendedores }, perfil, atividades, cidade] =
    await Promise.all([
      buscasAnterioresDaReceita({ d1: ambiente.DB, receita: ambiente.RECEITA }, contaId),
      estoqueDaConta(ambiente.DB, contaId, agora),
      instanciaConectada(ambiente.DB, contaId),
      paraPorEmCampanha(ambiente.DB, contaId),
      repositorioDePerfil(ambiente.DB, contaId, vendedorPrincipalDa(contaId)).obter(),
      cnaesPorCodigos(ambiente.RECEITA, escolhas.cnaes),
      escolhas.municipio ? municipioPorCodigo(ambiente.RECEITA, escolhas.municipio) : null,
    ])
  return {
    cota: entrada.cota,
    renovaEm: dataCurta(mesDaCota(agora).fim),
    anteriores: entrada.buscas,
    estoque,
    conectado: instancia !== null,
    campanhas,
    vendedores,
    trilha: perfil?.trilha ?? null,
    atividades,
    cidade,
    agora,
  }
}

export default async function EmpresasNovas({
  searchParams,
}: {
  searchParams: Promise<Parametros>
}) {
  // A chave vem antes da assinatura: desligada, a tela não existe para ninguém.
  // O novo aceite dos termos devolve a pessoa a este endereço, com a query.
  const voltar = caminhoComQuery('/empresas-novas', await searchParams)
  const { ambiente } = await exigirContaPronta({ assinatura: 'qualquer', voltar })
  if (!(await receitaLigada(ambiente.DB))) notFound()
  const sessao = await exigirContaPronta()

  const brutos = await searchParams
  const escolhas = lerEscolhas({ get: (nome) => primeiro(brutos[nome]) })
  return <TelaDeEmpresasNovas {...await carregar(sessao, escolhas)} />
}
