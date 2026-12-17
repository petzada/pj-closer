// Área logada: guarda de sessão, a casca (navegação, cabeçalho com o número), a faixa de aviso da
// assinatura e o chat do suporte ao vivo (abre por links para `#suporte`), em todas as telas.
//
// A guarda daqui não olha a assinatura (Conta e Ajuda ficam livres para quem não assina): cada
// página chama `exigirContaPronta()` com o que exige, e sem assinatura ativa vai para `/assinar`.
import type { ReactNode } from 'react'

import { Casca } from '@/components/base/casca'
import { ChatDeSuporte } from '@/components/suporte/chat-de-suporte'
import { Toaster } from '@/components/ui/sonner'
import type { VendedoresDaCasca } from '@/components/base/seletor-de-vendedor'
import { acessoDaSessao, exigirContaPronta, type Sessao } from '@/lib/sessao'
import { comemoracaoPendenteDaConta } from '@shared/db/repos/comemoracao/comemoracao'
import { repositorioDeConversas } from '@shared/db/repos/conversas/conversas'
import { Comemoracao } from './comemoracao/comemoracao'
import { FaixaDaAssinatura } from './conta/faixa-da-assinatura'
import { FaixaDoVendedorAtual } from './vendedores/faixa-do-vendedor'
import {
  lerVendaDeVendedores,
  lerVendedores,
  ofertaDeVendedor,
  vendedorDaTela,
} from './vendedores/_lib/leitura'

export const dynamic = 'force-dynamic'

/** A comemoração da primeira resposta que a conta ainda não viu, com o instante do pedido. */
async function comemoracaoDaSessao(sessao: Sessao) {
  // A marca é de cada vendedor: a primeira que falta ver, o principal primeiro.
  const comemoracao = await comemoracaoPendenteDaConta(sessao.ambiente.DB, sessao.contaId)
  return comemoracao ? { comemoracao, agora: Date.now() } : null
}

/**
 * Quantas conversas esperam a resposta do usuário: o selo de ouro em "Conversas". É a mesma conta
 * da tela de conversas; se a leitura falhar, a casca aparece sem o selo.
 */
async function conversasQueEsperam(sessao: Sessao): Promise<number> {
  try {
    return await repositorioDeConversas(sessao.ambiente.DB, sessao.contaId).contarPrecisaDeVoce()
  } catch (erro) {
    console.error('Falha ao contar as conversas que esperam o usuário', erro)
    return 0
  }
}

/**
 * Os vendedores da conta para o seletor (decisões, seção 16): a lista com o estado de cada um, o
 * atual (o do cookie, conferido contra a conta) e o convite a contratar, quando a chave de
 * lançamento deixa. Lidos só do banco.
 */
async function vendedoresDaSessao(sessao: Sessao): Promise<VendedoresDaCasca> {
  const { contaId, ambiente } = sessao
  const agora = Date.now()
  const [lista, atual, venda, acesso] = await Promise.all([
    lerVendedores(ambiente.DB, contaId, agora),
    vendedorDaTela(ambiente.DB, contaId),
    lerVendaDeVendedores(ambiente.DB, contaId, agora),
    acessoDaSessao(sessao),
  ])
  return {
    lista,
    // O do cookie pode ter saído da lista (encerrado): vale o principal.
    atualId: lista.some((v) => v.id === atual.id) ? atual.id : contaId,
    oferta: ofertaDeVendedor(venda, lista.length),
    assinaturaParada: acesso !== 'completo',
  }
}

export default async function LayoutDaAreaLogada({ children }: { children: ReactNode }) {
  // Quem ainda não terminou o onboarding volta para `/comecar`.
  const sessao = await exigirContaPronta({ assinatura: 'qualquer' })
  const { usuario } = sessao

  // Lidos só do banco (sem consultar o provedor a cada tela).
  const [vendedores, esperamVoce] = await Promise.all([
    vendedoresDaSessao(sessao),
    conversasQueEsperam(sessao),
  ])
  const atual = vendedores.lista.find((v) => v.id === vendedores.atualId) ?? vendedores.lista[0]
  // A comemoração da primeira resposta aparece uma vez só.
  const comemoracao = await comemoracaoDaSessao(sessao)

  return (
    <>
      <Casca
        usuario={{ nome: usuario.nome, email: usuario.email, imagem: usuario.imagem }}
        estadoDoNumero={atual?.numero ?? null}
        esperamVoce={esperamVoce}
        vendedores={atual ? vendedores : undefined}
      >
        <FaixaDaAssinatura />
        {/* Assinatura vencida: uma faixa só, a dela, no lugar das faixas de vendedor. */}
        {atual && !vendedores.assinaturaParada ? <FaixaDoVendedorAtual vendedor={atual} /> : null}
        {children}
      </Casca>
      {comemoracao ? <Comemoracao {...comemoracao} /> : null}
      <ChatDeSuporte />
      <Toaster />
    </>
  )
}
