// Página do vendedor (prancha 05; decisões, seção 16): nome, oferta, estilos, dias e horário,
// número e cobrança de UM vendedor. O id vem da URL e só vale depois de conferido contra a conta
// da sessão. Quem ainda está em criação vai para a criação.
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'

import { Pagina } from '@/components/base/pagina'
import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { acessoDaSessao, exigirContaPronta } from '@/lib/sessao'
import { vendedorDaConta } from '@/lib/vendedor-atual'
import type { RespostasDaEntrevista } from '@shared/agente/entrevista'
import { ehIdDeEstilo } from '@shared/agente/estilos'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { janelaDoVendedor } from '@shared/db/repos/vendedores/vendedores'
import { lerVendedor } from '../_lib/leitura'
import { PaginaDoVendedor } from './vendedor'

export const metadata: Metadata = { title: 'Vendedor' }

export default async function Vendedor({ params }: { params: Promise<{ vendedorId: string }> }) {
  const { vendedorId } = await params
  const sessao = await exigirContaPronta({
    assinatura: 'qualquer',
    voltar: `/vendedores/${encodeURIComponent(vendedorId)}`,
  })
  const { contaId, ambiente } = sessao
  const vendedor = await vendedorDaConta(ambiente.DB, contaId, vendedorId)
  if (!vendedor || vendedor.estado === 'encerrado') notFound()
  if (vendedor.estado === 'criando') redirect(`/vendedores/${vendedor.id}/criar`)

  const { agora } = dependenciasDaSessao(sessao)
  const [naTela, perfil, acesso] = await Promise.all([
    lerVendedor(ambiente.DB, contaId, vendedor, agora),
    repositorioDePerfil(ambiente.DB, contaId, vendedor.id).obter(),
    acessoDaSessao(sessao),
  ])

  return (
    <Pagina largura="estreita">
      <PaginaDoVendedor
        // Depois de remover ou desfazer, o servidor manda a cobrança nova.
        key={`${naTela.cobranca?.estado}:${naTela.cobranca?.canceladoEm}`}
        vendedor={naTela}
        assinaturaParada={acesso !== 'completo'}
        oferta={{
          respostas: (perfil?.respostas ?? {}) as RespostasDaEntrevista,
          texto: perfil?.texto ?? '',
          precoAPartirDeCentavos: perfil?.precoAPartirDeCentavos ?? null,
          portfolioUrl: perfil?.portfolioUrl ?? null,
          nomeDeApresentacao: perfil?.nomeDeApresentacao ?? null,
          estilos: (perfil?.estilos ?? []).filter(ehIdDeEstilo),
          whatsappPessoal: null,
          janela: janelaDoVendedor(vendedor),
          trilha: perfil?.trilha ?? null,
        }}
      />
    </Pagina>
  )
}
