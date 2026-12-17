// Decisão de resposta: lê a conversa e devolve uma ação do contrato (`AcaoDoAgente`). Não envia
// nada; quem executa é o motor.
//
// Antes do modelo, regras determinísticas (sem custo de IA):
// 1. áudio sem transcrição entre as mensagens novas do lead: pedir transcrição;
// 2. imagem entre as mensagens novas: passar para o usuário;
// 3. teto de mensagens do bot atingido: passar para o usuário.
// Depois, o modelo escolhe entre responder, passar (interesse real ou pergunta fora do perfil),
// encerrar (recusa ou irritação) e aguardar (mensagem automática ou atendente virtual da empresa,
// sem a pessoa). A resposta passa pelas verificações das regras fixas; se falhar duas vezes, a
// conversa vai para o usuário em vez de arriscar uma mensagem errada.
// Na passagem (`passar_interesse`, `passar_pergunta`), o "texto" é a última fala ao lead (tema 4 das
// melhorias do feedback): continuação natural, em primeira pessoa, sem saudação, sem citar outra
// pessoa e sem prazo. Ela passa pelas mesmas verificações e pelas do aviso de passagem; recusada
// duas vezes (ou vazia), a passagem segue sem fala e o aviso de reserva
// (`gerarAvisoDePassagem`) é escrito à parte, com a conversa inteira. O aguardar só vale com a
// trava sem modelo de `podeAguardarRespostaAutomatica`; fora dela, vira passagem ao usuário.
//
// Lead da Receita (RF6, `receita.ts`): o modelo recebe ramo, porte e há quanto tempo a empresa
// abriu, sem citar a fonte; a origem do número ("do cadastro público de CNPJ da Receita Federal")
// só sai quando a empresa pergunta, e o bot não fala do site da empresa.
// Lead de planilha (tema 7 das melhorias do feedback): o número estava na lista de contatos do
// próprio usuário; é isso (sem inventar onde ele o conseguiu) que sai quando a empresa pergunta, e
// nunca o Google. Também não sabemos nada do site dela.
import type {
  AcaoDoAgente,
  DecisaoDoAgente,
  FatosDoLead,
  LeadParaOAgente,
  MensagemDoHistorico,
  PerfilParaOAgente,
} from '../contratos/agente'
import type { PerguntaDeQualificacao } from '../contratos/agentes'
import type { EstagioDoFunil, MotivoDaPassagem } from '../contratos/funil'
import type { MensagemDoModelo, ModeloDeIA, UsoDoModelo } from '../contratos/ia'
import { atingiuTetoDeMensagens, TETO_DE_MENSAGENS_DO_BOT } from '../regras/conversa'
import {
  limparFatosDoLead,
  linksPermitidos,
  negociaPrecoNaConversa,
  prometeResultadoNaConversa,
  textoEnsinado,
} from './ensino'
import { tomDaConversa } from './estilos'
import {
  blocoDaFicha,
  blocoDeVenda,
  blocoDaPessoaResponsavel,
  blocoDasAnotacoes,
  blocoDeRapport,
  blocoDeQuemProcurou,
  blocoDeRegras,
  blocoDoLead,
  blocoDoPerfil,
  blocoDosFatos,
  blocoDoTempo,
  CARIMBO_NO_INICIO,
  carimbo,
  identidade,
  marcaDeAgora,
} from './instrucoes'
import { mascararDadosSensiveis } from './mascarar'
import { blocoDosTemasProibidos, temaProibidoCitado } from './temas-proibidos'
import { avisoDePassagemPadrao } from './aviso-de-passagem-padrao'
import {
  avaliarQualificacao,
  blocoDaQualificacao,
  lerRespostasDoModelo,
  ofereceReuniaoOuHorarios,
  pedeParaFalarComPessoa,
  VEREDITOS_DA_QUALIFICACAO,
  type EstadoDaQualificacao,
  type RespostaDeQualificacao,
} from './qualificacao'
import { leadNaoQuerMaisContato, leadRecusouExplicitamente } from './recusa'
import {
  atendenteVirtualJaRespondido,
  leadJaEscreveuComoGente,
  levaDoAtendenteVirtual,
  podeAguardarRespostaAutomatica,
} from './resposta-automatica'
import { somarUso, USO_ZERO } from './modelos/precos'
import { classificacaoEfetiva, perfilVendeSite } from './oferta'
import {
  blocoDoLeadDaReceitaNaConversa,
  citaAReceita,
  leadDaPlanilha,
  leadDaReceita,
  nomeNaConversa,
  ORIGEM_DO_NUMERO_DA_PLANILHA,
  ORIGEM_DO_NUMERO_DA_RECEITA,
  perguntaAOrigemDoContato,
  problemasDeNome,
  type LeadDoAgente,
} from './receita'
import { limparTexto } from './primeira-mensagem'
import {
  abreComSaudacao,
  citaONomeDeApresentacao,
  citaPrecoDoPerfil,
  desfazEnganoSobreQuemFala,
  despedidaDeRobo,
  houveTrocaHoje,
  informaPreco,
  perguntaQuemFala,
  prometePrazo,
  temGerundismo,
  dizQueProcurouAEmpresa,
  falaDeSiEmTerceiraPessoa,
  falaEmTirarDaLista,
  fingeConhecerOLead,
  formatarReais,
  linksNaoPermitidos,
  mencionaFaltaDeSite,
  negaSerAutomatizado,
  pedePrecoOuExplicacaoCompleta,
  perguntaSeEAutomatizado,
  prometeRetornoDaPessoa,
  seApresentaComoAutomatizado,
  soAgradeceu,
} from './regras'

// O teto de mensagens do bot é regra oficial de `shared/regras/conversa.ts`; reexportado aqui para
// quem já importava do agente.
export { TETO_DE_MENSAGENS_DO_BOT }
export const TAMANHO_MAXIMO_DA_RESPOSTA = 700
/** A fala de passagem é curta como o aviso de passagem (`TAMANHO_MAXIMO_DO_AVISO`). */
export const TAMANHO_MAXIMO_DA_FALA_DE_PASSAGEM = 240

/**
 * A passagem com a última fala ao lead escrita pela decisão (tema 4). O contrato da ação
 * (`AcaoDoAgente`) não muda: `fala` é um campo a mais, que o motor de avisos lê. Sem `fala`, o
 * módulo de passagem escreve o aviso de reserva.
 */
export type PassagemComFala = Extract<AcaoDoAgente, { acao: 'passar' }> & {
  fala?: string
  /**
   * Tema proibido que o lead tocou (RF28). Com ele, a passagem não entra em "Não soube responder":
   * não é resposta para ensinar ao vendedor.
   */
  temaProibido?: string
}
export type AcaoDaDecisao = Exclude<AcaoDoAgente, { acao: 'passar' }> | PassagemComFala
export interface DecisaoDaConversa extends Omit<DecisaoDoAgente, 'acao'> {
  acao: AcaoDaDecisao
  /**
   * Situação da qualificação (RF27) pela última saída legível do modelo. Ausente: o agente não tem
   * perguntas de qualificação ou a decisão saiu sem o modelo.
   */
  qualificacao?: EstadoDaQualificacao
}

export interface ContextoDaConversa {
  perfil: PerfilParaOAgente
  /** Com os dados da Receita quando o lead veio de lá (`origem: 'receita'`). */
  lead: LeadDoAgente
  /** Histórico completo, em ordem de envio. */
  historico: MensagemDoHistorico[]
  /**
   * Estágio da conversa no funil, para a regra do teto (só conta antes do interesse). Padrão:
   * `respondeu`, já que o agente só decide quando o lead escreveu.
   */
  estagio?: EstagioDoFunil
  /** Só para testes: troca o teto oficial (`TETO_DE_MENSAGENS_DO_BOT`) por outro valor. */
  tetoDeMensagens?: number
  /**
   * Instante da decisão, para o modelo saber a data de hoje e o intervalo desde a última mensagem.
   * Padrão: o horário da última mensagem do histórico.
   */
  agora?: number
  /** Anotações da pessoa responsável sobre o lead (`conversas.anotacoes`). */
  anotacoes?: string | null
  /**
   * Fatos que o lead já contou (`conversas.fatos_do_lead`, tema 5, item 3), reenviados ao modelo.
   * A decisão devolve a lista atualizada em `fatosDoLead`.
   */
  fatosDoLead?: FatosDoLead | null
  /** Estilo da campanha (`campanhas.estilo`, tema 3, item 2). Ausente: sem bloco de tom. */
  estilo?: string | null
  /** A campanha abre com mensagem escrita pelo usuário: o agente acompanha o tom dela. */
  mensagemPropria?: boolean
  /**
   * Perguntas de qualificação do agente (RF27, `perfis_dos_vendedores.perguntas_de_qualificacao`).
   * Ausente ou vazia: sem qualificação, como no comportamento herdado.
   */
  perguntasDeQualificacao?: PerguntaDeQualificacao[]
  /**
   * Temas que o agente nunca trata (RF28, `perfis_dos_vendedores.temas_proibidos`). Ausente ou
   * vazia: sem temas proibidos.
   */
  temasProibidos?: string[]
  sinal?: AbortSignal
}

