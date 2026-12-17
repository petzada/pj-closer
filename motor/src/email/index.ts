// Módulo `email` do motor (T47): a cada minuto, envia os avisos por e-mail da fila (`emails`). Quem
// põe na fila são a cobrança (falha e vencimento), o monitor de saúde (queda, banimento e pausa de
// proteção de quem não tem WhatsApp pessoal para receber o aviso) e a passagem. Sem `MILLIONSEND_API_KEY`, os e-mails da fila
// ficam como `falhou` com o motivo, e o erro aparece no painel do motor; nada mais é afetado. No dev
// o e-mail fica desligado de propósito (AGENTS.md, "Deploy"): lá a falta da configuração não é erro e
// não vai ao Sentry.
//
// A rotina também põe na fila, antes de enviar, o aviso da renovação do plano anual (seção 17): 7
// dias antes da renovação, um por período (`shared/db/repos/emails/renovacao-anual.ts`).
//
// O `aviso` recebe o resultado da entrega de cada e-mail (webhook da MillionSend, #165), que decide
// a supressão de quem devolve sempre; a rotina também garante que o webhook esteja cadastrado
// (`webhook.ts`).
import { enfileirarAvisosDeRenovacaoAnual } from '../../../shared/db/repos/emails/renovacao-anual'
import { enviarEmailsPendentes, provedorDeEmailDoAmbiente } from '../../../shared/email'
import type { ModuloDoMotor } from '../modulo'
import { garantirWebhook, receberAvisoDaMillionSend } from './webhook'

export const modulo: ModuloDoMotor = {
  nome: 'email',

  async rotina({ ambiente, agora }) {
    await garantirWebhook(ambiente, agora)
    // Um problema na escolha das renovações não segura o envio da fila: vira erro da rotina no fim.
    const erros: string[] = []
    try {
      await enfileirarAvisosDeRenovacaoAnual(ambiente.DB, agora)
    } catch (erro) {
      erros.push(`renovação anual: ${erro instanceof Error ? erro.message : String(erro)}`)
    }
    const resumo = await enviarEmailsPendentes({
      d1: ambiente.DB,
      provedor: () => provedorDeEmailDoAmbiente(ambiente),
      siteUrl: ambiente.SITE_URL,
      agora,
      segredoDoDescadastro: ambiente.EMAIL_WEBHOOK_SECRET,
    })
    // No dev o e-mail é desligado de propósito: a falta da chave ou do remetente lá é o esperado.
    const esperado = ambiente.AMBIENTE === 'dev' ? resumo.semConfiguracao : null
    erros.push(...resumo.erros.filter((erro) => erro !== esperado))
    if (erros.length > 0) {
      throw new Error(`E-mails com problema: ${erros.join('; ')}`.slice(0, 500))
    }
  },

  async aviso(provedor, requisicao, contexto) {
    if (provedor !== 'millionsend') return new Response('não encontrado', { status: 404 })
    return receberAvisoDaMillionSend(requisicao, contexto)
  },
}
