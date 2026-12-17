// Os vendedores da conta como as telas os mostram (decisões, seção 16): a palavra do estado de cada
// um (na pílula, na folha "Seus vendedores" e na Conta), a faixa de quem está com problema e a
// linha da cobrança. Arquivo puro, sem banco: serve ao servidor e ao navegador. Quem lê do banco é
// `src/app/(app)/vendedores/_lib/leitura.ts`.
//
// O estado é sempre dito em palavra, nunca só na cor da bolinha (DESIGN.md, 06/12/2026).
import {
  PRECO_DO_ADICIONAL_CENTAVOS,
  type EstadoDoAdicional,
  type OrigemDoAdicional,
} from '@shared/contratos/vendedor'
import type { MotivoDePausa } from '@shared/contratos/campanha'

/** O estado do número, como a pílula mostra (`indicador-do-numero.tsx`). */
export type EstadoDoNumeroDoVendedor =
  'conectado' | 'conectando' | 'pausado' | 'desconectado' | 'bloqueado'

/** A cobrança do vendedor adicional, com os prazos já aplicados até a hora da leitura. */
export interface CobrancaDoVendedor {
  adicionalId: string
  origem: OrigemDoAdicional
  estado: EstadoDoAdicional
  meio: 'cartao' | 'pix_automatico' | null
  precoCentavos: number
  /** Fim do período pago (`null` na vaga liberada pela equipe). */
  periodoAte: number | null
  proximaCobrancaEm: number | null
  novaTentativaEm: number | null
  /** Vencido: até quando dá para ler e responder as conversas dele (dia 3; `null` depois dele). */
  leituraAte: number | null
  /** Vencido: até quando pagar traz ele de volta; depois, ele é apagado (dia 7). */
  reativarAte: number | null
  /** A pessoa removeu o vendedor: ele funciona até o fim do período pago. */
  canceladoEm: number | null
  /** Os 4 últimos dígitos do cartão do vendedor, quando o provedor já devolveu. */
  finalDoCartao: string | null
}

export interface VendedorNaTela {
  id: string
  nome: string
  papel: 'principal' | 'adicional'
  /** O adicional foi contratado e a pessoa ainda não terminou de montá-lo. */
  criando: boolean
  /** `null`: ainda sem número conectado. */
  numero: EstadoDoNumeroDoVendedor | null
  /** Só dígitos com DDI, ou `null`. */
  telefone: string | null
  motivoDaPausa: MotivoDePausa | null
  /** `null` no principal (vem com a assinatura). */
  cobranca: CobrancaDoVendedor | null
}

/** O convite a contratar que a folha "Seus vendedores" e a Conta mostram. */
export type OfertaDeVendedor =
  /** Um vendedor só: o convite em bloco escuro, com o preço. */
  | { tipo: 'bloco'; vagasLivres: number }
  /** Já tem adicional e cabe mais um: uma linha. */
  | { tipo: 'linha'; vagasLivres: number }
  /** Os 3 vendedores que cabem numa conta. */
  | { tipo: 'teto' }
  /** A assinatura não está em dia: primeiro ela, depois o vendedor. */
  | { tipo: 'assinatura' }

/** "R$ 29,90" ou "R$ 37" (sem os centavos quando o valor é inteiro). */
export function reaisDoVendedor(centavos: number): string {
  const reais = (centavos / 100).toFixed(2).replace('.', ',')
  return `R$ ${reais.endsWith(',00') ? reais.slice(0, -3) : reais}`
}

/**
 * O preço de quem contrata um vendedor agora (seção 21: R$ 29,90). O de quem já tem um vendedor é o
 * travado na compra (`CobrancaDoVendedor.precoCentavos`), que pode ser R$ 37.
 */
export const PRECO_DO_VENDEDOR = reaisDoVendedor(PRECO_DO_ADICIONAL_CENTAVOS)

/** A página de contratar mais um vendedor (folha "Seus vendedores", Conta e Início). */
export const ROTA_DE_CONTRATAR = '/vendedores/contratar'

export type Ponto = 'verde' | 'ambar' | 'vermelho' | 'cinza'

