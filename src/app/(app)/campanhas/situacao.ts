// Como a tela descreve uma campanha e a ordem entre elas. Funções puras, para a tela e os testes.
import type { EstadoDoEnvio } from '@shared/contratos/campanha'
import type { CampanhaNaTela, EmpresaDaCampanha } from '@/app/api/busca/tipos'

export type Situacao = 'em_foco' | 'na_fila' | 'pausada' | 'terminou'

/**
 * Campanha sem itens na fila terminou, mesmo que o estado gravado ainda seja "ativa". Ativa com
 * fila está em foco (recebe abordagens) ou na fila, esperando uma vaga de foco.
 */
export function situacaoDaCampanha({
  estado,
  andamento,
  emFoco,
}: Pick<CampanhaNaTela, 'estado' | 'emFoco'> & {
  andamento: Pick<CampanhaNaTela['andamento'], 'naFila'>
}): Situacao {
  if (estado === 'pausada') return 'pausada'
  if (estado === 'ativa' && andamento.naFila > 0) {
    return emFoco ? 'em_foco' : 'na_fila'
  }
  return 'terminou'
}

export const NOME_DA_SITUACAO: Record<Situacao, string> = {
  em_foco: 'Em foco',
  na_fila: 'Esperando vaga',
  pausada: 'Pausada',
  terminou: 'Terminou',
}

/** Por quantos dias a tela avisa que uma campanha entrou em foco sozinha. */
export const DIAS_DO_AVISO_DE_FOCO = 3

/** Campanhas que entraram em foco sozinhas há pouco: a tela avisa o usuário. */
export function entraramEmFocoSozinhas<
  C extends Pick<CampanhaNaTela, 'emFoco' | 'focoAutomaticoEm'>,
>(campanhas: C[], agora: number): C[] {
  const limite = agora - DIAS_DO_AVISO_DE_FOCO * 24 * 60 * 60 * 1000
  return campanhas.filter(
    (c) => c.emFoco && c.focoAutomaticoEm !== null && c.focoAutomaticoEm >= limite,
  )
}

/** Troca um item de lugar com o vizinho de cima (-1) ou de baixo (+1). Fora da lista, não muda. */
export function mover<Item extends { id: string }>(
  lista: Item[],
  id: string,
  direcao: -1 | 1,
): Item[] {
  const de = lista.findIndex((item) => item.id === id)
  const para = de + direcao
  if (de < 0 || para < 0 || para >= lista.length) return lista
  const nova = [...lista]
  ;[nova[de], nova[para]] = [nova[para], nova[de]]
  return nova
}

/**
 * Nova ordem da fila inteira quando só uma parte dela mudou de ordem (a aba de buscas ou a de
 * planilhas): as campanhas da parte trocam de lugar entre si, nas posições que já eram delas, e as
 * outras ficam onde estavam.
 */
export function reordenarDentro<Item extends { id: string }>(fila: Item[], parte: Item[]): Item[] {
  const daParte = new Set(parte.map((item) => item.id))
  let proxima = 0
  return fila.map((item) => (daParte.has(item.id) ? (parte[proxima++] ?? item) : item))
}

const NOME_DO_ENVIO: Record<EstadoDoEnvio, string> = {
  pendente: 'Na fila',
  enviando: 'Enviando agora',
  enviado: 'Abordada',
  falhou: 'Não deu para enviar',
  cancelado: 'Fora da fila',
}

const MOTIVO: Record<string, string> = {
  bloqueado: 'pediu para não receber mensagens',
  reservado: 'outra pessoa do PJ Closer abordou antes',
  sem_whatsapp: 'o número não tem mais WhatsApp',
  lead_respondeu: 'a empresa já respondeu',
  conversa_encerrada: 'a conversa foi encerrada',
  campanha_arquivada: 'a campanha foi arquivada',
  numero_trocado: 'você trocou de número',
  usuario_assumiu: 'você assumiu a conversa',
  fora_da_abordagem: 'a empresa saiu da abordagem: contador ou reprovada na validação do WhatsApp',
  regra_alterada: 'as regras de abordagem mudaram e a mensagem não saiu',
}

/** Texto do estado de uma empresa na campanha, com o motivo quando ela saiu da fila. */
export function estadoDaEmpresa(
  empresa: Pick<EmpresaDaCampanha, 'estado' | 'motivoDoCancelamento'>,
): string {
  const nome = NOME_DO_ENVIO[empresa.estado]
  const motivo = empresa.motivoDoCancelamento ? MOTIVO[empresa.motivoDoCancelamento] : undefined
  return empresa.estado === 'cancelado' && motivo ? `${nome}: ${motivo}` : nome
}

/** Empresas que a campanha já abordou ou ainda vai abordar: o total da barra de progresso. */
export function empresasDaCampanhaNoTotal(
  andamento: Pick<CampanhaNaTela['andamento'], 'naFila' | 'abordados'>,
): number {
  return andamento.naFila + andamento.abordados
}
