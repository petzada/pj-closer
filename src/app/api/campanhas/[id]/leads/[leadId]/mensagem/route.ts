// "Ver mensagem" de uma empresa que espera na fila (tema 9, item 4):
// - POST: a mensagem que sai na vez dela (a salva ou uma prévia gerada, que conta no teto do dia);
// - PUT `{ texto }`: salva o texto do usuário no item;
// - DELETE: apaga o texto salvo (volta ao automático).
import { comAssinante } from '@/lib/sessao'
import { dependenciasDaSessao } from '../../../../../onboarding/_lib/dependencias'
import { apagarMensagem, salvarMensagem, verMensagem } from '../../../../mensagem-na-fila'

type Rota = { params: Promise<{ id: string; leadId: string }> }

export const POST = comAssinante<Rota>(async (_requisicao, sessao, { params }) => {
  const { id, leadId } = await params
  return verMensagem(dependenciasDaSessao(sessao), id, leadId)
})

export const PUT = comAssinante<Rota>(async (requisicao, sessao, { params }) => {
  const { id, leadId } = await params
  return salvarMensagem(requisicao, dependenciasDaSessao(sessao), id, leadId)
})

export const DELETE = comAssinante<Rota>(async (_requisicao, sessao, { params }) => {
  const { id, leadId } = await params
  return apagarMensagem(dependenciasDaSessao(sessao), id, leadId)
})
