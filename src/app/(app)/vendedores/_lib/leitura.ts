// Leitura dos vendedores da conta para as telas (decisões, seção 16): a casca (pílula e folha "Seus
// vendedores"), a Conta, a página do vendedor e as faixas. Só no servidor; o `contaId` sai sempre
// da sessão, e o vendedor escolhido é conferido contra ela (`src/lib/vendedor-atual.ts`).
import 'server-only'
import type { D1Database } from '@cloudflare/workers-types'
import {
  avancarAdicional,
  MAXIMO_DE_ADICIONAIS,
  prazosDoVencido,
} from '@shared/assinatura/adicional'
import type { IdConta } from '@shared/contratos/conta'
import { ESTADOS_QUE_OCUPAM_VAGA } from '@shared/contratos/vendedor'
import { repositorioDeAdicionais, type Adicional } from '@shared/db/repos/adicionais/adicionais'
import {
  dadosDoAdicional,
  repositorioDeCobrancaDosAdicionais,
} from '@shared/db/repos/adicionais/cobranca'
import { modoDosVendedoresAdicionais } from '@shared/db/repos/adicionais/lancamento'
import { repositorioDeVendedores, type Vendedor } from '@shared/db/repos/vendedores/vendedores'
import type {
  MotivoDaCompraRecusada,
  ModoDosVendedoresAdicionais,
} from '@shared/assinatura/adicional'
import { vendedorAtual, vendedorDaPagina } from '@/lib/vendedor-atual'
import { numeroDoVendedorNaPilula } from '@/app/api/numero/_lib/situacao'
import type { CobrancaDoVendedor, OfertaDeVendedor, VendedorNaTela } from '@/lib/vendedores'

/**
 * O vendedor atual das telas: o do seletor (cookie), se ainda está em criação ou em uso; o
 * encerrado, ou o que saiu da conta, vira o principal.
 */
export async function vendedorDaTela(d1: D1Database, contaId: IdConta): Promise<Vendedor> {
  const escolhido = await vendedorDaPagina(d1, contaId)
  if (escolhido.estado !== 'encerrado') return escolhido
  return vendedorAtual(d1, contaId, null)
}

/** A cobrança como a tela mostra, com os prazos aplicados até `agora` (o banco pode estar atrás). */
export function cobrancaNaTela(adicional: Adicional, agora: number): CobrancaDoVendedor {
  const atual = avancarAdicional(dadosDoAdicional(adicional), agora).adicional
  const prazos = atual.estado === 'vencido' ? prazosDoVencido(atual, agora) : null
  return {
    adicionalId: adicional.id,
    origem: adicional.origem,
    estado: atual.estado,
    meio:
      adicional.meio === 'cartao' || adicional.meio === 'pix_automatico' ? adicional.meio : null,
    precoCentavos: adicional.precoCentavos,
    periodoAte: atual.periodoAte,
    proximaCobrancaEm: atual.proximaCobrancaEm,
    novaTentativaEm: atual.novaTentativaEm,
    // Passado o dia 3, ele não lê nem responde mais: só pagar traz de volta (até o dia 7).
    leituraAte: prazos && prazos.leituraAte > agora ? prazos.leituraAte : null,
    reativarAte: prazos?.reativarAte ?? null,
    canceladoEm: atual.canceladoEm,
    finalDoCartao: adicional.meio === 'cartao' ? adicional.finalDoCartao : null,
  }
}

async function naTela(
  d1: D1Database,
  contaId: IdConta,
  vendedor: Vendedor,
  adicional: Adicional | null,
  agora: number,
): Promise<VendedorNaTela> {
  const numero = await numeroDoVendedorNaPilula(d1, contaId, vendedor.id, agora)
  return {
    id: vendedor.id,
    nome: vendedor.nome,
    papel: vendedor.papel,
    criando: vendedor.estado === 'criando',
    numero: numero.estado,
    telefone: numero.numero,
    motivoDaPausa: numero.motivoDaPausa,
    cobranca: adicional ? cobrancaNaTela(adicional, agora) : null,
  }
}

/**
 * Os vendedores que a pessoa vê: o principal e os adicionais em criação ou em uso (o vencido fica,
 * para ler e responder). O encerrado, o apagado e a compra ainda não paga não aparecem.
 */
export async function lerVendedores(
  d1: D1Database,
  contaId: IdConta,
  agora: number = Date.now(),
): Promise<VendedorNaTela[]> {
  const [vendedores, adicionais] = await Promise.all([
    repositorioDeVendedores(d1, contaId).listar(),
    repositorioDeAdicionais(d1, contaId).listar(),
  ])
  const daVaga = new Map(adicionais.map((a) => [a.vendedorId as string, a]))
  const visiveis = vendedores.filter((v) => v.apagadoEm === null && v.estado !== 'encerrado')
  return Promise.all(visiveis.map((v) => naTela(d1, contaId, v, daVaga.get(v.id) ?? null, agora)))
}

/** Um vendedor já conferido contra a conta, como a tela mostra. */
export async function lerVendedor(
  d1: D1Database,
  contaId: IdConta,
  vendedor: Vendedor,
  agora: number = Date.now(),
): Promise<VendedorNaTela> {
  const adicional =
    vendedor.papel === 'adicional'
      ? await repositorioDeAdicionais(d1, contaId).doVendedor(vendedor.id)
      : null
  return naTela(d1, contaId, vendedor, adicional, agora)
}

export interface VendaDeVendedores {
  modo: ModoDosVendedoresAdicionais
  /** Por que a conta não compra agora (`null`: pode). */
  motivo: MotivoDaCompraRecusada | null
  /** Vagas de adicional ainda livres (0 a 2). */
  vagasLivres: number
}

/** A chave de lançamento, se a conta pode comprar e quantas vagas sobram. */
export async function lerVendaDeVendedores(
  d1: D1Database,
  contaId: IdConta,
  agora: number = Date.now(),
): Promise<VendaDeVendedores> {
  const [modo, motivo, vagas] = await Promise.all([
    modoDosVendedoresAdicionais(d1),
    repositorioDeCobrancaDosAdicionais(d1, contaId).motivoParaNaoComprar(agora),
    repositorioDeAdicionais(d1, contaId).listar(),
  ])
  const ocupadas = vagas.filter((a) =>
    (ESTADOS_QUE_OCUPAM_VAGA as readonly string[]).includes(
      avancarAdicional(dadosDoAdicional(a), agora).adicional.estado,
    ),
  ).length
  return { modo, motivo, vagasLivres: Math.max(0, MAXIMO_DE_ADICIONAIS - ocupadas) }
}

/**
 * O convite a contratar da folha "Seus vendedores" e da Conta. Com a chave desligada, `null`: nada
 * vende o adicional (seção 16, "Lançamento").
 */
export function ofertaDeVendedor(
  venda: VendaDeVendedores,
  quantosVendedores: number,
): OfertaDeVendedor | null {
  if (venda.modo === 'desligado') return null
  // O fundador não compra: a vaga dele sai do painel.
  if (venda.motivo === 'fundador') return null
  if (venda.motivo === 'teto' || venda.vagasLivres === 0) return { tipo: 'teto' }
  if (venda.motivo === 'assinatura_fora_do_dia') return { tipo: 'assinatura' }
  // Trial, sem assinatura e cancelamento pedido: o convite aparece e a tela de contratar explica.
  return { tipo: quantosVendedores <= 1 ? 'bloco' : 'linha', vagasLivres: venda.vagasLivres }
}