/** Mensagens do lead depois da última mensagem do nosso lado (bot, usuário ou sistema). */
export function mensagensNovasDoLead(historico: MensagemDoHistorico[]): MensagemDoHistorico[] {
  const novas: MensagemDoHistorico[] = []
  for (let i = historico.length - 1; i >= 0; i -= 1) {
    const mensagem = historico[i]
    if (mensagem.autor !== 'lead') break
    novas.unshift(mensagem)
  }
  return novas
}

function resumoCurto(novas: MensagemDoHistorico[]): string {
  const textos = novas.map((m) => m.texto?.trim()).filter(Boolean)
  return textos.length ? `Última mensagem do lead: "${textos.join(' / ').slice(0, 300)}"` : ''
}

/** Regras sem IA. `null`: a decisão precisa do modelo. */
export function decisaoSemModelo(contexto: ContextoDaConversa): AcaoDoAgente | null {
  const novas = mensagensNovasDoLead(contexto.historico)
  if (!novas.length) {
    throw new Error('Não há mensagem nova do lead para responder.')
  }
  const audio = novas.find((m) => m.tipo === 'audio' && !m.texto?.trim())
  if (audio) return { acao: 'pedir_transcricao', idDaMensagem: audio.id }

  if (novas.some((m) => m.tipo === 'imagem')) {
    return {
      acao: 'passar',
      motivo: 'imagem',
      resumo: ['O lead mandou uma imagem.', resumoCurto(novas)].filter(Boolean).join(' '),
    }
  }

  const doBot = contexto.historico.filter((m) => m.autor === 'bot').length
  const atingiu =
    contexto.tetoDeMensagens !== undefined
      ? doBot >= contexto.tetoDeMensagens
      : atingiuTetoDeMensagens(doBot, contexto.estagio ?? 'respondeu')
  if (atingiu) {
    return {
      acao: 'passar',
      motivo: 'teto_de_mensagens',
      resumo: [
        `O assistente já mandou ${doBot} mensagens sem chegar a interesse.`,
        resumoCurto(novas),
      ]
        .filter(Boolean)
        .join(' '),
    }
  }

  // Atendente de IA do outro lado: o bot já respondeu uma vez e ele escreveu de novo, em segundos.
  // Uma mensagem só (decisão do fundador, 30/11/2026): daqui em diante o bot espera uma pessoa.
  if (atendenteVirtualJaRespondido(contexto.historico)) {
    return {
      acao: 'aguardar',
      motivo: 'Atendente virtual da empresa: o bot já respondeu uma vez e espera uma pessoa.',
    }
  }
  return null
}

// -------------------------------------------------------------------------------------------
// Decisão pelo modelo
// -------------------------------------------------------------------------------------------

export const ACOES_DO_MODELO = [
  'responder',
  'passar_interesse',
  'passar_pergunta',
  'encerrar',
  'aguardar',
] as const
export type AcaoDoModelo = (typeof ACOES_DO_MODELO)[number]

export const ESQUEMA_DA_DECISAO = {
  type: 'object',
  properties: {
    acao: { type: 'string', enum: [...ACOES_DO_MODELO] },
    texto: {
      type: 'string',
      description:
        'responder: a mensagem para o lead. passar_*: a sua última fala ao lead antes de assumir pessoalmente, continuando a conversa (sem saudação, em primeira pessoa, sem citar outra pessoa nem prazo, sem pergunta), dizendo que vai ver aquilo e responde por aqui. encerrar: agradecimento curto só na recusa educada; vazio se o lead pediu para parar ou se irritou. aguardar: vazio.',
    },
    resumo: {
      type: 'string',
      description:
        'passar_*: resumo para a pessoa responsável, com o que o lead quer e, só se apareceu na conversa: a necessidade ou dor que ele contou, o que usa hoje, quem decide (e o contato, se ele deu) e o prazo. Nunca invente o que não foi dito. aguardar: em poucas palavras, por que é mensagem automática ou atendente virtual. Nos outros casos, vazio.',
    },
    fatos: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Em qualquer ação: a lista atualizada do que o lead contou até aqui (dor, objeção, o que pediu, o que usa hoje, quem decide, prazo), no máximo 8 frases curtas de até 120 caracteres. Só o que o lead escreveu: nada do perfil, da ficha nem suposição. Mantenha os fatos anteriores que continuam valendo. Vazia se ele ainda não contou nada.',
    },
  },
  required: ['acao', 'texto', 'resumo', 'fatos'],
  additionalProperties: false,
} as const

/** Campo "qualificacao" do esquema, só quando o agente tem perguntas de qualificação (RF27). */
const CAMPO_DA_QUALIFICACAO = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      resposta: { type: 'string' },
      veredito: { type: 'string', enum: [...VEREDITOS_DA_QUALIFICACAO] },
    },
    required: ['resposta', 'veredito'],
    additionalProperties: false,
  },
  description:
    'Uma entrada por pergunta de qualificação, na ordem: o que o lead respondeu (vazio se ainda não respondeu) e o veredito diante do critério de corte.',
} as const

/** Esquema da decisão; com qualificação, o campo "qualificacao" vira obrigatório. */
export function esquemaDaDecisao(comQualificacao: boolean): Record<string, unknown> {
  if (!comQualificacao) return ESQUEMA_DA_DECISAO as unknown as Record<string, unknown>
  return {
    ...ESQUEMA_DA_DECISAO,
    properties: { ...ESQUEMA_DA_DECISAO.properties, qualificacao: CAMPO_DA_QUALIFICACAO },
    required: [...ESQUEMA_DA_DECISAO.required, 'qualificacao'],
  }
}

interface SaidaDoModelo {
  acao: AcaoDoModelo
  texto: string
  resumo: string
  /** Lista limpa (`limparFatosDoLead`). Ausente: a saída não trouxe a lista. */
  fatos?: FatosDoLead
  /** Respostas às perguntas de qualificação, na ordem. Ausente: a saída não trouxe o campo. */
  qualificacao?: RespostaDeQualificacao[]
}

export function lerSaidaDoModelo(json: unknown): SaidaDoModelo | null {
  if (!json || typeof json !== 'object') return null
  const objeto = json as Record<string, unknown>
  const acao = objeto.acao
  if (typeof acao !== 'string' || !(ACOES_DO_MODELO as readonly string[]).includes(acao)) {
    return null
  }
  const fatos = limparFatosDoLead(objeto.fatos)
  const qualificacao = lerRespostasDoModelo(objeto.qualificacao)
  return {
    acao: acao as AcaoDoModelo,
    texto: typeof objeto.texto === 'string' ? objeto.texto : '',
    resumo: typeof objeto.resumo === 'string' ? objeto.resumo : '',
    ...(fatos ? { fatos } : {}),
    ...(qualificacao ? { qualificacao } : {}),
  }
}

/**
 * Diante de uma objeção, com exemplos que servem a qualquer oferta (tema 3, item 5, das melhorias
 * do feedback: os exemplos antigos eram de quem vende site).
 */
const OBJECAO_COM_EXEMPLOS_NEUTROS = `- Diante de uma objeção (uma vez só): reconheça com as palavras dele, sem discutir; explore com uma pergunta sobre o resultado do que ele já usa hoje; e responda com uma frase de valor ligada ao perfil. Exemplos de forma, para trocar pelo assunto do perfil: "Entendo, muita empresa já tem alguém cuidando disso. Hoje isso está trazendo o resultado que vocês esperam?"; "Faz sentido. O que eu faço tem uma diferença: [o diferencial do perfil, em uma frase].". Se depois disso o lead não mostrar abertura, escolha "encerrar".`

