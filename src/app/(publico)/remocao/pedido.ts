// O pedido da página pública de remoção (RF60): bloqueia na hora e registra o protocolo.
//
// - WhatsApp: entra em `bloqueios` (global), com o motivo `pedido`. Nenhuma conta aborda mais.
// - CNPJ: entra em `cnpjs_suprimidos` (global). A empresa sai da busca da Receita de todas as contas.
// - O pedido fica em `pedidos_de_remocao`, com o protocolo longo e o e-mail da confirmação.
//
// A resposta é a mesma para quem estava e para quem não estava na base ou já estava bloqueado: o
// resultado nunca diz se o número ou a empresa era conhecido. Repetir o pedido não quebra nada
// (o bloqueio e a supressão são idempotentes); só gera outro protocolo.
import type { D1Database } from '@cloudflare/workers-types'
import type { Instante } from '@shared/contratos/tempo'
import { suprimirCnpj } from '@shared/db/repos/protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios } from '@shared/db/repos/protecao/protecao'
import { repositorioDeRemocao } from '@shared/db/repos/remocao/remocao'

import type { Contato } from './entrada'

export async function registrarPedidoDeRemocao(
  d1: D1Database,
  pedido: { contato: Contato; email: string | null },
  agora: Instante,
): Promise<{ protocolo: string }> {
  const { contato, email } = pedido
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
      email,
    },
    agora,
  )
  return { protocolo: registrado.protocolo }
}
