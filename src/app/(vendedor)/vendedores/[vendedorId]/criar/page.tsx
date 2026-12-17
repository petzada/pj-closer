// Criação do vendedor adicional (prancha 04; decisões, seção 16), no desenho do onboarding: nome,
// o que ele vende, perfil de venda, estilo, dias e horário, aceite da oferta e o número. Termina
// com o vendedor passando de `criando` a `ativo`. Quem saiu no meio volta na etapa em que parou.
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'

import { numeroDoVendedorNaPilula } from '@/app/api/numero/_lib/situacao'
import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { exigirContaPronta } from '@/lib/sessao'
import { vendedorDaConta } from '@/lib/vendedor-atual'
import type { RespostasDaEntrevista } from '@shared/agente/entrevista'
import { ehIdDeEstilo, type IdDoEstilo } from '@shared/agente/estilos'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { janelaDoVendedor, repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { NOME_DO_VENDEDOR_NOVO } from '@shared/db/repos/adicionais/cobranca'
import { CriacaoDoVendedor } from './criacao'

export const metadata: Metadata = { title: 'Criar o vendedor' }

export default async function PaginaDeCriarOVendedor({
  params,
}: {
  params: Promise<{ vendedorId: string }>
}) {
  const { vendedorId } = await params
  const sessao = await exigirContaPronta({
    assinatura: 'qualquer',
    voltar: `/vendedores/${encodeURIComponent(vendedorId)}/criar`,
  })
  const { contaId, ambiente } = sessao
  // O id vem da URL: só vale depois de conferido contra a conta da sessão.
  const vendedor = await vendedorDaConta(ambiente.DB, contaId, vendedorId)
  if (!vendedor) notFound()
  if (vendedor.papel !== 'adicional') redirect(`/vendedores/${vendedor.id}`)
  if (vendedor.estado === 'encerrado') redirect('/inicio')

  const { agora } = dependenciasDaSessao(sessao)
  const [perfil, numero, principal] = await Promise.all([
    repositorioDePerfil(ambiente.DB, contaId, vendedor.id).obter(),
    numeroDoVendedorNaPilula(ambiente.DB, contaId, vendedor.id, agora),
    repositorioDeVendedores(ambiente.DB, contaId).principal(),
  ])
  const ativo = vendedor.estado === 'ativo'
  // Pronto e com número: não há mais o que criar.
  if (ativo && numero.estado !== null) redirect(`/vendedores/${vendedor.id}`)

  return (
    <CriacaoDoVendedor
      inicial={{
        id: vendedor.id,
        nome: vendedor.nome === NOME_DO_VENDEDOR_NOVO ? '' : vendedor.nome,
        trilha: perfil?.trilha ?? null,
        respostas: (perfil?.respostas ?? {}) as RespostasDaEntrevista,
        texto: perfil?.revisadoEm ? (perfil.texto ?? '') : '',
        estilo: (perfil?.estilos.find(ehIdDeEstilo) ?? null) as IdDoEstilo | null,
        janela: janelaDoVendedor(vendedor),
        horarioConfirmado: vendedor.contatoConfirmadoEm !== null,
        ofertaAceita: vendedor.ofertaAceitaEm !== null,
        ativo,
        nomeDoPrincipal: principal?.nome ?? 'seu vendedor principal',
      }}
    />
  )
}