/** Objeções para o perfil que vende site ou presença online. */
const OBJECOES_DE_SITE = `- Se o lead contar que já tem site como informação, sem fechar a porta ("tenho site", "tenho site e faço anúncio no Google"), não discuta: pergunte com interesse se o site está trazendo o resultado que ele espera, ou apresente outra parte da oferta do perfil. Com agradecimento ou "mas" ("já temos site, obrigado"), é recusa educada: "encerrar".
${OBJECAO_COM_EXEMPLOS_NEUTROS}`

/**
 * Objeções para qualquer outra oferta (oferta livre): a presença do lead na internet é só contexto,
 * e os exemplos de site do perfil de sites não entram.
 */
const OBJECOES_DE_OUTRA_OFERTA = `- Se o lead contar como a empresa está na internet ou como trabalha hoje (site, Instagram, Google, fornecedor atual) sem fechar a porta, não discuta e não fale de site que a empresa tem ou não tem: ligue o que ele contou à oferta do perfil com uma pergunta curta, sem citar valores, pedido mínimo ou forma de pagamento. Com agradecimento ou "mas" ("já temos quem faça, obrigado"), é recusa educada: "encerrar".
${OBJECAO_COM_EXEMPLOS_NEUTROS}`

/** O que a decisão recebe além do perfil, do lead e das anotações. */
export type ExtrasDaDecisao = Pick<
  ContextoDaConversa,
  'fatosDoLead' | 'estilo' | 'mensagemPropria' | 'perguntasDeQualificacao' | 'temasProibidos'
>

/**
 * Instruções da decisão. `agora` só entra no lead da Receita (há quanto tempo a empresa abriu, em
 * meses); sem ele, vale o momento da chamada. O lead do Google não usa e fica como sempre foi.
 * `extras`: o tom da campanha e os fatos do lead, cada um só quando existe.
 */
