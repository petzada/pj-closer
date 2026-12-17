// O que os passos do responsável recém-chegado leem (`equipe.html`, quadros 05 a 10): a empresa,
// o WhatsApp dele e se a agenda está conectada. Só o responsável abre os passos; o gestor convidado
// vai direto ao início (decisão do fundador).
import { exigirContaPronta, visaoDaSessao } from '@/lib/sessao'
import { repositorioDeAgendas } from '@shared/db/repos/agendas/agendas'
import { repositorioDeUsuariosDaConta } from '@shared/db/repos/conta/usuarios'

/**
 * A conexão do Google Agenda é do E6 (`/api/agenda/conectar`, E6.1). A rota devolve a pessoa ao
 * `voltar` (`/convite/agenda?voltou=1`) tanto quando conecta quanto quando falha, sem marca no
 * endereço: a página lê a agenda no banco e decide (conectada vai ao fim; senão, quadro 10).
 */
export const CONEXAO_DA_AGENDA_PRONTA = true

/** `voltar`: o caminho da própria página, para a volta depois de um aceite de termos novos. */
export async function lerPassosDoResponsavel(voltar: string) {
  const sessao = await exigirContaPronta({
    papeis: ['responsavel'],
    assinatura: 'qualquer',
    voltar,
  })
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
