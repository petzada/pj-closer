// Tratadores de `/api/equipe` (RF3, E1.3). Os `route.ts` só conferem a sessão e montam as
// dependências; os testes chamam direto, com o D1 em memória e o e-mail simulado. O `contaId` e o
// `usuarioId` saem sempre da sessão.
//
// POST /api/equipe/convites `{ email, papel? }` (`responsavel`, o padrão, ou `gestor`) → 200 `{ id, emailEnviado }`; 422 e-mail incompleto; 409 o
//      e-mail já está na equipe; 429 no limite de convites do dia (contando os reenvios). Só o
//      gestor.
// POST /api/equipe/convites/<id>/reenviar → 200 `{ id, emailEnviado }`; 404 convite que não está
//      mais pendente; 429 no limite do dia. Só o gestor.
// PUT  /api/equipe/whatsapp `{ whatsapp }` → 200 `{ whatsapp }` (só dígitos, com DDI); 422 não é
//      celular. O gestor e o responsável, cada um o próprio.
// Erro: `{ erro, codigo? }`.
import { z } from 'zod'
import {
  convidarResponsavel,
  informarWhatsapp,
  reenviarConvite,
  type DependenciasDoConvite,
  type RecusaDoConvite,
} from '@shared/conta/equipe'
import {
  idUsuarioDaConta,
  PAPEIS_NA_CONTA,
  type IdUsuarioDaConta,
} from '@shared/contratos/usuarios-da-conta'
import type { VisaoDosUsuarios } from '@shared/db/repos/conta/usuarios'
import { erro, erroComCodigo, lerCorpo } from '../../onboarding/_lib/http'

const STATUS_DA_RECUSA: Record<RecusaDoConvite, number> = {
  email_invalido: 422,
  ja_na_conta: 409,
  nao_encontrado: 404,
  limite_do_dia: 429,
}

const CORPO_DO_CONVITE = z.object({
  email: z.string({ error: 'Informe o e-mail.' }).max(300, 'Esse e-mail está incompleto.'),
  /** Sem ele, responsável. */
  papel: z.enum(PAPEIS_NA_CONTA).optional(),
})

const CORPO_DO_WHATSAPP = z.object({
  whatsapp: z.string({ error: 'Informe seu WhatsApp.' }).max(40, 'Confira o número.'),
})

const SEM_CACHE = { headers: { 'Cache-Control': 'no-store' } }

export async function convidar(
  requisicao: Request,
  dependencias: DependenciasDoConvite,
): Promise<Response> {
  const lido = await lerCorpo(requisicao, CORPO_DO_CONVITE)
  if (!lido.ok) return lido.resposta
  const resultado = await convidarResponsavel(dependencias, lido.dados.email, lido.dados.papel)
  if (!resultado.ok) {
    return erroComCodigo(STATUS_DA_RECUSA[resultado.recusa], resultado.recusa, resultado.mensagem)
  }
  return Response.json({ id: resultado.id, emailEnviado: resultado.emailEnviado }, SEM_CACHE)
}

export async function reenviar(id: string, dependencias: DependenciasDoConvite): Promise<Response> {
  if (!id) return erro(404, 'Esse convite não está mais pendente.')
  const resultado = await reenviarConvite(dependencias, idUsuarioDaConta(id))
  if (!resultado.ok) {
    return erroComCodigo(STATUS_DA_RECUSA[resultado.recusa], resultado.recusa, resultado.mensagem)
  }
  return Response.json({ id: resultado.id, emailEnviado: resultado.emailEnviado }, SEM_CACHE)
}

export async function salvarWhatsapp(
  requisicao: Request,
  dependencias: Parameters<typeof informarWhatsapp>[0] & {
    usuarioId: IdUsuarioDaConta
    visao: VisaoDosUsuarios
  },
): Promise<Response> {
  const lido = await lerCorpo(requisicao, CORPO_DO_WHATSAPP)
  if (!lido.ok) return lido.resposta
  const resultado = await informarWhatsapp(dependencias, lido.dados.whatsapp)
  if (!resultado.ok) return erro(422, resultado.mensagem, { whatsapp: resultado.mensagem })
  return Response.json({ whatsapp: resultado.whatsapp }, SEM_CACHE)
}