export const CLASSE_DO_PONTO: Record<Ponto, string> = {
  verde: 'bg-sinal-verde',
  ambar: 'bg-sinal-ambar',
  vermelho: 'bg-sinal-vermelho',
  cinza: 'bg-sinal-cinza',
}

const DIA = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

/** "20/12", no horário de Brasília (igual no servidor e no navegador). */
export function diaCurto(instante: number): string {
  return DIA.format(instante)
}

/** "Cartão final 1234", "Cartão de crédito" ou "Pix Automático". */
export function nomeDoMeio(
  meio: CobrancaDoVendedor['meio'],
  finalDoCartao: string | null = null,
): string {
  if (meio === 'pix_automatico') return 'Pix Automático'
  return finalDoCartao ? `Cartão final ${finalDoCartao}` : 'Cartão de crédito'
}

/** A página que paga o vendedor vencido ou a cobrança recusada no cartão (prancha 07). */
export function caminhoDoPagamento(vendedor: Pick<VendedorNaTela, 'id'>): string {
  return `/vendedores/${vendedor.id}/pagar`
}

/** O adicional parou por falta de pagamento (3 dias só para ler e responder). */
export function estaVencido(vendedor: VendedorNaTela): boolean {
  return vendedor.cobranca?.estado === 'vencido'
}

/** A pessoa removeu o vendedor e ele ainda está no período pago. */
export function foiRemovido(vendedor: VendedorNaTela): boolean {
  return vendedor.cobranca?.canceladoEm != null && vendedor.cobranca.estado === 'ativo'
}

/**
 * A bolinha e a palavra do vendedor. `assinaturaParada`: a assinatura da conta venceu e todos os
 * vendedores pararam juntos (a faixa da casca diz o motivo; aqui só a palavra).
 */
export function seloDoVendedor(
  vendedor: VendedorNaTela,
  assinaturaParada = false,
): { ponto: Ponto; palavra: string } {
  if (vendedor.criando) return { ponto: 'cinza', palavra: 'Terminando o cadastro' }
  if (assinaturaParada) return { ponto: 'ambar', palavra: 'Pausado · assinatura vencida' }
  if (estaVencido(vendedor)) return { ponto: 'vermelho', palavra: 'Vencido' }
  switch (vendedor.numero) {
    case 'bloqueado':
      return { ponto: 'vermelho', palavra: 'Bloqueado' }
    case 'desconectado':
      return { ponto: 'vermelho', palavra: 'Desconectado' }
    case 'conectando':
      return { ponto: 'ambar', palavra: 'Conectando…' }
    case 'pausado':
      return { ponto: 'ambar', palavra: 'Pausado' }
    case 'conectado':
      return { ponto: 'verde', palavra: 'Conectado' }
    default:
      return { ponto: 'cinza', palavra: 'Sem número' }
  }
}

/** Para onde leva o toque no vendedor: a criação, enquanto ele não está pronto; senão a página. */
export function caminhoDoVendedor(vendedor: Pick<VendedorNaTela, 'id' | 'criando'>): string {
  return vendedor.criando ? `/vendedores/${vendedor.id}/criar` : `/vendedores/${vendedor.id}`
}

/** A tela do número do vendedor (estado, conexão, pausa e troca de número). */
export function caminhoDoNumero(vendedor: Pick<VendedorNaTela, 'id' | 'criando'>): string {
  return vendedor.criando ? caminhoDoVendedor(vendedor) : `/vendedores/${vendedor.id}/numero`
}

export type SaidaDaFaixa =
  | { tipo: 'link'; rotulo: string; href: string }
  /** Abre o chat de suporte. */
  | { tipo: 'suporte'; rotulo: string }
  /** Ações que só a página do vendedor faz. */
  | { tipo: 'desfazer_remocao'; rotulo: string }
  | { tipo: 'retomar'; rotulo: string }

