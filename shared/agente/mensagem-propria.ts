// Primeira mensagem a partir do texto do próprio usuário (`AbordagemPropria`, decisão do fundador de
// 30/11/2026). Uma das versões é sorteada entre as que servem para a empresa (todas as variáveis com
// valor e o texto pronto dentro das regras) e:
// - no modo `exato`, sai como está, só com as variáveis trocadas;
// - no modo `variar` (revisto em 08/12/2026: clientes reclamaram que a reescrita da IA mudava demais
//   a mensagem), só a abertura muda, sem IA: a saudação, o jeito de chamar a empresa e o "tudo
//   bem?". O resto sai exatamente como o usuário escreveu. Texto que não começa com saudação sai
//   como está.
// Nenhuma versão serve para a empresa (variável sem valor, nome longo demais): a IA escreve no
// estilo da campanha, como nas campanhas sem mensagem própria.
import type { AbordagemPropria } from '../contratos/abordagem'
import type { IdDoModelo, ModeloDeIA, UsoDoModelo } from '../contratos/ia'
import type { Instante } from '../contratos/tempo'
import {
  preencherMensagem,
  problemasDoTextoProprio,
  saudacaoDaHora,
  type ValoresDaMensagem,
} from './modelo-de-mensagem'
import { USO_ZERO } from './modelos/precos'
import { ajustarArtigoDaEmpresa, comPreposicao, type OpcoesDoArtigo } from './nome-da-empresa'
import { gerarPrimeiraMensagem } from './primeira-mensagem'
import {
  generoDaEmpresa,
  nichoDoLead,
  nomeEhDoTitular,
  nomeNaConversa,
  primeiroNomeDoTitular,
  type LeadDoAgente,
} from './receita'
import type { PerfilParaOAgente } from '../contratos/agente'

export interface PedidoDeMensagemPropria {
  perfil: PerfilParaOAgente
  lead: LeadDoAgente
  abordagem: AbordagemPropria
  /** Estilo da campanha, usado só quando nenhuma versão serve para a empresa. */
  estilo: string
  /** Hora do envio, para a `{saudacao}`. */
  agora: Instante
  /** Sorteio da versão, de 0 (inclusive) a 1 (exclusive). Padrão: `Math.random`. */
  sortear?: () => number
  sinal?: AbortSignal
}

export interface MensagemPropria {
  texto: string
  modelo: IdDoModelo
  uso: UsoDoModelo
  /**
   * `propria`: o texto do usuário com a abertura variada (saudação e jeito de chamar a empresa). `propria_literal`: o texto do
   * usuário como está (modo exato, ou texto sem saudação no começo). `modelo` e `modelo_padrao`: nenhuma
   * versão servia e a IA escreveu no estilo da campanha.
   */
  origem: 'propria' | 'propria_literal' | 'modelo' | 'modelo_padrao'
  problemas: string[]
}

/**
 * Valores das variáveis para uma empresa. A `{empresa}` é o nome como se fala na conversa e o
 * `{nicho}` é o que o usuário buscou (a categoria do Google no lead antigo), em minúsculas, para
 * caber no meio da frase. MEI da Receita sem nome fantasia: o nome exibido é o nome completo do
 * titular, que o bot nunca escreve (R6.5); a `{empresa}` vira o primeiro nome dele.
 */
export function valoresDaEmpresa(lead: LeadDoAgente, agora: Instante): ValoresDaMensagem {
  return {
    saudacao: saudacaoDaHora(agora),
    empresa: (nomeEhDoTitular(lead) && primeiroNomeDoTitular(lead)) || nomeNaConversa(lead),
    nicho: nichoDoLead(lead)?.toLocaleLowerCase('pt-BR') || null,
    cidade: lead.cidade?.trim() || null,
  }
}

/**
 * Como acertar o artigo antes da `{empresa}` deste lead: o gênero do nome e, no MEI sem nome
 * fantasia, que a `{empresa}` é o nome de uma pessoa.
 */
export function artigoDoLead(lead: LeadDoAgente): OpcoesDoArtigo {
  return {
    genero: generoDaEmpresa(lead),
    pessoa: Boolean(nomeEhDoTitular(lead) && primeiroNomeDoTitular(lead)),
  }
}

/**
 * Versões prontas para a empresa: o artigo colado em `{empresa}` acertado (tema 9, item 3), as
 * variáveis preenchidas e dentro das regras. Sem `artigo`, o texto fica como o usuário escreveu.
 */
export function versoesProntas(
  abordagem: AbordagemPropria,
  valores: ValoresDaMensagem,
  artigo?: OpcoesDoArtigo,
): string[] {
  return abordagem.versoes.flatMap((versao) => {
    const comArtigo = artigo ? ajustarArtigoDaEmpresa(versao, artigo) : versao
    const pronta = preencherMensagem(comArtigo, valores)
    return pronta && problemasDoTextoProprio(pronta).length === 0 ? [pronta] : []
  })
}

/** Saudação no começo do texto: "Bom dia", "Oi", "Olá", "Opa", "E aí". */
const SAUDACAO_NO_INICIO = /^(bom dia|boa tarde|boa noite|ol[áa]|oi+|opa|e a[íi])(?!\p{L})/iu

