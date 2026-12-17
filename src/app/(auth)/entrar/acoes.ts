'use server'

// Ação da tela "Sua conta vai ser excluída" (`/entrar` com a conta marcada): desistir da exclusão
// dentro do prazo. A guarda é a própria sessão do login: a conta com exclusão pedida não passa por
// `exigirConta()` (ela vale como sem login), então a ação lê a conta por `contaEmExclusao()`, que
// tira o `contaId` da sessão.
import { repositorioDeExclusao } from '@shared/db/repos/exclusao/exclusao'
import { contaEmExclusao } from '@/lib/sessao'

export type ResultadoDeManter = { ok: true } | { ok: false; mensagem: string }

export async function manterConta(): Promise<ResultadoDeManter> {
  const conta = await contaEmExclusao()
  // Sem login ou já sem a marca (outra aba): a tela segue para o início, que decide.
  if (!conta) return { ok: true }
  try {
    await repositorioDeExclusao(conta.ambiente.DB, conta.contaId).manter(Date.now())
    return { ok: true }
  } catch (erro) {
    console.error('manter a conta: falhou', {
      evento: 'manter_conta_falhou',
      erro: erro instanceof Error ? erro.message.slice(0, 200) : String(erro).slice(0, 200),
    })
    return { ok: false, mensagem: 'Não deu para manter a conta agora. Tente de novo.' }
  }
}
