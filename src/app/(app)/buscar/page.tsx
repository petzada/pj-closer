// Buscar empresas no Google Maps (RF10) e abordar. É a entrada das duas buscas: com a chave
// `receita_ligada`, o seletor do topo leva às empresas recém-abertas. Quem ainda não assina vê o
// convite a assinar, o formulário travado e a busca de exemplo do onboarding.
import { buscasAnteriores, instanciaConectada, semSitePadrao } from '@/app/api/busca/servico'
import { estoqueDaConta, usoDoMes } from '@shared/cotas/uso'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { receitaLigada } from '@shared/db/repos/receita/chave'
import { lerPrevia, previaComResultado } from '@/app/api/onboarding/_lib/previa'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { acessoDaSessao, exigirContaPronta } from '@/lib/sessao'
import { AbasDaBusca } from './abas-da-busca'
import { BuscaSemAssinatura } from './busca-sem-assinatura'
import { paraPorEmCampanha } from './para-por-em-campanha'
import { TelaDeBusca } from './tela-de-busca'
import { TITULO_DA_BUSCA } from './textos'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

export const metadata = { title: TITULO_DA_BUSCA }

export default async function Buscar() {
  const sessao = await exigirContaPronta({ assinatura: 'qualquer', voltar: '/buscar' })
  const { contaId, ambiente } = sessao
  if ((await acessoDaSessao(sessao)) !== 'completo') {
    const perfil = await repositorioDePerfil(
      ambiente.DB,
      contaId,
      vendedorPrincipalDa(contaId),
    ).obter()
    return (
      <Pagina largura="estreita">
        <CabecalhoDePagina titulo={TITULO_DA_BUSCA} />
        <BuscaSemAssinatura
          previa={lerPrevia(perfil?.respostas)}
          emNomeDe={perfil?.nomeDeApresentacao ?? 'você'}
        />
      </Pagina>
    )
  }
  const [
    instancia,
    anteriores,
    { campanhas, vendedores },
    cota,
    estoque,
    perfil,
    comReceita,
    semSite,
  ] = await Promise.all([
    instanciaConectada(ambiente.DB, contaId),
    buscasAnteriores(ambiente.DB, contaId),
    paraPorEmCampanha(ambiente.DB, contaId),
    usoDoMes(ambiente.DB, contaId),
    estoqueDaConta(ambiente.DB, contaId),
    repositorioDePerfil(ambiente.DB, contaId, vendedorPrincipalDa(contaId)).obter(),
    receitaLigada(ambiente.DB),
    // A mesma regra do `GET /api/busca` (`semSitePadrao`): a última escolha da conta ou, sem
    // nenhuma, ligada para quem vende site.
    semSitePadrao(ambiente.DB, contaId),
  ])
  // Primeira busca: o tipo de empresa vem do que o usuário viu na prévia do onboarding. A cidade
  // vem do campo de cidade (a da última busca), escolhida na lista.
  const previa = anteriores.length === 0 ? lerPrevia(perfil?.respostas) : null
  const sugestao = previaComResultado(previa) && previa ? { nicho: previa.nicho } : null

  return (
    <Pagina largura="estreita">
      <AbasDaBusca atual="/buscar" />
      <TelaDeBusca
        conectado={instancia !== null}
        anteriores={anteriores}
        campanhas={campanhas}
        vendedores={vendedores}
        cota={cota}
        estoque={estoque}
        sugestao={sugestao}
        semSite={semSite}
        trilha={perfil?.trilha ?? null}
        receitaLigada={comReceita}
      />
    </Pagina>
  )
}
