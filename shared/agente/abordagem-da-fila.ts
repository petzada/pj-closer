// A abordagem (primeira mensagem) de uma empresa da fila, numa função só para o envio do motor
// (`motor/src/campanha/conta.ts`) e para o "Ver mensagem" da fila (melhorias do feedback, tema 9,
// item 4; rotas em `src/app/api/campanhas/[id]/leads/[leadId]/mensagem`). Assim a prévia é o que o
// envio geraria, sem duplicar regra.
//
// Texto salvo pelo usuário no item (`fila_de_envio.texto_do_usuario`): passa pelas regras da
// mensagem escrita pelo usuário (`shared/agente/modelo-de-mensagem.ts`: sem link, até 600
// caracteres, regras fixas, só as variáveis conhecidas). Ao salvar, o texto que não passa é
// recusado; na hora do envio, o que não passar mais (ou usar uma variável sem valor para a empresa)
// cai na geração normal.
import type { AbordagemPropria } from '../contratos/abordagem'
import type { PerfilParaOAgente } from '../contratos/agente'
import type { ModeloDeIA } from '../contratos/ia'
import type { Instante } from '../contratos/tempo'
import {
  gerarMensagemPropria,
  artigoDoLead,
  valoresDaEmpresa,
  versoesProntas,
} from './mensagem-propria'
import {
  preencherMensagem,
  problemasDaVersao,
  problemasDoTextoProprio,
  TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA,
  VARIAVEIS_DA_MENSAGEM,
  variaveisDoTexto,
  type VariavelDaMensagem,
} from './modelo-de-mensagem'
import { ajustarArtigoDaEmpresa } from './nome-da-empresa'
import { gerarPrimeiraMensagem } from './primeira-mensagem'
import type { ComTemasProibidos } from './temas-proibidos'
import type { LeadDoAgente } from './receita'

/** Os campos do lead gravado (`leads`) que o agente usa. */
export interface LeadGravado {
  nome: string
  categoria: string | null
  cidade: string | null
  temSite: boolean
  classificacaoDeSite: NonNullable<LeadDoAgente['classificacaoDeSite']>
  nomeNaConversa: string | null
  generoDoNome: LeadDoAgente['generoDoNome']
  nichoDaBusca: string | null
  origem: string
  abertaEm: number | null
  porte: LeadDoAgente['porte']
  primeiroNomeTitular: string | null
}

/** O lead gravado como o agente recebe. */
export function leadParaOAgente(lead: LeadGravado): LeadDoAgente {
  return {
    nome: lead.nome,
    categoria: lead.categoria,
    cidade: lead.cidade,
    temSite: lead.temSite,
    classificacaoDeSite: lead.classificacaoDeSite,
    // Nome como se fala, gênero e nicho da busca (tema 9 e tema 2, item 6). Nulo no lead antigo:
    // o agente limpa o nome por regra e usa a categoria como nicho.
    nomeNaConversa: lead.nomeNaConversa,
    generoDoNome: lead.generoDoNome,
    nichoDaBusca: lead.nichoDaBusca,
    // Lead da Receita (RF6): a abertura ignora a classificação de site e usa o primeiro nome do
    // titular. O lead do Google segue sem esses campos.
    ...(lead.origem === 'receita'
      ? {
          origem: 'receita' as const,
          abertaEm: lead.abertaEm,
          porte: lead.porte,
          primeiroNomeTitular: lead.primeiroNomeTitular,
        }
      : {}),
    // Lead de planilha (tema 7): nada se sabe do site; o agente não usa a falta de site como gancho.
    ...(lead.origem === 'planilha' ? { origem: 'planilha' as const } : {}),
  }
}

/** `temasProibidos` (RF28): a abertura gerada pela IA não cita nenhum deles. */
export interface PedidoDeAbordagem extends ComTemasProibidos {
  perfil: PerfilParaOAgente
  lead: LeadDoAgente
  /** Estilo da campanha. */
  estilo: string
  /** Mensagem escrita pelo usuário na campanha (`campanhas.abordagem_propria`), se houver. */
  abordagemPropria: AbordagemPropria | null
  agora: Instante
  sinal?: AbortSignal
}

/**
 * A abordagem gerada na hora: a mensagem própria da campanha, quando há uma, ou a da IA no estilo
 * da campanha. É a mesma chamada do envio e da prévia.
 */
