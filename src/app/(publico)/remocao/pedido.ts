// O pedido da página pública de remoção (RF60): bloqueia na hora e registra o protocolo.
//
// - WhatsApp: entra em `bloqueios` (global), com o motivo `pedido`. Nenhuma conta aborda mais.
// - CNPJ: entra em `cnpjs_suprimidos` (global). A empresa sai das buscas novas da Receita de todas
//   as contas; isso não para as mensagens de quem já tem o contato (a página avisa).
// - O pedido fica em `pedidos_de_remocao`, com o protocolo longo. Nenhum e-mail é guardado.
//
// A resposta é a mesma para quem estava e para quem não estava na base ou já estava bloqueado: o
// resultado nunca diz se o número ou a empresa era conhecido. Repetir o pedido não quebra nada
// (o bloqueio e a supressão são idempotentes); só gera outro protocolo.
//
// TODO(#114, serial): o motivo próprio `pedido_publico` chega com o Turnstile; até lá valem os
// motivos que o contrato já tem (`pedido` e `pedido_de_apagamento`).
import type { D1Database } from '@cloudflare/workers-types'
import type { Instante } from '@shared/contratos/tempo'
import { suprimirCnpj } from '@shared/db/repos/protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios } from '@shared/db/repos/protecao/protecao'
import { repositorioDeRemocao } from '@shared/db/repos/remocao/remocao'

import type { Contato } from './entrada'

export async function registrarPedidoDeRemocao(
  d1: D1Database,
  pedido: { contato: Contato },
  agora: Instante,
): Promise<{ protocolo: string; recebidoEm: Instante }> {
  const { contato } = pedido
  // Primeiro o bloqueio, que é o que protege a pessoa: se o registro falhar depois, ela já está
  // fora da lista e o novo envio só repete o que já valeu.
  if (contato.tipo === 'telefone') {
    await repositorioDeBloqueios(d1).bloquear(contato.valor, 'pedido', null, agora)
  } else {
    await suprimirCnpj(d1, contato.valor, 'pedido_de_apagamento', agora)
  }
  const registrado = await repositorioDeRemocao(d1).registrar(
    {
      telefone: contato.tipo === 'telefone' ? contato.valor : null,
      cnpj: contato.tipo === 'cnpj' ? contato.valor : null,
      email: null,
    },
    agora,
  )
  return { protocolo: registrado.protocolo, recebidoEm: registrado.recebidoEm }
}
