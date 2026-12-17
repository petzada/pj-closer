// O que os passos do responsável recém-chegado leem (`equipe.html`, quadros 05 a 10): a empresa,
// o WhatsApp dele e se a agenda está conectada. Só o responsável abre os passos; o gestor convidado
// vai direto ao início (decisão do fundador).
import { exigirConta, visaoDaSessao } from '@/lib/sessao'
import { repositorioDeAgendas } from '@shared/db/repos/agendas/agendas'
import { repositorioDeUsuariosDaConta } from '@shared/db/repos/conta/usuarios'

export async function lerPassosDoResponsavel() {
  const sessao = await exigirConta({ papeis: ['responsavel'] })
  const visao = visaoDaSessao(sessao)
  const [eu, agendas] = await Promise.all([
    repositorioDeUsuariosDaConta(sessao.ambiente.DB, sessao.contaId, visao).obter(sessao.usuarioId),
    repositorioDeAgendas(sessao.ambiente.DB, sessao.contaId, visao).listar(),
  ])
  const agenda = agendas.find((a) => a.responsavelId === sessao.usuarioId) ?? null
  return {
    empresa: sessao.conta.razaoSocial ?? null,
    email: sessao.usuario.email,
    whatsapp: eu?.whatsapp ?? null,
    agendaConectada: agenda?.estado === 'conectada',
    emailDaAgenda: agenda?.email ?? sessao.usuario.email,
  }
}
