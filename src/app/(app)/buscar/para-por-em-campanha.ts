// O que a folha de pôr em campanha precisa saber no servidor (seção 16): com mais de um vendedor
// em vigor, quem pode abordar (com o estado do número e as vagas em foco) e as campanhas de cada
// um. Com um vendedor só, a lista de vendedores vem vazia e a folha fica como sempre foi.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import { idVendedor } from '@shared/contratos/vendedor'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { campanhasNaTela } from '@/app/api/busca/servico'
import type { CampanhaNaTela } from '@/app/api/busca/tipos'
import { vendedoresDaTela } from '@/lib/vendedores-da-tela'
import { situacaoDaCampanha } from '../campanhas/situacao'
import type { CampanhaParaEscolher, VendedorParaEscolher } from './janela-de-campanha'
import { plural } from './selecao'

/** A linha de apoio da campanha na folha: onde ela está e quantas empresas esperam a vez. */
function apoioDaCampanha(campanha: CampanhaNaTela): string {
  const naFila = campanha.andamento.naFila
  switch (situacaoDaCampanha(campanha)) {
    case 'em_foco':
      return `Em foco · ${naFila} esperando a vez`
    case 'na_fila':
      return `Esperando vaga · ${plural(naFila, 'empresa', 'empresas')}`
    case 'pausada':
      return `Você pausou · ${naFila} esperando a vez`
    default:
      return 'Terminada'
  }
}

export async function paraPorEmCampanha(
  d1: D1Database,
  contaId: IdConta,
): Promise<{ campanhas: CampanhaParaEscolher[]; vendedores: VendedorParaEscolher[] }> {
  const [campanhas, todos] = await Promise.all([
    campanhasNaTela(d1, contaId),
    vendedoresDaTela(d1, contaId),
  ])
  // Só quem está em vigor recebe empresas (desconectado ou pausado pode: a campanha espera).
  const emVigor = todos.filter((vendedor) => vendedor.emVigor)
  if (emVigor.length <= 1) {
    return { campanhas: campanhas.map(({ id, nome }) => ({ id, nome })), vendedores: [] }
  }
  const trilhas = await Promise.all(
    emVigor.map(async (vendedor) => {
      const perfil = await repositorioDePerfil(d1, contaId, idVendedor(vendedor.id)).obter()
      return perfil?.trilha ?? null
    }),
  )
  return {
    campanhas: campanhas.map((campanha) => ({
      id: campanha.id,
      nome: campanha.nome,
      vendedorId: campanha.vendedor.id,
      apoio: apoioDaCampanha(campanha),
    })),
    vendedores: emVigor.map((vendedor, i) => ({
      id: vendedor.id,
      nome: vendedor.nome,
      numero: vendedor.numero,
      emFoco: campanhas.filter(
        (c) => c.vendedor.id === vendedor.id && situacaoDaCampanha(c) === 'em_foco',
      ).length,
      trilha: trilhas[i] ?? null,
    })),
  }
}