export function instrucoesDaDecisao(
  perfil: PerfilParaOAgente,
  lead: LeadParaOAgente,
  anotacoes?: string | null,
  agora?: number,
  extras: ExtrasDaDecisao = {},
): string {
  const preco =
    perfil.precoAPartirDeCentavos !== null
      ? `Preço: só informe o valor quando o lead perguntar por preço, valor, custo ou orçamento, ou quando pedir uma explicação completa de tudo. Aí diga "a partir de ${formatarReais(perfil.precoAPartirDeCentavos)}" e explique que o valor final depende do que a empresa precisa e é combinado com ${perfil.nomeDeApresentacao}. Em qualquer outra resposta (cumprimento, "como funciona?", dúvida sobre o serviço, objeção), não fale de valores nem de condição comercial: nada de pedido mínimo, tabela de preços, "preço de distribuidor", preço melhor, frete ou prazo de entrega, a não ser que o lead pergunte por isso. Não negocie: nada de desconto, contraproposta, parcelamento ou condição especial. Se o lead pedir desconto ou insistir em negociar, escolha passar_interesse.`
      : `Não há preço no perfil: não fale em valores. Mesmo que o texto do perfil cite valores ou condições comerciais (pedido mínimo em reais, tabela, forma de pagamento, frete), só fale disso se o lead perguntar. Se perguntarem preço, escolha passar_pergunta.`
  // Material para enviar (tema 5): o segundo lugar de onde pode sair link, só depois da resposta.
  const temMaterial = Boolean(perfil.materialParaEnviar?.trim())
  const portfolio = perfil.portfolioUrl
    ? `Se o lead pedir exemplos ou trabalhos, pode mandar o link de portfólio ${perfil.portfolioUrl}${
        temMaterial
          ? ', ou o material para enviar se ele pedir proposta ou catálogo (os únicos links permitidos).'
          : ' (é o único link permitido).'
      }`
    : temMaterial
      ? 'Se o lead pedir para ver exemplos, proposta ou catálogo, mande o material para enviar (o único link permitido é o dele).'
      : 'Não há link de portfólio: não mande nenhum link.'
  const links = temMaterial
    ? '- Links só do portfólio e do material para enviar, e só porque o lead já respondeu. Nenhum outro link.'
    : '- Links só do portfólio, e só porque o lead já respondeu. Nenhum outro link.'
  const procurou = lead.procurouOUsuario === true
  const daReceita = leadDaReceita(lead)
  const daPlanilha = leadDaPlanilha(lead)
  const origemDoNumero = procurou
    ? `- Se o lead perguntar quem é você: diga em primeira pessoa que é ${perfil.nomeDeApresentacao}.`
    : daPlanilha
      ? `- Se o lead perguntar quem é você: diga em primeira pessoa que é ${perfil.nomeDeApresentacao} e o que você faz.
- Se o lead perguntar de onde pegou o número ou o contato dele: diga, em primeira pessoa e com naturalidade, que o número estava ${ORIGEM_DO_NUMERO_DA_PLANILHA}. Não invente onde nem como conseguiu o contato (indicação, evento, cliente, cadastro) e nunca diga que encontrou a empresa no Google, no Maps, na internet ou nas redes.`
      : daReceita
        ? `- Se o lead perguntar quem é você: diga em primeira pessoa que é ${perfil.nomeDeApresentacao} e o que você faz.
- Só se o lead perguntar de onde pegou o número ou o contato dele: diga que veio ${ORIGEM_DO_NUMERO_DA_RECEITA}. Fora dessa pergunta, nunca cite a Receita, o CNPJ nem cadastro, e nunca diga que encontrou a empresa no Google, no Maps ou nas redes.`
        : `- Se o lead perguntar quem é você ou de onde pegou o número: diga em primeira pessoa que é ${perfil.nomeDeApresentacao}, o que você faz, e que encontrou a empresa no Google Maps.`
  const cumprimento = procurou
    ? `- Se o lead só cumprimentar ("oi", "bom dia"), cumprimente de volta, diga em uma frase, em primeira pessoa, que é ${perfil.nomeDeApresentacao} e pergunte como pode ajudar. Sem preço.`
    : '- Se o lead só cumprimentar ("oi", "bom dia"), cumprimente de volta e retome em uma frase, com outras palavras, o motivo do contato (sem "como eu disse" e sem repetir a pergunta da abordagem), terminando com uma pergunta. Sem preço.'
  // Lead da Receita ou de planilha: não sabemos nada do site da empresa, então os exemplos de site
  // não entram.
  const objecoes =
    perfilVendeSite(perfil) && !daReceita && !daPlanilha
      ? OBJECOES_DE_SITE
      : OBJECOES_DE_OUTRA_OFERTA
  const qualificacao = blocoDaQualificacao(extras.perguntasDeQualificacao ?? [])
  return [
    identidade(perfil),
    procurou
      ? 'Você está numa conversa de WhatsApp com um contato que procurou a pessoa responsável por conta própria. Leia a conversa e decida a próxima ação.'
      : 'Você está numa conversa de WhatsApp com uma empresa que você abordou. Leia a conversa e decida a próxima ação.',
    blocoDeRegras(),
    `Como decidir (campo "acao"). Antes de escrever qualquer texto, confira nesta ordem e pare na primeira que valer:
1. O lead fecha a porta, mesmo com educação: diz que já tem (ou já está fazendo) o que a oferta resolve e agradece ou encerra ("estamos com um site em construção já, obrigada", "já temos quem faça, obrigado"), não tem interesse ou pede para parar. Isso é "encerrar", mesmo com "tudo bem?", emoji ou tom simpático; não responda com nova pergunta. Exceção: adiamento com interesse ("mais pra frente", "no ano que vem", "quem sabe em breve", "agora não, mas depois sim", "depois do carnaval") não é recusa: escolha "passar_interesse" e ponha no resumo quando o lead disse que volta a pensar nisso.
2. O lead pede ou pergunta por um serviço ou produto que o perfil não cita (por exemplo, aplicativo de celular quando o perfil fala de site e sistema de agendamento). Isso é "passar_pergunta", mesmo que algo do perfil pareça resolver parecido: não diga que não faz, não explique o que a pessoa responsável faz no lugar e não ofereça outra coisa.
3. Fora desses dois casos, decida pelas definições abaixo e pelas regras de "Quem atende do outro lado" (por exemplo, quem se oferece para encaminhar você ao time recebe um "responder" aceitando, não "passar_interesse"; e o roteiro de atendimento da empresa, que trata você como cliente dela, recebe um "responder" explicando quem você é). Um "obrigado" ou "ok" de uma pessoa, sem abrir assunto, é "responder" curto sem pergunta ou "encerrar", não "aguardar"; "aguardar" fica para mensagem automática e para quem só repete que já repassou depois do seu agradecimento.
- "responder": o lead respondeu e a conversa pode seguir com você. Responda o que ele perguntou usando só o perfil, de forma curta (até 3 frases), e termine com uma pergunta que avance a conversa quando fizer sentido.
- "passar_interesse": interesse real. O lead quer proposta ou orçamento personalizado, quer fechar, quer marcar reunião ou ligação, pede para falar com a pessoa, manda dados para começar, ou insiste em negociar preço. Não responda você mesmo: a pessoa assume.
- "passar_pergunta": o lead pergunta algo que o perfil não responde (um serviço que não está no perfil, prazo ou condição que não foi informada, dúvida técnica específica). Não invente nem responda que não faz: a pessoa assume e decide se atende.
- "encerrar": o lead recusa a oferta (não tem interesse, já tem quem faça, não precisa agora, "já temos site, obrigado", "o site está em construção"), pede para parar ou para tirar o número, ou se irrita, xinga ou reclama do contato. Nada de insistir ou tentar reverter. Não é recusa: uma objeção ou uma informação sobre como a empresa funciona hoje ("uso um app de agendamento", "acho que já apareço no Google", "atendo pelo Instagram"), nem a resposta a uma pergunta sua. O "texto" depende do caso:
  - recusa educada da oferta ("não tenho interesse", "já temos site, obrigado", "agora não preciso"): uma ou duas frases curtas e naturais, de igual para igual, agradecendo o retorno e deixando a porta aberta (por exemplo: "Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar."). Se o lead deu um motivo (o Google Negócios já traz cliente, já tem quem faça, falta de mão de obra), reconheça o motivo em poucas palavras antes, sem contestar (por exemplo: "Faz sentido, se o Google Negócios já traz o retorno, vale manter o foco. Obrigado pela conversa, e se um dia precisar, é só chamar."). Não peça desculpas, não fale em incômodo, não diga que não vai mais mandar mensagens e não fale em lista.
  - pedido para parar, para tirar o número ou para não ser mais contatado, irritação, xingamento ou reclamação do contato: "texto" vazio. Nada é enviado.
- "aguardar": só quando quem escreveu não é uma pessoa: mensagem automática da empresa (boas-vindas, lista de espera, horário, menu, link de agendamento, ausência) ou atendente virtual que só faz triagem ("posso ajudar apenas com assuntos da clínica", "vou passar seu contato para a equipe"). Nada é enviado; você espera alguém da empresa escrever. Também vale para o atendente virtual que só repete que já encaminhou ("vou deixar sua mensagem com a responsável", "já encaminhei para a equipe"). Nunca para mensagem escrita por uma pessoa; na dúvida, não escolha "aguardar". Mensagem automática nunca é motivo para "encerrar".

Quem atende do outro lado:
- Quem responde diz que vai repassar a outra pessoa ("vou passar para a Dra", "encaminhei ao setor responsável", "o dono não está, vou avisar ele"): não é recusa nem interesse. Escolha "responder" com um agradecimento curto, sem pergunta e sem nova oferta (por exemplo: "Combinado, obrigado! Fico no aguardo."). Se você já agradeceu e ele só repete isso, escolha "aguardar".
- Quem responde se oferece para encaminhar ("quer que eu passe para o time?", "posso te encaminhar ao setor responsável?"): aceite em uma frase ("Pode sim, obrigado!"), com "responder".
- Atendente virtual que conversa com você (responde no mesmo minuto, se apresenta como assistente ou recepcionista virtual, diz "não tenho essa informação", "não consigo abrir links", "não consigo avaliar", repete as suas palavras) nunca é "passar_interesse": interesse é de uma pessoa que pede proposta, preço, reunião ou conversa. Fale com ele uma vez só, curto: aceite o repasse que ele oferecer ou peça o nome e o WhatsApp de quem decide sobre isso. Se ele já recebeu uma resposta sua, escolha "aguardar".
- Pedido para seguir por outro canal (ligar, telefone, e-mail), contato de outra pessoa para falar ou cartão de contato ("[contato]") de quem decide (dono, gerente, sócia): escolha "passar_pergunta" e ponha no resumo o telefone, o e-mail ou o nome indicado. Nunca responda só "fico no aguardo" a um contato recebido.
- Se o lead trata você como cliente ou paciente da empresa ("o que você busca para o seu sorriso?", "qual serviço deseja agendar?"), é o roteiro de atendimento da empresa: explique em uma frase, em primeira pessoa, que não é cliente e quer apresentar o seu serviço, e pergunte com quem pode falar sobre isso.

Regras da conversa:
- ${preco}
- ${portfolio}
${links}
- Não diga que é assistente, robô, bot, IA ou mensagem automática por iniciativa própria. Se o lead perguntar diretamente se é robô, bot, IA, mensagem automática ou se fala com uma pessoa: confirme em uma frase, sem rodeio e em primeira pessoa, que usa uma ferramenta automática que ajuda no primeiro contato (por exemplo, "Sim, uso uma ferramenta automática que me ajuda no primeiro contato. Se preferir, te respondo pessoalmente."), ofereça responder pessoalmente e siga a conversa ("responder"). Nunca negue e nunca diga que é humano. Se o lead aceitar ou pedir para falar com a pessoa, escolha "passar_interesse".
${origemDoNumero}
- Se o perfil inclui sistemas (agendamento, pedidos, cadastro, controle etc.), aproveite as respostas para sondar com uma pergunta se a empresa precisa de algo assim (por exemplo, como recebe agendamentos ou pedidos hoje). Não ofereça sistemas que o perfil não inclui.
${cumprimento}
- Quando a conversa vai para a pessoa responsável, escolha "passar_interesse" ou "passar_pergunta" em vez de responder, e escreva no "texto" a sua última fala ao lead: uma ou duas frases curtas que continuam a conversa, em primeira pessoa, dizendo que vai ver aquilo com atenção (ou preparar o que ele pediu) e responde por aqui. Sem saudação no começo, sem pergunta, sem responder a pergunta dele, sem preço e sem link. Não cite outra pessoa: quem assume é você mesmo. Nunca prometa quando vai responder ("na sequência", "já já", "em breve", "hoje").
- Depois da primeira mensagem, não escreva o seu próprio nome (${perfil.nomeDeApresentacao}): o lead já sabe quem você é. Só diga o nome se ele perguntar quem fala.
- Escreva "vou mandar", "vou ver", nunca "vou estar mandando" ou "vai estar vendo" (gerundismo).
${objecoes}
- Nunca repita uma pergunta que você já fez nesta conversa nem copie a sua apresentação ("como eu disse", "como falei antes"). Se o lead só agradeceu ou confirmou ("obrigado", "ok", "tudo bem") sem abrir assunto, não insista: responda curto, sem pergunta.
- Cumprimente de acordo com a hora de agora (bom dia até meio-dia, boa tarde até as 18h, boa noite depois). Se o lead cumprimentou, use o mesmo cumprimento dele. Se vocês já trocaram mensagens hoje, não cumprimente de novo nem abra com "Olá", "Oi" ou "tudo bem?": continue a conversa.
- Se o lead pedir para mandar depois ou disser que está ocupado, responda curto e sem pressão.
- Se o lead perguntar "como funciona?", "como assim?" ou pedir para explicar, explique em até duas frases, em primeira pessoa e com base no perfil, o que você faz e o que a empresa ganha, e termine oferecendo um próximo passo concreto (ver "Como conduzir a venda"). Não devolva com outra pergunta de descoberta.`,
    blocoDeVenda(perfil),
    qualificacao,
    blocoDosTemasProibidos(extras.temasProibidos ?? []),
    `Formato:
- Nunca use markdown nem listas. No máximo ${TAMANHO_MAXIMO_DA_RESPOSTA} caracteres.`,
    blocoDeRapport(),
    procurou ? blocoDeQuemProcurou(perfil) : '',
    blocoDaPessoaResponsavel(perfil),
    blocoDoTempo(),
    tomDaConversa(extras.estilo, extras.mensagemPropria),
    blocoDoPerfil(perfil, 'conversa'),
    daReceita
      ? blocoDoLeadDaReceitaNaConversa(lead, agora ?? Date.now())
      : blocoDoLead(lead, perfil),
    // A ficha (nota e avaliações) só com a empresa abordada pelo Google (tema 8, item 4).
    daReceita || daPlanilha || procurou ? '' : blocoDaFicha(lead),
    blocoDasAnotacoes(anotacoes),
    blocoDosFatos(extras.fatosDoLead),
    qualificacao
      ? 'Responda em JSON com os campos "acao", "texto", "resumo", "fatos" e "qualificacao".'
      : 'Responda em JSON com os campos "acao", "texto", "resumo" e "fatos".',
  ]
    .filter(Boolean)
    .join('\n\n')
}

