// Confirmação de um envio de resultado incerto.
//
// Quando o provedor estoura o tempo ou devolve erro de servidor, não dá para saber se a mensagem
// saiu (`conta.ts`, `aguardarConfirmacao`): o item fica em `enviando`, com o texto gravado, e o envio
// já conta no limite do dia e no intervalo. Duas coisas confirmam:
// - o eco do WhatsApp (aviso `mensagem_enviada`, tratado em `motor/src/avisos/processar.ts`): é
//   prova de envio, vale também para o item que já venceu como falha (`confirmarEnvioAguardando`);
// - a resposta do próprio lead, só para a ABORDAGEM que ainda está em espera
//   (`confirmarEnvioPelaResposta`).
// A confirmação conclui o resto do registro: item enviado, abordagem para o monitor de saúde e,
// quando o lead ainda não respondeu, a retomada seguinte.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../shared/contratos/conta'
import { MINUTO_MS, type Instante } from '../../../shared/contratos/tempo'
import {
  acordarEnvio,
  repositorioDeEnvio,
  type ItemDaFila,
} from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { repositorioDeConversas } from '../../../shared/db/repos/conversas/conversas'
import { proximoPassoSemResposta } from '../../../shared/regras'
import { repositorioDeVendedores } from '../../../shared/db/repos/vendedores/vendedores'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

/**
 * Quanto tempo um envio de resultado incerto (o provedor estourou o tempo ou devolveu erro de
 * servidor) espera a confirmação antes de ser dado como falho. O eco de um envio leva 15 segundos
 * para ser processado (`ATRASO_DO_ECO_S`) e o aviso que falha é entregue de novo pela fila por até
 * 15 minutos e meio; 15 minutos cobrem o caso normal com muita folga. Enquanto um envio aguarda, a
 * conta não inicia outro. O eco que chegar depois disso ainda conclui o envio; a resposta do lead,
 * não.
 */
export const PRAZO_DA_CONFIRMACAO_MS = 15 * MINUTO_MS

/** Conclui o registro de um envio incerto confirmado. Só a primeira chamada conclui. */
async function concluir(
  d1: D1Database,
  contaId: IdConta,
  item: ItemDaFila,
  confirmacao: { idProvedor: string | null; leadRespondeu: boolean },
  agora: Instante,
): Promise<boolean> {
  const conta = await repositorioDeContas(d1, contaId).obter()
  if (!conta) return false
  // O vendedor sai do item (que herdou o da campanha), nunca de "uma conexão da conta".
  const vendedorId = item.vendedorId
  // O envio vale desde o instante em que o provedor foi chamado (`pegoEm` do item em espera): as
  // retomadas contam a partir dele.
  const enviadoEm = item.pegoEm ?? agora
  const numero = item.tipo === 'abordagem' ? 0 : item.tipo === 'retomada_1' ? 1 : 2
  // Quem já respondeu não recebe retomada.
  const passo = proximoPassoSemResposta({
    retomadasFeitas: numero,
    ultimoInicioEm: enviadoEm,
    leadRespondeu: confirmacao.leadRespondeu,
    janela: await repositorioDeVendedores(d1, contaId).janela(vendedorId),
  })
  const conexao = await repositorioDeConexoes(d1, contaId, vendedorId).obterAtiva()
  const concluiu = await repositorioDeEnvio(d1, contaId, vendedorId).concluirAguardando({
    item,
    conexaoId: conexao?.id ?? null,
    idProvedor: confirmacao.idProvedor,
    enviadoEm,
    // O acompanhamento não agenda retomada nem conta como uma.
    proximaRetomada:
      passo.acao === 'retomar' && item.tipo !== 'acompanhamento'
        ? { tipo: passo.tipo, naoAntesDe: passo.naoAntesDe }
        : null,
  })
  if (!concluiu) return false
  if (numero > 0 && item.tipo !== 'acompanhamento' && item.conversaId)
    await repositorioDeConversas(d1, contaId).registrarRetomada(item.conversaId, agora)
  return true
}

