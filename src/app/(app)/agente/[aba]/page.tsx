// Tela do agente (`design/telas/agente.html`): o que ele pergunta (RF27), o que pode dizer (base
// aprovada, RF28), o que nunca diz (temas proibidos, RF28) e a aprovação das 20 primeiras conversas
// (RF29). Do vendedor escolhido no seletor, conferido contra a conta da sessão. Só o gestor.
import type { D1Database } from '@cloudflare/workers-types'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { Pagina } from '@/components/base/pagina'
import { exigirContaPronta } from '@/lib/sessao'
import { aprovacaoNaTela } from '@/app/api/agente/_lib/servico'
import { limparPerguntasDeQualificacao } from '@shared/agente/qualificacao'
import { limparTemasProibidos } from '@shared/agente/temas-proibidos'
import type { IdConta } from '@shared/contratos/conta'
import type { IdVendedor } from '@shared/contratos/vendedor'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { vendedorDaTela } from '../../vendedores/_lib/leitura'
import { ehAbaDoAgente } from '../abas'
import { TelaDoAgente } from '../tela-do-agente'

export const metadata: Metadata = { title: 'Agente' }

/** O perfil, a aprovação e a hora da leitura (o atraso das pendentes conta a partir dela). */
async function carregar(d1: D1Database, contaId: IdConta, vendedorId: IdVendedor) {
  const agora = Date.now()
  const [perfil, aprovacao] = await Promise.all([
    repositorioDePerfil(d1, contaId, vendedorId).obter(),
    aprovacaoNaTela({ d1, contaId, vendedorId }),
  ])
  return { perfil, aprovacao, agora }
}

export default async function AbaDoAgente({ params }: { params: Promise<{ aba: string }> }) {
  const { aba } = await params
  if (!ehAbaDoAgente(aba)) notFound()
  const sessao = await exigirContaPronta({ assinatura: 'qualquer', voltar: `/agente/${aba}` })
  const { contaId, ambiente } = sessao
  const vendedor = await vendedorDaTela(ambiente.DB, contaId)
  const { perfil, aprovacao, agora } = await carregar(ambiente.DB, contaId, vendedor.id)

  return (
    <Pagina largura="estreita">
      <TelaDoAgente
        // Trocar de agente no seletor recarrega a tela com o estado do outro.
        key={vendedor.id}
        aba={aba}
        vendedorId={vendedor.id}
        nome={vendedor.nome}
        perguntas={limparPerguntasDeQualificacao(perfil?.perguntasDeQualificacao)}
        base={perfil?.perguntasFrequentes ?? []}
        temas={limparTemasProibidos(perfil?.temasProibidos)}
        aprovacao={aprovacao}
        agora={agora}
      />
    </Pagina>
  )
}