const ROTULO_DO_AUTOR: Record<MensagemDoHistorico['autor'], string> = {
  bot: '',
  usuario_plataforma: `[escrita pela pessoa responsável] `,
  usuario_aparelho: `[escrita pela pessoa responsável] `,
  lead: '',
  sistema: '[aviso automático] ',
}

export interface OpcoesDoHistorico {
  /** Abre cada mensagem com a data e a hora (Brasília). Padrão: sem. */
  comHorario?: boolean
}

/**
 * Converte o histórico em mensagens do modelo: o lead é o "usuário"; nosso lado é o "assistente".
 * O histórico vai inteiro, sem corte, e todo texto passa pela mascaragem de dados sensíveis
 * (`mascarar.ts`): o provedor de IA nunca recebe o texto original.
 */
export function historicoParaOModelo(
  historico: MensagemDoHistorico[],
  opcoes: OpcoesDoHistorico = {},
): MensagemDoModelo[] {
  const mensagens: MensagemDoModelo[] = []
  for (const mensagem of historico) {
    let texto = mascararDadosSensiveis(mensagem.texto?.trim() ?? '')
    if (mensagem.tipo === 'audio') texto = texto ? `[áudio transcrito] ${texto}` : '[áudio]'
    else if (mensagem.tipo === 'imagem') texto = texto ? `[imagem] ${texto}` : '[imagem]'
    else if (mensagem.tipo === 'outro' && !texto) texto = '[mensagem sem texto]'
    if (!texto) continue
    const papel = mensagem.autor === 'lead' ? 'usuario' : 'assistente'
    const horario = opcoes.comHorario ? `${carimbo(mensagem.criadoEm)} ` : ''
    mensagens.push({ papel, texto: `${horario}${ROTULO_DO_AUTOR[mensagem.autor]}${texto}` })
  }
  // Os provedores exigem que a conversa comece pelo "usuário"; a nossa começa pela abordagem.
  if (mensagens[0]?.papel === 'assistente') {
    mensagens.unshift({
      papel: 'usuario',
      texto: '[início da conversa: o assistente enviou a primeira mensagem a seguir]',
    })
  }
  return mensagens
}

/**
 * Histórico com data e hora e, no fim, o aviso com a data de agora. O aviso vai como linha nova da
 * última mensagem do lead (a conversa precisa alternar os papéis).
 */
export function historicoComHorario(
  historico: MensagemDoHistorico[],
  agora: number,
): MensagemDoModelo[] {
  const mensagens = historicoParaOModelo(historico, { comHorario: true })
  const marca = marcaDeAgora(agora)
  const ultima = mensagens[mensagens.length - 1]
  if (ultima?.papel === 'usuario') {
    mensagens[mensagens.length - 1] = { ...ultima, texto: `${ultima.texto}\n\n${marca}` }
  } else {
    mensagens.push({ papel: 'usuario', texto: marca })
  }
  return mensagens
}

/** Instante de referência: o informado, ou o da última mensagem do histórico. */
export function agoraDoContexto(contexto: Pick<ContextoDaConversa, 'agora' | 'historico'>): number {
  return contexto.agora ?? contexto.historico.at(-1)?.criadoEm ?? Date.now()
}

/** Tira o carimbo de data e hora que o modelo copiou para o começo da resposta. */
export function semCarimbo(texto: string): string {
  return texto.replace(CARIMBO_NO_INICIO, '')
}

/** Cita nota, estrelas ou avaliações da empresa. */
function citaAvaliacoes(texto: string): boolean {
  return /\b(avalia[çc][õo]es|bem avaliad\w*|[óo]tima avalia[çc][ãa]o|boa avalia[çc][ãa]o|estrelas|nota \d)/i.test(
    texto,
  )
}

/** Problemas de uma resposta diante das regras fixas. Lista vazia: pode enviar. */
export function problemasDaResposta(texto: string, perfil: PerfilParaOAgente): string[] {
  const problemas: string[] = []
  const limpo = texto.trim()
  if (!limpo) return ['resposta vazia']
  // Link só do portfólio e do material para enviar (tema 5); a garantia e as condições que o
  // usuário ensinou podem ser repetidas, mas promessa de resultado continua recusada.
  const links = linksNaoPermitidos(limpo, linksPermitidos(perfil))
  if (links.length) problemas.push(`link não permitido (${links.join(', ')})`)
  if (negaSerAutomatizado(limpo)) problemas.push('nega ser automatizado')
  if (fingeConhecerOLead(limpo)) problemas.push('finge conhecer o lead')
  if (prometeResultadoNaConversa(limpo, perfil)) problemas.push('promete resultado')
  if (negociaPrecoNaConversa(limpo, perfil)) problemas.push('negocia preço')
  if (prometeRetornoDaPessoa(limpo)) problemas.push('promete prazo para a pessoa responsável falar')
  if (falaEmTirarDaLista(limpo)) problemas.push('fala em tirar o número de uma lista')
  if (limpo.length > TAMANHO_MAXIMO_DA_RESPOSTA) problemas.push('passou do tamanho máximo')
  return problemas
}

/**
 * Valor em reais inteiros de um número escrito: "1.200,00", "1200" e "1,2 mil" dão 1200; os
 * centavos saem. `null` se não for número.
 */
function reais(numero: string, mil: boolean): number | null {
  if (mil) {
    const valor = Number(numero.replace(/\./g, '').replace(',', '.'))
    return Number.isFinite(valor) ? Math.round(valor * 1000) : null
  }
  const inteiro = numero.split(',')[0].replace(/\D/g, '')
  return inteiro ? Number(inteiro) : null
}

/** Valores em reais citados como dinheiro: "R$ 300", "R$ 1,5 mil", "300 reais", "2 mil reais". */
function valoresEmReais(texto: string): number[] {
  const valores: (number | null)[] = []
  for (const m of texto.matchAll(/R\s?\$\s*(\d[\d.,]*)(\s*mil\b)?/gi))
    valores.push(reais(m[1], !!m[2]))
  for (const m of texto.matchAll(/(?<![\d.,$])(\d[\d.,]*)(\s*mil)?\s+reais\b/gi))
    valores.push(reais(m[1], !!m[2]))
  return valores.filter((v): v is number => v !== null)
}

/** Todo número já citado, com ou sem "R$" ("fazia por 800 à vista", "1,5 mil"). */
function numerosCitados(texto: string): number[] {
  return [...texto.matchAll(/(\d[\d.]*(?:,\d+)?)(\s*mil\b)?/gi)]
    .map((m) => reais(m[1], !!m[2]))
    .filter((v): v is number => v !== null)
}

/**
 * O texto cita valor em reais que não aparece na conversa, nas anotações nem no que o usuário
 * ensinou (condições, garantia, material e perguntas frequentes)?
 */
function citaValorDeFora(
  texto: string,
  contexto: Pick<ContextoDaConversa, 'historico' | 'anotacoes' | 'perfil'>,
): boolean {
  const valores = valoresEmReais(texto)
  if (valores.length === 0) return false
  const conhecidos = new Set(
    [
      ...contexto.historico.map((m) => m.texto ?? ''),
      contexto.anotacoes ?? '',
      textoEnsinado(contexto.perfil),
    ].flatMap(numerosCitados),
  )
  return valores.some((valor) => !conhecidos.has(valor))
}

/**
 * O lead perguntou de condição comercial (pedido mínimo, frete, entrega, forma de pagamento, prazo):
 * aí o bot pode citar o valor que o perfil traz para isso. O preço "a partir de" continua só com
 * pergunta de preço (`pedePrecoOuExplicacaoCompleta`).
 */
function perguntaCondicaoComercial(texto: string): boolean {
  return /\b(m[ií]nim[oa]|frete|entreg\w*|boleto|pix|pagament\w*|prazo|tabela|condi[çc][õo]es)\b/i.test(
    texto,
  )
}

const SAUDACAO_NO_MEIO_DA_CONVERSA =
  'abriu com saudação no meio da conversa de hoje: continue sem cumprimentar'
const SAUDACAO_NA_PASSAGEM =
  'abriu com saudação na passagem: ela continua a conversa, sem cumprimentar'