export interface FaixaDoVendedor {
  problema:
    | 'criando'
    | 'vencido'
    | 'cobranca_recusada'
    | 'suspenso'
    | 'bloqueado'
    | 'desconectado'
    | 'sem_numero'
    | 'pausado'
    | 'removido'
  /** A palavra do estado, em negrito, no começo da faixa. */
  titulo: string
  texto: string
  saida: SaidaDaFaixa | null
}

/**
 * A faixa do vendedor com problema (prancha 07), ou `null` se ele está em dia. Uma por vez, a mais
 * grave primeiro. A assinatura vencida não passa por aqui: a casca já mostra a faixa única dela, no
 * lugar das faixas de vendedor.
 */
export function faixaDoVendedor(vendedor: VendedorNaTela): FaixaDoVendedor | null {
  const { cobranca } = vendedor
  if (vendedor.criando) {
    return {
      problema: 'criando',
      titulo: 'Terminando o cadastro.',
      texto: `${vendedor.nome} só começa a puxar conversa depois de você terminar de montá-lo.`,
      saida: { tipo: 'link', rotulo: 'Continuar o cadastro', href: caminhoDoVendedor(vendedor) },
    }
  }
  if (cobranca?.estado === 'vencido') {
    const leitura = cobranca.leituraAte ? diaCurto(cobranca.leituraAte) : null
    const volta = cobranca.reativarAte ? diaCurto(cobranca.reativarAte) : null
    return {
      problema: 'vencido',
      titulo: 'Vencido.',
      texto: cobranca.leituraAte
        ? `Este vendedor parou. Pague para ele voltar. Você lê e responde as conversas dele até ${leitura}.`
        : volta
          ? `Este vendedor parou. Pague até ${volta} para ele voltar com a oferta, as campanhas e as conversas dele.`
          : 'Este vendedor parou. Pague para ele voltar.',
      saida:
        cobranca.origem === 'paga'
          ? {
              tipo: 'link',
              rotulo: `Pagar ${PRECO_DO_VENDEDOR}`,
              href: caminhoDoPagamento(vendedor),
            }
          : { tipo: 'suporte', rotulo: 'Falar com o suporte' },
    }
  }
  if (cobranca?.estado === 'em_tentativa') {
    const quando = cobranca.novaTentativaEm ? `, em ${diaCurto(cobranca.novaTentativaEm)}` : ''
    const cartao = cobranca.finalDoCartao
      ? `no cartão final ${cobranca.finalDoCartao}`
      : 'no cartão de crédito'
    return {
      problema: 'cobranca_recusada',
      titulo: 'Cobrança recusada.',
      texto:
        cobranca.meio === 'pix_automatico'
          ? `Ele segue enviando enquanto o banco tenta de novo${cobranca.novaTentativaEm ? `, até ${diaCurto(cobranca.novaTentativaEm)}` : ''}.`
          : `Ele segue enviando até a nova tentativa${quando}, ${cartao}.`,
      saida:
        cobranca.meio === 'cartao' && cobranca.canceladoEm === null
          ? { tipo: 'link', rotulo: 'Pagar agora', href: caminhoDoPagamento(vendedor) }
          : { tipo: 'link', rotulo: 'Ver a cobrança', href: `/vendedores/${vendedor.id}#cobranca` },
    }
  }
  if (vendedor.motivoDaPausa === 'administracao' && vendedor.numero === 'pausado') {
    return {
      problema: 'suspenso',
      titulo: 'Envios pausados pela equipe do PJ Closer.',
      texto: 'Só a equipe pode retomar. As conversas continuam.',
      saida: { tipo: 'suporte', rotulo: 'Falar com o suporte' },
    }
  }
  if (vendedor.numero === 'bloqueado') {
    return {
      problema: 'bloqueado',
      titulo: 'Bloqueado.',
      texto: 'O WhatsApp restringiu o número deste vendedor e os envios pararam.',
      saida: {
        tipo: 'link',
        rotulo: 'Conectar outro número',
        href: caminhoDoNumero(vendedor),
      },
    }
  }
  if (vendedor.numero === 'desconectado') {
    return {
      problema: 'desconectado',
      titulo: 'Desconectado.',
      texto: 'O WhatsApp deste vendedor caiu e os envios pararam.',
      saida: { tipo: 'link', rotulo: 'Conectar de novo', href: caminhoDoNumero(vendedor) },
    }
  }
  if (cobranca?.canceladoEm != null && cobranca.estado === 'ativo') {
    return {
      problema: 'removido',
      titulo: 'Removido.',
      texto: cobranca.periodoAte
        ? `Funciona até ${diaCurto(cobranca.periodoAte)}. Depois disso, a oferta e as campanhas dele são apagadas.`
        : 'Depois do fim do período, a oferta e as campanhas dele são apagadas.',
      saida:
        cobranca.meio === 'cartao'
          ? { tipo: 'desfazer_remocao', rotulo: 'Desfazer a remoção' }
          : null,
    }
  }
  if (vendedor.numero === null && vendedor.papel === 'adicional') {
    return {
      problema: 'sem_numero',
      titulo: 'Falta conectar o número.',
      texto: `${vendedor.nome} só começa a puxar conversa depois de conectar o WhatsApp dele.`,
      saida: { tipo: 'link', rotulo: 'Conectar o número', href: caminhoDoNumero(vendedor) },
    }
  }
  if (vendedor.numero === 'pausado') {
    if (vendedor.motivoDaPausa === 'usuario' || vendedor.motivoDaPausa === null) {
      return {
        problema: 'pausado',
        titulo: 'Pausado.',
        texto: 'Você pausou os envios deste vendedor. As conversas continuam.',
        saida: { tipo: 'retomar', rotulo: 'Retomar os envios' },
      }
    }
    // A cobrança tem a linha dela (`linhaDaCobranca`): a faixa não repete.
    if (
      vendedor.motivoDaPausa === 'assinatura' ||
      vendedor.motivoDaPausa === 'vendedor_fora_de_vigor'
    )
      return null
    return {
      problema: 'pausado',
      titulo: 'Pausado.',
      texto:
        'Ritmo seguro: o PJ Closer parou os envios deste vendedor para proteger o número, e eles voltam sozinhos. As conversas continuam.',
      saida: null,
    }
  }
  return null
}

