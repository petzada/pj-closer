// Campanhas do vendedor atual (o da pílula; seção 16): em foco, esperando vaga (ordem de
// prioridade), paradas e terminadas. Foco e prioridade são de cada vendedor.
import { redirect } from 'next/navigation'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'
import { campanhasComProximoEnvio } from '@/app/api/campanhas/proximo-envio'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { caminhoComQuery } from '@/lib/acesso'
import { acessoDaSessao, exigirContaPronta } from '@/lib/sessao'
import { CampanhasSemAssinatura } from './campanhas-sem-assinatura'
import { ListaDeCampanhas } from './lista-de-campanhas'
import { vendedorDaPagina } from '@/lib/vendedor-atual'
import { variosVendedores, vendedoresDaTela } from '@/lib/vendedores-da-tela'

export const metadata = { title: 'Campanhas' }

/**
 * As campanhas do vendedor com a próxima mensagem de cada uma (hora estimada ou motivo da espera)
 * e a hora dessa estimativa, que a tela usa para dizer "por volta das", "amanhã".
 */
async function carregar(...[d1, contaId, vendedorId]: Parameters<typeof campanhasComProximoEnvio>) {
  const agora = Date.now()
  return { campanhas: await campanhasComProximoEnvio(d1, contaId, vendedorId, agora), agora }
}

export default async function Campanhas({
  searchParams,
}: {
  searchParams: Promise<{ vendedor?: string | string[]; origem?: string | string[] }>
}) {
  // Quem ainda não assina vê a campanha montada no onboarding e o botão de iniciar.
  // O novo aceite dos termos devolve a pessoa a este endereço, com a query.
  const voltar = caminhoComQuery('/campanhas', await searchParams)
  const sessao = await exigirContaPronta({ assinatura: 'qualquer', voltar })
  const { contaId, ambiente } = sessao
  // O vendedor vem da URL ou do cookie e é conferido contra a conta da sessão.
  const parametros = await searchParams
  const [vendedor, vendedores] = await Promise.all([
    vendedorDaPagina(ambiente.DB, contaId, parametros.vendedor),
    vendedoresDaTela(ambiente.DB, contaId),
  ])
  const { campanhas, agora } = await carregar(ambiente.DB, contaId, vendedor.id)
  const acesso = await acessoDaSessao(sessao)
  // Assinatura vencida (leitura): como antes, a tela leva à assinatura.
  if (acesso === 'leitura') redirect(ROTA_DE_ASSINATURA)
  if (acesso === 'nenhum') {
    return (
      <Pagina largura="estreita">
        <CabecalhoDePagina titulo="Campanhas" />
        <CampanhasSemAssinatura campanhas={campanhas} />
      </Pagina>
    )
  }

  return (
    <Pagina largura="estreita">
      {/* Sem "Nova campanha" no topo: a campanha nasce em Buscar. */}
      <CabecalhoDePagina
        titulo="Campanhas"
        // Repete de quem são as campanhas: a pílula pode cortar o nome.
        descricao={variosVendedores(vendedores) ? `Do vendedor ${vendedor.nome}` : undefined}
      />
      <ListaDeCampanhas
        iniciais={campanhas}
        agoraInicial={agora}
        vendedor={{ id: vendedor.id, nome: vendedor.nome }}
        variosVendedores={variosVendedores(vendedores)}
        // Quem acabou de importar chega com `?origem=planilha`: a lista abre na aba das planilhas.
        abaInicial={parametros.origem === 'planilha' ? 'planilha' : 'busca'}
      />
    </Pagina>
  )
}