/**
 * Travas da conversa (tema 4, item 3), comuns à resposta, à fala de passagem e ao aviso de passagem:
 * - o nome de apresentação do cliente depois da primeira mensagem (o nome da empresa do lead não
 *   conta), a não ser que o lead tenha perguntado quem fala ou de onde é o contato, que o texto
 *   desfaça um engano ("não sou paciente, sou o Fulano") ou que o bot ainda não tenha escrito nada
 *   na conversa (o contato que procurou o usuário);
 * - saudação abrindo o texto quando já houve troca de mensagens hoje; na passagem (fala e aviso de
 *   reserva, `saudacao: 'sempre'`), saudação abrindo o texto em qualquer dia;
 * - gerundismo.
 */
export function problemasDasTravas(
  texto: string,
  contexto: Pick<ContextoDaConversa, 'perfil' | 'lead' | 'historico' | 'agora'>,
  opcoes: { saudacao?: 'mesmo_dia' | 'sempre' } = {},
): string[] {
  const problemas: string[] = []
  const limpo = texto.trim()
  if (!limpo) return problemas
  const novas = mensagensNovasDoLead(contexto.historico)
  const perguntouQuemFala = novas.some(
    (m) => perguntaQuemFala(m.texto ?? '') || perguntaAOrigemDoContato(m.texto ?? ''),
  )
  const botJaEscreveu = contexto.historico.some((m) => m.autor === 'bot')
  if (
    botJaEscreveu &&
    !perguntouQuemFala &&
    !desfazEnganoSobreQuemFala(limpo) &&
    citaONomeDeApresentacao(limpo, contexto.perfil.nomeDeApresentacao, [
      nomeNaConversa(contexto.lead),
      contexto.lead.nome,
    ])
  )
    problemas.push(
      `citou o próprio nome (${contexto.perfil.nomeDeApresentacao}) depois da primeira mensagem: o lead já sabe quem fala`,
    )
  if (abreComSaudacao(limpo)) {
    if (opcoes.saudacao === 'sempre') problemas.push(SAUDACAO_NA_PASSAGEM)
    else if (houveTrocaHoje(contexto.historico, agoraDoContexto(contexto)))
      problemas.push(SAUDACAO_NO_MEIO_DA_CONVERSA)
  }
  if (temGerundismo(limpo))
    problemas.push('gerundismo ("vou estar mandando"): escreva "vou mandar"')
  return problemas
}

/**
 * Problemas de uma resposta que dependem da conversa, além das regras fixas:
 * - o preço do perfil, ou qualquer valor em reais, só sai quando o lead perguntou por valor ou pediu
 *   explicação completa;
 * - com o contato que procurou o usuário, nada de dizer que procurou a empresa ou falar de site;
 * - as travas da conversa (`problemasDasTravas`).
 */
export function problemasDaRespostaNaConversa(
  texto: string,
  contexto: Pick<ContextoDaConversa, 'perfil' | 'lead' | 'historico' | 'anotacoes' | 'agora'>,
): string[] {
  const problemas = problemasDaResposta(texto, contexto.perfil)
  const limpo = texto.trim()
  if (!limpo) return problemas
  problemas.push(...problemasDasTravas(limpo, contexto))
  const leadPerguntou = contexto.historico.some(
    (m) => m.autor === 'lead' && pedePrecoOuExplicacaoCompleta(m.texto ?? ''),
  )
  const perguntouCondicao = contexto.historico.some(
    (m) => m.autor === 'lead' && perguntaCondicaoComercial(m.texto ?? ''),
  )
  // Também conta um valor em reais que não veio da conversa nem das anotações da pessoa
  // responsável: o texto do perfil pode citar pedido mínimo ou outra condição comercial (caso do
  // distribuidor na bancada, #159). Repetir o valor que a pessoa combinou continua valendo.
  if (
    !leadPerguntou &&
    (citaPrecoDoPerfil(limpo, contexto.perfil.precoAPartirDeCentavos) ||
      (!perguntouCondicao && citaValorDeFora(limpo, contexto)))
  )
    problemas.push('informou o preço sem o lead perguntar')
  const perguntouSeERobo = contexto.historico.some(
    (m) => m.autor === 'lead' && perguntaSeEAutomatizado(m.texto ?? ''),
  )
  if (!perguntouSeERobo && seApresentaComoAutomatizado(limpo))
    problemas.push('se apresentou como assistente ou automação sem o lead perguntar')
  if (falaDeSiEmTerceiraPessoa(limpo, contexto.perfil.nomeDeApresentacao))
    problemas.push('falou da pessoa em terceira pessoa ("em nome de"): escreva em primeira pessoa')
  // O lead só agradeceu ou confirmou ("Bom dia" + "Obrigado"): é o jeito educado de não seguir.
  // Nova pergunta é insistir (caso real de 23/11/2026, depois de uma retomada).
  const novas = mensagensNovasDoLead(contexto.historico)
  if (
    limpo.includes('?') &&
    novas.length > 0 &&
    soAgradeceu(novas.map((m) => m.texto ?? '').filter(Boolean))
  )
    problemas.push(
      'insistiu com pergunta depois de o lead só agradecer: responda curto, sem pergunta, ou encerre',
    )
  // A ficha (tema 8, item 4): nota e avaliações só se estão nela; e a empresa que tem site ou só
  // rede social nunca ouve que "não tem site".
  if (citaAvaliacoes(limpo) && contexto.lead.nota == null && contexto.lead.avaliacoes == null)
    problemas.push('citou nota ou avaliações que não estão na ficha da empresa')
  if (
    !contexto.lead.procurouOUsuario &&
    !leadDaReceita(contexto.lead) &&
    !leadDaPlanilha(contexto.lead) &&
    classificacaoEfetiva(contexto.lead) !== 'sem_site' &&
    mencionaFaltaDeSite(limpo)
  )
    problemas.push('falou em falta de site, mas a empresa tem site ou está em rede social')
  if (contexto.lead.procurouOUsuario) {
    if (dizQueProcurouAEmpresa(limpo))
      problemas.push('disse que procurou a empresa, mas foi o contato quem chamou')
    if (mencionaFaltaDeSite(limpo)) problemas.push('falou de site ausente com quem chamou')
  }
  if (leadDaReceita(contexto.lead)) {
    const perguntouAOrigem = contexto.historico.some(
      (m) => m.autor === 'lead' && perguntaAOrigemDoContato(m.texto ?? ''),
    )
    if (!perguntouAOrigem && citaAReceita(limpo))
      problemas.push('citou a Receita ou o CNPJ sem a empresa perguntar de onde veio o número')
    if (dizQueProcurouAEmpresa(limpo))
      problemas.push('disse que encontrou a empresa na internet, mas o lead veio da Receita')
    if (mencionaFaltaDeSite(limpo)) problemas.push('falou de site ausente com lead da Receita')
    problemas.push(...problemasDeNome(limpo, contexto.lead))
  }
  // Lead de planilha (tema 7): o número veio da lista do usuário, nunca do Google, e não sabemos
  // nada do site da empresa.
  if (leadDaPlanilha(contexto.lead)) {
    if (dizQueProcurouAEmpresa(limpo))
      problemas.push(
        'disse que encontrou a empresa na internet, mas o número veio da lista de contatos do usuário',
      )
    if (mencionaFaltaDeSite(limpo)) problemas.push('falou de site ausente com lead de planilha')
    const perguntouAOrigem = mensagensNovasDoLead(contexto.historico).some((m) =>
      perguntaAOrigemDoContato(m.texto ?? ''),
    )
    if (perguntouAOrigem && /\b(?:google|maps)\b/i.test(limpo))
      problemas.push('disse que o número veio do Google, mas veio da lista de contatos do usuário')
  }
  return problemas
}

/**
 * Problemas da fala de passagem: os da resposta (com as travas) e os do aviso de passagem (sem
 * prazo, sem preço, sem pergunta, curta). Saudação no começo é recusada em qualquer dia, não só
 * depois de troca no mesmo dia (decisão do fundador, tema 4).
 */
export function problemasDaFalaDePassagem(
  texto: string,
  contexto: Pick<ContextoDaConversa, 'perfil' | 'lead' | 'historico' | 'anotacoes' | 'agora'>,
): string[] {
  const limpo = texto.trim()
  if (!limpo) return ['fala de passagem vazia']
  const problemas = problemasDaRespostaNaConversa(limpo, contexto).filter(
    (p) => p !== 'passou do tamanho máximo' && p !== SAUDACAO_NO_MEIO_DA_CONVERSA,
  )
  if (abreComSaudacao(limpo)) problemas.push(SAUDACAO_NA_PASSAGEM)
  if (prometePrazo(limpo)) problemas.push('promete prazo')
  if (informaPreco(limpo)) problemas.push('informa preço na passagem')
  if (limpo.includes('?')) problemas.push('faz pergunta na passagem: a conversa segue com você')
  if (limpo.length > TAMANHO_MAXIMO_DA_FALA_DE_PASSAGEM) problemas.push('passou do tamanho máximo')
  return [...new Set(problemas)]
}