/** A situação da cobrança numa linha (Conta e página do vendedor). `alerta` pede a cor do aviso. */
export function linhaDaCobranca(vendedor: VendedorNaTela): {
  texto: string
  alerta: 'atencao' | 'perigo' | null
} {
  const { cobranca } = vendedor
  if (!cobranca) return { texto: 'Vem com a assinatura', alerta: null }
  if (cobranca.origem === 'liberada') return { texto: 'Sem cobrança', alerta: null }
  if (cobranca.estado === 'vencido') {
    return {
      texto: cobranca.reativarAte
        ? `Vencido · pague até ${diaCurto(cobranca.reativarAte)} para ele voltar`
        : 'Vencido',
      alerta: 'perigo',
    }
  }
  if (cobranca.estado === 'em_tentativa') {
    return {
      texto: cobranca.novaTentativaEm
        ? `Cobrança recusada · nova tentativa em ${diaCurto(cobranca.novaTentativaEm)}`
        : 'Cobrança recusada',
      alerta: 'atencao',
    }
  }
  if (cobranca.canceladoEm != null) {
    return {
      texto: cobranca.periodoAte
        ? `Removido · funciona até ${diaCurto(cobranca.periodoAte)}`
        : 'Removido',
      alerta: null,
    }
  }
  return {
    texto: cobranca.proximaCobrancaEm
      ? `Próxima cobrança ${diaCurto(cobranca.proximaCobrancaEm)}`
      : `${PRECO_DO_VENDEDOR} por mês`,
    alerta: null,
  }
}

/** Dá para remover: só o adicional pago, ainda sem remoção pedida (a vaga liberada não tem). */
export function podeRemover(vendedor: VendedorNaTela): boolean {
  const { cobranca } = vendedor
  return (
    vendedor.papel === 'adicional' &&
    cobranca !== null &&
    cobranca.origem === 'paga' &&
    cobranca.canceladoEm === null &&
    (cobranca.estado === 'ativo' || cobranca.estado === 'em_tentativa')
  )
}
