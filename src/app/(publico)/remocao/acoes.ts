'use server'

// Ação da página pública de remoção (RF60). Sem login: qualquer pessoa pede. O teto por IP só
// segura quem insiste (não é barreira exata: cada isolado conta à parte, `src/lib/limite.ts`).
import { headers } from 'next/headers'

import { ERROS_DA_REMOCAO } from '@/content/remocao'
import { ambiente } from '@/lib/ambiente'
import { limitador } from '@/lib/limite'
import { lerContato, lerEmail } from './entrada'
import { registrarPedidoDeRemocao } from './pedido'

export type EstadoDaRemocao =
  | { fase: 'inicio' }
  | {
      fase: 'invalido'
      contato: string
      email: string
      erroDoContato?: string
      erroDoEmail?: string
    }
  /** O pedido não foi gravado (banco fora do ar ou pedidos demais). Os campos voltam preenchidos. */
  | { fase: 'falha'; contato: string; email: string; mensagem?: string }
  | { fase: 'pronto'; protocolo: string; tipo: 'telefone' | 'cnpj'; formatado: string }

/** 10 pedidos a cada 10 minutos por IP. */
const limite = limitador(10, 10 * 60_000)

export async function pedirRemocao(
  _anterior: EstadoDaRemocao,
  formulario: FormData,
): Promise<EstadoDaRemocao> {
  const contatoDigitado = String(formulario.get('contato') ?? '').slice(0, 40)
  const emailDigitado = String(formulario.get('email') ?? '').slice(0, 254)

  const contato = lerContato(contatoDigitado)
  const email = lerEmail(emailDigitado)
  if (!contato.ok || !email.ok) {
    return {
      fase: 'invalido',
      contato: contatoDigitado,
      email: emailDigitado,
      erroDoContato: contato.ok ? undefined : contato.mensagem,
      erroDoEmail: email.ok ? undefined : email.mensagem,
    }
  }

  const ip = (await headers()).get('cf-connecting-ip') ?? 'sem-ip'
  if (!limite.permitir(ip)) {
    return {
      fase: 'falha',
      contato: contatoDigitado,
      email: emailDigitado,
      mensagem: ERROS_DA_REMOCAO.muitosPedidos,
    }
  }

  try {
    const { protocolo } = await registrarPedidoDeRemocao(
      ambiente().DB,
      { contato: contato.valor, email: email.valor },
      Date.now(),
    )
    return {
      fase: 'pronto',
      protocolo,
      tipo: contato.valor.tipo,
      formatado: contato.valor.formatado,
    }
  } catch (erro) {
    // Sem o que a pessoa digitou no log: telefone, CNPJ e e-mail são dados dela. O erro de consulta
    // traz os parâmetros depois de "params:", então só a primeira linha (a consulta) é registrada.
    const mensagem = erro instanceof Error ? erro.message : String(erro)
    console.error('pedido de remoção: falhou', {
      evento: 'pedido_de_remocao_falhou',
      erro: mensagem.split('\n')[0].slice(0, 200),
    })
    return { fase: 'falha', contato: contatoDigitado, email: emailDigitado }
  }
}