/**
 * O WhatsApp confirmou (pelo eco) a mensagem iniciada pelo bot nesta conversa. Se havia um envio
 * incerto aguardando, ou já vencido sem confirmação (o eco é prova de que saiu), conclui o registro
 * dele e devolve `true`. Sem envio assim (o caso normal: o provedor respondeu a tempo), não faz
 * nada. Aguenta repetição. Não mexe na contagem do dia, que já foi feita na hora do envio.
 */
export async function confirmarEnvioAguardando(
  d1: D1Database,
  contaId: IdConta,
  conversaId: string,
  idProvedor: string | null,
  agora: Instante,
): Promise<boolean> {
  // A busca é pela conversa (de um vendedor só); o repositório do principal serve de porta.
  const item = await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).itemAguardando(
    conversaId,
  )
  if (!item) return false
  if (!(await concluir(d1, contaId, item, { idProvedor, leadRespondeu: false }, agora)))
    return false
  // Se o vendedor estava parado por envios incertos em série, a confirmação a põe de volta na vez
  // (não fura intervalo nem janela: o motor confere tudo de novo antes de enviar).
  await acordarEnvio(d1, contaId, item.vendedorId, agora)
  console.info('campanha: envio incerto confirmado pelo eco do WhatsApp', {
    evento: 'campanha_envio_confirmado_pelo_eco',
    contaId,
    envioId: item.id,
  })
  return true
}

/**
 * O lead escreveu numa conversa que tem uma ABORDAGEM de resultado incerto ainda em espera (dentro
 * do prazo): a resposta dele é a confirmação (respondeu, logo a mensagem chegou). Confirma a
 * mensagem pendente com o instante em que o provedor foi chamado, para ela ficar antes da resposta
 * no histórico, e conclui o envio, sem agendar retomada (ele já respondeu) e sem acordar a conta.
 * Quem chama processa a resposta do lead depois disto, já com a conversa "abordada". O eco que
 * chegar depois só grava o identificador da mensagem (`casarEcoPendente`).
 *
 * Fica de fora, de propósito:
 * - o item que já venceu como falha: a abordagem pode nunca ter saído (o WhatsApp recusou e o
 *   provedor devolveu erro de servidor), e o contato que escreve dias depois por conta própria não
 *   prova nada. A falha continua falha, e a mensagem dele segue o caminho da conversa sem abordagem;
 * - a retomada em espera: quem responde pode estar respondendo à abordagem, que já estava
 *   confirmada. A resposta não prova que a retomada chegou; ela segue esperando o eco e, sem ele,
 *   vence como falha, sem contar em `mensagensDoBot` nem em `retomadas`.
 *
 * `respostaAutomatica`: a mensagem do lead tem cara de resposta automática de atendimento
 * (`pareceRespostaAutomatica`). Ela confirma o envio do mesmo jeito (chegou, logo a abordagem
 * saiu), mas não é a pessoa respondendo: a 1ª retomada é agendada como em qualquer abordagem. Se
 * depois a conversa contar como respondida, a retomada é descartada na hora de sair
 * (`lead_respondeu`).
 */
export async function confirmarEnvioPelaResposta(
  d1: D1Database,
  contaId: IdConta,
  conversaId: string,
  agora: Instante,
  opcoes: { respostaAutomatica?: boolean } = {},
): Promise<boolean> {
  const item = await repositorioDeEnvio(
    d1,
    contaId,
    vendedorPrincipalDa(contaId),
  ).emEsperaDaConversa(conversaId)
  if (!item?.texto || item.tipo !== 'abordagem') return false
  const chamadoEm = item.pegoEm ?? agora
  if (agora - chamadoEm > PRAZO_DA_CONFIRMACAO_MS) return false
  await repositorioDeConversas(d1, contaId).confirmarPendenteIniciada(
    conversaId,
    item.texto,
    chamadoEm,
  )
  const leadRespondeu = !opcoes.respostaAutomatica
  if (!(await concluir(d1, contaId, item, { idProvedor: null, leadRespondeu }, agora))) return false
  console.info('campanha: envio incerto confirmado pela resposta do lead', {
    evento: 'campanha_envio_confirmado_pela_resposta',
    contaId,
    envioId: item.id,
  })
  return true
}
