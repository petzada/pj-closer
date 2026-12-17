// Tela Conta: a assinatura, os vendedores com a cobrança de cada um e os avisos (decisões, seção
// 16: oferta, estilos e horário ficam na página de cada vendedor). A página lê tudo no servidor e entrega a
// `SecoesDaConta`, que mostra as linhas e abre a folha de cada seção. O bloco "O que seu vendedor
// sabe" é do vendedor da tela (o da pílula do topo, ou `?vendedor=`), conferido contra a conta. Para acrescentar uma seção,
// ponha a linha e a folha dela em `secoes.tsx` (e o nome em `SECOES_DA_CONTA`).
import type { Metadata } from 'next'

import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { lerSituacaoDoOnboarding } from '@/app/api/onboarding/_lib/situacao'
import {
  dependenciasDaAssinatura,
  lerAssinatura,
  lerHistorico,
} from '@/app/api/assinatura/_lib/tratadores'
import { lerJanelaDeCancelamento } from '@/app/api/assinatura/_lib/permanencia'
import { comParcelasDoUltimoPagamento } from '@/app/api/assinatura/_lib/visao'
import { caminhoComQuery } from '@/lib/acesso'
import { acessoDaSessao, exigirGestor, type Sessao } from '@/lib/sessao'
import { gestorPrincipalDa } from '@shared/contratos/usuarios-da-conta'
import { vendedorDaPagina } from '@/lib/vendedor-atual'
import { repositorioDeEnsino } from '@shared/db/repos/ensino/ensino'
import { adicionalEmVigor, repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import { lerVendaDeVendedores, lerVendedores, ofertaDeVendedor } from '../vendedores/_lib/leitura'
import { SecoesDaConta, type EnsinoDaConta } from './secoes'

export const metadata: Metadata = { title: 'Conta' }

/**
 * O medidor e as perguntas sem resposta do vendedor da tela. É um convite, não o motivo de a
 * pessoa abrir a Conta: se a leitura falhar, a tela aparece sem o bloco.
 */
async function lerEnsinoDaConta(
  { ambiente, contaId }: Pick<Sessao, 'ambiente' | 'contaId'>,
  daUrl: string | string[] | undefined,
  varios: boolean,
): Promise<EnsinoDaConta | null> {
  try {
    const vendedor = await vendedorDaPagina(ambiente.DB, contaId, daUrl)
    const ensino = repositorioDeEnsino(ambiente.DB, contaId, vendedor.id)
    const [medidor, abertas] = await Promise.all([ensino.medidor(), ensino.listar('aberta')])
    return {
      vendedor: { id: vendedor.id, nome: vendedor.nome },
      varios,
      medidor,
      perguntasAbertas: abertas.length,
    }
  } catch (erro) {
    console.error('Falha ao ler o que o vendedor sabe', erro)
    return null
  }
}

export default async function Conta({
  searchParams,
}: {
  searchParams: Promise<{ vendedor?: string | string[] }>
}) {
  // Livre para quem não tem assinatura ativa: é aqui que se vê a assinatura e se cancela.
  // O novo aceite dos termos devolve a pessoa a este endereço, com a query.
  const voltar = caminhoComQuery('/conta', await searchParams)
  // Configuração da conta: só o gestor (RF2); para o responsável a página não existe.
  const sessao = await exigirGestor({ assinatura: 'qualquer', voltar })
  const { contaId, ambiente, usuario } = sessao
  const deps = dependenciasDaAssinatura(sessao)
  const agora = deps.agora
  const [situacao, lida, historico, lista, venda, acesso] = await Promise.all([
    lerSituacaoDoOnboarding(ambiente.DB, contaId),
    lerAssinatura(deps),
    lerHistorico(deps),
    lerVendedores(ambiente.DB, contaId, agora),
    lerVendaDeVendedores(ambiente.DB, contaId, agora),
    acessoDaSessao(sessao),
  ])
  // As parcelas do último pagamento saem do histórico (o anual pode ter sido pago em 2x ou 3x).
  const assinatura = comParcelasDoUltimoPagamento(lida, historico)
  // Cancelar o anual avisa que os vendedores adicionais param junto (seção 17).
  const adicionaisEmVigor =
    assinatura.podeCancelar && assinatura.ciclo === 'anual'
      ? (await repositorioDeAdicionais(ambiente.DB, contaId).listar()).filter(adicionalEmVigor)
          .length
      : 0
  // A janela de cancelamento mostra os números reais da conta e, se couber, a oferta de 30%.
  const janela = assinatura.podeCancelar ? await lerJanelaDeCancelamento(deps) : null
  const ensino = await lerEnsinoDaConta(sessao, (await searchParams).vendedor, lista.length > 1)

  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina titulo="Conta" />
      <SecoesDaConta
        usuario={{ nome: usuario.nome, email: usuario.email, imagem: usuario.imagem }}
        avisos={{ whatsappPessoal: situacao.whatsappPessoal, janela: situacao.janela }}
        vendedores={{
          lista,
          oferta: ofertaDeVendedor(venda, lista.length),
          assinaturaParada: acesso !== 'completo',
        }}
        assinatura={assinatura}
        historico={historico}
        janela={janela}
        adicionaisEmVigor={adicionaisEmVigor}
        ensino={ensino}
        // A conta do fundador nunca é excluída por aqui; e só quem criou a conta a exclui (a rota
        // recusa o gestor convidado).
        podeExcluirConta={
          sessao.conta.papel !== 'fundador' &&
          sessao.usuarioId === gestorPrincipalDa(sessao.contaId)
        }
      />
    </Pagina>
  )
}