/** Passagem a partir da saída do modelo: com a fala, se ela passar nas regras. */
function passagemDaSaida(
  saida: SaidaDoModelo,
  contexto: ContextoDaConversa,
  passagem: Extract<AcaoDoAgente, { acao: 'passar' }>,
): { acao: AcaoDaDecisao; problemas: string[]; passagemSemFala?: PassagemComFala } {
  const fala = limparTexto(semCarimbo(saida.texto))
  // Sem fala: a passagem segue e o aviso de reserva é escrito à parte.
  if (!fala) return { acao: passagem, problemas: [] }
  const problemas = problemasDaFalaDePassagem(fala, contexto)
  if (problemas.length) return { acao: passagem, problemas, passagemSemFala: passagem }
  return { acao: { ...passagem, fala }, problemas: [] }
}

function acaoDaSaida(
  saida: SaidaDoModelo,
  contexto: ContextoDaConversa,
): { acao: AcaoDaDecisao; problemas: string[]; passagemSemFala?: PassagemComFala } {
  const novas = mensagensNovasDoLead(contexto.historico)
  const resumo = limparTexto(saida.resumo) || resumoCurto(novas) || 'O lead respondeu.'
  switch (saida.acao) {
    case 'passar_interesse':
      // Interesse vindo de um atendente de IA ("achamos a ideia interessante", "deixe uma
      // proposta") não é de uma pessoa: o bot espera, sem chamar o usuário (falsos interessados
      // em produção, 24 a 27/11/2026).
      if (levaDoAtendenteVirtual(contexto.historico))
        return {
          acao: {
            acao: 'aguardar',
            motivo: 'Atendente virtual da empresa mostrou interesse: o bot espera uma pessoa.',
          },
          problemas: [],
        }
      return passagemDaSaida(saida, contexto, { acao: 'passar', motivo: 'interesse', resumo })
    case 'passar_pergunta':
      return passagemDaSaida(saida, contexto, {
        acao: 'passar',
        motivo: 'pergunta_fora_do_perfil',
        resumo,
      })
    case 'encerrar': {
      const despedida = limparTexto(semCarimbo(saida.texto))
      // Quem pediu para parar ou se irritou não recebe nada. Nos outros casos a despedida passa
      // pelas regras e não pode soar a robô (desculpas, "não mando mais"); se falhar, encerra sem
      // mensagem. A despedida também não cita tema proibido (RF28).
      const ok =
        despedida &&
        !leadNaoQuerMaisContato(contexto.historico) &&
        !despedidaDeRobo(despedida) &&
        temaProibidoCitado(despedida, contexto.temasProibidos ?? []) === null &&
        problemasDaRespostaNaConversa(despedida, contexto).length === 0
      return {
        acao: { acao: 'encerrar_por_recusa', despedida: ok ? despedida : null },
        problemas: [],
      }
    }
    case 'aguardar': {
      // Trava sem modelo: fora dela (leva fora da janela, depois de mensagem de gente, recusa ou
      // mensagem sem texto), a pessoa vê.
      if (podeAguardarRespostaAutomatica(contexto.historico)) {
        const motivo = limparTexto(saida.resumo) || 'Mensagem automática ou atendente virtual.'
        return { acao: { acao: 'aguardar', motivo }, problemas: [] }
      }
      // O lead nunca escreveu como gente nesta conversa: a passagem "parece automática" dava 1
      // interesse em 74 (12 a 30/11/2026). O bot espera em silêncio, sem chamar o usuário; se uma
      // pessoa escrever, ele responde (decisão do fundador, 30/11/2026).
      // Só quando a regra fixa também acha que nenhuma mensagem do lead é de gente (inclusive a
      // leva nova, que só escapou da janela de tempo); o que parece pessoa continua indo ao usuário.
      if (!leadJaEscreveuComoGente(contexto.historico)) {
        const motivo = [
          'Possível mensagem automática fora da janela: o bot espera uma pessoa.',
          limparTexto(saida.resumo),
        ]
          .filter(Boolean)
          .join(' ')
        return { acao: { acao: 'aguardar', motivo }, problemas: [] }
      }
      return {
        acao: {
          acao: 'passar',
          motivo: 'possivel_mensagem_automatica',
          resumo: [
            'O assistente achou que a mensagem era automática da empresa, mas não teve certeza e preferiu não responder. Confira a conversa.',
            resumoCurto(novas),
          ]
            .filter(Boolean)
            .join(' '),
        },
        problemas: [],
      }
    }
    case 'responder': {
      const texto = limparTexto(semCarimbo(saida.texto))
      return {
        acao: { acao: 'responder', texto },
        problemas: problemasDaRespostaNaConversa(texto, contexto),
      }
    }
  }
}

/**
 * Motivo da passagem do lead fora do critério de corte (decisão do fundador: a pessoa responsável
 * decide, a conversa não encerra). Provisório: o contrato ainda não tem motivo próprio (pedido na
 * issue serial #104); até lá, vale o mais neutro dos que existem, que não grava "Não soube
 * responder", não move o lead a interessado e não conta como recusa na saúde do número. O resumo
 * diz que o lead ficou fora do critério e em qual pergunta.
 */
export const MOTIVO_DA_PASSAGEM_FORA_DO_CRITERIO: MotivoDaPassagem = 'teto_de_mensagens'

const numeroDa = (indice: number | null) => (indice === null ? '' : ` ${indice + 1}`)

/** Resumo para a pessoa responsável quando o lead ficou fora do critério. */
export function resumoForaDoCriterio(
  perguntas: PerguntaDeQualificacao[],
  estado: EstadoDaQualificacao,
): string {
  const i = estado.cortadaNa
  const pergunta = i === null ? undefined : perguntas[i]
  const resposta = i === null ? null : estado.respostas[i]?.resposta
  return [
    `O lead ficou fora do critério de corte da qualificação, na pergunta${numeroDa(i)}${pergunta ? ` ("${pergunta.pergunta}"; critério: ${pergunta.corte})` : ''}.`,
    resposta ? `Resposta dele: "${resposta}".` : '',
    'O assistente parou e não ofereceu horários: veja se vale seguir.',
  ]
    .filter(Boolean)
    .join(' ')
}

/**
 * Travas da qualificação (RF27) com o lead ainda sem qualificar (`em_andamento`): ele não vai para
 * reunião e não recebe reunião nem horários na resposta. Exceção: quem pede para falar com uma
 * pessoa (`pedeParaFalarComPessoa`) passa a ela. A pergunta fora do perfil continua indo à pessoa
 * responsável. O lead fora do critério não passa por aqui: vira passagem própria
 * (`decidirResposta`).
 */
export function problemasDaQualificacao(
  acao: AcaoDaDecisao,
  estado: EstadoDaQualificacao,
  historico: MensagemDoHistorico[],
): string[] {
  if (estado.situacao !== 'em_andamento') return []
  const proxima = numeroDa(estado.proximaPergunta)
  if (acao.acao === 'passar' && acao.motivo === 'interesse') {
    const novas = mensagensNovasDoLead(historico).map((m) => m.texto ?? '')
    const ultimaNossa = historico.findLast((m) => m.autor !== 'lead')?.texto ?? undefined
    if (pedeParaFalarComPessoa(novas, ultimaNossa)) return []
    return [
      `quis passar para reunião antes de terminar a qualificação: aceite em poucas palavras e faça a pergunta de qualificação${proxima} ("responder")`,
    ]
  }
  if (acao.acao === 'responder' && ofereceReuniaoOuHorarios(acao.texto))
    return [
      `ofereceu reunião ou horários antes de terminar a qualificação: faça a pergunta de qualificação${proxima}`,
    ]
  return []
}

/**
 * Lead fora do critério: a ação vira passagem à pessoa responsável, sem horários. Ficam como estão
 * a recusa escrita pelo próprio lead (RF31: sai e entra na supressão), o aguardar (não é uma pessoa)
 * e o pedido de transcrição. A fala de passagem só vem de uma escolha de passagem do modelo.
 */
