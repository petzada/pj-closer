// Esquema do D1 (SQLite), descrito com Drizzle. É a fonte dos tipos; o SQL que roda em produção
// fica em `shared/db/migrations/` e o teste `esquema.test.ts` garante que os dois batem.
//
// Convenções:
// - Horários: inteiros em milissegundos desde 1970 (UTC). Ver `shared/contratos/tempo.ts`.
// - Telefones: só dígitos, com DDI (`5511999990000`).
// - Dinheiro: inteiros em centavos.
// - Valores fechados (estados, tipos): texto validado pelos tipos de `shared/contratos`. Não há
//   `check` no banco, porque no SQLite acrescentar um valor exigiria recriar a tabela.
// - Tabela de cliente tem a coluna `conta_id` (propriedade `contaId`), com `on delete cascade`.
//   Tabela sem dono fica listada em `TABELAS_GLOBAIS`. O acesso passa por `shared/db/dono.ts`.
// - Mudança de esquema segue expand/contract (ver AGENTS.md).
import { sql } from 'drizzle-orm'
import {
  customType,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core'
import type { AbordagemPropria } from '../contratos/abordagem'
import {
  ESTADOS_DA_PERGUNTA_SEM_RESPOSTA,
  type FatosDoLead,
  type PerguntaFrequente,
} from '../contratos/agente'
import { TIPOS_DE_ACAO_ADMINISTRATIVA, type DetalheDaAcaoAdministrativa } from '../contratos/admin'
import {
  CICLOS_DA_ASSINATURA,
  gravarPlano,
  lerPlanoGravado,
  type PlanoDaAssinatura,
  ESTADOS_DA_ASSINATURA,
  ESTADOS_DO_DESCONTO_DE_PERMANENCIA,
  ESTADOS_DO_PAGAMENTO,
  TIPOS_DE_PAGAMENTO,
  MEIOS_DE_PAGAMENTO,
  MOTIVOS_DE_SAIDA,
  ORIGENS_DO_MOTIVO_DE_SAIDA,
  PASSOS_DO_PAGAMENTO,
  PROVEDORES_DE_PAGAMENTO,
  TIPOS_DE_ACEITE,
} from '../contratos/assinatura'
import {
  CLASSIFICACOES_DE_SITE,
  ESTADOS_DO_WHATSAPP,
  GENEROS_DO_NOME,
  ORIGENS_DO_TELEFONE,
  SITUACOES_DA_VERIFICACAO,
  VEREDITOS_DA_TRIAGEM,
} from '../contratos/busca'
import {
  ESTADOS_DA_CAMPANHA,
  ESTADOS_DA_RESERVA,
  ESTADOS_DO_ENVIO,
  MOTIVOS_DE_BLOQUEIO,
  MOTIVOS_DE_CANCELAMENTO_DO_ENVIO,
  MOTIVOS_DE_PAUSA,
  ORIGENS_DA_CAMPANHA,
  RITMOS_DE_ENVIO,
  TIPOS_DE_ENVIO,
  TIPOS_DE_EVENTO_DE_SAUDE,
} from '../contratos/campanha'
import {
  ETAPAS_DO_ONBOARDING,
  PAPEIS_DA_CONTA,
  type IdConta,
  type OrigemDaConta,
} from '../contratos/conta'
import {
  ENTREGAS_DO_EMAIL,
  ESTADOS_DO_EMAIL,
  TIPOS_DE_EMAIL,
  type DadosDoEmail,
} from '../contratos/email'
import { ESTADOS_DO_AVISO, MODULOS_DO_MOTOR, PROVEDORES_DE_AVISO } from '../contratos/eventos'
import {
  TIPOS_DA_MARCA_DE_TESTE_GRATIS,
  TIPOS_DO_REGISTRO_DE_COBRANCA,
} from '../contratos/exclusao'
import {
  AUTORES_DA_MENSAGEM,
  ESTADOS_DA_MENSAGEM,
  ESTADOS_DA_PASSAGEM,
  ESTAGIOS_DO_FUNIL,
  MOTIVOS_DA_PASSAGEM,
  MOTIVOS_DE_ENCERRAMENTO,
  ORIGENS_DA_CONVERSA,
  QUEM_FALA,
  TIPOS_DE_MENSAGEM,
} from '../contratos/funil'
import {
  ESTADOS_DA_DEVOLUCAO_DE_PIX,
  FORMAS_DA_DEVOLUCAO_DE_PIX,
  ORIGENS_DA_DEVOLUCAO_DE_PIX,
} from '../contratos/devolucao'
import { TRILHAS_DE_OFERTA } from '../contratos/oferta'
import {
  FONTES_DA_BUSCA,
  MOTIVOS_DA_SUPRESSAO,
  ORIGENS_DO_LEAD,
  PORTES_DA_RECEITA,
  type FiltrosDaBusca,
} from '../contratos/receita'
import {
  AUTORES_NO_SUPORTE,
  ESTADOS_DO_SUPORTE,
  MOTIVOS_DO_CASO,
  MOTIVOS_DO_FIM_DO_SUPORTE,
  type TarefaDoCaso,
} from '../contratos/suporte'
import { ITENS_DE_USO, ITENS_DE_USO_POR_DIA } from '../contratos/uso'
import {
  ESTADOS_DO_ADICIONAL,
  ESTADOS_DO_VENDEDOR,
  ORIGENS_DO_ADICIONAL,
  PAPEIS_DO_VENDEDOR,
  type IdVendedor,
} from '../contratos/vendedor'
import { ESTADOS_DA_CONEXAO, PROVEDORES_DE_WHATSAPP } from '../contratos/whatsapp'
import {
  MOTIVOS_DA_FILA_ACABANDO,
  SITUACOES_DO_REABASTECIMENTO,
  type PlanoDoReabastecimento,
} from '../contratos/reabastecimento'
import { ESTADOS_DA_AGENDA, PROVEDORES_DE_AGENDA } from '../contratos/agenda'
import {
  ESTADOS_DO_PAGAMENTO_DO_CHECKOUT,
  MEIOS_DO_CHECKOUT,
  PLANOS_DA_FASE_A,
} from '../contratos/checkout'
import {
  CANAIS_DA_CADENCIA,
  IDENTIDADES_DO_AGENTE,
  TIPOS_DE_PASSO_DA_CADENCIA,
  type IcpDoAgente,
  type PerguntaDeQualificacao,
  type RespostaDeQualificacao,
} from '../contratos/agentes'
import {
  ESTADOS_DA_VALIDACAO,
  MOTIVOS_DA_EMPRESA_OCULTA,
  type OrigemDoDado,
} from '../contratos/base'
import {
  CANAIS_DE_INBOUND,
  ESTADOS_DA_APROVACAO,
  ESTADOS_DA_ENTRADA_INBOUND,
} from '../contratos/conversa'
import {
  ESTADOS_DO_DESFECHO,
  MOTIVOS_DA_REUNIAO_RUIM,
  RESULTADOS_DO_DESFECHO,
  TIPOS_DE_DESFECHO,
} from '../contratos/desfecho'
import { ESTADOS_DA_GARANTIA, type CondicoesDaGarantia } from '../contratos/garantia'
import { ITENS_DE_USO_POR_IP, type FalaSimulada } from '../contratos/onboarding'
import { ESTADOS_DO_PEDIDO_DE_REMOCAO } from '../contratos/remocao'
import {
  ESTADOS_DO_USUARIO_DA_CONTA,
  PAPEIS_NA_CONTA,
  type IdUsuarioDaConta,
} from '../contratos/usuarios-da-conta'
import {
  ESTADOS_DA_ENTREGA_DE_WEBHOOK,
  EVENTOS_DO_WEBHOOK,
  type EventoDoWebhook,
} from '../contratos/webhook'

const id = () => text('id').primaryKey()
const criadoEm = () => integer('criado_em').notNull()
const atualizadoEm = () => integer('atualizado_em').notNull()
const booleano = (nome: string) => integer(nome, { mode: 'boolean' })
const json = <T>(nome: string) => text(nome, { mode: 'json' }).$type<T>()
/**
 * Plano da assinatura (`PLANOS_DA_ASSINATURA`). No banco ficam os nomes herdados (`essencial`,
 * `completo`; o padrão da coluna continua `essencial`): a escrita traduz com `gravarPlano` e a
 * leitura com `lerPlanoGravado`, para o app de antes da S1 (#104) ainda ler tudo se for revertido.
 * Consulta em SQL cru que compara o plano precisa usar os nomes gravados (`PLANOS_HERDADOS`).
 */
const plano = customType<{ data: PlanoDaAssinatura; driverData: string }>({
  dataType: () => 'text',
  toDriver: (valor) => gravarPlano(valor),
  fromDriver: (valor) => lerPlanoGravado(valor),
})

// ---------------------------------------------------------------------------------------------
// Login (Better Auth). As tabelas "user", "session", "account" e "verification" são da biblioteca
// (migration 0001) e só ela escreve nelas. Aqui fica o mínimo de "user" para chaves estrangeiras e
// leitura de nome e e-mail.
// ---------------------------------------------------------------------------------------------

export const usuarios = sqliteTable('user', {
  id: text('id').primaryKey(),
  nome: text('name').notNull(),
  email: text('email').notNull().unique(),
  imagem: text('image'),
  /** Data em texto ISO, gravada pela biblioteca de login. */
  criadoEm: text('createdAt').notNull(),
})

// ---------------------------------------------------------------------------------------------
// Conta
// ---------------------------------------------------------------------------------------------

/**
 * Uma linha por usuário do login, com os dados de produto da conta. `contaId` é a coluna `id` e
 * vale o mesmo que `user.id`: assim a conta é tratada como qualquer tabela de cliente.
 */
export const contas = sqliteTable(
  'contas',
  {
    contaId: text('id')
      .$type<IdConta>()
      .primaryKey()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    papel: text('papel', { enum: PAPEIS_DA_CONTA }).notNull().default('cliente'),
    /** WhatsApp pessoal do usuário: recebe os avisos de passagem, e o bot ignora mensagens dele. */
    whatsappPessoal: text('whatsapp_pessoal'),
    // A janela de envio, o contato confirmado e a comemoração vista moram no vendedor (`vendedores`);
    // as colunas antigas saíram de `contas` na migration 0052 (contract dos vendedores).
    onboardingEtapa: text('onboarding_etapa', { enum: ETAPAS_DO_ONBOARDING })
      .notNull()
      .default('aceite'),
    onboardingConcluidoEm: integer('onboarding_concluido_em'),
    /**
     * Cancelamento PEDIDO PELO PRÓPRIO USUÁRIO (`registrarCancelamento` com `pedidoPeloUsuario`).
     * Tudo é apagado em `apagarEm` = fim do período pago + 30 dias. Voltar a assinar (pagamento
     * confirmado) limpa as duas marcas. Cancelamento vindo do provedor não grava nada aqui.
     */
    canceladaEm: integer('cancelada_em'),
    apagarEm: integer('apagar_em'),
    /**
     * Teto diário de redações do perfil pela IA (`registrarRedacao`): o dia de Brasília
     * (`AAAA-MM-DD`) da última redação e quantas a conta pediu nesse dia.
     */
    redacoesDia: text('redacoes_dia'),
    redacoesNoDia: integer('redacoes_no_dia').notNull().default(0),
    /** De onde veio a primeira visita (UTM). Gravada só quando a conta nasce; `null` = sem origem. */
    origem: json<OrigemDaConta>('origem'),
    /** Quando a pessoa pediu para não receber mais e-mails de oferta. `null`: pode receber. */
    ofertasRecusadasEm: integer('ofertas_recusadas_em'),
    /** Conta de teste, marcada pelo fundador no painel: fica fora de todos os números do painel. */
    teste: booleano('teste').notNull().default(false),
    /**
     * Fim do trial dado pelo fundador no painel (acesso completo sem pagar até aqui). Depois dele
     * vale o mesmo caminho da assinatura vencida: 3 dias para ler e responder, conexão removida em 7.
     * `null`: a conta nunca teve trial.
     */
    trialAte: integer('trial_ate'),
    /**
     * Última vez que a pessoa usou a área logada (qualquer página ou rota com sessão), gravada no
     * máximo a cada `INTERVALO_DO_ULTIMO_ACESSO_MS`. Mede os "48 h sem entrar" dos e-mails de
     * progresso da primeira semana. `null`: ainda não entrou desde que a coluna existe.
     */
    ultimoAcessoEm: integer('ultimo_acesso_em'),
    /**
     * Quando o próprio usuário pediu "Excluir minha conta" (tema 11 das melhorias do feedback). O
     * expurgo apaga a conta na rodada seguinte, mesmo em teste, isenta ou com complemento de sites
     * encerrando; nunca a do fundador. `null`: sem pedido. Não há como desfazer.
     */
    exclusaoPedidaEm: integer('exclusao_pedida_em'),
    /**
     * CNPJ da empresa da conta, só dígitos (texto: há CNPJ alfanumérico). Obrigatório para a conta
     * nova (RF1, E1.1), conferido no código: a coluna é anulável porque entrou depois (expand). Único
     * entre as contas (`contas_cnpj_uq`): o mesmo CNPJ não abre duas contas.
     */
    cnpj: text('cnpj'),
    /** Razão social, da Receita, gravada com o CNPJ. */
    razaoSocial: text('razao_social'),
    /** Site (ou Instagram) que a pessoa colou no onboarding (RF4). */
    site: text('site'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('contas_cnpj_uq')
      .on(t.cnpj)
      .where(sql`${t.cnpj} is not null`),
  ],
)

const contaId = () =>
  text('conta_id')
    .$type<IdConta>()
    .notNull()
    .references(() => contas.contaId, { onDelete: 'cascade' })

/**
 * Agente da conta (PRD, seção 9: `agentes` nasce de `vendedores`; a tabela mantém o nome herdado
 * para não reconstruir nada). Na fase A, cada agente é um número, um perfil (`perfis_dos_vendedores`)
 * e uma cadência (`passos_da_cadencia`).
 *
 * Vendedor da conta (decisões, seção 16): WhatsApp, agente, campanhas, fila, ritmo e horário
 * próprios. Toda conta tem o principal, com o MESMO id da conta (`vendedorPrincipalDa`), criado pela
 * migration 0044 nas contas que existiam e por `garantirConta` (no mesmo lote da conta) na conta
 * nova. Até 2 adicionais. A linha nunca é apagada (só sai com a conta): as conversas abordadas ficam
 * como histórico.
 */
export const vendedores = sqliteTable(
  'vendedores',
  {
    id: text('id').$type<IdVendedor>().primaryKey(),
    contaId: contaId(),
    papel: text('papel', { enum: PAPEIS_DO_VENDEDOR }).notNull(),
    /** Nome que a pessoa vê no seletor ("Sites e sistemas", "Meu vendedor"...). */
    nome: text('nome').notNull(),
    /** Dias e horário de envio. Dias: 1 = segunda ... 6 = sábado. Padrão de segunda a sexta, 9h às 18h. */
    janelaDias: json<number[]>('janela_dias')
      .notNull()
      .default(sql`'[1,2,3,4,5]'`),
    janelaInicioMinutos: integer('janela_inicio_minutos').notNull().default(540),
    janelaFimMinutos: integer('janela_fim_minutos').notNull().default(1080),
    /** Quando a pessoa confirmou os dias e o horário de envio deste vendedor. */
    contatoConfirmadoEm: integer('contato_confirmado_em'),
    /** Quando a pessoa viu (ou dispensou) a comemoração da primeira resposta deste vendedor. */
    comemoracaoVistaEm: integer('comemoracao_vista_em'),
    /** Aceite de responsabilidade pela oferta deste vendedor (gravado na criação de cada um). */
    ofertaAceitaEm: integer('oferta_aceita_em'),
    estado: text('estado', { enum: ESTADOS_DO_VENDEDOR }).notNull().default('ativo'),
    encerradoEm: integer('encerrado_em'),
    /** Quando o perfil e as conversas sem abordagem do vendedor encerrado foram apagados. */
    apagadoEm: integer('apagado_em'),
    /**
     * Aceite do risco de usar o número principal da empresa neste agente (RF16), com o aviso
     * específico. `null`: número dedicado, ou ainda sem aceite.
     */
    numeroPrincipalAceitoEm: integer('numero_principal_aceito_em'),
    /**
     * Quando o gestor liberou o agente da aprovação das 20 primeiras conversas antes do fim (RF29).
     * `null`: a aprovação vale até 20 conversas aprovadas (contadas em `fila_de_aprovacao`).
     */
    aprovacaoLiberadaEm: integer('aprovacao_liberada_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    index('vendedores_conta_idx').on(t.contaId, t.papel),
    uniqueIndex('vendedores_principal_uq')
      .on(t.contaId)
      .where(sql`${t.papel} = 'principal'`),
  ],
)

/** Chave estrangeira para o vendedor, obrigatória (`NOT NULL` desde a migration 0052). */
const vendedorId = () =>
  text('vendedor_id')
    .$type<IdVendedor>()
    .notNull()
    .references(() => vendedores.id)

/** Vendedor dono do lead: anulável, porque a empresa nunca abordada não tem dono. */
const vendedorDono = () =>
  text('vendedor_id')
    .$type<IdVendedor>()
    .references(() => vendedores.id)

/**
 * Perfil de oferta de cada vendedor (o agente dele): a IA redige `texto` a partir de `respostas`, e
 * o usuário revisa. A migration 0044 copiou para o vendedor principal o perfil de cada conta, que
 * morava em `perfis_de_oferta` (apagada na 0052).
 */
export const perfisDosVendedores = sqliteTable(
  'perfis_dos_vendedores',
  {
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .primaryKey()
      .references(() => vendedores.id, { onDelete: 'cascade' }),
    contaId: contaId(),
    /** Em nome de quem o bot fala. */
    nomeDeApresentacao: text('nome_de_apresentacao'),
    /** Respostas do passo a passo de perguntas fixas: `{ idDaPergunta: resposta }`. */
    respostas: json<Record<string, string>>('respostas')
      .notNull()
      .default(sql`'{}'`),
    /** Perfil redigido pela IA e revisado pelo usuário. */
    texto: text('texto'),
    /** Identificadores dos estilos de abordagem escolhidos. */
    estilos: json<string[]>('estilos')
      .notNull()
      .default(sql`'[]'`),
    precoAPartirDeCentavos: integer('preco_a_partir_de_centavos'),
    portfolioUrl: text('portfolio_url'),
    revisadoEm: integer('revisado_em'),
    /** Trilha escolhida. `null` (contas de antes das trilhas): vale `sites`. */
    trilha: text('trilha', { enum: TRILHAS_DE_OFERTA }),
    // O que o usuário ensina ao vendedor (temas 3 e 5 das melhorias do feedback), fora do cadastro
    // obrigatório. Limites em `shared/contratos/agente.ts`. As respostas originais da entrevista,
    // que o agente recebe abaixo do perfil, são as de `respostas`.
    /** "Como eu falo": instruções livres do usuário (até `LIMITE_DO_COMO_EU_FALO`). */
    comoEuFalo: text('como_eu_falo'),
    garantia: text('garantia'),
    /** Prazo, forma de pagamento, o que está incluso. */
    condicoes: text('condicoes'),
    /** Texto ou link pronto (proposta, catálogo) que o agente manda quando o lead pede para ver. */
    materialParaEnviar: text('material_para_enviar'),
    /** Até `MAXIMO_DE_PERGUNTAS_FREQUENTES` pares, na ordem em que o usuário os pôs. */
    perguntasFrequentes: json<PerguntaFrequente[]>('perguntas_frequentes')
      .notNull()
      .default(sql`'[]'`),
    // Fase A (M0.3). A "base aprovada" do RF28 é `perguntasFrequentes`; o nome mostrado ao lead na
    // identidade "pessoa da empresa" é `nomeDeApresentacao`.
    /** Como o agente se apresenta (RF18). `null`: ainda não escolhido. */
    identidade: text('identidade', { enum: IDENTIDADES_DO_AGENTE }),
    /** Setor da empresa, proposto pela IA a partir do site (RF4). */
    setor: text('setor'),
    /** Playbook de setor escolhido (contabilidade, SST, corretoras ou horizontal). */
    playbook: text('playbook'),
    /** ICP: quem abordar (RF4, RF5, RF9). `null`: ainda não montado. */
    icp: json<IcpDoAgente>('icp'),
    /** Quando a pessoa aprovou o ICP e a lista (RF5); é uma das condições da garantia (RF54). */
    icpAprovadoEm: integer('icp_aprovado_em'),
    /** 3 ou 4 perguntas de qualificação com o critério de corte (RF27), na ordem. */
    perguntasDeQualificacao: json<PerguntaDeQualificacao[]>('perguntas_de_qualificacao')
      .notNull()
      .default(sql`'[]'`),
    /** Temas que o agente nunca trata: passa ao responsável (RF28). */
    temasProibidos: json<string[]>('temas_proibidos')
      .notNull()
      .default(sql`'[]'`),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [index('perfis_dos_vendedores_conta_idx').on(t.contaId)],
)

/** Registro de aceite, com data e versão do texto aceito. */
export const aceites = sqliteTable(
  'aceites',
  {
    id: id(),
    contaId: contaId(),
    tipo: text('tipo', { enum: TIPOS_DE_ACEITE }).notNull(),
    versao: text('versao').notNull(),
    aceitoEm: integer('aceito_em').notNull(),
    // Aceite por agente (S1, #104): o do número principal (RF16) é de um agente e de um usuário,
    // com o texto mostrado. Nos aceites da conta, os três ficam nulos.
    /** Agente do aceite. `null`: aceite da conta. */
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .references((): AnySQLiteColumn => vendedores.id, { onDelete: 'cascade' }),
    /** Quem aceitou (linha em `usuarios_da_conta`). */
    usuarioId: text('usuario_id')
      .$type<IdUsuarioDaConta>()
      .references((): AnySQLiteColumn => usuariosDaConta.id, { onDelete: 'set null' }),
    /** O texto mostrado no aceite, por extenso. */
    texto: text('texto'),
  },
  (t) => [
    // Aceite da conta: um por tipo e versão. O índice antigo (sem a condição) saiu na 0003, para o
    // aceite por agente caber um por agente.
    uniqueIndex('aceites_conta_tipo_versao_uq')
      .on(t.contaId, t.tipo, t.versao)
      .where(sql`${t.vendedorId} is null`),
    // Aceite por agente: um por agente, tipo e versão.
    uniqueIndex('aceites_agente_tipo_versao_uq')
      .on(t.contaId, t.vendedorId, t.tipo, t.versao)
      .where(sql`${t.vendedorId} is not null`),
  ],
)

// ---------------------------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------------------------

/**
 * Conexão do número no provedor. Cada vendedor tem no máximo uma conexão viva (não removida); as
 * antigas ficam como histórico quando o número é trocado. O índice antigo de uma conexão viva por
 * conta saiu na migration 0045 (V2).
 */
export const conexoes = sqliteTable(
  'conexoes',
  {
    id: id(),
    contaId: contaId(),
    /** Vendedor dono do número. */
    vendedorId: vendedorId(),
    provedor: text('provedor', { enum: PROVEDORES_DE_WHATSAPP }).notNull().default('whatsmiau'),
    /** Nome da conexão no provedor. Único em toda a plataforma: os avisos chegam por ele. */
    instancia: text('instancia').notNull(),
    estado: text('estado', { enum: ESTADOS_DA_CONEXAO }).notNull().default('criada'),
    /** Número conectado, preenchido quando o provedor informa. */
    numero: text('numero'),
    conectadaEm: integer('conectada_em'),
    desconectadaEm: integer('desconectada_em'),
    /**
     * Última vez que a conexão foi vista aberta (#146): horário do provedor no aviso de conectada,
     * ou o nosso relógio quando a confirmação veio de uma consulta. Aviso de queda mais antigo que
     * isto chegou fora de ordem e é ignorado.
     */
    reconectadaEm: integer('reconectada_em'),
    /**
     * Número a conferir (#160): a conexão já conectada mostrou um QR code novo ou caiu com 401, e o
     * número que voltar pode ser outro. Regravado com o horário em que ela volta a conectar.
     * Enquanto preenchido e recente, o motor não inicia mensagens; o monitor de saúde limpa ao
     * conferir o número (`motor/src/saude/monitor.ts`, `conferirNumero`).
     */
    numeroAConferirDesde: integer('numero_a_conferir_desde'),
    motivoDaQueda: text('motivo_da_queda'),
    removidaEm: integer('removida_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('conexoes_instancia_uq').on(t.instancia),
    uniqueIndex('conexoes_viva_por_vendedor_uq')
      .on(t.vendedorId)
      .where(sql`${t.removidaEm} is null`),
  ],
)

/** Cache global da verificação de WhatsApp: vale por 30 dias para todas as contas. */
export const verificacoesDeWhatsapp = sqliteTable('verificacoes_de_whatsapp', {
  telefone: text('telefone').primaryKey(),
  temWhatsapp: booleano('tem_whatsapp').notNull(),
  jid: text('jid'),
  verificadoEm: integer('verificado_em').notNull(),
})

/**
 * Lista de bloqueio global: número que recusou ou pediu para parar. Vale para todas as contas, é
 * permanente e não é apagada quando a conta que a gerou é cancelada (por isso `origemConta` não é
 * chave estrangeira). A chave primária é a restrição de unicidade.
 */
export const bloqueios = sqliteTable('bloqueios', {
  telefone: text('telefone').primaryKey(),
  motivo: text('motivo', { enum: MOTIVOS_DE_BLOQUEIO }).notNull(),
  origemConta: text('origem_conta'),
  criadoEm: criadoEm(),
})

/**
 * Reserva de lead: quem abordou primeiro fica com o número por 7 dias. A chave primária no telefone
 * é a restrição que impede duas contas de reservarem o mesmo lead. Tabela global: a regra roda só
 * no servidor, e nenhuma conta vê quem reservou o quê.
 */
export const reservas = sqliteTable(
  'reservas',
  {
    telefone: text('telefone').primaryKey(),
    reservadaPor: text('reservada_por')
      .$type<IdConta>()
      .notNull()
      .references(() => contas.contaId, { onDelete: 'cascade' }),
    estado: text('estado', { enum: ESTADOS_DA_RESERVA }).notNull().default('ativa'),
    reservadaEm: integer('reservada_em').notNull(),
    /** Fim da reserva. Em `fechada`, 30 dias depois da venda (`null` só em fechada antiga). */
    expiraEm: integer('expira_em'),
  },
  (t) => [
    index('reservas_reservada_por_idx').on(t.reservadaPor),
    index('reservas_expira_idx').on(t.expiraEm),
  ],
)

// ---------------------------------------------------------------------------------------------
// Busca e leads
// ---------------------------------------------------------------------------------------------

/** Uso de busca: uma linha por busca feita. A cota mensal conta as linhas do mês. */
export const buscas = sqliteTable(
  'buscas',
  {
    id: id(),
    contaId: contaId(),
    nicho: text('nicho').notNull(),
    cidade: text('cidade').notNull(),
    semSite: booleano('sem_site').notNull().default(true),
    resultadosBrutos: integer('resultados_brutos').notNull().default(0),
    resultadosAproveitaveis: integer('resultados_aproveitaveis').notNull().default(0),
    numerosVerificados: integer('numeros_verificados').notNull().default(0),
    /** Chamadas ao Text Search que a busca fez (1 a 3 páginas). O Google cobra por chamada. */
    chamadasAoMaps: integer('chamadas_ao_maps').notNull().default(1),
    /** Lugares abertos sem site, entre os brutos. */
    resultadosSemSite: integer('resultados_sem_site').notNull().default(0),
    /** Lugares abertos cujo site é só rede social ou link de bio, entre os brutos. */
    resultadosSoRedeSocial: integer('resultados_so_rede_social').notNull().default(0),
    /**
     * Como foi a verificação de WhatsApp. `anomalia` (10 ou mais números consultados e nenhum com
     * WhatsApp) e `falhou` são sinais de defeito do provedor; o painel administrativo lê esta marca.
     */
    verificacao: text('verificacao', { enum: SITUACOES_DA_VERIFICACAO }).notNull().default('ok'),
    /** Google ou Receita. Cada fonte tem a sua cota mensal (R4.2). */
    fonte: text('fonte', { enum: FONTES_DA_BUSCA }).notNull().default('google'),
    /**
     * Filtros que bastam para refazer a busca (R7.3): CNAEs, município, janela e portes na Receita;
     * o município no Google. `null` nas buscas antigas.
     */
    filtros: json<FiltrosDaBusca>('filtros'),
    criadoEm: criadoEm(),
  },
  (t) => [
    index('buscas_conta_criado_idx').on(t.contaId, t.criadoEm),
    index('buscas_conta_fonte_criado_idx').on(t.contaId, t.fonte, t.criadoEm),
  ],
)

/**
 * Lead de uma conta. Guarda só o mínimo do Google Maps que a conversa precisa, mais os sinais de
 * prioridade (classificação do site, volume de avaliações). Lead nunca abordado é apagado em 30
 * dias.
 */
export const leads = sqliteTable(
  'leads',
  {
    id: id(),
    contaId: contaId(),
    buscaId: text('busca_id').references(() => buscas.id, { onDelete: 'set null' }),
    /** Identificador do lugar no Google Maps. */
    lugarId: text('lugar_id').notNull(),
    nome: text('nome').notNull(),
    telefone: text('telefone').notNull(),
    categoria: text('categoria'),
    cidade: text('cidade'),
    /** O Google Maps informa algum site (próprio ou rede social). */
    temSite: booleano('tem_site').notNull().default(false),
    /** Sem site, só rede social ou link de bio, ou site próprio. A abertura do bot depende dela. */
    classificacaoDeSite: text('classificacao_de_site', { enum: CLASSIFICACOES_DE_SITE })
      .notNull()
      .default('sem_site'),
    avaliacoes: integer('avaliacoes').notNull().default(0),
    /** Maior vem primeiro. Calculada na busca a partir dos sinais. */
    prioridade: integer('prioridade').notNull().default(0),
    /** Primeira abordagem. `null` = nunca abordado (entra no expurgo de 30 dias). */
    abordadoEm: integer('abordado_em'),
    /**
     * Vendedor dono da empresa (seção 16, "uma empresa, um vendedor"): gravado na primeira
     * abordagem e nunca mais trocado. `null` = livre (nunca abordada).
     */
    vendedorId: vendedorDono(),
    /**
     * O que se sabe do WhatsApp do número: `confirmado`, `nao_confirmado` (a verificação falhou; o
     * motor confere antes de abordar) ou `sem_whatsapp` (fora de campanha; ver
     * `EstadoDoWhatsapp`).
     */
    whatsapp: text('whatsapp', { enum: ESTADOS_DO_WHATSAPP }).notNull().default('confirmado'),
    /** De onde veio `telefone`: do Google Maps ou informado pelo usuário (da antiga lista de contato manual). */
    origemDoTelefone: text('origem_do_telefone', { enum: ORIGENS_DO_TELEFONE })
      .notNull()
      .default('google'),
    /** Telefone como o Google Maps informou (pode trazer dois números). `null` nos leads antigos. */
    telefoneDoGoogle: text('telefone_do_google'),
    /**
     * Google, Receita (R4.4) ou planilha importada (tema 7). No lead da Receita, `lugarId` é
     * `receita:<cnpj>`; no da planilha, `planilha:<telefone>` (`shared/contratos/planilha.ts`).
     */
    origem: text('origem', { enum: ORIGENS_DO_LEAD }).notNull().default('google'),
    /** CNPJ (texto: há CNPJ alfanumérico). No lead do Google, só se a Receita o enriqueceu (R3.8). */
    cnpj: text('cnpj'),
    /** Data de abertura da empresa, da Receita. */
    abertaEm: integer('aberta_em'),
    porte: text('porte', { enum: PORTES_DA_RECEITA }),
    /** Só MEI e empresário individual: o bot chama pelo primeiro nome (R3.5). */
    primeiroNomeTitular: text('primeiro_nome_titular'),
    /**
     * Do Google, para o contexto do criador de sites (seção 19): endereço, bairro, horário em texto
     * e nota média. Gravados na busca só quando já vêm na resposta lida (sem chamada nem campo
     * novo pedido à API); nulos nos leads antigos e nos da Receita.
     */
    endereco: text('endereco'),
    bairro: text('bairro'),
    horario: text('horario'),
    nota: real('nota'),
    /**
     * Nome da empresa como se fala na conversa ("Barbearia El Patron", sem o " - Centro" do Maps),
     * dado pela IA na triagem da busca ou pelo usuário (tema 9). `null` nos leads ainda não
     * tratados: o texto usa a limpeza por regra de `leads.nome`, que continua sendo o do Google.
     */
    nomeNaConversa: text('nome_na_conversa'),
    /** Gênero de `nomeNaConversa` (`o` ou `a`). `null` = desconhecido. */
    generoDoNome: text('genero_do_nome', { enum: GENEROS_DO_NOME }),
    /**
     * Nicho que o usuário digitou na busca que trouxe o lead (tema 2, item 6): é ele que vira
     * `{nicho}` e o "Nicho" das instruções do agente. `null` nos leads antigos: vale a categoria do
     * Google, como antes.
     */
    nichoDaBusca: text('nicho_da_busca'),
    /**
     * Quando o usuário editou `nomeNaConversa` (tema 9, item 2). Com a marca, a IA nunca
     * sobrescreve o nome. `null`: nome da IA ou ainda não tratado.
     */
    nomeEditadoEm: integer('nome_editado_em'),
    /** Veredito da triagem de nicho pela IA (tema 2, item 1). Os leads antigos ficam `sem_triagem`. */
    triagem: text('triagem', { enum: VEREDITOS_DA_TRIAGEM }).notNull().default('sem_triagem'),
    /** Motivo curto da triagem (até `LIMITE_DO_MOTIVO_DA_TRIAGEM`). `null` em `sem_triagem`. */
    motivoDaTriagem: text('motivo_da_triagem'),
    /** Endereço do site como o Google Maps informa (tema 8, item 1). `null` sem site e nos antigos. */
    siteUrl: text('site_url'),
    /** Link do lugar no Google Maps (`googleMapsUri`, tema 8, item 1). `null` nos antigos e na Receita. */
    mapsUrl: text('maps_url'),
    /**
     * Observação da planilha importada (tema 7, item 4), até `LIMITES_DA_IMPORTACAO.observacao`. A
     * anotação mora na conversa, que só nasce na abordagem: quem cria a conversa copia esta
     * observação para `conversas.anotacoes`. `null` fora da planilha ou sem observação.
     */
    observacaoDaPlanilha: text('observacao_da_planilha'),
    /**
     * Última vez que a rotina da triagem pediu o nome para conversa à IA e a resposta não resolveu
     * este lead (#564). `null`: nunca tentado, ou a IA falhou (erro ou rede não marcam).
     */
    triagemTentadaEm: integer('triagem_tentada_em'),
    /**
     * Quantas respostas da IA não resolveram este lead na rotina da triagem (#564). A rotina tenta
     * de novo uma única vez, 24 h depois da primeira; com 2, nunca mais (vale a limpeza por regra).
     */
    triagemTentativas: integer('triagem_tentativas').notNull().default(0),
    // Fase A (M0.3).
    /** E-mail publicado (site da empresa ou Receita). `null`: não achado. */
    email: text('email'),
    /** De onde veio cada dado do lead (RF59): Receita, Maps, site, importação ou inbound. */
    origensDoDado: json<OrigemDoDado[]>('origens_do_dado'),
    /** Sócio-administrador do QSA, nome usado na personalização (RF10). */
    decisorNome: text('decisor_nome'),
    /** Qualificação do decisor no QSA ("Sócio-Administrador"). */
    decisorQualificacao: text('decisor_qualificacao'),
    /**
     * Telefone ou e-mail repetido em muitos CNPJs: é do contador, e a empresa não é abordada como
     * dona (RF11). `null`: não marcado.
     */
    contadorMarcadoEm: integer('contador_marcado_em'),
    /** Validação antes da cota (RF12): só `valida` consome cota. */
    validacao: text('validacao', { enum: ESTADOS_DA_VALIDACAO }).notNull().default('pendente'),
    validadoEm: integer('validado_em'),
    /**
     * Última tentativa de validar o lead que continuou `pendente` (verificação de WhatsApp que falhou
     * ou sem conexão). Espera `ESPERA_ENTRE_TENTATIVAS_MS` antes de voltar ao provedor. `null`:
     * nunca tentado.
     */
    validacaoTentadaEm: integer('validacao_tentada_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    index('leads_conta_cnpj_idx').on(t.contaId, t.cnpj),
    uniqueIndex('leads_conta_telefone_uq').on(t.contaId, t.telefone),
    index('leads_conta_whatsapp_idx').on(t.contaId, t.whatsapp, t.criadoEm),
    index('leads_conta_lugar_idx').on(t.contaId, t.lugarId),
    index('leads_expurgo_idx').on(t.abordadoEm, t.criadoEm),
  ],
)

// ---------------------------------------------------------------------------------------------
// Campanhas e envio
// ---------------------------------------------------------------------------------------------

export const campanhas = sqliteTable(
  'campanhas',
  {
    id: id(),
    contaId: contaId(),
    /** Vendedor da campanha. */
    vendedorId: vendedorId(),
    nome: text('nome').notNull(),
    nicho: text('nicho'),
    cidade: text('cidade'),
    /** Identificador do estilo de abordagem desta campanha. */
    estilo: text('estilo').notNull(),
    /**
     * Mensagem escrita pelo próprio usuário (`shared/contratos/abordagem.ts`). Preenchida, a primeira
     * mensagem sai dela; `null`, a IA escreve no `estilo`. O estilo continua valendo como reserva.
     */
    abordagemPropria: json<AbordagemPropria>('abordagem_propria'),
    /** Ordem entre as campanhas da conta na fila única: menor sai primeiro. */
    prioridade: integer('prioridade').notNull().default(0),
    estado: text('estado', { enum: ESTADOS_DA_CAMPANHA }).notNull().default('ativa'),
    pausadaEm: integer('pausada_em'),
    /** Em foco (até 2 por conta): só as em foco recebem abordagens novas (`shared/regras/foco.ts`). */
    emFoco: booleano('em_foco').notNull().default(false),
    /** Quando entrou em foco sozinha, porque uma vaga abriu: a tela avisa o usuário. */
    focoAutomaticoEm: integer('foco_automatico_em'),
    /**
     * De onde vieram as empresas (tema 7, item 2): `busca` (todas as de antes) ou `planilha` (uma
     * planilha importada, na aba de listas importadas).
     */
    origem: text('origem', { enum: ORIGENS_DA_CAMPANHA }).notNull().default('busca'),
    /**
     * Reabastecimento automático da fila (#675): com a fila do vendedor abaixo de 1 dia, o motor
     * repete a busca do nicho, na cidade e depois nas vizinhas. Ligado por padrão só nas campanhas
     * de busca criadas depois de 15/12/2026; nas de antes, a pessoa liga.
     */
    reabastecer: booleano('reabastecer').notNull().default(false),
    /**
     * A busca de que a campanha de busca nasceu (#675): `google` ou `receita` (empresas novas). A de
     * empresas novas nunca entra na busca automática. `null`: planilha ou campanha de busca de antes
     * de 15/12/2026 sem nenhuma empresa da Receita (vale como `google`). Grava-se só na criação: a
     * empresa de outra fonte posta depois não muda a fonte.
     */
    fonte: text('fonte', { enum: FONTES_DA_BUSCA }),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    index('campanhas_conta_estado_idx').on(t.contaId, t.estado, t.prioridade),
    index('campanhas_reabastecer_idx').on(t.reabastecer, t.estado),
  ],
)

/**
 * Reabastecimento automático de cada campanha (#675): o plano (blocos da cidade e vizinhas que
 * faltam), a última situação e as travas (teto do dia, espera depois de falha do Google e a reserva
 * da passada, que impede duas passadas na mesma campanha). Nasce na primeira passada.
 */
export const reabastecimentosDasCampanhas = sqliteTable(
  'reabastecimentos_das_campanhas',
  {
    campanhaId: text('campanha_id')
      .primaryKey()
      .references(() => campanhas.id, { onDelete: 'cascade' }),
    contaId: contaId(),
    vendedorId: vendedorId(),
    plano: json<PlanoDoReabastecimento>('plano').notNull(),
    situacao: text('situacao', { enum: SITUACOES_DO_REABASTECIMENTO }),
    /** Buscas automáticas desta campanha que entraram na fila (total). */
    buscas: integer('buscas').notNull().default(0),
    /** Empresas que as buscas automáticas puseram na fila (total). */
    adicionadas: integer('adicionadas').notNull().default(0),
    ultimaBuscaEm: integer('ultima_busca_em'),
    /** Falhas seguidas do Google; zera na busca que dá certo. */
    falhasSeguidas: integer('falhas_seguidas').notNull().default(0),
    /** "Não antes de" da próxima tentativa (espera depois de falha). */
    proximaTentativaEm: integer('proxima_tentativa_em'),
    /** Reserva da passada em curso; vencida depois de 10 minutos. */
    reservadoEm: integer('reservado_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [index('reabastecimentos_das_campanhas_conta_idx').on(t.contaId, t.vendedorId)],
)

/**
 * Fila de envio: toda mensagem que o bot inicia (abordagem e retomadas). É uma fila única por
 * conta, alimentada pelas campanhas na prioridade do usuário. `naoAntesDe` é sempre "não antes de",
 * com precisão de um minuto (ver `shared/contratos/tempo.ts`).
 */
export const filaDeEnvio = sqliteTable(
  'fila_de_envio',
  {
    id: id(),
    contaId: contaId(),
    /** Vendedor que envia (o da campanha). */
    vendedorId: vendedorId(),
    campanhaId: text('campanha_id')
      .notNull()
      .references(() => campanhas.id, { onDelete: 'cascade' }),
    leadId: text('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    conversaId: text('conversa_id'),
    tipo: text('tipo', { enum: TIPOS_DE_ENVIO }).notNull().default('abordagem'),
    estado: text('estado', { enum: ESTADOS_DO_ENVIO }).notNull().default('pendente'),
    /** `null` = assim que a vez chegar. Preenchido nas retomadas (dias de intervalo). */
    naoAntesDe: integer('nao_antes_de'),
    tentativas: integer('tentativas').notNull().default(0),
    /** Texto enviado, gravado na hora do envio. */
    texto: text('texto'),
    /**
     * Texto que o usuário viu e salvou no "Ver mensagem" (tema 9, item 4), até
     * `LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA`. Sai na vez dela depois das regras da mensagem escrita
     * pelo usuário; se não passar mais, cai na geração normal. Só na abordagem. `null`: automático.
     */
    textoDoUsuario: text('texto_do_usuario'),
    /** Quando `textoDoUsuario` foi salvo. `null` sem texto salvo. */
    textoDoUsuarioSalvoEm: integer('texto_do_usuario_salvo_em'),
    idProvedor: text('id_provedor'),
    erro: text('erro'),
    motivoDoCancelamento: text('motivo_do_cancelamento', {
      enum: MOTIVOS_DE_CANCELAMENTO_DO_ENVIO,
    }),
    pegoEm: integer('pego_em'),
    enviadoEm: integer('enviado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    uniqueIndex('fila_de_envio_lead_tipo_uq').on(t.contaId, t.leadId, t.tipo),
    index('fila_de_envio_vez_idx').on(t.contaId, t.estado, t.naoAntesDe),
    index('fila_de_envio_campanha_idx').on(t.campanhaId, t.estado),
    // Varredura das 2ªs retomadas sem resposta (`segundasRetomadasSemResposta`, entre contas).
    index('fila_de_envio_tipo_estado_enviado_idx').on(t.tipo, t.estado, t.enviadoEm),
    // Retomadas vencidas entre contas (`cancelarRetomadasVencidas`, a cada minuto).
    index('fila_de_envio_tipo_estado_vez_idx').on(t.tipo, t.estado, t.naoAntesDe),
  ],
)

/**
 * Estado de envio de cada vendedor (fila, ritmo, rampa e pausas próprios): uma linha por vendedor.
 * O agendador de um minuto lê os vendedores com `proximoEnvioEm` vencido e `pausado = 0`. A
 * migration 0044 copiou para o vendedor principal o estado de cada conta, que morava em
 * `estados_de_envio` (apagada na 0052).
 */
export const estadosDeEnvioDosVendedores = sqliteTable(
  'estados_de_envio_dos_vendedores',
  {
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .primaryKey()
      .references(() => vendedores.id, { onDelete: 'cascade' }),
    contaId: contaId(),
    /** Próximo envio: "não antes de". `null` = nada agendado. */
    proximoEnvioEm: integer('proximo_envio_em'),
    /** Fase da rampa, de 1 a 4. */
    faseDaRampa: integer('fase_da_rampa').notNull().default(1),
    limitePorSaude: integer('limite_por_saude').notNull().default(30),
    diasSeguidos: integer('dias_seguidos').notNull().default(0),
    ultimaAvaliacaoEm: integer('ultima_avaliacao_em'),
    abordagensRecentes: json<number[]>('abordagens_recentes'),
    faseDesde: integer('fase_desde'),
    /** Limite diário reduzido depois de uma pausa automática (metade). `null` = vale o da fase. */
    limiteReduzido: integer('limite_reduzido'),
    /**
     * Ritmo escolhido pelo usuário (decisão do fundador, 08/12/2026): Automático (o limite por
     * saúde), Equilibrado (até 25) ou Cuidadoso (até 15). Só reduz (`limiteAtualPorSaude`).
     */
    ritmoDeEnvio: text('ritmo_de_envio', { enum: RITMOS_DE_ENVIO }).notNull().default('automatico'),
    /** Mensagens iniciadas no dia `diaDaContagem` (AAAA-MM-DD em Brasília). */
    iniciadasNoDia: integer('iniciadas_no_dia').notNull().default(0),
    diaDaContagem: text('dia_da_contagem'),
    pausado: booleano('pausado').notNull().default(false),
    motivoDaPausa: text('motivo_da_pausa', { enum: MOTIVOS_DE_PAUSA }),
    pausadoEm: integer('pausado_em'),
    ultimoEnvioEm: integer('ultimo_envio_em'),
    /** Último aviso de fila acabando (#675): no máximo um a cada 2 dias por vendedor. */
    avisoDeFilaEm: integer('aviso_de_fila_em'),
    motivoDoAvisoDeFila: text('motivo_do_aviso_de_fila', { enum: MOTIVOS_DA_FILA_ACABANDO }),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    index('estados_de_envio_dos_vendedores_vencidos_idx').on(t.pausado, t.proximoEnvioEm),
    index('estados_de_envio_dos_vendedores_conta_idx').on(t.contaId),
  ],
)

// ---------------------------------------------------------------------------------------------
// Conversas
// ---------------------------------------------------------------------------------------------

export const conversas = sqliteTable(
  'conversas',
  {
    id: id(),
    contaId: contaId(),
    /** Vendedor da conversa: o da conexão que recebeu ou enviou. */
    vendedorId: vendedorId(),
    /** `null` em conversa externa (quem o bot não abordou). */
    leadId: text('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    campanhaId: text('campanha_id').references(() => campanhas.id, { onDelete: 'set null' }),
    /** Telefone do contato. `null` quando o WhatsApp só informa o código opaco. */
    telefone: text('telefone'),
    /** Identificador do contato no WhatsApp, como o provedor informa. */
    jid: text('jid'),
    nomeDoContato: text('nome_do_contato'),
    origem: text('origem', { enum: ORIGENS_DA_CONVERSA }).notNull().default('bot'),
    /** Estágio do funil. `null` em conversa externa. */
    estagio: text('estagio', { enum: ESTAGIOS_DO_FUNIL }),
    /** Quem está falando: `usuario` cala o bot até a conversa ser devolvida. */
    falando: text('falando', { enum: QUEM_FALA }).notNull().default('bot'),
    /**
     * Pausa do bot depois de mensagem digitada no aparelho (decisão de 17/11/2026): até este
     * instante o bot não responde nesta conversa; passado, volta quando o lead escrever de novo.
     * `null` com `falando = 'usuario'`: só volta pelo botão (passagem ou conversa posta no fluxo).
     */
    pausadoAte: integer('pausado_ate'),
    /** Passagem aberta e ainda não assumida: entra em "precisa de você agora". */
    precisaDoUsuario: booleano('precisa_do_usuario').notNull().default(false),
    /** Mensagens do bot nesta conversa (teto de cerca de 15 sem chegar a interesse). */
    mensagensDoBot: integer('mensagens_do_bot').notNull().default(0),
    /** Retomadas já enviadas (no máximo 2). */
    retomadas: integer('retomadas').notNull().default(0),
    /** Valor da venda em centavos, opcional, ao marcar `fechado`. */
    valorDaVendaCentavos: integer('valor_da_venda_centavos'),
    abordadoEm: integer('abordado_em'),
    respondeuEm: integer('respondeu_em'),
    interessadoEm: integer('interessado_em'),
    encerradaEm: integer('encerrada_em'),
    motivoDoEncerramento: text('motivo_do_encerramento', { enum: MOTIVOS_DE_ENCERRAMENTO }),
    ultimaMensagemEm: integer('ultima_mensagem_em'),
    ultimaMensagemPrevia: text('ultima_mensagem_previa'),
    naoLidas: integer('nao_lidas').notNull().default(0),
    /**
     * Anotações livres da pessoa responsável sobre o lead. Entram no contexto do bot (mascaradas),
     * que as respeita como o que ela escreveu na conversa. Vazio = sem anotações.
     */
    anotacoes: text('anotacoes').notNull().default(''),
    /**
     * Fatos que o lead contou (tema 5, item 3): até `MAXIMO_DE_FATOS_DO_LEAD` itens de até
     * `LIMITE_DO_FATO_DO_LEAD` caracteres. `null`: nenhum ainda.
     */
    fatosDoLead: json<FatosDoLead>('fatos_do_lead'),
    // Fase A (M0.3).
    /**
     * Responsável da conversa, gravado quando o desfecho sai para ele (roleta, RF39). O responsável
     * vê só as conversas dele (RF2). `null`: ainda de ninguém (o gestor vê).
     */
    responsavelId: text('responsavel_id')
      .$type<IdUsuarioDaConta>()
      .references((): AnySQLiteColumn => usuariosDaConta.id, { onDelete: 'set null' }),
    /** Quando o lead passou na qualificação (RF27, RF42). */
    qualificadoEm: integer('qualificado_em'),
    /**
     * Respostas às perguntas de qualificação e o veredito de cada uma, pela ordem do perfil do
     * agente (`registrarQualificacao`). `null`: nenhuma ainda.
     */
    qualificacao: json<RespostaDeQualificacao[]>('qualificacao'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('conversas_conta_telefone_uq').on(t.contaId, t.telefone),
    index('conversas_conta_jid_idx').on(t.contaId, t.jid),
    index('conversas_caixa_idx').on(t.contaId, t.ultimaMensagemEm),
    index('conversas_funil_idx').on(t.contaId, t.estagio, t.ultimaMensagemEm),
    index('conversas_precisa_idx').on(t.contaId, t.precisaDoUsuario),
    index('conversas_lead_idx').on(t.leadId),
    index('conversas_responsavel_idx').on(t.contaId, t.responsavelId, t.ultimaMensagemEm),
  ],
)

export const mensagens = sqliteTable(
  'mensagens',
  {
    id: id(),
    contaId: contaId(),
    conversaId: text('conversa_id')
      .notNull()
      .references(() => conversas.id, { onDelete: 'cascade' }),
    autor: text('autor', { enum: AUTORES_DA_MENSAGEM }).notNull(),
    tipo: text('tipo', { enum: TIPOS_DE_MENSAGEM }).notNull().default('texto'),
    estado: text('estado', { enum: ESTADOS_DA_MENSAGEM }).notNull(),
    texto: text('texto'),
    /** Transcrição do áudio (Whisper no Workers AI). */
    transcricao: text('transcricao'),
    /** Referência da mídia no provedor (`ReferenciaDeMidia`), para baixar depois. */
    midia: json<Record<string, unknown>>('midia'),
    /** Identificador no provedor. Único por conta: impede gravar a mesma mensagem duas vezes. */
    idProvedor: text('id_provedor'),
    /** Mensagem que o bot iniciou (abordagem ou retomada): conta no limite diário. */
    iniciadaPeloBot: booleano('iniciada_pelo_bot').notNull().default(false),
    erro: text('erro'),
    /** Horário da mensagem no WhatsApp. */
    horarioProvedor: integer('horario_provedor'),
    /**
     * A empresa de um vendedor escreveu no número de OUTRO vendedor da conta (seção 16): a mensagem
     * entra na conversa do vendedor dono e guarda aqui por qual vendedor chegou.
     */
    recebidaPeloVendedorId: text('recebida_pelo_vendedor_id').$type<IdVendedor>(),
    criadoEm: criadoEm(),
  },
  (t) => [
    uniqueIndex('mensagens_conta_id_provedor_uq').on(t.contaId, t.idProvedor),
    index('mensagens_conversa_idx').on(t.conversaId, t.criadoEm),
    index('mensagens_iniciadas_idx').on(t.contaId, t.iniciadaPeloBot, t.criadoEm),
  ],
)

/** Passagem da conversa para o usuário, com o resumo e os horários dos avisos e lembretes. */
export const passagens = sqliteTable(
  'passagens',
  {
    id: id(),
    contaId: contaId(),
    conversaId: text('conversa_id')
      .notNull()
      .references(() => conversas.id, { onDelete: 'cascade' }),
    motivo: text('motivo', { enum: MOTIVOS_DA_PASSAGEM }).notNull(),
    resumo: text('resumo').notNull(),
    estado: text('estado', { enum: ESTADOS_DA_PASSAGEM }).notNull().default('aberta'),
    /** Aviso no WhatsApp pessoal do usuário, enviado pelo número do bot. */
    avisadoEm: integer('avisado_em'),
    /** Mensagem ao lead dizendo que a pessoa responsável foi chamada. */
    leadAvisadoEm: integer('lead_avisado_em'),
    lembrete2hEm: integer('lembrete_2h_em'),
    lembreteDiaSeguinteEm: integer('lembrete_dia_seguinte_em'),
    assumidaEm: integer('assumida_em'),
    devolvidaEm: integer('devolvida_em'),
    /**
     * Resumo de 3 a 5 linhas para o usuário (tema 8, item 3): quem é a empresa, o que o lead já
     * disse e pediu e por onde continuar. Escrito uma vez pela IA na passagem por interesse ou por
     * pergunta. `null`: não escrito (falha da IA, outro motivo ou passagem antiga). `resumo` continua
     * sendo o motivo curto que a decisão devolve.
     */
    resumoDoLead: text('resumo_do_lead'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    index('passagens_conta_estado_idx').on(t.contaId, t.estado),
    index('passagens_conversa_idx').on(t.conversaId),
    index('passagens_abertas_idx').on(t.estado, t.criadoEm),
  ],
)

/** Fatos que alimentam o monitor de saúde do número (recusas, respostas, pausas, quedas). */
export const eventosDeSaude = sqliteTable(
  'eventos_de_saude',
  {
    id: id(),
    contaId: contaId(),
    /** Vendedor do número a que o fato se refere. */
    vendedorId: vendedorId(),
    conexaoId: text('conexao_id').references(() => conexoes.id, { onDelete: 'set null' }),
    conversaId: text('conversa_id').references(() => conversas.id, { onDelete: 'set null' }),
    tipo: text('tipo', { enum: TIPOS_DE_EVENTO_DE_SAUDE }).notNull(),
    detalhe: json<Record<string, unknown>>('detalhe'),
    criadoEm: criadoEm(),
  },
  (t) => [
    index('eventos_de_saude_conta_tipo_idx').on(t.contaId, t.tipo, t.criadoEm),
    // Painel administrativo: eventos de um tipo em todas as contas, do mais recente ao mais antigo.
    index('eventos_de_saude_tipo_idx').on(t.tipo, t.criadoEm),
  ],
)

// ---------------------------------------------------------------------------------------------
// Assinatura e pagamento
// ---------------------------------------------------------------------------------------------

export const assinaturas = sqliteTable(
  'assinaturas',
  {
    id: id(),
    contaId: contaId(),
    estado: text('estado', { enum: ESTADOS_DA_ASSINATURA }).notNull(),
    meio: text('meio', { enum: MEIOS_DE_PAGAMENTO }).notNull(),
    provedor: text('provedor', { enum: PROVEDORES_DE_PAGAMENTO }),
    /** Ciclo (seção 17): `mensal` ou `anual`. No anual, `preco_centavos` é o preço do ano. */
    ciclo: text('ciclo', { enum: CICLOS_DA_ASSINATURA }).notNull().default('mensal'),
    /**
     * Plano (RF50): `inicial`, `crescimento` ou `escala` (ver `plano` acima sobre os herdados).
     * A troca de plano herdada só vale com a chave `configuracoes.planos` ligada
     * (`shared/db/repos/assinaturas/planos.ts`).
     */
    plano: plano('plano').notNull().default('inicial'),
    /**
     * Quando o Completo deixa (ou deixou) de valer. No Completo: a descida marcada para o fim do
     * período (`planoEm`). No Essencial: quando o Completo acabou (descida aplicada, ou volta depois
     * de vencer), o início da saída dos sites. `null` em quem nunca saiu do Completo.
     */
    descidaDoPlanoEm: integer('descida_do_plano_em'),
    /** Preço travado de antes da subida ao Completo: volta na descida. `null` sem subida. */
    precoAntesDoCompletoCentavos: integer('preco_antes_do_completo_centavos'),
    /**
     * Quando a assinatura virou Completo de cortesia (seção 21: quem pagava R$ 97 no Essencial
     * mensal, migração 0071). Fica como registro, também depois de uma descida. `null` em quem não
     * veio da cortesia.
     */
    completoDeCortesiaEm: integer('completo_de_cortesia_em'),
    precoCentavos: integer('preco_centavos').notNull(),
    /** Pacotes extras de +500 empresas abordadas por mês (RF50), cobrados com a mensalidade. */
    pacotesDeEmpresasExtras: integer('pacotes_de_empresas_extras').notNull().default(0),
    /**
     * Agentes além dos do plano (RF50, R$ 197/mês cada), cobrados com a mensalidade (S1, #104). Até
     * `MAXIMO_DE_AGENTES_ADICIONAIS` (`shared/contratos/checkout`); não é o vendedor adicional
     * herdado (`adicionais`, `MAXIMO_DE_ADICIONAIS`).
     */
    agentesAdicionais: integer('agentes_adicionais').notNull().default(0),
    /** Marca do antigo preço de fundador (até 29/11/2026). Assinatura nova grava `false`. */
    fundador: booleano('fundador').notNull().default(false),
    idDoClienteNoProvedor: text('id_do_cliente_no_provedor'),
    idNoProvedor: text('id_no_provedor'),
    iniciadaEm: integer('iniciada_em'),
    /** Fim do período pago: é o vencimento. */
    periodoAte: integer('periodo_ate'),
    proximaCobrancaEm: integer('proxima_cobranca_em'),
    /** Próxima nova tentativa depois de falha no cartão (`ESPERAS_DO_CARTAO_MS`). */
    novaTentativaEm: integer('nova_tentativa_em'),
    vencidaEm: integer('vencida_em'),
    canceladaEm: integer('cancelada_em'),
    encerradaEm: integer('encerrada_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('assinaturas_conta_uq').on(t.contaId),
    index('assinaturas_estado_idx').on(t.estado, t.periodoAte),
    index('assinaturas_cobranca_idx').on(t.proximaCobrancaEm),
  ],
)

export const pagamentos = sqliteTable(
  'pagamentos',
  {
    id: id(),
    contaId: contaId(),
    assinaturaId: text('assinatura_id')
      .notNull()
      .references(() => assinaturas.id, { onDelete: 'cascade' }),
    provedor: text('provedor', { enum: PROVEDORES_DE_PAGAMENTO }).notNull(),
    meio: text('meio', { enum: MEIOS_DE_PAGAMENTO }).notNull(),
    /** Identificador da cobrança no provedor. Único por provedor: impede registrar duas vezes. */
    idNoProvedor: text('id_no_provedor'),
    /** Valor cobrado. No anual parcelado, o total das parcelas (com o acréscimo). */
    valorCentavos: integer('valor_centavos').notNull(),
    /** Ciclo da assinatura que este pagamento cobre (seção 17). */
    ciclo: text('ciclo', { enum: CICLOS_DA_ASSINATURA }).notNull().default('mensal'),
    /**
     * Plano da assinatura que este pagamento cobre (seção 20), gravado quando a cobrança é aberta.
     * Nulo nos pagamentos de antes da seção 20 (conferidos como antes).
     */
    plano: plano('plano'),
    /** Parcelas no cartão (1 a 3 no anual; sempre 1 no mensal). */
    parcelas: integer('parcelas').notNull().default(1),
    estado: text('estado', { enum: ESTADOS_DO_PAGAMENTO }).notNull().default('pendente'),
    tentativa: integer('tentativa').notNull().default(1),
    /**
     * `mensalidade` (o padrão, todas as linhas de antes da seção 20) ou `subida_de_plano` (a
     * diferença paga para subir ao Completo, sem período). Ver `TIPOS_DE_PAGAMENTO`.
     */
    tipo: text('tipo', { enum: TIPOS_DE_PAGAMENTO }).notNull().default('mensalidade'),
    /** Período que este pagamento cobre. */
    periodoDe: integer('periodo_de'),
    periodoAte: integer('periodo_ate'),
    pagoEm: integer('pago_em'),
    falhouEm: integer('falhou_em'),
    reembolsadoEm: integer('reembolsado_em'),
    erro: text('erro'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('pagamentos_provedor_id_uq').on(t.provedor, t.idNoProvedor),
    index('pagamentos_conta_idx').on(t.contaId, t.criadoEm),
    index('pagamentos_assinatura_idx').on(t.assinaturaId),
  ],
)

/**
 * Estado da troca do cartão da assinatura (decisões, seção 20, 09/12/2026). `trocado`: a cobrança
 * de validação passou e o cartão novo virou o da assinatura. `nao_trocado`: passou, mas a assinatura
 * mudou no meio (cancelou, saiu do cartão, outra troca valeu depois) e o cartão ficou o de antes.
 * `recusada`: o cartão recusou. `sem_resposta`: a cobrança não chegou a sair no provedor.
 */
export const ESTADOS_DA_TROCA_DE_CARTAO = [
  'pendente',
  'trocado',
  'nao_trocado',
  'recusada',
  'sem_resposta',
] as const
export type EstadoDaTrocaDeCartao = (typeof ESTADOS_DA_TROCA_DE_CARTAO)[number]

/**
 * Troca do cartão de uma assinatura ativa no cartão (decisões, seção 20). A AbacatePay só devolve o
 * token permanente de um cartão numa cobrança: cada troca faz uma cobrança de validação de R$ 1,00,
 * devolvida em seguida. Fica FORA de `pagamentos` de propósito: nunca conta como mensalidade,
 * subida, venda (Meta), garantia, receita ou reembolso da garantia. A chave (`cartao:<assinatura>:
 * troca:<aleatório>`) vai em `metadata` da cobrança e amarra o aviso à troca (idempotência).
 */
export const trocasDeCartao = sqliteTable(
  'trocas_de_cartao',
  {
    id: id(),
    contaId: contaId(),
    assinaturaId: text('assinatura_id')
      .notNull()
      .references(() => assinaturas.id, { onDelete: 'cascade' }),
    /** A nossa chave da cobrança de validação (`chaveDaTroca`). */
    chave: text('chave').notNull(),
    valorCentavos: integer('valor_centavos').notNull(),
    estado: text('estado', { enum: ESTADOS_DA_TROCA_DE_CARTAO }).notNull().default('pendente'),
    /** Cadastro do titular do cartão novo no provedor; só vira o da assinatura se a troca valer. */
    idDoClienteNoProvedor: text('id_do_cliente_no_provedor'),
    /** A cobrança de validação no provedor (`card_...`), quando já se sabe. */
    cobrancaId: text('cobranca_id'),
    /** A devolução foi pedida ao provedor (uma vez só: quem grava isto é quem pede). */
    estornoPedidoEm: integer('estorno_pedido_em'),
    /** O provedor confirmou a devolução (resposta do reembolso ou aviso `REFUNDED`). */
    estornadaEm: integer('estornada_em'),
    erro: text('erro'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('trocas_de_cartao_chave_uq').on(t.chave),
    index('trocas_de_cartao_conta_idx').on(t.contaId, t.criadoEm),
  ],
)

/**
 * Vaga de vendedor adicional (seção 16): uma por vendedor adicional, com cobrança própria e isolada
 * da assinatura (R$ 37/mês, ciclo no dia da compra). A compra confere o teto de 2 no próprio insert.
 * `origem = 'liberada'`: vaga sem cobrança dada pelo fundador (sem meio nem provedor).
 */
export const adicionais = sqliteTable(
  'adicionais',
  {
    id: id(),
    contaId: contaId(),
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .notNull()
      .references(() => vendedores.id, { onDelete: 'cascade' }),
    origem: text('origem', { enum: ORIGENS_DO_ADICIONAL }).notNull(),
    estado: text('estado', { enum: ESTADOS_DO_ADICIONAL }).notNull().default('pendente'),
    /** Cancelamento pedido (pela pessoa ou em cascata da assinatura): segue até o fim do período. */
    canceladoEm: integer('cancelado_em'),
    meio: text('meio', { enum: MEIOS_DE_PAGAMENTO }),
    provedor: text('provedor', { enum: PROVEDORES_DE_PAGAMENTO }),
    /** Preço travado para sempre (`PRECO_DO_ADICIONAL_CENTAVOS` na compra). */
    precoCentavos: integer('preco_centavos').notNull(),
    /** Fim do período pago: é o vencimento. */
    periodoAte: integer('periodo_ate'),
    proximaCobrancaEm: integer('proxima_cobranca_em'),
    /** Nova tentativa depois de falha no cartão (um dia depois). */
    novaTentativaEm: integer('nova_tentativa_em'),
    /**
     * No Pix Automático, a recorrência própria na Woovi; no cartão, a CÓPIA do cartão salvo da
     * assinatura (a da assinatura é apagada no cancelamento, na troca de meio e no reembolso).
     */
    idNoProvedor: text('id_no_provedor'),
    idDoClienteNoProvedor: text('id_do_cliente_no_provedor'),
    /** Os 4 últimos dígitos do cartão do adicional, devolvidos pelo provedor na cobrança aprovada. */
    finalDoCartao: text('final_do_cartao'),
    /**
     * A recorrência do Pix (`idNoProvedor`) que a rede de segurança já conferiu e encerrou na Woovi
     * depois do cancelamento ou do fim do adicional. Diferente de `idNoProvedor`: ainda a conferir.
     */
    recorrenciaEncerrada: text('recorrencia_encerrada'),
    vencidoEm: integer('vencido_em'),
    encerradoEm: integer('encerrado_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('adicionais_vendedor_uq').on(t.vendedorId),
    index('adicionais_conta_estado_idx').on(t.contaId, t.estado),
    index('adicionais_cobranca_idx').on(t.proximaCobrancaEm),
    index('adicionais_provedor_idx').on(t.provedor, t.idNoProvedor),
  ],
)

/**
 * Pagamentos dos adicionais, separados de `pagamentos` (que é da assinatura): nada que lê os
 * pagamentos da assinatura (preço de quem volta, reembolso, isenção, receita, renovação) vê estes.
 * Sem chave para `assinaturas`.
 */
export const pagamentosDeAdicionais = sqliteTable(
  'pagamentos_de_adicionais',
  {
    id: id(),
    contaId: contaId(),
    adicionalId: text('adicional_id')
      .notNull()
      .references(() => adicionais.id, { onDelete: 'cascade' }),
    provedor: text('provedor', { enum: PROVEDORES_DE_PAGAMENTO }).notNull(),
    meio: text('meio', { enum: MEIOS_DE_PAGAMENTO }).notNull(),
    /** Identificador da cobrança no provedor. Único por provedor: impede registrar duas vezes. */
    idNoProvedor: text('id_no_provedor'),
    valorCentavos: integer('valor_centavos').notNull(),
    estado: text('estado', { enum: ESTADOS_DO_PAGAMENTO }).notNull().default('pendente'),
    tentativa: integer('tentativa').notNull().default(1),
    /** Período que este pagamento cobre. */
    periodoDe: integer('periodo_de'),
    periodoAte: integer('periodo_ate'),
    pagoEm: integer('pago_em'),
    falhouEm: integer('falhou_em'),
    reembolsadoEm: integer('reembolsado_em'),
    erro: text('erro'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('pagamentos_de_adicionais_provedor_id_uq').on(t.provedor, t.idNoProvedor),
    index('pagamentos_de_adicionais_conta_idx').on(t.contaId, t.criadoEm),
    index('pagamentos_de_adicionais_adicional_idx').on(t.adicionalId),
  ],
)

/**
 * Fila de saída dos avisos por e-mail ao cliente (T47). A restrição única em (`contaId`, `chave`)
 * faz cada aviso sair uma vez só, mesmo com o fato repetido (a fila de eventos entrega "pelo menos
 * uma vez"): quem avisa faz `insert ... on conflict do nothing`. O endereço não fica aqui: sai do
 * login (`user.email`) na hora do envio. Quem envia é o módulo `email` do motor.
 */
export const emails = sqliteTable(
  'emails',
  {
    id: id(),
    contaId: contaId(),
    tipo: text('tipo', { enum: TIPOS_DE_EMAIL }).notNull(),
    /** Identifica o fato que pediu o aviso (por exemplo `queda:<conexão>:<horário>`). */
    chave: text('chave').notNull(),
    dados: json<DadosDoEmail>('dados'),
    estado: text('estado', { enum: ESTADOS_DO_EMAIL }).notNull().default('pendente'),
    tentativas: integer('tentativas').notNull().default(0),
    /** Não sai antes disto (a queda espera um pouco para ver se o número volta sozinho). */
    enviarAPartirDe: integer('enviar_a_partir_de').notNull(),
    idNoProvedor: text('id_no_provedor'),
    erro: text('erro'),
    enviadoEm: integer('enviado_em'),
    /**
     * Resultado da entrega, pelo aviso da MillionSend (#165), e o horário do fato no provedor.
     * `null`: sem aviso ainda. As últimas entregas da conta decidem a supressão dos e-mails de
     * marketing (`shared/email/supressao.ts`).
     */
    entrega: text('entrega', { enum: ENTREGAS_DO_EMAIL }),
    entregaEm: integer('entrega_em'),
    /**
     * Primeira abertura e primeiro clique, pelo aviso da MillionSend (horário do fato no provedor).
     * Só o horário: nem IP, nem navegador, nem o link. Não entram na supressão nem mexem na
     * `entrega`. Sem contagem de cliques: o aviso chega "pelo menos uma vez" e somar não seria
     * idempotente.
     */
    abertoEm: integer('aberto_em'),
    clicadoEm: integer('clicado_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('emails_conta_chave_uq').on(t.contaId, t.chave),
    index('emails_estado_idx').on(t.estado, t.enviarAPartirDe),
    // O aviso de entrega da MillionSend chega só com o id do e-mail no provedor (#165).
    index('emails_id_no_provedor_idx').on(t.idNoProvedor),
  ],
)

// ---------------------------------------------------------------------------------------------
// Tabelas globais de operação
// ---------------------------------------------------------------------------------------------

/**
 * Alertas ao fundador sobre a plataforma (T47), um por fato: a chave (por exemplo
 * `agendador_parado:<última execução>`) é única, e só quem grava a linha manda o e-mail.
 */
export const alertasDaPlataforma = sqliteTable('alertas_da_plataforma', {
  chave: text('chave').primaryKey(),
  criadoEm: criadoEm(),
  enviadoEm: integer('enviado_em'),
})

/**
 * Avisos (webhooks) recebidos dos provedores. A restrição única em (`provedor`, `idNoProvedor`)
 * impede processar o mesmo aviso duas vezes: quem recebe faz `insert ... on conflict do nothing` e
 * só publica na fila se a linha for nova.
 */
export const avisosRecebidos = sqliteTable(
  'avisos_recebidos',
  {
    id: id(),
    provedor: text('provedor', { enum: PROVEDORES_DE_AVISO }).notNull(),
    /** Identificador único do aviso no provedor. */
    idNoProvedor: text('id_no_provedor').notNull(),
    /** Conexão de WhatsApp a que o aviso se refere, quando há. */
    instancia: text('instancia'),
    tipo: text('tipo'),
    corpo: json<unknown>('corpo').notNull(),
    estado: text('estado', { enum: ESTADOS_DO_AVISO }).notNull().default('recebido'),
    tentativas: integer('tentativas').notNull().default(0),
    erro: text('erro'),
    recebidoEm: integer('recebido_em').notNull(),
    processadoEm: integer('processado_em'),
  },
  (t) => [
    uniqueIndex('avisos_recebidos_provedor_id_uq').on(t.provedor, t.idNoProvedor),
    index('avisos_recebidos_estado_idx').on(t.estado, t.recebidoEm),
    // Pedido de apagamento (LGPD, `shared/db/repos/admin/apagamento.ts`): acha o aviso pelo
    // contato sem varrer a tabela, que só perde linhas quando a conta é apagada.
    index('avisos_recebidos_contato_idx').on(sql`json_extract(${t.corpo}, '$.contato.telefone')`),
  ],
)

/**
 * Ofertas de desconto da recuperação (`shared/assinatura/recuperacao.ts`): no máximo duas por
 * conta. Vale enquanto `validaAte` não passou; `pagaEm` marca a oferta que virou assinatura. O
 * `token` autentica o link de descadastro do e-mail, que é aberto sem login.
 */
export const ofertasDeRecuperacao = sqliteTable(
  'ofertas_de_recuperacao',
  {
    id: id(),
    contaId: contaId(),
    numero: integer('numero').notNull(),
    percentual: integer('percentual').notNull(),
    token: text('token').notNull(),
    validaAte: integer('valida_ate').notNull(),
    pagaEm: integer('paga_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('ofertas_de_recuperacao_conta_numero_uq').on(t.contaId, t.numero),
    index('ofertas_de_recuperacao_prazo_idx').on(t.numero, t.validaAte),
  ],
)

/**
 * Por onde a pessoa passou na tela `/assinar` (visita, escolha do meio, cada passo do Pix e do
 * cartão, saída). Uma linha por conta e passo: `vezes` conta as repetições, `detalhe` guarda o último
 * motivo curto (campos inválidos, código do erro do cartão, etapa em que saiu), sem dado pessoal.
 */
export const passosDoPagamento = sqliteTable(
  'passos_do_pagamento',
  {
    id: id(),
    contaId: contaId(),
    passo: text('passo', { enum: PASSOS_DO_PAGAMENTO }).notNull(),
    vezes: integer('vezes').notNull().default(1),
    detalhe: text('detalhe'),
    primeiraEm: integer('primeira_em').notNull(),
    ultimaEm: integer('ultima_em').notNull(),
  },
  (t) => [
    uniqueIndex('passos_do_pagamento_conta_passo_uq').on(t.contaId, t.passo),
    // Funil de todas as contas: quantas chegaram a cada passo num período.
    index('passos_do_pagamento_passo_idx').on(t.passo, t.primeiraEm),
  ],
)

/**
 * Por que o cliente saiu: uma linha por resposta à pergunta do cancelamento (tela da conta) ou do
 * reembolso (painel). Só o código do motivo e o comentário livre opcional, já curto e sem e-mail ou
 * telefone. Sai em cascata com a conta.
 */
export const motivosDeSaida = sqliteTable(
  'motivos_de_saida',
  {
    id: id(),
    contaId: contaId(),
    origem: text('origem', { enum: ORIGENS_DO_MOTIVO_DE_SAIDA }).notNull(),
    motivo: text('motivo', { enum: MOTIVOS_DE_SAIDA }).notNull(),
    comentario: text('comentario'),
    criadoEm: criadoEm(),
  },
  (t) => [
    index('motivos_de_saida_conta_idx').on(t.contaId),
    // Contagem de todas as contas num período.
    index('motivos_de_saida_criado_idx').on(t.criadoEm),
  ],
)

// ---------------------------------------------------------------------------------------------
// Suporte ao vivo (balão da área logada; `shared/contratos/suporte.ts`)
// ---------------------------------------------------------------------------------------------

/**
 * Conversa do cliente com o suporte. O atendente de IA responde; quando chama o fundador, o caso
 * (código em `caso`) vai ao agentes.chat e a rotina do motor busca a resposta. Só uma conversa
 * aberta por conta (índice único parcial).
 */
export const conversasDeSuporte = sqliteTable(
  'conversas_de_suporte',
  {
    id: id(),
    contaId: contaId(),
    estado: text('estado', { enum: ESTADOS_DO_SUPORTE }).notNull().default('com_atendente'),
    /** Tela em que o cliente abriu o balão (caminho, sem parâmetros). Contexto para o atendente. */
    pagina: text('pagina'),
    /** Código do caso aberto para o fundador (`G-AB12CD`). Único na plataforma. */
    caso: text('caso'),
    motivoDoCaso: text('motivo_do_caso', { enum: MOTIVOS_DO_CASO }),
    /** O que o atendente perguntou ao fundador, em uma ou duas frases. */
    perguntaDoCaso: text('pergunta_do_caso'),
    casoAbertoEm: integer('caso_aberto_em'),
    /** O caso chegou ao agentes.chat. `null` com `caso` preenchido: a rotina tenta de novo. */
    casoEnviadoEm: integer('caso_enviado_em'),
    casoTentativas: integer('caso_tentativas').notNull().default(0),
    casoErro: text('caso_erro'),
    /** Conversa (DM) do agente no agentes.chat onde o caso foi postado. */
    casoCanal: text('caso_canal'),
    /** Id da mensagem do caso no agentes.chat: a resposta do fundador vale só depois dela. */
    casoMensagem: text('caso_mensagem'),
    /**
     * Tarefas do agentes.chat do caso (o caso e os complementos), para achar a resposta que o
     * fundador dá pelo card de pergunta, que não vira mensagem na conversa.
     */
    casoTarefas: json<TarefaDoCaso[]>('caso_tarefas'),
    /** Pedido ao fundador para confirmar digitando (resposta sem passar pelo card), uma vez. */
    casoReconfirmacaoEm: integer('caso_reconfirmacao_em'),
    respondidoPeloFundadorEm: integer('respondido_pelo_fundador_em'),
    /**
     * Quando o fundador abriu a conversa no painel de suporte do /admin. Não lida: nunca aberta,
     * ou com mensagem do cliente mais nova que isto. "Marcar como não lida" volta a `null`.
     */
    lidaPeloFundadorEm: integer('lida_pelo_fundador_em'),
    /**
     * O fundador escreveu pelo painel e está no comando: o atendente de IA não responde nesta
     * conversa até ele devolver ao assistente (volta a `null`).
     */
    fundadorNoControleDesde: integer('fundador_no_controle_desde'),
    /**
     * Lembretes ao fundador no Telegram (decisão do fundador, 08/12/2026, tema 10, item 1). Desde
     * quando a conversa espera uma resposta do fundador: o caso abriu, ou chegou mensagem do
     * cliente numa conversa `com_fundador` ou com o fundador no comando. `null` = ninguém espera
     * (o fundador respondeu, devolveu ao atendente ou a conversa acabou).
     */
    esperandoFundadorDesde: integer('esperando_fundador_desde'),
    /** Quando saiu (foi gravado em `avisos_ao_fundador`) o último aviso desta espera. */
    ultimoAvisoAoFundadorEm: integer('ultimo_aviso_ao_fundador_em'),
    /** Avisos desta espera já gravados, contando o primeiro. Volta a 0 quando a espera acaba. */
    avisosAoFundadorNaEspera: integer('avisos_ao_fundador_na_espera').notNull().default(0),
    motivoDoFim: text('motivo_do_fim', { enum: MOTIVOS_DO_FIM_DO_SUPORTE }),
    encerradaEm: integer('encerrada_em'),
    /** Avaliação do atendimento, de 1 a 5, depois do fim. */
    nota: integer('nota'),
    resolvido: booleano('resolvido'),
    comentario: text('comentario'),
    avaliadaEm: integer('avaliada_em'),
    ultimaMensagemEm: integer('ultima_mensagem_em').notNull(),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('conversas_de_suporte_aberta_uq')
      .on(t.contaId)
      .where(sql`${t.estado} <> 'encerrada'`),
    uniqueIndex('conversas_de_suporte_caso_uq').on(t.caso),
    index('conversas_de_suporte_conta_idx').on(t.contaId, t.criadoEm),
    // Rotina do motor: casos esperando o fundador e conversas paradas.
    index('conversas_de_suporte_estado_idx').on(t.estado, t.ultimaMensagemEm),
    // Rotina dos lembretes ao fundador: conversas esperando resposta dele.
    index('conversas_de_suporte_espera_idx').on(t.esperandoFundadorDesde),
  ],
)

export const mensagensDeSuporte = sqliteTable(
  'mensagens_de_suporte',
  {
    id: id(),
    contaId: contaId(),
    conversaId: text('conversa_id')
      .notNull()
      .references(() => conversasDeSuporte.id, { onDelete: 'cascade' }),
    autor: text('autor', { enum: AUTORES_NO_SUPORTE }).notNull(),
    texto: text('texto').notNull(),
    /** Mensagem do cliente repassada ao fundador como complemento do caso aberto. */
    repassadaEm: integer('repassada_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    index('mensagens_de_suporte_conversa_idx').on(t.conversaId, t.criadoEm),
    // Limites por conta (mensagens do cliente por hora, respostas do atendente por dia).
    index('mensagens_de_suporte_limite_idx').on(t.contaId, t.autor, t.criadoEm),
  ],
)

/**
 * Oferta de permanência (decisão do fundador, 25/11/2026): quem ia cancelar porque "ficou caro"
 * recebe 30% de desconto nas 2 próximas mensalidades, uma vez por conta (restrição única). A linha
 * nasce quando a pessoa aceita (`aceitaEm`) ou quando cancela depois de ver a oferta
 * (`recusadaEm`): nos dois casos a oferta não aparece mais. `validaAte`: depois disso as parcelas
 * que sobraram não valem mais (cobre a assinatura que venceu e voltou muito depois).
 */
export const ofertasDePermanencia = sqliteTable(
  'ofertas_de_permanencia',
  {
    id: id(),
    contaId: contaId(),
    assinaturaId: text('assinatura_id')
      .notNull()
      .references(() => assinaturas.id, { onDelete: 'cascade' }),
    percentual: integer('percentual').notNull(),
    precoBaseCentavos: integer('preco_base_centavos').notNull(),
    aceitaEm: integer('aceita_em'),
    recusadaEm: integer('recusada_em'),
    validaAte: integer('valida_ate'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [uniqueIndex('ofertas_de_permanencia_conta_uq').on(t.contaId)],
)

/**
 * As 2 mensalidades com desconto de uma oferta de permanência aceita. No cartão o desconto sai na
 * própria cobrança (`pagamentoId` é a cobrança aberta com ele); no Pix Automático a Woovi cobra o
 * valor cheio: a parcela paga fica `aplicada` e a devolução do desconto, feita à mão pelo fundador,
 * mora só na fila única `devolucoes_de_pix` (origem `desconto_de_permanencia`).
 */
export const descontosDePermanencia = sqliteTable(
  'descontos_de_permanencia',
  {
    id: id(),
    contaId: contaId(),
    ofertaId: text('oferta_id')
      .notNull()
      .references(() => ofertasDePermanencia.id, { onDelete: 'cascade' }),
    /**
     * Adicional cuja cobrança recebe o desconto. `null`: a mensalidade da assinatura. Cada adicional
     * ativo no aceite ganha as próprias 2 parcelas (seção 16).
     */
    adicionalId: text('adicional_id').references(() => adicionais.id, { onDelete: 'cascade' }),
    /** 1 ou 2: a ordem das mensalidades com desconto. */
    ordem: integer('ordem').notNull(),
    valorCentavos: integer('valor_centavos').notNull(),
    estado: text('estado', { enum: ESTADOS_DO_DESCONTO_DE_PERMANENCIA }).notNull(),
    pagamentoId: text('pagamento_id').references(() => pagamentos.id, { onDelete: 'set null' }),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    // Uma parcela por ordem na assinatura e uma por ordem em cada adicional.
    uniqueIndex('descontos_de_permanencia_oferta_ordem_uq')
      .on(t.ofertaId, t.ordem)
      .where(sql`${t.adicionalId} is null`),
    uniqueIndex('descontos_de_permanencia_adicional_ordem_uq')
      .on(t.ofertaId, t.adicionalId, t.ordem)
      .where(sql`${t.adicionalId} is not null`),
    index('descontos_de_permanencia_conta_idx').on(t.contaId, t.estado),
    // Pendências do painel: todas as contas com parcela do Pix para devolver.
    index('descontos_de_permanencia_estado_idx').on(t.estado, t.atualizadoEm),
  ],
)

/**
 * Fila de saída dos avisos ao fundador pelo Telegram (assinatura nova, número de cliente que caiu).
 * A chave identifica o fato: repetir o fato não repete o aviso. Quem envia é o módulo `alertas` do
 * motor. Tabela global: o texto já vai pronto, e o aviso sobrevive à conta.
 */
export const avisosAoFundador = sqliteTable(
  'avisos_ao_fundador',
  {
    chave: text('chave').primaryKey(),
    texto: text('texto').notNull(),
    tentativas: integer('tentativas').notNull().default(0),
    erro: text('erro'),
    enviadoEm: integer('enviado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [index('avisos_ao_fundador_pendentes_idx').on(t.enviadoEm, t.criadoEm)],
)

/**
 * Uso real que custa dinheiro (tokens de IA, chamadas cobradas do Google Maps, áudio transcrito),
 * somado por conta, mês de Brasília (`AAAA-MM`) e item (`shared/contratos/uso.ts`). Uma linha por
 * trio: cada uso soma na linha (`insert ... on conflict do update`). O custo em reais sai na
 * leitura (`shared/custo`), pela tabela de preços e o câmbio de `configuracoes`. Decisão do
 * fundador, 25/11/2026.
 */
export const usoPorMes = sqliteTable(
  'uso_por_mes',
  {
    id: id(),
    contaId: contaId(),
    mes: text('mes').notNull(),
    item: text('item', { enum: ITENS_DE_USO }).notNull(),
    chamadas: integer('chamadas').notNull().default(0),
    tokensEntrada: integer('tokens_entrada').notNull().default(0),
    tokensEmCache: integer('tokens_em_cache').notNull().default(0),
    tokensSaida: integer('tokens_saida').notNull().default(0),
    /** Unidade do item: chamadas cobradas no Maps, segundos de áudio na transcrição. */
    quantidade: integer('quantidade').notNull().default(0),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('uso_por_mes_conta_mes_item_uq').on(t.contaId, t.mes, t.item),
    // Painel: o custo de todas as contas num mês.
    index('uso_por_mes_mes_idx').on(t.mes),
  ],
)

/**
 * Contagens com teto por dia por conta (`shared/contratos/uso.ts`, `ITENS_DE_USO_POR_DIA`): as
 * mensagens do "Testar meu vendedor" e as prévias do "Ver mensagem" (melhorias do feedback, temas 3
 * e 9). Uma linha por conta, dia de Brasília (`AAAA-MM-DD`) e item; a soma respeita o teto no
 * próprio `insert ... on conflict do update` (`shared/db/repos/uso-por-dia`).
 */
export const usoPorDia = sqliteTable(
  'uso_por_dia',
  {
    id: id(),
    contaId: contaId(),
    dia: text('dia').notNull(),
    item: text('item', { enum: ITENS_DE_USO_POR_DIA }).notNull(),
    quantidade: integer('quantidade').notNull().default(0),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [uniqueIndex('uso_por_dia_conta_dia_item_uq').on(t.contaId, t.dia, t.item)],
)

// ---------------------------------------------------------------------------------------------
// Indicação (decisão do fundador, 25/11/2026)
// ---------------------------------------------------------------------------------------------

/**
 * Devoluções parciais de Pix que o fundador faz à mão na Woovi (o Pix Automático cobra sempre o
 * valor da recorrência). A dona é a conta que RECEBE o dinheiro de volta. Uma linha por fato
 * (`origem` + `referencia`): repetir a rotina não duplica. O painel lista as pendentes, o fundador
 * devolve na Woovi e marca "Já devolvi". A devolução que a Woovi confirma por aviso também fecha a
 * linha, e nunca vira reembolso nem encerra a assinatura (`aplicarDevolucao`).
 */
export const devolucoesDePix = sqliteTable(
  'devolucoes_de_pix',
  {
    id: id(),
    contaId: contaId(),
    origem: text('origem', { enum: ORIGENS_DA_DEVOLUCAO_DE_PIX }).notNull(),
    /** O fato de origem (na permanência, a parcela em `descontos_de_permanencia`). */
    referencia: text('referencia').notNull(),
    /** Quanto devolver. `null` enquanto a parcela não caiu (mês grátis: a parcela inteira). */
    valorCentavos: integer('valor_centavos'),
    pagamentoId: text('pagamento_id').references(() => pagamentos.id, { onDelete: 'set null' }),
    estado: text('estado', { enum: ESTADOS_DA_DEVOLUCAO_DE_PIX }).notNull(),
    forma: text('forma', { enum: FORMAS_DA_DEVOLUCAO_DE_PIX }),
    devolvidaEm: integer('devolvida_em'),
    /** Conta do fundador que marcou "Já devolvi". */
    devolvidaPor: text('devolvida_por'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('devolucoes_de_pix_origem_uq').on(t.origem, t.referencia),
    index('devolucoes_de_pix_estado_idx').on(t.estado, t.criadoEm),
    index('devolucoes_de_pix_pagamento_idx').on(t.pagamentoId),
  ],
)

/**
 * CNPJs que a conta já viu numa busca da Receita, inclusive os descartados sem WhatsApp, que não
 * viram lead (R6.1). A busca seguinte pula estes. Sai em 30 dias (rotina de manutenção).
 */
export const empresasVistas = sqliteTable(
  'empresas_vistas',
  {
    contaId: contaId(),
    cnpj: text('cnpj').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    primaryKey({ columns: [t.contaId, t.cnpj] }),
    index('empresas_vistas_criado_idx').on(t.criadoEm),
  ],
)

/**
 * CNPJs suprimidos para sempre (R5.4, R5.5). Global e permanente, como `bloqueios`: a busca da
 * Receita e a contagem tiram estes CNPJs. Fica no banco principal, que a VPS não lê.
 */
export const cnpjsSuprimidos = sqliteTable('cnpjs_suprimidos', {
  cnpj: text('cnpj').primaryKey(),
  motivo: text('motivo', { enum: MOTIVOS_DA_SUPRESSAO }).notNull(),
  criadoEm: criadoEm(),
})

/**
 * Sugestões de atividades (CNAE) já feitas pela IA, pelo nicho normalizado (`normalizarNome`).
 * Global: o mesmo tipo de empresa digitado por qualquer conta reaproveita a resposta sem chamar a
 * IA de novo. Guarda só os códigos; a descrição vem do banco da Receita.
 */
export const sugestoesDeAtividades = sqliteTable('sugestoes_de_atividades', {
  nicho: text('nicho').primaryKey(),
  /** Códigos CNAE (7 dígitos) separados por vírgula, do mais provável para o menos. */
  cnaes: text('cnaes').notNull(),
  criadoEm: criadoEm(),
})

/** Chaves da plataforma que o fundador muda no painel, sem deploy. Tabela global. */
export const configuracoes = sqliteTable('configuracoes', {
  chave: text('chave').primaryKey(),
  valor: text('valor').notNull(),
  atualizadoEm: atualizadoEm(),
})

/**
 * Auditoria das ações do painel administrativo (`shared/contratos/admin.ts`). Tabela global: a
 * conta afetada fica em `contaAlvo`, como texto simples (sem chave estrangeira, como
 * `bloqueios.origemConta`), para o registro continuar existindo depois que a conta é apagada.
 */
export const acoesAdministrativas = sqliteTable(
  'acoes_administrativas',
  {
    id: id(),
    tipo: text('tipo', { enum: TIPOS_DE_ACAO_ADMINISTRATIVA }).notNull(),
    contaAlvo: text('conta_alvo'),
    telefone: text('telefone'),
    detalhe: json<DetalheDaAcaoAdministrativa>('detalhe'),
    /** Conta do fundador que fez a ação. */
    autor: text('autor').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [index('acoes_administrativas_criado_idx').on(t.criadoEm)],
)

/** Última execução de cada rotina do motor. Mostra se o agendador parou de rodar. */
export const rotinas = sqliteTable('rotinas', {
  modulo: text('modulo', { enum: MODULOS_DO_MOTOR }).primaryKey(),
  ultimaExecucaoEm: integer('ultima_execucao_em').notNull(),
  duracaoMs: integer('duracao_ms').notNull(),
  ultimoErro: text('ultimo_erro'),
  ultimoErroEm: integer('ultimo_erro_em'),
})

// ---------------------------------------------------------------------------------------------
// Melhorias do feedback, onda 2 (decisões do fundador, 08/12/2026)
// ---------------------------------------------------------------------------------------------

/**
 * Empresas ocultas na conta (tema 1): "Excluir empresa". Também guarda os clientes atuais que a
 * conta importa para não abordar (RF13, `motivo = 'cliente_da_conta'`). Some das buscas, não
 * entra em campanha e o motor descarta o item que já estiver na fila. Vale só para a conta (não
 * toca em `bloqueios`).
 * Pelo menos um de `telefone` e `lugarId` vem preenchido; cada um é único na conta.
 */
export const empresasOcultas = sqliteTable(
  'empresas_ocultas',
  {
    id: id(),
    contaId: contaId(),
    /** Só dígitos, com DDI. */
    telefone: text('telefone'),
    /** Identificador do lugar no Google Maps (ou `receita:<cnpj>`, como em `leads.lugar_id`). */
    lugarId: text('lugar_id'),
    /** Nome da empresa no momento em que foi oculta. */
    nome: text('nome').notNull(),
    /** CNPJ, quando se sabe (o cliente atual importado vem pelo CNPJ, RF13). */
    cnpj: text('cnpj'),
    /** E-mail do cliente atual importado (RF13), em minúsculas. `null`: não se sabe. */
    email: text('email'),
    /** `excluida` (à mão) ou `cliente_da_conta` (cliente atual importado para não abordar, RF13). */
    motivo: text('motivo', { enum: MOTIVOS_DA_EMPRESA_OCULTA }).notNull().default('excluida'),
    criadoEm: criadoEm(),
  },
  (t) => [
    uniqueIndex('empresas_ocultas_conta_telefone_uq').on(t.contaId, t.telefone),
    uniqueIndex('empresas_ocultas_conta_lugar_uq').on(t.contaId, t.lugarId),
    uniqueIndex('empresas_ocultas_conta_cnpj_uq').on(t.contaId, t.cnpj),
    uniqueIndex('empresas_ocultas_conta_email_uq')
      .on(t.contaId, t.email)
      .where(sql`${t.email} is not null`),
  ],
)

/**
 * "Não soube responder" (tema 5, item 2): a pergunta do lead que fez o vendedor passar a conversa
 * (`passar_pergunta`). Uma por vendedor e `chave` (a pergunta normalizada): a pergunta igual ou
 * quase igual não entra de novo.
 */
export const perguntasSemResposta = sqliteTable(
  'perguntas_sem_resposta',
  {
    id: id(),
    contaId: contaId(),
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .notNull()
      .references(() => vendedores.id, { onDelete: 'cascade' }),
    /** Conversa em que o lead perguntou. `null` se a conversa saiu. */
    conversaId: text('conversa_id').references(() => conversas.id, { onDelete: 'set null' }),
    /** A pergunta como o lead escreveu (até `LIMITE_DA_PERGUNTA_SEM_RESPOSTA`). */
    pergunta: text('pergunta').notNull(),
    /** A pergunta normalizada, para não repetir pergunta igual. */
    chave: text('chave').notNull(),
    estado: text('estado', { enum: ESTADOS_DA_PERGUNTA_SEM_RESPOSTA }).notNull().default('aberta'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('perguntas_sem_resposta_chave_uq').on(t.contaId, t.vendedorId, t.chave),
    index('perguntas_sem_resposta_lista_idx').on(t.contaId, t.vendedorId, t.estado, t.criadoEm),
    index('perguntas_sem_resposta_conversa_idx').on(t.conversaId),
  ],
)

/**
 * Registros de cobrança que sobrevivem à exclusão da conta (tema 11, item 5): sem `conta_id` e sem
 * dado pessoal, guardados por 5 anos (`GUARDA_DOS_REGISTROS_DE_COBRANCA_MS`). O expurgo copia de
 * `pagamentos` e `pagamentos_de_adicionais` antes de apagar.
 * Tabela global. `(tipo, origemId)` é único: copiar de novo não duplica.
 */
export const registrosDeCobranca = sqliteTable(
  'registros_de_cobranca',
  {
    id: id(),
    tipo: text('tipo', { enum: TIPOS_DO_REGISTRO_DE_COBRANCA }).notNull(),
    /** Id da linha de pagamento de origem (aleatório, sem dado pessoal). */
    origemId: text('origem_id').notNull(),
    valorCentavos: integer('valor_centavos').notNull(),
    /** Data do pagamento (ou da criação, se nunca foi pago). */
    pagoEm: integer('pago_em').notNull(),
    /** Forma de pagamento, como estava no pagamento. */
    meio: text('meio', { enum: MEIOS_DE_PAGAMENTO }).notNull(),
    provedor: text('provedor', { enum: PROVEDORES_DE_PAGAMENTO }).notNull(),
    idNoProvedor: text('id_no_provedor'),
    /** Estado do pagamento na cópia (`pago`, `reembolsado`...). */
    estado: text('estado', { enum: ESTADOS_DO_PAGAMENTO }).notNull(),
    /** Quando o registro pode sair (cópia + 5 anos). */
    expiraEm: integer('expira_em').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    uniqueIndex('registros_de_cobranca_origem_uq').on(t.tipo, t.origemId),
    index('registros_de_cobranca_expira_idx').on(t.expiraEm),
  ],
)

/**
 * Marca contra novo teste grátis (tema 11, item 5): hash do e-mail e do WhatsApp da conta excluída,
 * por 12 meses (`VALIDADE_DA_MARCA_DE_TESTE_GRATIS_MS`), consultado na criação do teste. Tabela
 * global; o valor em claro nunca é gravado.
 */
export const marcasDeTesteGratis = sqliteTable(
  'marcas_de_teste_gratis',
  {
    /** Hash (SHA-256 em hexadecimal) do e-mail normalizado ou do WhatsApp só dígitos com DDI. */
    hash: text('hash').primaryKey(),
    tipo: text('tipo', { enum: TIPOS_DA_MARCA_DE_TESTE_GRATIS }).notNull(),
    expiraEm: integer('expira_em').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [index('marcas_de_teste_gratis_expira_idx').on(t.expiraEm)],
)

// ---------------------------------------------------------------------------------------------
// Fase A (M0.3, PRD seção 9). Valores fechados nos contratos de cada domínio (`shared/contratos/`).
// ---------------------------------------------------------------------------------------------

/**
 * Usuários da conta (RF2, RF3): o gestor e os responsáveis. O gestor que criou a conta tem o mesmo
 * id da conta (`gestorPrincipalDa`) e `usuarioId` = conta (o login dele). O responsável convidado
 * entra `convidado`, só com o e-mail; `usuarioId` chega quando ele aceita e faz login. Quem sai
 * fica `removido` (os desfechos dele continuam apontando para a linha). Usuários não são cobrados
 * por assento.
 */
export const usuariosDaConta = sqliteTable(
  'usuarios_da_conta',
  {
    id: text('id').$type<IdUsuarioDaConta>().primaryKey(),
    contaId: contaId(),
    /** Login (`user.id`). `null` enquanto o convite não foi aceito. */
    usuarioId: text('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    papel: text('papel', { enum: PAPEIS_NA_CONTA }).notNull(),
    nome: text('nome'),
    /** E-mail do convite (minúsculas). */
    email: text('email').notNull(),
    /** WhatsApp do usuário (RF3): recebe a ficha e os avisos. Só dígitos, com DDI. */
    whatsapp: text('whatsapp'),
    estado: text('estado', { enum: ESTADOS_DO_USUARIO_DA_CONTA }).notNull().default('convidado'),
    /** Hash (SHA-256) do token do link de convite. O token em claro nunca é gravado. */
    conviteHash: text('convite_hash'),
    convidadoEm: integer('convidado_em'),
    aceitoEm: integer('aceito_em'),
    removidoEm: integer('removido_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    // Um e-mail por conta entre os não removidos: quem saiu pode ser convidado de novo.
    uniqueIndex('usuarios_da_conta_email_uq')
      .on(t.contaId, t.email)
      .where(sql`${t.removidoEm} is null`),
    // Um login pertence a uma conta só (a sessão descobre a conta por aqui).
    uniqueIndex('usuarios_da_conta_usuario_uq')
      .on(t.usuarioId)
      .where(sql`${t.usuarioId} is not null and ${t.removidoEm} is null`),
    uniqueIndex('usuarios_da_conta_convite_uq').on(t.conviteHash),
    index('usuarios_da_conta_papel_idx').on(t.contaId, t.papel, t.estado),
  ],
)

/** Chave estrangeira para o responsável (`usuarios_da_conta`), anulável. */
const responsavelId = () =>
  text('responsavel_id')
    .$type<IdUsuarioDaConta>()
    .references(() => usuariosDaConta.id, { onDelete: 'set null' })

/**
 * Passos da cadência de cada agente (RF19). Fase A: abertura e até 2 retomadas no WhatsApp, em 7 a
 * 10 dias; o envio para em qualquer "não". `esperaDias` conta a partir do passo anterior.
 */
export const passosDaCadencia = sqliteTable(
  'passos_da_cadencia',
  {
    id: id(),
    contaId: contaId(),
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .notNull()
      .references(() => vendedores.id, { onDelete: 'cascade' }),
    /** 1 = abertura. */
    ordem: integer('ordem').notNull(),
    canal: text('canal', { enum: CANAIS_DA_CADENCIA }).notNull().default('whatsapp'),
    tipo: text('tipo', { enum: TIPOS_DE_PASSO_DA_CADENCIA }).notNull(),
    esperaDias: integer('espera_dias').notNull().default(0),
    /** Instrução ou texto do passo. `null`: o agente escreve pelo perfil. */
    texto: text('texto'),
    ativo: booleano('ativo').notNull().default(true),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [uniqueIndex('passos_da_cadencia_ordem_uq').on(t.vendedorId, t.ordem)],
)

/**
 * Agenda conectada de um responsável (RF6, RF32). O token de renovação vai cifrado (seção 8) e
 * nunca em log. No máximo uma agenda viva por responsável e provedor.
 */
export const agendasConectadas = sqliteTable(
  'agendas_conectadas',
  {
    id: id(),
    contaId: contaId(),
    responsavelId: text('responsavel_id')
      .$type<IdUsuarioDaConta>()
      .notNull()
      .references(() => usuariosDaConta.id, { onDelete: 'cascade' }),
    provedor: text('provedor', { enum: PROVEDORES_DE_AGENDA }).notNull().default('google'),
    /** Conta do provedor (e-mail do Google). */
    email: text('email'),
    /** Agenda usada para ler os horários livres e criar os eventos. */
    calendarioId: text('calendario_id'),
    /** Token de renovação cifrado. */
    tokenCifrado: text('token_cifrado').notNull(),
    escopos: text('escopos'),
    estado: text('estado', { enum: ESTADOS_DA_AGENDA }).notNull().default('conectada'),
    conectadaEm: integer('conectada_em').notNull(),
    expiradaEm: integer('expirada_em'),
    removidaEm: integer('removida_em'),
    erro: text('erro'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('agendas_conectadas_viva_uq')
      .on(t.responsavelId, t.provedor)
      .where(sql`${t.removidaEm} is null`),
    index('agendas_conectadas_conta_idx').on(t.contaId, t.estado),
  ],
)

/**
 * O que o agente entrega ao responsável (RF32 a RF34, RF39 a RF41, RF75): na fase A, a reunião.
 * `estado` é o ciclo até a hora; `resultado` é o que o responsável marca depois. Reunião ruim exige
 * motivo e não conta no painel nem na garantia.
 */
export const desfechos = sqliteTable(
  'desfechos',
  {
    id: id(),
    contaId: contaId(),
    tipo: text('tipo', { enum: TIPOS_DE_DESFECHO }).notNull().default('reuniao'),
    /** Agente que conseguiu o desfecho. */
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .notNull()
      .references(() => vendedores.id),
    leadId: text('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    conversaId: text('conversa_id').references(() => conversas.id, { onDelete: 'set null' }),
    /** Responsável da roleta. `null` com `estado = 'sem_responsavel'`. */
    responsavelId: responsavelId(),
    agendaId: text('agenda_id').references(() => agendasConectadas.id, { onDelete: 'set null' }),
    estado: text('estado', { enum: ESTADOS_DO_DESFECHO }).notNull().default('marcado'),
    inicioEm: integer('inicio_em'),
    fimEm: integer('fim_em'),
    /** Link do Meet, endereço ou telefone. */
    local: text('local'),
    /** Id do evento no provedor da agenda. */
    eventoExternoId: text('evento_externo_id'),
    /** Reunião anterior que esta substitui (troca de horário ou no-show, RF33, RF34). */
    remarcadoDe: text('remarcado_de').references((): AnySQLiteColumn => desfechos.id, {
      onDelete: 'set null',
    }),
    fichaEnviadaEm: integer('ficha_enviada_em'),
    confirmadoEm: integer('confirmado_em'),
    lembrete24hEm: integer('lembrete_24h_em'),
    lembrete1hEm: integer('lembrete_1h_em'),
    /** Mensagens de no-show já enviadas (5 a 10 minutos depois, e 48 h depois). */
    tentativasDeNoShow: integer('tentativas_de_no_show').notNull().default(0),
    resultado: text('resultado', { enum: RESULTADOS_DO_DESFECHO }),
    motivoDaReuniaoRuim: text('motivo_da_reuniao_ruim', { enum: MOTIVOS_DA_REUNIAO_RUIM }),
    /** Motivo livre de `perdeu` (RF41). */
    motivoDaPerda: text('motivo_da_perda'),
    resultadoEm: integer('resultado_em'),
    resultadoPor: text('resultado_por')
      .$type<IdUsuarioDaConta>()
      .references(() => usuariosDaConta.id, { onDelete: 'set null' }),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    index('desfechos_responsavel_idx').on(t.contaId, t.responsavelId, t.inicioEm),
    index('desfechos_conta_estado_idx').on(t.contaId, t.estado, t.inicioEm),
    // Lembretes e no-show em todas as contas (rotina do motor).
    index('desfechos_estado_inicio_idx').on(t.estado, t.inicioEm),
    index('desfechos_conversa_idx').on(t.conversaId),
    // Repetição do evento do motor: no máximo um desfecho aberto por conversa, e um por evento da
    // agenda. Os estados abertos são `ESTADOS_ABERTOS_DO_DESFECHO`.
    uniqueIndex('desfechos_conversa_aberto_uq')
      .on(t.conversaId)
      .where(
        sql`${t.conversaId} is not null and ${t.estado} in ${sql.raw(
          "('marcado', 'confirmado', 'remarcado', 'sem_responsavel')",
        )}`,
      ),
    uniqueIndex('desfechos_evento_externo_uq')
      .on(t.contaId, t.eventoExternoId)
      .where(sql`${t.eventoExternoId} is not null`),
  ],
)

/**
 * Regra da roleta de cada responsável (RF39): rodízio com filtro opcional por região e segmento. O
 * próximo é o ativo, com agenda conectada, que casa com o filtro e tem o `ultimoDesfechoEm` mais
 * antigo.
 */
export const regrasDaRoleta = sqliteTable(
  'regras_da_roleta',
  {
    id: id(),
    contaId: contaId(),
    responsavelId: text('responsavel_id')
      .$type<IdUsuarioDaConta>()
      .notNull()
      .references(() => usuariosDaConta.id, { onDelete: 'cascade' }),
    ativa: booleano('ativa').notNull().default(true),
    /** UFs ou cidades. Vazio: qualquer região. */
    regioes: json<string[]>('regioes')
      .notNull()
      .default(sql`'[]'`),
    /** Setores ou CNAEs. Vazio: qualquer segmento. */
    segmentos: json<string[]>('segmentos')
      .notNull()
      .default(sql`'[]'`),
    ultimoDesfechoEm: integer('ultimo_desfecho_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [uniqueIndex('regras_da_roleta_responsavel_uq').on(t.responsavelId)],
)

/**
 * Respostas do agente esperando o gestor nas 20 primeiras conversas (RF29). Nada sai sem aprovação
 * enquanto ela valer; a pendência gera um aviso novo a cada 15 minutos (`ultimoAvisoEm`).
 */
export const filaDeAprovacao = sqliteTable(
  'fila_de_aprovacao',
  {
    id: id(),
    contaId: contaId(),
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .notNull()
      .references(() => vendedores.id, { onDelete: 'cascade' }),
    conversaId: text('conversa_id')
      .notNull()
      .references(() => conversas.id, { onDelete: 'cascade' }),
    /** O que o agente quer responder. */
    textoProposto: text('texto_proposto').notNull(),
    /** O que saiu (igual ao proposto, ou editado pelo gestor). */
    textoFinal: text('texto_final'),
    estado: text('estado', { enum: ESTADOS_DA_APROVACAO }).notNull().default('pendente'),
    decididaPor: text('decidida_por')
      .$type<IdUsuarioDaConta>()
      .references(() => usuariosDaConta.id, { onDelete: 'set null' }),
    decididaEm: integer('decidida_em'),
    avisos: integer('avisos').notNull().default(0),
    ultimoAvisoEm: integer('ultimo_aviso_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    index('fila_de_aprovacao_conta_idx').on(t.contaId, t.estado, t.criadoEm),
    index('fila_de_aprovacao_agente_idx').on(t.vendedorId, t.estado),
    // Avisos de pendência em todas as contas (rotina do motor).
    index('fila_de_aprovacao_aviso_idx').on(t.estado, t.ultimoAvisoEm),
    index('fila_de_aprovacao_conversa_idx').on(t.conversaId),
    // Repetição: uma resposta pendente por conversa.
    uniqueIndex('fila_de_aprovacao_pendente_uq')
      .on(t.conversaId)
      .where(sql`${t.estado} = 'pendente'`),
  ],
)

/**
 * Conversas simuladas do onboarding (RF65): o agente abordando uma empresa real da amostra, com os
 * textos da conta. Nada é enviado. O teto por conta usa `uso_por_dia`; o teto por IP, `uso_por_ip`.
 */
export const simulacoes = sqliteTable(
  'simulacoes',
  {
    id: id(),
    contaId: contaId(),
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .notNull()
      .references(() => vendedores.id, { onDelete: 'cascade' }),
    /** Empresa da amostra (CNPJ, sem dado pessoal além do que a Receita publica). */
    cnpj: text('cnpj'),
    nomeDaEmpresa: text('nome_da_empresa').notNull(),
    falas: json<FalaSimulada[]>('falas').notNull(),
    /** 1 na primeira; sobe a cada "Outra variação". */
    variacao: integer('variacao').notNull().default(1),
    criadoEm: criadoEm(),
  },
  (t) => [index('simulacoes_conta_idx').on(t.contaId, t.criadoEm)],
)

/**
 * Garantia do 1º mês (RF54, RF76): uma por conta. Guarda o mês, o retrato das condições, o resultado
 * e a devolução manual do fundador.
 */
export const garantias = sqliteTable(
  'garantias',
  {
    id: id(),
    contaId: contaId(),
    assinaturaId: text('assinatura_id').references(() => assinaturas.id, { onDelete: 'set null' }),
    /** Pagamento da 1ª mensalidade: é o que volta. */
    pagamentoId: text('pagamento_id').references(() => pagamentos.id, { onDelete: 'set null' }),
    inicioEm: integer('inicio_em').notNull(),
    fimEm: integer('fim_em').notNull(),
    /** Fim do prazo do pedido: 7 dias depois de `fimEm`. */
    pedirAte: integer('pedir_ate').notNull(),
    condicoes: json<CondicoesDaGarantia>('condicoes'),
    /** Reuniões boas (sem as ruins) no mês. */
    reunioesBoas: integer('reunioes_boas').notNull().default(0),
    estado: text('estado', { enum: ESTADOS_DA_GARANTIA }).notNull().default('em_andamento'),
    pedidaEm: integer('pedida_em'),
    devolvidaEm: integer('devolvida_em'),
    valorDevolvidoCentavos: integer('valor_devolvido_centavos'),
    /** Login do fundador que marcou a devolução. */
    devolvidaPor: text('devolvida_por').references(() => usuarios.id, { onDelete: 'set null' }),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('garantias_conta_uq').on(t.contaId),
    // Painel do dono: quem cumpre e chega ao fim do mês sem reunião.
    index('garantias_estado_idx').on(t.estado, t.fimEm),
  ],
)

/**
 * Pagamentos do checkout da fase A (RF7, RF52; `RegistroDoCheckout` em `shared/contratos/checkout`).
 * A ordem é `posicao` (1, 2, 3... por conta): abrir um pagamento novo só grava se o mais novo ainda
 * for o que a tela viu, e o índice único barra dois cliques ao mesmo tempo. No máximo um `paga` por
 * conta (índice parcial).
 */
export const pagamentosDoCheckout = sqliteTable(
  'pagamentos_do_checkout',
  {
    id: id(),
    contaId: contaId(),
    posicao: integer('posicao').notNull(),
    plano: text('plano', { enum: PLANOS_DA_FASE_A }).notNull(),
    meio: text('meio', { enum: MEIOS_DO_CHECKOUT }).notNull(),
    agentesAdicionais: integer('agentes_adicionais').notNull().default(0),
    pacotesDeEmpresasExtras: integer('pacotes_de_empresas_extras').notNull().default(0),
    /** A mensalidade do pedido na hora em que foi aberto. */
    valorCentavos: integer('valor_centavos').notNull(),
    estado: text('estado', { enum: ESTADOS_DO_PAGAMENTO_DO_CHECKOUT })
      .notNull()
      .default('aguardando'),
    /**
     * Só no Pix: o copia e cola, até quando vale, a recorrência (mandato do Pix Automático) na
     * Woovi e quando ela foi cancelada (`null`: o mandato ainda vale).
     */
    pixCopiaECola: text('pix_copia_e_cola'),
    pixExpiraEm: integer('pix_expira_em'),
    pixIdNoProvedor: text('pix_id_no_provedor'),
    pixMandatoCanceladoEm: integer('pix_mandato_cancelado_em'),
    /** Só no cartão: a cobrança na AbacatePay (`card_...`), gravada quando a resposta chega. */
    cobrancaNoCartao: text('cobranca_no_cartao'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    // A sequência da conta: os `descartada` ficam fora dela.
    uniqueIndex('pagamentos_do_checkout_posicao_uq')
      .on(t.contaId, t.posicao)
      .where(sql`${t.estado} <> 'descartada'`),
    uniqueIndex('pagamentos_do_checkout_pago_uq')
      .on(t.contaId)
      .where(sql`${t.estado} = 'paga'`),
    // Mandatos vivos da conta (`mandatosVivos`).
    index('pagamentos_do_checkout_mandato_idx')
      .on(t.contaId, t.posicao)
      .where(sql`${t.pixIdNoProvedor} is not null and ${t.pixMandatoCanceladoEm} is null`),
  ],
)

/**
 * Listas salvas da base (RF9, E3.1): filtros com nome, por conta. Guardam os filtros, não as
 * empresas. As regras (nome único sem acento nem caixa, limite por conta) ficam em
 * `shared/base/listas-salvas.ts`.
 */
export const listasSalvas = sqliteTable(
  'listas_salvas',
  {
    id: id(),
    contaId: contaId(),
    nome: text('nome').notNull(),
    filtros: json<IcpDoAgente>('filtros').notNull(),
    criadaEm: integer('criada_em').notNull(),
    atualizadaEm: integer('atualizada_em').notNull(),
  },
  (t) => [index('listas_salvas_conta_idx').on(t.contaId, t.atualizadaEm)],
)

/** Webhooks da conta (RF48): evento a cada desfecho e resultado, assinado com o segredo. */
export const webhooks = sqliteTable(
  'webhooks',
  {
    id: id(),
    contaId: contaId(),
    url: text('url').notNull(),
    /** Segredo da assinatura, cifrado. */
    segredoCifrado: text('segredo_cifrado').notNull(),
    eventos: json<EventoDoWebhook[]>('eventos')
      .notNull()
      .default(sql`'[]'`),
    ativo: booleano('ativo').notNull().default(true),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [index('webhooks_conta_idx').on(t.contaId)],
)

/**
 * Fila de entregas dos webhooks, com nova tentativa (RF48). A chave (`chaveDaEntregaDeWebhook` em
 * `shared/contratos/webhook.ts`) é única por webhook: o evento repetido na fila do motor não entrega
 * duas vezes.
 */
export const entregasDeWebhook = sqliteTable(
  'entregas_de_webhook',
  {
    id: id(),
    contaId: contaId(),
    webhookId: text('webhook_id')
      .notNull()
      .references(() => webhooks.id, { onDelete: 'cascade' }),
    evento: text('evento', { enum: EVENTOS_DO_WEBHOOK }).notNull(),
    chave: text('chave').notNull(),
    corpo: json<unknown>('corpo').notNull(),
    estado: text('estado', { enum: ESTADOS_DA_ENTREGA_DE_WEBHOOK }).notNull().default('pendente'),
    tentativas: integer('tentativas').notNull().default(0),
    /** "Não antes de" da próxima tentativa. */
    proximaTentativaEm: integer('proxima_tentativa_em'),
    ultimoStatus: integer('ultimo_status'),
    erro: text('erro'),
    entregueEm: integer('entregue_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('entregas_de_webhook_chave_uq').on(t.webhookId, t.chave),
    index('entregas_de_webhook_vez_idx').on(t.estado, t.proximaTentativaEm),
    index('entregas_de_webhook_conta_idx').on(t.contaId, t.criadoEm),
  ],
)

/**
 * Quem chegou sozinho (RF23): na fase A, quem chama o WhatsApp da empresa. O agente responde em até
 * 30 segundos (`respondidaEm` mede).
 */
export const entradasInbound = sqliteTable(
  'entradas_inbound',
  {
    id: id(),
    contaId: contaId(),
    vendedorId: text('vendedor_id')
      .$type<IdVendedor>()
      .notNull()
      .references(() => vendedores.id),
    canal: text('canal', { enum: CANAIS_DE_INBOUND }).notNull().default('whatsapp'),
    conversaId: text('conversa_id').references(() => conversas.id, { onDelete: 'set null' }),
    leadId: text('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    /** Só dígitos, com DDI. `null` quando o WhatsApp só informa o código opaco. */
    telefone: text('telefone'),
    estado: text('estado', { enum: ESTADOS_DA_ENTRADA_INBOUND }).notNull().default('recebida'),
    recebidaEm: integer('recebida_em').notNull(),
    respondidaEm: integer('respondida_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    index('entradas_inbound_conta_idx').on(t.contaId, t.recebidaEm),
    index('entradas_inbound_conversa_idx').on(t.conversaId),
  ],
)

/**
 * Pedidos da página pública de remoção (RF60), sem login. O bloqueio vale na hora (`bloqueios` pelo
 * telefone, `cnpjs_suprimidos` pelo CNPJ: a supressão global); a confirmação sai em até 48 horas.
 * Tabela global: o pedido vale para todas as contas e sobrevive a elas.
 */
export const pedidosDeRemocao = sqliteTable(
  'pedidos_de_remocao',
  {
    id: id(),
    /** Protocolo mostrado à pessoa (`R-` e 20 caracteres hexadecimais aleatórios). */
    protocolo: text('protocolo').notNull(),
    telefone: text('telefone'),
    cnpj: text('cnpj'),
    /** E-mail para a confirmação, opcional. */
    email: text('email'),
    estado: text('estado', { enum: ESTADOS_DO_PEDIDO_DE_REMOCAO }).notNull().default('recebido'),
    recebidoEm: integer('recebido_em').notNull(),
    confirmadoEm: integer('confirmado_em'),
  },
  (t) => [
    uniqueIndex('pedidos_de_remocao_protocolo_uq').on(t.protocolo),
    index('pedidos_de_remocao_estado_idx').on(t.estado, t.recebidoEm),
  ],
)

/**
 * Teto por IP e por dia do que se gasta antes do pagamento (RF4, seção 8): leituras de site,
 * redações e conversas simuladas. Só o HMAC do IP, com chave secreta (um hash puro de IPv4 se
 * reverte por força bruta); o IP em claro nunca é gravado. Tabela global: o IP não é de nenhuma
 * conta.
 */
export const usoPorIp = sqliteTable(
  'uso_por_ip',
  {
    /** HMAC-SHA-256 do IP com a chave secreta, em hexadecimal. */
    ipHmac: text('ip_hmac').notNull(),
    /** Dia de Brasília (`AAAA-MM-DD`). */
    dia: text('dia').notNull(),
    item: text('item', { enum: ITENS_DE_USO_POR_IP }).notNull(),
    quantidade: integer('quantidade').notNull().default(0),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    primaryKey({ columns: [t.ipHmac, t.dia, t.item] }),
    // Expurgo dos dias antigos.
    index('uso_por_ip_dia_idx').on(t.dia),
  ],
)

// ---------------------------------------------------------------------------------------------
// Classificação das tabelas
// ---------------------------------------------------------------------------------------------

/** Tabelas de cliente: toda leitura e escrita exige a conta (`daConta` em `shared/db/dono.ts`). */
export const TABELAS_DE_CONTA = {
  contas,
  vendedores,
  perfisDosVendedores,
  aceites,
  conexoes,
  buscas,
  leads,
  campanhas,
  reabastecimentosDasCampanhas,
  filaDeEnvio,
  estadosDeEnvioDosVendedores,
  conversas,
  mensagens,
  passagens,
  eventosDeSaude,
  assinaturas,
  pagamentos,
  trocasDeCartao,
  adicionais,
  pagamentosDeAdicionais,
  emails,
  ofertasDeRecuperacao,
  passosDoPagamento,
  motivosDeSaida,
  usoPorMes,
  usoPorDia,
  conversasDeSuporte,
  mensagensDeSuporte,
  ofertasDePermanencia,
  descontosDePermanencia,
  devolucoesDePix,
  empresasVistas,
  empresasOcultas,
  perguntasSemResposta,
  usuariosDaConta,
  passosDaCadencia,
  agendasConectadas,
  desfechos,
  regrasDaRoleta,
  filaDeAprovacao,
  simulacoes,
  garantias,
  webhooks,
  entregasDeWebhook,
  entradasInbound,
  pagamentosDoCheckout,
  listasSalvas,
} as const

/** Tabelas sem dono: regras da plataforma e operação. Acesso por `global` em `shared/db/dono.ts`. */
export const TABELAS_GLOBAIS = {
  usuarios,
  verificacoesDeWhatsapp,
  bloqueios,
  reservas,
  avisosRecebidos,
  rotinas,
  acoesAdministrativas,
  alertasDaPlataforma,
  avisosAoFundador,
  configuracoes,
  cnpjsSuprimidos,
  sugestoesDeAtividades,
  registrosDeCobranca,
  marcasDeTesteGratis,
  pedidosDeRemocao,
  usoPorIp,
} as const
