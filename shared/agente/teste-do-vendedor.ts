// "Testar meu vendedor" (melhorias do feedback, tema 3, item 4; contrato em
// `shared/contratos/teste-do-vendedor.ts`). O usuário faz o papel do lead e o vendedor responde com
// as MESMAS funções do motor: a abertura sai de `gerarMensagemPropria`/`gerarPrimeiraMensagem` (como
// em `motor/src/campanha/conta.ts`) e a resposta sai de `decidirResposta` (como em
// `motor/src/avisos/responder.ts`), com o perfil, o "Como eu falo", o ensino, o estilo da campanha e
// as mesmas travas e verificações de saída. Nada aqui grava conversa, lead ou passagem nem envia
// WhatsApp: o módulo só lê o que recebe e devolve texto.
//
// O histórico vem do navegador a cada pedido. O servidor só aceita os dois papéis do contrato
// (`lead` e `vendedor`): não existe mensagem "do sistema" nem da pessoa responsável no teste.
import type { MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import type { AbordagemPropria } from '../contratos/abordagem'
import type { ModeloDeIA } from '../contratos/ia'
import { MINUTO_MS, type Instante } from '../contratos/tempo'
import {
  MAXIMO_DE_MENSAGENS_NO_TESTE,
  type MensagemDoTeste,
  type RespostaDoVendedorNoTeste,
} from '../contratos/teste-do-vendedor'
import { decidirResposta, type AcaoDaDecisao } from './decisao'
import { ESTILO_PADRAO } from './estilos'
import { gerarMensagemPropria } from './mensagem-propria'
import { gerarPrimeiraMensagem } from './primeira-mensagem'
import type { LeadDoAgente } from './receita'

/** Empresa de exemplo que recebe a abordagem do teste (escolhida pelo usuário ou a padrão). */
export interface EmpresaDeExemplo {
  nome: string
  nicho: string
  cidade: string
}

/** Tamanho máximo de cada campo da empresa de exemplo. */
export const LIMITE_DA_EMPRESA_DE_EXEMPLO = 80

/** A empresa de exemplo quando o usuário não escolhe nenhuma e a campanha não diz nicho e cidade. */
export const EMPRESA_DE_EXEMPLO_PADRAO: EmpresaDeExemplo = {
  nome: 'Bella Estética',
  nicho: 'estética',
  cidade: 'Campinas',
}

/**
 * A empresa do teste: a escolhida pelo usuário; sem ela, o nicho e a cidade da campanha (com um nome
 * de exemplo para o nicho) ou a padrão.
 */
export function empresaDoTeste(
  escolhida: Partial<EmpresaDeExemplo> | null | undefined,
  campanha: { nicho: string | null; cidade: string | null } | null,
): EmpresaDeExemplo {
  const nichoDaCampanha = campanha?.nicho?.trim() || null
  const padrao: EmpresaDeExemplo = nichoDaCampanha
    ? {
        nome: `${nichoDaCampanha.charAt(0).toUpperCase()}${nichoDaCampanha.slice(1)} Central`,
        nicho: nichoDaCampanha,
        cidade: campanha?.cidade?.trim() || EMPRESA_DE_EXEMPLO_PADRAO.cidade,
      }
    : EMPRESA_DE_EXEMPLO_PADRAO
  return {
    nome: escolhida?.nome?.trim() || padrao.nome,
    nicho: escolhida?.nicho?.trim() || padrao.nicho,
    cidade: escolhida?.cidade?.trim() || padrao.cidade,
  }
}

/**
 * O lead do teste, como o motor monta o lead do Google (`leadParaOAgente`): sem site, para o perfil
 * que vende site ouvir a abordagem mais comum, e sem nota nem avaliações (a ficha não existe).
 */
export function leadDoTeste(empresa: EmpresaDeExemplo): LeadDoAgente {
  return {
    nome: empresa.nome,
    categoria: empresa.nicho,
    cidade: empresa.cidade,
    temSite: false,
    classificacaoDeSite: 'sem_site',
    nomeNaConversa: empresa.nome,
    nichoDaBusca: empresa.nicho,
  }
}

/** Estilo e mensagem própria de quem é testado: a campanha escolhida ou o estilo do vendedor. */
export interface TomDoTeste {
  /** `campanhas.estilo`, ou o primeiro estilo escolhido no perfil, ou o padrão. */
  estilo: string
  /** `campanhas.abordagem_propria`; `null` sem campanha ou quando a IA escreve no estilo. */
  abordagemPropria: AbordagemPropria | null
}

export function tomDoTeste(
  campanha: { estilo: string; abordagemPropria: AbordagemPropria | null } | null,
  estilosDoPerfil: readonly string[] | null | undefined,
): TomDoTeste {
  if (campanha) return { estilo: campanha.estilo, abordagemPropria: campanha.abordagemPropria }
  return { estilo: estilosDoPerfil?.[0] ?? ESTILO_PADRAO, abordagemPropria: null }
}

/**
 * Converte a conversa de teste no histórico do agente: `lead` é o lead e `vendedor` é o bot. Só as
 * últimas `MAXIMO_DE_MENSAGENS_NO_TESTE` mensagens (com a nova) entram. As mensagens ficam a um
 * minuto uma da outra, terminando em `agora`: para as travas, a conversa de teste é de hoje.
 */
export function historicoDoTeste(
  historico: readonly MensagemDoTeste[],
  texto: string,
  agora: Instante,
): MensagemDoHistorico[] {
  const todas = [...historico, { autor: 'lead' as const, texto }].slice(
    -MAXIMO_DE_MENSAGENS_NO_TESTE,
  )
  return todas.map((mensagem, i) => ({
    id: `teste-${i}`,
    autor: mensagem.autor === 'lead' ? 'lead' : 'bot',
    tipo: 'texto',
    texto: mensagem.texto,
    criadoEm: agora - (todas.length - 1 - i) * MINUTO_MS,
  }))
}

export interface PedidoDeAberturaDoTeste {
  perfil: PerfilParaOAgente
  empresa: EmpresaDeExemplo
  tom: TomDoTeste
  agora: Instante
  sinal?: AbortSignal
}

/** A abordagem que o vendedor mandaria à empresa de exemplo, pela mesma função do envio. */
export async function gerarAberturaDoTeste(
  modelo: ModeloDeIA,
  pedido: PedidoDeAberturaDoTeste,
): Promise<string> {
  const comum = {
    perfil: pedido.perfil,
    lead: leadDoTeste(pedido.empresa),
    estilo: pedido.tom.estilo,
    sinal: pedido.sinal,
  }
  const gerada = pedido.tom.abordagemPropria
    ? await gerarMensagemPropria(modelo, {
        ...comum,
        abordagem: pedido.tom.abordagemPropria,
        agora: pedido.agora,
      })
    : await gerarPrimeiraMensagem(modelo, comum)
  return gerada.texto
}

export interface PedidoDeRespostaDoTeste {
  perfil: PerfilParaOAgente
  empresa: EmpresaDeExemplo
  tom: TomDoTeste
  historico: readonly MensagemDoTeste[]
  texto: string
  agora: Instante
  sinal?: AbortSignal
}

/** O que o vendedor faria com a mensagem nova, pela mesma decisão do motor, sem executar nada. */
export async function responderNoTeste(
  modelo: ModeloDeIA,
  pedido: PedidoDeRespostaDoTeste,
): Promise<RespostaDoVendedorNoTeste> {
  const decisao = await decidirResposta(modelo, {
    perfil: pedido.perfil,
    lead: leadDoTeste(pedido.empresa),
    historico: historicoDoTeste(pedido.historico, pedido.texto, pedido.agora),
    estagio: 'respondeu',
    estilo: pedido.tom.estilo,
    mensagemPropria: Boolean(pedido.tom.abordagemPropria),
    agora: pedido.agora,
    sinal: pedido.sinal,
  })
  return respostaDaDecisao(decisao.acao)
}

/** A ação da decisão como a tela do teste mostra (`RespostaDoVendedorNoTeste`). */
export function respostaDaDecisao(acao: AcaoDaDecisao): RespostaDoVendedorNoTeste {
  switch (acao.acao) {
    case 'responder':
      return { tipo: 'respondeu', texto: acao.texto }
    case 'passar':
      return {
        tipo: 'passaria',
        motivo: acao.motivo,
        resumo: acao.resumo,
        fala: acao.fala?.trim() || null,
      }
    case 'encerrar_por_recusa':
      return { tipo: 'encerraria', despedida: acao.despedida }
    case 'aguardar':
      return { tipo: 'aguardaria', motivo: acao.motivo }
    case 'pedir_transcricao':
      // O teste só tem texto: não há áudio para transcrever.
      return { tipo: 'aguardaria', motivo: 'Áudio sem transcrição.' }
  }
}