export async function gerarAbordagem(
  modelo: ModeloDeIA,
  pedido: PedidoDeAbordagem,
): Promise<string> {
  const comum = {
    perfil: pedido.perfil,
    lead: pedido.lead,
    estilo: pedido.estilo,
    sinal: pedido.sinal,
  }
  const gerada = pedido.abordagemPropria
    ? await gerarMensagemPropria(modelo, {
        ...comum,
        abordagem: pedido.abordagemPropria,
        agora: pedido.agora,
      })
    : await gerarPrimeiraMensagem(modelo, { ...comum, temasProibidos: pedido.temasProibidos })
  return gerada.texto
}

/**
 * A abordagem sai sem IA: a campanha tem mensagem própria e alguma versão serve para esta empresa
 * (nos dois modos, só as variáveis e a abertura mudam, sem modelo). A prévia assim não gasta o teto.
 */
export function abordagemSemIA(
  abordagemPropria: AbordagemPropria | null,
  lead: LeadDoAgente,
  agora: Instante,
): boolean {
  if (!abordagemPropria) return false
  return (
    versoesProntas(abordagemPropria, valoresDaEmpresa(lead, agora), artigoDoLead(lead)).length > 0
  )
}

/**
 * Problemas do texto que o usuário quer salvar no item da fila: as regras da mensagem escrita pelo
 * usuário (vazio, variável desconhecida, link, mais de 600 caracteres e as regras fixas da
 * plataforma). Lista vazia: pode salvar.
 */
export function problemasDoTextoNaFila(texto: string): string[] {
  return problemasDaVersao(texto)
}

/**
 * O texto salvo pelo usuário pronto para sair a esta empresa: as variáveis (se o usuário usou
 * alguma) preenchidas como na mensagem própria e o texto dentro das regras. `null`: não serve mais
 * (as regras mudaram ou falta valor para uma variável) e a abordagem é gerada como sempre.
 */
export function textoDoUsuarioPronto(
  texto: string,
  lead: LeadDoAgente,
  agora: Instante,
): string | null {
  if (problemasDaVersao(texto).length > 0) return null
  const comArtigo = ajustarArtigoDaEmpresa(texto.trim(), artigoDoLead(lead))
  const pronto = preencherMensagem(comArtigo, valoresDaEmpresa(lead, agora))
  if (!pronto || problemasDoTextoProprio(pronto).length > 0) return null
  return pronto
}

/**
 * Por que o texto que o usuário quer salvar não sairia para esta empresa, pela mesma preparação do
 * envio (`textoDoUsuarioPronto`): as regras da mensagem, uma variável sem valor para a empresa ou o
 * texto preenchido longo demais. `null`: sai como salvo.
 */
export function problemaDoTextoParaAEmpresa(
  texto: string,
  lead: LeadDoAgente,
  agora: Instante,
): string | null {
  const [problema] = problemasDaVersao(texto)
  if (problema) return problema
  if (textoDoUsuarioPronto(texto, lead, agora) !== null) return null

  const valores = valoresDaEmpresa(lead, agora)
  const conhecidas = new Set<string>(VARIAVEIS_DA_MENSAGEM)
  const semValor = [
    ...new Set(
      variaveisDoTexto(texto).filter(
        (nome): nome is VariavelDaMensagem =>
          conhecidas.has(nome) && !valores[nome as VariavelDaMensagem]?.trim(),
      ),
    ),
  ]
  if (semValor.length) {
    const lista = semValor.map((nome) => `{${nome}}`).join(', ')
    return `Esta empresa não tem valor para ${lista}. Escreva o texto sem ${semValor.length > 1 ? 'essas variáveis' : 'essa variável'}.`
  }
  const comArtigo = ajustarArtigoDaEmpresa(texto.trim(), artigoDoLead(lead))
  const pronto = preencherMensagem(comArtigo, valores) ?? ''
  if (pronto.trim().length > TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA) {
    return `Com os dados desta empresa, a mensagem fica com ${pronto.trim().length} caracteres. Use no máximo ${TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA}.`
  }
  return (
    problemasDoTextoProprio(pronto)[0] ?? 'Esta mensagem não serve para esta empresa. Mude o texto.'
  )
}