function passagemForaDoCriterio(
  saida: SaidaDoModelo,
  resultado: ReturnType<typeof acaoDaSaida>,
  contexto: ContextoDaConversa,
  perguntas: PerguntaDeQualificacao[],
  estado: EstadoDaQualificacao,
): ReturnType<typeof acaoDaSaida> {
  const acao = resultado.acao
  if (acao.acao === 'aguardar' || acao.acao === 'pedir_transcricao') return resultado
  if (acao.acao === 'encerrar_por_recusa' && leadRecusouExplicitamente(contexto.historico))
    return resultado
  const escolheuPassar = saida.acao === 'passar_interesse' || saida.acao === 'passar_pergunta'
  return passagemDaSaida(escolheuPassar ? saida : { ...saida, texto: '' }, contexto, {
    acao: 'passar',
    motivo: MOTIVO_DA_PASSAGEM_FORA_DO_CRITERIO,
    resumo: resumoForaDoCriterio(perguntas, estado),
  })
}

/**
 * Travas dos temas proibidos (RF28) na resposta: ela não pode tratar de um tema proibido, e o lead
 * que tocou num deles não recebe resposta (a conversa passa à pessoa).
 */
export function travasDosTemasProibidos(
  acao: AcaoDaDecisao,
  temas: readonly string[],
  temaDoLead: string | null,
): string[] {
  if (acao.acao !== 'responder' || temas.length === 0) return []
  const naResposta = temaProibidoCitado(acao.texto, temas)
  if (naResposta)
    return [
      `a resposta trata do tema proibido "${naResposta}": não fale dele, escolha "passar_pergunta"`,
    ]
  if (temaDoLead)
    return [
      `o lead tocou no tema proibido "${temaDoLead}": não responda sobre ele, escolha "passar_pergunta"`,
    ]
  return []
}

/**
 * Passagem de quem tocou num tema proibido (RF28): marca o tema (fora de "Não soube responder") e
 * avisa no resumo. A fala ao lead nunca cita o tema: a do modelo que cita, ou a falta de fala quando
 * o lead tocou no tema, viram o texto fixo de `avisoDePassagemPadrao`. Assim o aviso de reserva
 * escrito pela IA, que lê a conversa inteira, não entra nessas passagens.
 */
function marcarTemaProibido(
  acao: AcaoDaDecisao,
  temas: readonly string[],
  temaDoLead: string | null,
): AcaoDaDecisao {
  if (acao.acao !== 'passar' || temas.length === 0) return acao
  const falaCitaTema = acao.fala !== undefined && temaProibidoCitado(acao.fala, temas) !== null
  if (!temaDoLead) return falaCitaTema ? { ...acao, fala: avisoDePassagemPadrao() } : acao
  return {
    ...acao,
    fala: acao.fala && !falaCitaTema ? acao.fala : avisoDePassagemPadrao(),
    temaProibido: temaDoLead,
    resumo: `O lead tocou num tema proibido (${temaDoLead}): o assistente não tratou do assunto. ${acao.resumo}`,
  }
}

export async function decidirResposta(
  modelo: ModeloDeIA,
  contexto: ContextoDaConversa,
): Promise<DecisaoDaConversa> {
  const semModelo = decisaoSemModelo(contexto)
  if (semModelo) return { acao: semModelo, modelo: modelo.id, uso: USO_ZERO }

  const perguntas = contexto.perguntasDeQualificacao ?? []
  const textosDoLead = contexto.historico
    .filter((m) => m.autor === 'lead')
    .map((m) => m.texto ?? '')
  // A última tentativa foi barrada pela qualificação: a reserva não vira "Não soube responder".
  let bloqueadaNaQualificacao = false
  const sistema = instrucoesDaDecisao(
    contexto.perfil,
    contexto.lead,
    contexto.anotacoes,
    agoraDoContexto(contexto),
    contexto,
  )
  const mensagens = historicoComHorario(contexto.historico, agoraDoContexto(contexto))
  let uso: UsoDoModelo = USO_ZERO
  const falhas: string[] = []
  // Passagem cuja fala foi recusada: se nenhuma tentativa passar, a passagem segue sem fala.
  let passagemSemFala: PassagemComFala | null = null
  // Fatos e qualificação da última saída legível: não vão ao lead, então valem mesmo com o texto
  // recusado.
  let fatos: FatosDoLead | undefined
  let qualificacao: EstadoDaQualificacao | undefined
  const temas = contexto.temasProibidos ?? []
  const temaDoLead = temas.length
    ? temaProibidoCitado(
        mensagensNovasDoLead(contexto.historico)
          .map((m) => m.texto ?? '')
          .join(' '),
        temas,
      )
    : null
  const comFatos = (decisao: DecisaoDaConversa): DecisaoDaConversa => ({
    ...decisao,
    acao: marcarTemaProibido(decisao.acao, temas, temaDoLead),
    ...(fatos ? { fatosDoLead: fatos } : {}),
    ...(qualificacao ? { qualificacao } : {}),
  })

  for (let tentativa = 0; tentativa < 2; tentativa += 1) {
    bloqueadaNaQualificacao = false
    const extra: MensagemDoModelo[] = falhas.length
      ? [
          {
            papel: 'usuario',
            texto: `[instrução interna, não é do lead] Sua decisão anterior foi recusada por: ${falhas.join('; ')}. Decida de novo seguindo as regras.`,
          },
        ]
      : []
    const resposta = await modelo.gerar({
      sistema,
      mensagens: [...mensagens, ...extra],
      maxTokens: 800,
      temperatura: 0.5,
      esquemaJson: esquemaDaDecisao(perguntas.length > 0),
      sinal: contexto.sinal,
    })
    uso = somarUso(uso, resposta.uso)
    const saida = resposta.motivoDeParada === 'fim' ? lerSaidaDoModelo(resposta.json) : null
    if (!saida) {
      falhas.push(`saída fora do formato (${resposta.motivoDeParada})`)
      continue
    }
    if (saida.fatos) fatos = saida.fatos
    let resultado = acaoDaSaida(saida, contexto)
    // Qualificação (RF27): a resposta citada pelo modelo precisa aparecer no que o lead escreveu.
    // Fora do critério, a conversa passa à pessoa; sem qualificar, as travas vêm antes das outras
    // (a passagem barrada por elas não vira passagem sem fala).
    if (perguntas.length) {
      qualificacao = avaliarQualificacao(perguntas, saida.qualificacao, textosDoLead)
      if (qualificacao.situacao === 'fora_do_criterio') {
        resultado = passagemForaDoCriterio(saida, resultado, contexto, perguntas, qualificacao)
      } else {
        const travas = problemasDaQualificacao(resultado.acao, qualificacao, contexto.historico)
        bloqueadaNaQualificacao = travas.length > 0
        if (travas.length) {
          falhas.push(...travas)
          continue
        }
      }
    }
    // Temas proibidos (RF28): a resposta não trata deles, e quem tocou num deles vai à pessoa.
    const travasDosTemas = travasDosTemasProibidos(resultado.acao, temas, temaDoLead)
    if (travasDosTemas.length) {
      falhas.push(...travasDosTemas)
      continue
    }
    if (!resultado.problemas.length)
      return comFatos({ acao: resultado.acao, modelo: modelo.id, uso })
    if (resultado.passagemSemFala) passagemSemFala = resultado.passagemSemFala
    falhas.push(...resultado.problemas)
  }

  // A fala de passagem foi recusada: a conversa vai para a pessoa do mesmo jeito, e o aviso ao
  // lead sai pela reserva (`gerarAvisoDePassagem`), com a conversa inteira.
  if (passagemSemFala) return comFatos({ acao: passagemSemFala, modelo: modelo.id, uso })

  // Duas tentativas falharam: a pessoa assume, em vez de arriscar uma mensagem fora das regras.
  if (bloqueadaNaQualificacao)
    return comFatos({
      acao: {
        acao: 'passar',
        motivo: MOTIVO_DA_PASSAGEM_FORA_DO_CRITERIO,
        resumo: [
          'O assistente não conseguiu seguir a qualificação (o lead quer avançar antes de responder às perguntas) e não ofereceu horários.',
          resumoCurto(mensagensNovasDoLead(contexto.historico)),
        ]
          .filter(Boolean)
          .join(' '),
      },
      modelo: modelo.id,
      uso,
    })
  return comFatos({
    acao: {
      acao: 'passar',
      motivo: 'pergunta_fora_do_perfil',
      resumo: [
        'O assistente não conseguiu responder dentro das regras.',
        resumoCurto(mensagensNovasDoLead(contexto.historico)),
      ]
        .filter(Boolean)
        .join(' '),
    },
    modelo: modelo.id,
    uso,
  })
}
