// A campanha aberta: o bloco com o andamento, a primeira mensagem e as empresas por estágio.
import { notFound } from 'next/navigation'
import { estiloPorId } from '@shared/agente/estilos'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { proximoEnvioDaCampanhaNaConta } from '@shared/db/repos/campanhas/proximo-envio'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { repositorioDeReabastecimento } from '@shared/db/repos/reabastecimento/reabastecimento'
import { empresasDaCampanha, LIMITE_DE_EMPRESAS_DA_CAMPANHA } from '@/app/api/busca/servico'
import { Pagina } from '@/components/base/pagina'
import { exigirContaPronta } from '@/lib/sessao'
import { situacaoDaCampanha } from '../situacao'
import { AbordagemDaCampanha } from './abordagem-da-campanha'
import { aceitaBuscaAutomatica } from '@shared/cotas/reabastecimento'
import { CartaoDaBuscaAutomatica } from '../busca-automatica'
import { EmpresasDaCampanha } from './empresas-da-campanha'
import { ResumoDaCampanha } from './resumo-da-campanha'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

export const metadata = { title: 'Campanha' }

/**
 * A próxima mensagem da campanha (hora estimada ou motivo da espera, a mesma conta da rota da
 * campanha) e a hora dessa estimativa.
 */
async function proximaMensagem(
  d1: Parameters<typeof proximoEnvioDaCampanhaNaConta>[0],
  contaId: Parameters<typeof proximoEnvioDaCampanhaNaConta>[1],
  campanhaId: string,
) {
  const agora = Date.now()
  return {
    proximoEnvio: await proximoEnvioDaCampanhaNaConta(d1, contaId, campanhaId, agora),
    agora,
  }
}

export default async function Campanha({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { contaId, ambiente } = await exigirContaPronta({
    voltar: `/campanhas/${encodeURIComponent(id)}`,
  })
  // A lista traz os totais do funil junto da campanha, mesmo quando há mais empresas que no recorte.
  const campanha = (
    await repositorioDeCampanhas(ambiente.DB, contaId).listar({ incluirArquivadas: true })
  ).find((daConta) => daConta.id === id)
  if (!campanha) notFound()
  const [empresas, perfil, { proximoEnvio, agora }, reabastecimento] = await Promise.all([
    empresasDaCampanha(ambiente.DB, contaId, id),
    repositorioDePerfil(ambiente.DB, contaId, vendedorPrincipalDa(contaId)).obter(),
    proximaMensagem(ambiente.DB, contaId, id),
    repositorioDeReabastecimento(ambiente.DB, contaId).obter(id),
  ])
  // A primeira mensagem aparece preenchida com uma empresa de verdade da campanha, quando há.
  const primeira = empresas[0]
  const exemplo = primeira
    ? {
        empresa: primeira.nome,
        nicho: primeira.categoria?.toLocaleLowerCase('pt-BR') ?? null,
        cidade: primeira.cidade,
      }
    : undefined
  const estilo = estiloPorId(campanha.estilo)
  const arquivada = campanha.estado === 'arquivada'
  // "Buscar mais empresas sozinho" (#675): só na campanha de busca com nicho e cidade.
  const nicho = campanha.nicho?.trim()
  const cidade = campanha.cidade?.trim()
  // A de empresas novas (Receita) não tem busca automática: nem mostra a opção (#675).
  const comBuscaAutomatica = !arquivada && aceitaBuscaAutomatica(campanha)

  return (
    <Pagina largura="estreita">
      <ResumoDaCampanha
        campanhaId={campanha.id}
        nome={campanha.nome}
        situacao={arquivada ? 'arquivada' : situacaoDaCampanha(campanha)}
        andamento={campanha.andamento}
        totalDeEmpresas={empresas.length}
        origem={campanha.origem}
        proximoEnvio={proximoEnvio}
        agora={agora}
      />
      {comBuscaAutomatica ? (
        <CartaoDaBuscaAutomatica
          campanhaId={campanha.id}
          ligadaNoInicio={campanha.reabastecer}
          nicho={nicho ?? ''}
          cidade={cidade ?? ''}
          trouxe={reabastecimento?.adicionadas ?? 0}
        />
      ) : null}
      <AbordagemDaCampanha
        campanhaId={campanha.id}
        arquivada={arquivada}
        estilo={estilo.id}
        abordagemPropria={campanha.abordagemPropria}
        trilha={perfil?.trilha ?? null}
        exemplo={exemplo}
      />
      <EmpresasDaCampanha
        campanhaId={campanha.id}
        vendedorId={campanha.vendedorId}
        origem={campanha.origem}
        arquivada={arquivada}
        iniciais={empresas}
        limite={LIMITE_DE_EMPRESAS_DA_CAMPANHA}
      />
    </Pagina>
  )
}
