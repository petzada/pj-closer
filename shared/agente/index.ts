// Agente de IA do PJ Closer: o cérebro do bot, independente de modelo e de canal. Recebe contexto e
// devolve texto ou uma ação; não envia nada.
export {
  criarModelo,
  lerIdDoModelo,
  custoEmDolares,
  MODELO_DEEPSEEK,
  MODELO_HAIKU,
  type AmbienteDoModelo,
} from './modelos'
export {
  AVISO_DE_VENDA_PARA_EMPRESAS,
  camposDasRespostas,
  IDS_DAS_PERGUNTAS,
  instrucoesDaRedacao,
  PERGUNTAS_DA_ENTREVISTA,
  perguntasDaTrilha,
  redigirPerfil,
  TRILHAS_NA_ENTREVISTA,
  validarRespostas,
  type IdDaPergunta,
  type OpcoesDaRedacao,
  type PerfilRedigido,
  type TrilhaNaEntrevista,
  type PerguntaDaEntrevista,
  type RespostasDaEntrevista,
} from './entrevista'
export {
  ESTILO_PADRAO,
  ESTILOS_DE_ABORDAGEM,
  estiloPorId,
  IDS_DOS_ESTILOS,
  INSTRUCOES_POR_TRILHA,
  tomDaConversa,
  type EstiloDeAbordagem,
  type IdDoEstilo,
} from './estilos'
export {
  gerarPrimeiraMensagem,
  problemasDaPrimeiraMensagem,
  type PedidoDePrimeiraMensagem,
  type PrimeiraMensagem,
} from './primeira-mensagem'
export {
  gerarMensagemPropria,
  type MensagemPropria,
  type PedidoDeMensagemPropria,
} from './mensagem-propria'
export {
  DESCRICAO_DAS_VARIAVEIS,
  limparAbordagemPropria,
  problemasDaAbordagemPropria,
  problemasDaVersao,
  TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA,
  VARIAVEIS_DA_MENSAGEM,
} from './modelo-de-mensagem'
export {
  decidirResposta,
  decisaoSemModelo,
  mensagensNovasDoLead,
  TETO_DE_MENSAGENS_DO_BOT,
  type AcaoDaDecisao,
  type ContextoDaConversa,
  type DecisaoDaConversa,
  type PassagemComFala,
} from './decisao'
export {
  avaliarQualificacao,
  limparPerguntasDeQualificacao,
  LIMITE_DA_PERGUNTA_DE_QUALIFICACAO,
  LIMITE_DO_CRITERIO_DE_CORTE,
  MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO,
  MINIMO_DE_PERGUNTAS_DE_QUALIFICACAO,
  podeReceberHorarios,
  problemasDasPerguntasDeQualificacao,
  SITUACOES_DA_QUALIFICACAO,
  VEREDITOS_DA_QUALIFICACAO,
  type EstadoDaQualificacao,
  type RespostaDeQualificacao,
  type SituacaoDaQualificacao,
  type VereditoDaQualificacao,
} from './qualificacao'
export { perfilParaOAgente } from './perfil-do-agente'
export {
  limparTemasProibidos,
  LIMITE_DO_TEMA_PROIBIDO,
  MAXIMO_DE_TEMAS_PROIBIDOS,
  problemasDosTemasProibidos,
  temaProibidoCitado,
} from './temas-proibidos'
export {
  classificacaoEfetiva,
  gerarRetomada,
  problemasDaRetomada,
  retomadaPadrao,
  TAMANHO_MAXIMO_DA_2A_RETOMADA,
  TAMANHO_MAXIMO_DA_RETOMADA,
  type PedidoDaRetomada,
} from './retomada'
export {
  avisoDePassagemPadrao,
  gerarAvisoDePassagem,
  problemasDoAviso,
  TAMANHO_MAXIMO_DO_AVISO,
} from './aviso-de-passagem'
export {
  chaveDaPergunta,
  ITENS_DO_MEDIDOR,
  limparFatosDoLead,
  medidorDoVendedor,
  MENSAGENS_DO_ENSINO,
  problemasDoEnsino,
  type EnsinoDoVendedor,
  type IdDoItemDoMedidor,
  type ItemDoMedidor,
  type MedidorDoVendedor,
} from './ensino'
export {
  avaliarRetornoAposRecusa,
  type PedidoDeRetornoAposRecusa,
  type RetornoAposRecusa,
} from './retorno'
export { perfilVendeSite } from './oferta'
export {
  ajustarArtigoDaEmpresa,
  comPreposicao,
  generoPorRegra,
  limparNomeParaConversa,
  type GeneroDaEmpresa,
} from './nome-da-empresa'
export {
  leadDaPlanilha,
  leadDaReceita,
  nomeNaConversa,
  ORIGEM_DO_NUMERO_DA_PLANILHA,
  ORIGEM_DO_NUMERO_DA_RECEITA,
  type DadosDaReceitaParaOAgente,
  type LeadDoAgente,
} from './receita'
export { COBERTURA_DA_MASCARAGEM, mascararDadosSensiveis, ROTULOS_DA_MASCARAGEM } from './mascarar'
export { TEXTO_DAS_REGRAS_FIXAS } from './regras'
export { leadRecusouExplicitamente, leadSeIrritou, pedeParaParar } from './recusa'
export { pedidoClaroDeParar } from './pedido-de-parar'
export {
  gerarAcompanhamento,
  problemasDoAcompanhamento,
  TAMANHO_MAXIMO_DO_ACOMPANHAMENTO,
} from './acompanhamento'
export {
  automaticaIndicaOutroCanal,
  eAtendenteVirtual,
  eRepasse,
  indicaOutroCanal,
  JANELA_DA_RESPOSTA_AUTOMATICA_MS,
  leadJaEscreveuComoGente,
  pareceRespostaAutomatica,
  podeAguardarRespostaAutomatica,
  soReacaoOuFigurinha,
  soRespostaAutomatica,
} from './resposta-automatica'
