// Descida do Completo para o Essencial (decisões, seção 20): vale no fim do período pago. Não
// depende da chave `configuracoes.planos` (ela controla só a venda): quem está no Completo desce e
// desfaz a descida com a chave desligada. O `contaId` vem da sessão.
import type { D1Database } from '@cloudflare/workers-types'
import type { DecisaoDaDescida } from '@shared/assinatura/planos'
import type { IdConta } from '@shared/contratos/conta'
import type { Instante } from '@shared/contratos/tempo'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'

export interface DependenciasDaDescida {
  d1: D1Database
  contaId: IdConta
  agora: Instante
}

type MotivoDaDescida = Extract<DecisaoDaDescida, { pode: false }>['motivo']

const MOTIVOS: Record<MotivoDaDescida, string> = {
  assinatura_nao_permite: 'Sua assinatura não permite mudar de plano agora.',
  nao_e_completo: 'Você já está no plano Essencial.',
  ja_marcada: 'A mudança para o Essencial já está marcada.',
  sem_periodo: 'Sua assinatura não tem período pago em curso.',
  periodo_vencido:
    'Sua próxima cobrança já está em andamento. Você pode mudar de plano depois que ela sair.',
  pagamento_pendente: 'Já existe um pagamento em processamento. Aguarde alguns instantes.',
  pix_automatico:
    'No Pix Automático a mudança de plano ainda não está disponível. Fale com o suporte.',
}

/**
 * POST /api/assinatura/descida
 * 200 `{ descidaEm }`: o Completo segue até `descidaEm` (a próxima cobrança, que já sai no preço
 * do Essencial). 409 `{ motivo, erro }` (`nao_e_completo`, `ja_marcada`, `sem_periodo`,
 * `periodo_vencido`, `pagamento_pendente`, `assinatura_nao_permite`, `pix_automatico`) · 404 sem
 * assinatura.
 */
export async function pedirDescida(deps: DependenciasDaDescida): Promise<Response> {
  const decisao = await repositorioDeAssinaturas(deps.d1, deps.contaId).pedirDescidaParaOEssencial(
    deps.agora,
  )
  if (!decisao) return Response.json({ erro: 'Assinatura não encontrada.' }, { status: 404 })
  if (!decisao.pode) {
    return Response.json({ motivo: decisao.motivo, erro: MOTIVOS[decisao.motivo] }, { status: 409 })
  }
  return Response.json({ descidaEm: decisao.descidaEm })
}

/**
 * DELETE /api/assinatura/descida
 * Desfaz a descida marcada (antes da data dela). 200 `{ desfeita: true }` · 409 `{ erro }` quando
 * não há descida para desfazer.
 */
export async function desfazerDescida(deps: DependenciasDaDescida): Promise<Response> {
  const a = await repositorioDeAssinaturas(deps.d1, deps.contaId).desfazerDescidaDoPlano(deps.agora)
  if (!a || a.descidaDoPlanoEm !== null) {
    return Response.json({ erro: 'Não há mudança de plano marcada.' }, { status: 409 })
  }
  return Response.json({ desfeita: true })
}
