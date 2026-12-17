'use server'

// Ação da página pública de remoção (RF60). Sem login: qualquer pessoa pede.
import { headers } from 'next/headers'

import { ERROS_DA_REMOCAO } from '@/content/remocao'
import { ambiente } from '@/lib/ambiente'
import { limitador } from '@/lib/limite'
import { lerContato } from './entrada'
import { registrarPedidoDeRemocao } from './pedido'

export type EstadoDaRemocao =
  | { fase: 'inicio' }
  | { fase: 'invalido'; contato: string; erroDoContato: string }
  /** O pedido não foi gravado (banco fora do ar ou pedidos demais). O campo volta preenchido. */
  | { fase: 'falha'; contato: string; mensagem?: string }
  | {
      fase: 'pronto'
      protocolo: string
      /** Data e hora do pedido, no horário de Brasília, já por extenso. */
      recebidoEm: string
      tipo: 'telefone' | 'cnpj'
      formatado: string
    }

/**
 * Teto provisório: 10 pedidos a cada 10 minutos por IP. Não é barreira exata (cada isolado conta à
 * parte, `src/lib/limite.ts`); só segura quem insiste.
 */
const limite = limitador(10, 10 * 60_000)

/**
 * PONTO DE ENCAIXE DO ANTI-ABUSO (issue serial #114, Turnstile).
 *
 * Hoje só o teto por IP acima. A #114 troca o corpo desta função pela conferência do Turnstile: o
 * formulário (`formulario.tsx`) passa a mandar o campo `cf-turnstile-response`, e esta função o
 * recebe (o `FormData`) e confere no servidor antes de qualquer escrita no banco. Devolver `false`
 * recusa o pedido com a mensagem de falha, sem gravar nada.
 */
async function pedidoPermitido(): Promise<boolean> {
  const ip = (await headers()).get('cf-connecting-ip') ?? 'sem-ip'
  return limite.permitir(ip)
}

export async function pedirRemocao(
  _anterior: EstadoDaRemocao,
  formulario: FormData,
): Promise<EstadoDaRemocao> {
  const contatoDigitado = String(formulario.get('contato') ?? '').slice(0, 40)

  const contato = lerContato(contatoDigitado)
  if (!contato.ok) {
    return { fase: 'invalido', contato: contatoDigitado, erroDoContato: contato.mensagem }
  }

  if (!(await pedidoPermitido())) {
    return { fase: 'falha', contato: contatoDigitado, mensagem: ERROS_DA_REMOCAO.muitosPedidos }
  }

  try {
    const { protocolo, recebidoEm } = await registrarPedidoDeRemocao(
      ambiente().DB,
      { contato: contato.valor },
      Date.now(),
    )
    return {
      fase: 'pronto',
      protocolo,
      recebidoEm: new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'America/Sao_Paulo',
      }).format(recebidoEm),
      tipo: contato.valor.tipo,
      formatado: contato.valor.formatado,
    }
  } catch (erro) {
    // Sem o que a pessoa digitou no log: telefone e CNPJ são dados dela. O erro de consulta traz
    // os parâmetros depois de "params:", então só a primeira linha (a consulta) é registrada.
    const mensagem = erro instanceof Error ? erro.message : String(erro)
    console.error('pedido de remoção: falhou', {
      evento: 'pedido_de_remocao_falhou',
      erro: mensagem.split('\n')[0].slice(0, 200),
    })
    return { fase: 'falha', contato: contatoDigitado }
  }
}
