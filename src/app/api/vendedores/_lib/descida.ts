// A escolha dos agentes na descida de plano (`design/telas/descida-de-plano.html`). O `contaId`
// vem da sessão; os agentes escolhidos, do corpo, e são conferidos contra a conta.
import { z } from 'zod'
import {
  ErroDaDescida,
  salvarEscolhaDaDescida,
  visaoDaDescida,
  type DependenciasDaDescida,
  type VisaoDaDescida,
} from '@shared/agentes/descida'
import type { IdVendedor } from '@shared/contratos/vendedor'
import { erro, erroComCodigo, lerCorpo } from '../../onboarding/_lib/http'
import type { Dependencias } from '../../onboarding/_lib/dependencias'

export type DependenciasDaRotaDaDescida = Pick<Dependencias, 'd1' | 'contaId' | 'agora'> &
  DependenciasDaDescida

export const SEM_DESCIDA = 'Não há mudança de plano marcada.'

/** GET /api/vendedores/descida: 200 com a visão da descida · 404 sem descida marcada. */
export async function verDescida(deps: DependenciasDaRotaDaDescida): Promise<Response> {
  const visao = await visaoDaDescida(deps.d1, deps.contaId, deps.agora, deps)
  if (!visao) return erro(404, SEM_DESCIDA)
  return Response.json(visao)
}

const esquemaDaEscolha = z.object({
  ficam: z
    .array(z.string().min(1).max(100), { error: 'Escolha os agentes que ficam.' })
    .max(100, 'Escolha os agentes que ficam.'),
})

/** "1 agente", "2 agentes". */
function agentes(n: number): string {
  return n === 1 ? '1 agente' : `${n} agentes`
}

/** A frase do quadro 06: quantos foram marcados, quantas vagas sobram e quantos desmarcar. */
export function mensagemDePassouDasVagas(visao: VisaoDaDescida, marcados: number): string {
  const sobram = Math.max(0, visao.vagas - 1)
  const principal = visao.agentes.find((a) => a.principal)?.nome ?? 'O principal'
  const vagas = sobram === 1 ? 'sobra 1 vaga' : `sobram ${sobram} vagas`
  return (
    `Você marcou ${agentes(marcados)} e ${vagas}. ${principal}, que é o principal, ocupa uma ` +
    `das ${visao.vagas}. Desmarque ${marcados - sobram} para continuar.`
  )
}

/**
 * PUT /api/vendedores/descida `{ ficam: [id] }` (sem o principal). 200 com a visão já com a escolha ·
 * 409 `codigo` `passa_das_vagas`, `fora_do_prazo`, `inclui_o_principal` ou `agente_invalido`
 * (nada é gravado) · 404 sem descida · 503 enquanto a escolha não tem onde ser gravada.
 */
export async function escolherNaDescida(
  requisicao: Request,
  deps: DependenciasDaRotaDaDescida,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaEscolha)
  if (!corpo.ok) return corpo.resposta
  const ficam = [...new Set(corpo.dados.ficam)] as IdVendedor[]
  let resultado: Awaited<ReturnType<typeof salvarEscolhaDaDescida>>
  try {
    resultado = await salvarEscolhaDaDescida(deps.d1, deps.contaId, ficam, deps.agora, deps)
  } catch (falha) {
    if (falha instanceof ErroDaDescida) return erro(503, falha.message)
    throw falha
  }
  if (resultado.ok) return Response.json(resultado.visao)
  switch (resultado.problema) {
    case 'sem_descida':
      return erro(404, SEM_DESCIDA)
    case 'fora_do_prazo':
      return erroComCodigo(
        409,
        'fora_do_prazo',
        'A escolha só pode mudar até a véspera da mudança de plano.',
      )
    case 'inclui_o_principal':
      return erroComCodigo(
        409,
        'inclui_o_principal',
        'O principal sempre fica e não entra na escolha.',
      )
    case 'agente_invalido':
      return erroComCodigo(
        409,
        'agente_invalido',
        'Um dos agentes escolhidos não está mais na conta. Recarregue a página.',
      )
    case 'passa_das_vagas': {
      const visao = await visaoDaDescida(deps.d1, deps.contaId, deps.agora, deps)
      if (!visao) return erro(404, SEM_DESCIDA)
      return erroComCodigo(409, 'passa_das_vagas', mensagemDePassouDasVagas(visao, ficam.length))
    }
  }
}
