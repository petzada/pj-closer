// Aviso ao usuário quando o monitor pausa os envios por proteção (recusas ou silêncio) e quando
// eles voltam. Em linguagem de leigo: o que aconteceu, que os envios voltam sozinhos em 24 horas
// num ritmo menor e o que ele pode fazer (`shared/aviso-de-protecao`).
//
// Dois canais, um de cada vez:
// - WhatsApp pessoal, pelo número do bot, para quem cadastrou um na Conta;
// - e-mail do login (`protecao_do_numero`, na fila de e-mails), quando o WhatsApp não serve: a
//   conta não tem WhatsApp pessoal (desde 17/11/2026 o onboarding não pede mais), ele é o próprio
//   número conectado (o bot nunca escreve para si mesmo), a conexão está caída ou o envio falhou.
//
// Uma vez por pausa e uma vez por retomada: quem chama só avisa na transição, que é atômica no
// banco (a pausa só é aplicada uma vez e a retomada só acontece uma vez). O e-mail tem ainda a
// chave única por conta, tipo da mudança e instante dela: avisar duas vezes a mesma mudança gera um
// e-mail só. Nunca falha a rotina: se nenhum canal der certo, fica o registro do Worker (a pausa
// continua visível na plataforma). No banimento o aviso é outro (`numero_banido`, no monitor).
//
// Cada vendedor da conta avisa pelo próprio número, e o texto leva o nome dele quando a conta tem
// mais de um (`shared/vendedores/nome.ts`).
//
// O motor de campanhas usa o mesmo aviso na pausa por restrição do WhatsApp (erro 463). Pelo
// WhatsApp esse aviso também pode voltar com 463 (o número não consegue iniciar conversa nem com o
// usuário): não há nova tentativa por ali, e o aviso segue por e-mail.
import type { D1Database } from '@cloudflare/workers-types'
import {
  textoDoAvisoDeProtecao,
  textoDoAvisoDeRestricao,
  type MudancaDaProtecao,
} from '../../../shared/aviso-de-protecao'
import type { IdConta } from '../../../shared/contratos/conta'
import type { Instante } from '../../../shared/contratos/tempo'
import { ErroDoProvedor, type ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { enfileirarSemFalhar } from '../../../shared/db/repos/emails/emails'
import { ehOMesmoCelular } from '../../../shared/numero-pessoal'
import { paraEnvio } from '../../../shared/whatsapp/numero'
import { vendedorPrincipalDa, type IdVendedor } from '../../../shared/contratos/vendedor'
import { comNomeDoVendedor, nomeDoVendedorNoAviso } from '../../../shared/vendedores/nome'

export { textoDoAvisoDeProtecao, textoDoAvisoDeRestricao, type MudancaDaProtecao }

/**
 * Avisa o usuário de uma mudança na pausa de proteção do vendedor (sem `vendedorId`, o principal).
 * `em` é o instante da mudança (o da pausa, o da retomada ou o da restrição): identifica o aviso,
 * para ele não se repetir. Nunca lança.
 */
export type AvisarUsuario = (
  contaId: IdConta,
  mudanca: MudancaDaProtecao,
  em: Instante,
  vendedorId?: IdVendedor,
) => Promise<void>

export type ResultadoDoAviso =
  /** Saiu no WhatsApp pessoal. */
  | 'enviado'
  /** Sem WhatsApp pessoal para onde mandar: foi para a fila de e-mails. */
  | 'sem_whatsapp_pessoal'
  /** Conexão caída, ou o WhatsApp pessoal é o próprio número conectado: fila de e-mails. */
  | 'conexao_caida'
  /** O próprio aviso voltou com o erro 463: sem nova tentativa no WhatsApp; fila de e-mails. */
  | 'restricao'
  /** O envio pelo WhatsApp falhou: fila de e-mails. */
  | 'falhou'

export interface DependenciasDoAviso {
  d1: D1Database
  /** Criado só quando há para quem mandar. */
  provedor(): Pick<ProvedorWhatsApp, 'enviarTexto'>
  /** Endereço da plataforma (`SITE_URL`). */
  siteUrl: string | null | undefined
}

/**
 * Chave do e-mail: a mesma mudança (conta, vendedor, tipo e instante) vira um e-mail só. A do
 * principal não leva o vendedor (a mesma de antes dos vendedores adicionais).
 */
export function chaveDoEmailDeProtecao(
  mudanca: MudancaDaProtecao,
  em: Instante,
  vendedor?: { contaId: IdConta; vendedorId: IdVendedor },
): string {
  const doAdicional =
    vendedor && vendedor.vendedorId !== vendedorPrincipalDa(vendedor.contaId)
      ? `:${vendedor.vendedorId}`
      : ''
  return `protecao:${mudanca.tipo}:${em}${doAdicional}`
}

async function peloWhatsApp(
  deps: DependenciasDoAviso,
  contaId: IdConta,
  mudanca: MudancaDaProtecao,
  vendedorId: IdVendedor,
): Promise<ResultadoDoAviso> {
  try {
    const conta = await repositorioDeContas(deps.d1, contaId).obter()
    const pessoal = conta?.whatsappPessoal?.trim()
    if (!pessoal) return 'sem_whatsapp_pessoal'
    // Pelo número do próprio vendedor: a pausa é dele.
    const conexao = await repositorioDeConexoes(deps.d1, contaId, vendedorId).obterAtiva()
    // O bot nunca escreve para o próprio número.
    if (conexao?.estado !== 'conectada' || ehOMesmoCelular(conexao.numero, pessoal))
      return 'conexao_caida'
    await deps.provedor().enviarTexto(conexao.instancia, {
      para: { telefone: paraEnvio(pessoal) },
      texto: comNomeDoVendedor(
        textoDoAvisoDeProtecao(mudanca, deps.siteUrl),
        await nomeDoVendedorNoAviso(deps.d1, contaId, vendedorId),
      ),
    })
    return 'enviado'
  } catch (erro) {
    if (erro instanceof ErroDoProvedor && erro.codigo === 'restricao_de_envio') {
      // O número do bot também não consegue escrever para o WhatsApp pessoal: não insiste.
      console.error(
        'saude: aviso ao usuário recusado pelo WhatsApp (erro 463); sem nova tentativa',
        {
          evento: 'saude_aviso_restricao',
          contaId,
          tipo: mudanca.tipo,
        },
      )
      return 'restricao'
    }
    console.error('saude: aviso de proteção ao usuário não saiu pelo WhatsApp', {
      contaId,
      tipo: mudanca.tipo,
      erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
    })
    return 'falhou'
  }
}

/**
 * Manda o aviso: pelo WhatsApp pessoal e, se não sair por lá, pelo e-mail da conta (fila de
 * e-mails, com a chave da mudança). Devolve o que aconteceu no WhatsApp; nunca lança.
 */
export async function enviarAvisoDeProtecao(
  deps: DependenciasDoAviso,
  contaId: IdConta,
  mudanca: MudancaDaProtecao,
  em: Instante = Date.now(),
  vendedorId: IdVendedor = vendedorPrincipalDa(contaId),
): Promise<ResultadoDoAviso> {
  const resultado = await peloWhatsApp(deps, contaId, mudanca, vendedorId)
  if (resultado !== 'enviado') {
    await enfileirarSemFalhar(
      deps.d1,
      contaId,
      {
        tipo: 'protecao_do_numero',
        chave: chaveDoEmailDeProtecao(mudanca, em, { contaId, vendedorId }),
        dados: { protecao: mudanca },
      },
      em,
    )
  }
  return resultado
}

export function avisarPeloWhatsApp(deps: DependenciasDoAviso): AvisarUsuario {
  return async (contaId, mudanca, em, vendedorId) => {
    await enviarAvisoDeProtecao(deps, contaId, mudanca, em, vendedorId)
  }
}
