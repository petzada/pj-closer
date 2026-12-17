// "Ver mensagem" na fila da campanha (melhorias do feedback, tema 9, item 4): a conversa da tela
// com a rota `/api/campanhas/[id]/leads/[leadId]/mensagem` e a leitura de cada resposta. Fica fora
// do componente para a regra (o que cada status vira na tela) ter teste próprio.
import { problemasDaVersao } from '@shared/agente/modelo-de-mensagem'
import {
  LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA,
  type CodigoDoConflitoDaMensagemNaFila,
  type PreviaDaMensagemNaFila,
} from '@shared/contratos/campanha'
import { emAberto, sairParaODestinoDaRecusa } from '@/components/base/recusa'

export type MetodoDaMensagem = 'POST' | 'PUT' | 'DELETE'

/**
 * O que a resposta da rota vira na tela:
 * - `previa`: a mensagem (a salva ou a gerada agora);
 * - `automatica`: o texto salvo foi apagado;
 * - `campo`: o texto não passou nas regras (o erro vai no campo);
 * - `saiu`: a empresa não espera mais a primeira mensagem (ou sumiu da campanha): não dá para mudar;
 * - `perfil`: falta revisar o perfil de venda para o PJ Closer escrever;
 * - `teto`: as prévias de hoje acabaram;
 * - `falha`: não deu agora (escrita falhou, sem conexão): dá para tentar de novo.
 */
export type DesfechoDaMensagem =
  | { tipo: 'previa'; previa: PreviaDaMensagemNaFila }
  | { tipo: 'automatica' }
  | { tipo: 'campo'; erro: string }
  | { tipo: 'saiu'; erro: string }
  | { tipo: 'perfil'; erro: string }
  | { tipo: 'teto'; erro: string }
  | { tipo: 'falha'; erro: string }

export const SEM_CONEXAO =
  'Não conseguimos falar com o PJ Closer. Confira sua internet e tente de novo.'
const ERRO_NOSSO = 'Algo deu errado do nosso lado. Tente de novo em instantes.'

interface CorpoDaResposta extends Partial<PreviaDaMensagemNaFila> {
  erro?: string
  campos?: Record<string, string>
  codigo?: CodigoDoConflitoDaMensagemNaFila
}

/**
 * Lê a resposta da rota. Os dois 409 do "Ver mensagem" (perfil por revisar e empresa que já saiu)
 * se distinguem pelo `codigo`, nunca pela frase.
 */
export function desfechoDaResposta(
  metodo: MetodoDaMensagem,
  status: number,
  corpo: unknown,
): DesfechoDaMensagem {
  const dados = (typeof corpo === 'object' && corpo !== null ? corpo : {}) as CorpoDaResposta
  const erro = typeof dados.erro === 'string' && dados.erro ? dados.erro : ERRO_NOSSO

  if (status >= 200 && status < 300) {
    if (metodo === 'DELETE') return { tipo: 'automatica' }
    if (typeof dados.texto !== 'string' || typeof dados.itemId !== 'string') {
      return { tipo: 'falha', erro: ERRO_NOSSO }
    }
    return {
      tipo: 'previa',
      previa: {
        itemId: dados.itemId,
        texto: dados.texto,
        editado: dados.editado === true,
        salvoEm: typeof dados.salvoEm === 'number' ? dados.salvoEm : null,
        previasRestantesHoje:
          typeof dados.previasRestantesHoje === 'number' ? dados.previasRestantesHoje : 0,
      },
    }
  }
  if (status === 422) return { tipo: 'campo', erro: dados.campos?.texto ?? erro }
  if (status === 429) return { tipo: 'teto', erro }
  if (status === 409 && dados.codigo === 'perfil_por_revisar') return { tipo: 'perfil', erro }
  if (status === 409 || status === 404) return { tipo: 'saiu', erro }
  return { tipo: 'falha', erro }
}

/** Chama a rota da mensagem de uma empresa da fila. Nunca lança: todo fim vira um desfecho. */
export async function pedirMensagem(
  alvo: { campanhaId: string; leadId: string },
  metodo: MetodoDaMensagem,
  texto?: string,
): Promise<DesfechoDaMensagem> {
  const url = `/api/campanhas/${encodeURIComponent(alvo.campanhaId)}/leads/${encodeURIComponent(alvo.leadId)}/mensagem`
  let resposta: Response
  try {
    resposta = await fetch(url, {
      method: metodo,
      headers: texto === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: texto === undefined ? undefined : JSON.stringify({ texto }),
    })
  } catch {
    return { tipo: 'falha', erro: SEM_CONEXAO }
  }
  const corpo: unknown = await resposta.json().catch(() => null)
  // Falta assinatura, onboarding ou aceite: a página sai para o destino em vez de mostrar erro.
  if (!resposta.ok && sairParaODestinoDaRecusa(resposta.status, corpo)) return emAberto()
  return desfechoDaResposta(metodo, resposta.status, corpo)
}

/**
 * O problema do texto que o usuário quer salvar, pela mesma conferência da rota (vazio, variável
 * desconhecida, link, mais de 600 caracteres e as regras fixas), para o erro aparecer no campo sem
 * ida e volta. `null`: pode salvar.
 */
export function problemaDoTexto(texto: string): string | null {
  const limpo = texto.trim()
  if (!limpo) return 'Escreva a mensagem.'
  if (limpo.length > LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA) {
    return `Use no máximo ${LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA} caracteres.`
  }
  return problemasDaVersao(limpo)[0] ?? null
}

/** A partir de quantas prévias restantes a tela passa a dizer quantas sobram. */
export const PREVIAS_PARA_AVISAR = 5

/** "Você ainda pode ver 3 prévias hoje.", só quando estão acabando; senão, `null`. */
export function avisoDasPrevias(previa: PreviaDaMensagemNaFila): string | null {
  const restam = previa.previasRestantesHoje
  // Texto salvo não gasta prévia: o número não é assunto ali.
  if (previa.editado || restam > PREVIAS_PARA_AVISAR) return null
  if (restam <= 0) return 'Esta foi a última prévia de hoje. Amanhã tem mais.'
  return restam === 1
    ? 'Você ainda pode ver 1 prévia hoje.'
    : `Você ainda pode ver ${restam} prévias hoje.`
}

/** "08/12 às 14:05", no horário de Brasília. */
export function diaEHora(instante: number): string {
  const data = new Date(instante)
  const fuso = { timeZone: 'America/Sao_Paulo' } as const
  const dia = data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', ...fuso })
  const hora = data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', ...fuso })
  return `${dia} às ${hora}`
}