/** "tudo bem?" e parecidos logo depois da saudação. */
const PERGUNTA_DE_CORTESIA =
  /^\s*[,!]?\s*(tudo bem|tudo bom|tudo certo|como vai|como v[ãa]o|como est[ãa]o)\s*\?/iu

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function sortearDe<T>(opcoes: readonly T[], sortear: () => number): T {
  return opcoes[Math.min(opcoes.length - 1, Math.floor(sortear() * opcoes.length))]!
}

/**
 * Varia só a abertura do texto já preenchido (decisão do fundador, 08/12/2026): a saudação ("Boa
 * tarde", "Oi", "Olá"), o jeito de chamar a empresa ("Salão Bela", "pessoal do Salão Bela") e a
 * pergunta de cortesia ("tudo bem?", "tudo certo?"). O resto sai exatamente como o usuário
 * escreveu. Sem IA. Texto que não começa com saudação, ou cuja abertura não termina numa pontuação
 * ou vírgula, sai como está (`null`).
 */
export function variarAbertura(
  texto: string,
  empresa: string | null,
  saudacaoDaHoraAtual: string,
  sortear: () => number,
  artigo: OpcoesDoArtigo = { genero: null },
): string | null {
  const saudacao = SAUDACAO_NO_INICIO.exec(texto)
  if (!saudacao) return null
  let resto = texto.slice(saudacao[0].length)
  let chamaAEmpresa = false
  if (empresa?.trim()) {
    const vocativo = new RegExp(
      String.raw`^\s*[,!]?\s*((pessoal|equipe|time|galera)\s+d[aoe]s?\s+)?${escaparRegex(empresa.trim())}(?!\p{L})`,
      'iu',
    ).exec(resto)
    if (vocativo) {
      chamaAEmpresa = true
      resto = resto.slice(vocativo[0].length)
    }
  }
  const cortesia = PERGUNTA_DE_CORTESIA.exec(resto)
  if (cortesia) resto = resto.slice(cortesia[0].length)
  let fim: string
  if (cortesia) fim = '?'
  else {
    const pontuacao = /^\s*([!.?])/.exec(resto)
    if (pontuacao) {
      fim = pontuacao[1]!
      resto = resto.slice(pontuacao[0].length)
    } else if (/^\s*,/.test(resto) || /^\s*\n/.test(resto) || !resto.trim()) {
      fim = ''
    } else return null
  }
  const ola = sortearDe([saudacaoDaHoraAtual, 'Oi', 'Olá'], sortear)
  const nome = empresa?.trim() ?? ''
  // "pessoal da/do" pelo gênero do nome, ou "pessoal da empresa" com gênero desconhecido (tema 9,
  // item 3). Nome de pessoa (MEI sem nome fantasia): só o nome.
  const chamado = chamaAEmpresa
    ? artigo.pessoa
      ? `, ${nome}`
      : sortearDe([`, ${nome}`, `, pessoal ${comPreposicao('de', nome, artigo.genero)}`], sortear)
    : ''
  let abertura: string
  if (cortesia) {
    abertura = `${ola}${chamado}, ${sortearDe(['tudo bem', 'tudo certo', 'como vai'], sortear)}?`
  } else if (fim) {
    const comCortesia = fim !== '?' && sortear() < 0.5
    abertura = comCortesia ? `${ola}${chamado}, tudo bem?` : `${ola}${chamado}${fim}`
  } else {
    abertura = `${ola}${chamado}`
  }
  return `${abertura}${resto}`
}

export async function gerarMensagemPropria(
  modelo: ModeloDeIA,
  pedido: PedidoDeMensagemPropria,
): Promise<MensagemPropria> {
  const valores = valoresDaEmpresa(pedido.lead, pedido.agora)
  const artigo = artigoDoLead(pedido.lead)
  const prontas = versoesProntas(pedido.abordagem, valores, artigo)
  if (prontas.length === 0) {
    return gerarPrimeiraMensagem(modelo, {
      perfil: pedido.perfil,
      lead: pedido.lead,
      estilo: pedido.estilo,
      sinal: pedido.sinal,
    })
  }
  const sorteio = (pedido.sortear ?? Math.random)()
  const original = prontas[Math.min(prontas.length - 1, Math.floor(sorteio * prontas.length))]!
  if (pedido.abordagem.modo === 'exato') {
    return {
      texto: original,
      modelo: modelo.id,
      uso: USO_ZERO,
      origem: 'propria_literal',
      problemas: [],
    }
  }
  const variada = variarAbertura(
    original,
    valores.empresa,
    valores.saudacao ?? saudacaoDaHora(pedido.agora),
    pedido.sortear ?? Math.random,
    artigo,
  )
  const pronta = variada && problemasDoTextoProprio(variada).length === 0 ? variada : null
  return {
    texto: pronta ?? original,
    modelo: modelo.id,
    uso: USO_ZERO,
    origem: pronta && pronta !== original ? 'propria' : 'propria_literal',
    problemas: [],
  }
}
