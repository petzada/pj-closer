// Importar planilha (melhorias do feedback, tema 7): o usuário traz a própria lista de empresas e
// cria com ela uma campanha de planilha. A guarda é do servidor: só quem assina importa (a rota
// `/api/importacao` exige o mesmo).
import {
  VERSAO_DA_IMPORTACAO_DE_PLANILHA,
  ACEITE_DA_IMPORTACAO_DE_PLANILHA,
} from '@/content/legal/versoes'
import {
  MAXIMO_DE_EMPRESAS_POR_PLANILHA,
  MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA,
} from '@shared/contratos/planilha'
import { idVendedor } from '@shared/contratos/vendedor'
import { repositorioDeImportacao } from '@shared/db/repos/importacao/importacao'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { cabemNaFilaDeImportadas } from '@shared/planilha/importacao'
import { campanhasNaTela } from '@/app/api/busca/servico'
import type { SituacaoDaImportacao } from '@/app/api/importacao/tratadores'
import type { VendedorParaEscolher } from '@/app/(app)/buscar/janela-de-campanha'
import { Pagina } from '@/components/base/pagina'
import { exigirContaPronta } from '@/lib/sessao'
import { vendedoresDaTela } from '@/lib/vendedores-da-tela'
import { situacaoDaCampanha } from '../situacao'
import { TelaDeImportar } from './tela-de-importar'

export const metadata = { title: 'Importar planilha' }

export default async function ImportarPlanilha() {
  // Sem assinatura ativa, a guarda manda para `/assinar`. O `contaId` sai sempre da sessão.
  const { contaId, ambiente } = await exigirContaPronta({ voltar: '/campanhas/importar' })
  const importacao = repositorioDeImportacao(ambiente.DB, contaId)
  const [todos, campanhas, aceitou, esperando] = await Promise.all([
    vendedoresDaTela(ambiente.DB, contaId),
    campanhasNaTela(ambiente.DB, contaId),
    importacao.aceitou(VERSAO_DA_IMPORTACAO_DE_PLANILHA),
    importacao.importadasEsperando(),
  ])
  // Só quem está em vigor recebe empresas (desconectado ou pausado pode: a campanha espera).
  const emVigor = todos.filter((vendedor) => vendedor.emVigor && vendedor.removidoEm === null)
  const vendedores: VendedorParaEscolher[] = await Promise.all(
    emVigor.map(async (vendedor) => {
      const perfil = await repositorioDePerfil(
        ambiente.DB,
        contaId,
        idVendedor(vendedor.id),
      ).obter()
      return {
        id: vendedor.id,
        nome: vendedor.nome,
        numero: vendedor.numero,
        emFoco: campanhas.filter(
          (c) => c.vendedor.id === vendedor.id && situacaoDaCampanha(c) === 'em_foco',
        ).length,
        trilha: perfil?.trilha ?? null,
      }
    }),
  )
  // O mesmo que `GET /api/importacao` devolve: a tela pede de novo depois de importar.
  const situacao: SituacaoDaImportacao = {
    aceitou,
    textoDoAceite: ACEITE_DA_IMPORTACAO_DE_PLANILHA,
    maximoPorPlanilha: MAXIMO_DE_EMPRESAS_POR_PLANILHA,
    maximoEsperando: MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA,
    esperando,
    cabem: cabemNaFilaDeImportadas(esperando),
  }

  return (
    <Pagina largura="estreita">
      <TelaDeImportar situacao={situacao} vendedores={vendedores} />
    </Pagina>
  )
}
