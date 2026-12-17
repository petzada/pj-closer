// Dependências das rotas de convite a partir da sessão: o e-mail sai pela MillionSend
// (`provedorDeEmailDoAmbiente`); sem configuração (como no dev), o envio lança e o convite fica
// gravado com `emailEnviado: false`.
import type { DependenciasDoConvite } from '@shared/conta/equipe'
import { RESPONDER_PARA } from '@shared/email/textos'
import { provedorDeEmailDoAmbiente } from '@shared/email'
import type { Sessao } from '@/lib/sessao'

export function dependenciasDoConvite(sessao: Sessao): DependenciasDoConvite {
  return {
    d1: sessao.ambiente.DB,
    contaId: sessao.contaId,
    agora: Date.now(),
    siteUrl: sessao.ambiente.SITE_URL,
    quemConvidou: sessao.usuario.nome,
    async enviarEmail(email) {
      await provedorDeEmailDoAmbiente(sessao.ambiente).enviar({
        ...email,
        responderPara: email.responderPara ?? RESPONDER_PARA,
      })
    },
  }
}
