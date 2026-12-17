// Repositório de assinaturas e pagamentos. Grava o que a máquina de estados de
// `shared/assinatura` decide; não fala com provedor de pagamento.
//
// Quem chama:
// - telas (T42): `resumo`, `historico`, `reservarVaga`, `registrarCancelamento` e `trocarMeio`;
//   o painel administrativo lê `assinantesPagantes`;
// - provedores de pagamento (T40 cartão, T41 Pix): `vincularProvedor`, `registrarCobrancaCriada`,
//   `registrarPagamentoConfirmado`, `registrarFalhaDeCobranca`, `registrarEstorno`, e as buscas
//   `contaDaAssinaturaNoProvedor` / `contaDoPagamentoNoProvedor` para achar a conta de um aviso;
// - rotina de cobrança do motor (T40): `aplicarPrazos`, `cobrancasDevidas`, `conexoesParaRemover`.
//
// Idempotência: cada fato do provedor é amarrado ao pagamento (`provedor`, `idNoProvedor`, único
// no banco). Pagamento confirmado repetido não estende o período de novo (o período fica gravado
// no pagamento e só vale se for adiante do atual); falha e estorno só mudam a assinatura quando o
// pagamento muda de estado. Valor, preço e período saem sempre daqui, nunca do navegador.
//
// Concorrência: toda alteração de assinatura confere `atualizadoEm` (trava otimista) e tenta de
// novo se outra escrita passou na frente.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import {
  PRECO_DO_COMPLETO_MENSAL_CENTAVOS,
  PRECO_DO_ESSENCIAL_ANUAL_CENTAVOS,
  PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS,
  comTetoDoPrecoDoPlano,
  marcarDescida,
  planoEm,
  podeSubirParaOCompleto,
  precoDepoisDeDescer,
  precoDepoisDeSubir,
  precoDoPlano,
  precoNaData,
  valorDaSubidaAgora,
  VALOR_MINIMO_DA_SUBIDA_CENTAVOS,
  type DecisaoDaDescida,
  type DecisaoDaSubida,
  type MotivoDaSubidaNegada,
  type MotivoParaNaoSubir,
  JANELA_DA_RESERVA_PAGA_COM_ATRASO_MS,
  PRECO_ANUAL_CENTAVOS,
  PRECO_CENTAVOS,
  REMOCAO_DA_CONEXAO_MS,
  VALIDADE_DA_RESERVA_MS,
  apagarDadosEm,
  avancarNoTempo,
  cancelar,
  comTetoDoPrecoVigente,
  confirmarPagamento,
  estornar,
  falharCobranca,
  retomarTentativaAutomatica,
  garantia,
  novaReserva,
  ocupaVaga,
  periodoDoPagamento,
  percentualNoPreco,
  valorDaRenovacaoComDesconto,
  podeAssinarOAnual,
  permissoesDaAssinatura,
  precoDaPrimeiraAssinatura,
  ehUltimaOferta,
  removerConexaoEm,
  situacaoDaAssinatura,
  totalDoAnual,
  type AvisoDaAssinatura,
  type DadosDaAssinatura,
  type ParcelasDoAnual,
  type Permissoes,
  type SituacaoDaAssinatura,
} from '../../../assinatura'
import {
  type CicloDaAssinatura,
  type MeioDePagamento,
  type PlanoDaAssinatura,
  type ProvedorDePagamento,
} from '../../../contratos/assinatura'
import type { IdConta, PapelDaConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, entreContas, type Linha } from '../../dono'
import { assinaturas, conexoes, contas, pagamentos } from '../../esquema'
import { enfileirarAvisosDaAssinatura } from '../emails/emails'
import {
  avisarAssinaturaPaga,
  avisarCompletoPagoAcimaDaTabela,
  avisarFundador,
} from '../fundador/avisos'
import { repositorioDePermanencia } from '../permanencia/permanencia'
import { repositorioDeRecuperacao } from '../recuperacao/recuperacao'
import { planosLigados } from './planos'

export type Assinatura = Linha<typeof assinaturas>
export type Pagamento = Linha<typeof pagamentos>
/** Meios que um assinante escolhe. `isenta` é só da conta do fundador. */
export type MeioDoAssinante = Exclude<MeioDePagamento, 'isenta'>

const TENTATIVAS_DE_GRAVACAO = 4

/** Os campos que a máquina de estados lê e decide. */
export function dadosDaAssinatura(a: Assinatura): DadosDaAssinatura {
  return {
    estado: a.estado,
    meio: a.meio,
    ciclo: a.ciclo,
    plano: a.plano,
    precoCentavos: a.precoCentavos,
    fundador: a.fundador,
    iniciadaEm: a.iniciadaEm,
    periodoAte: a.periodoAte,
    proximaCobrancaEm: a.proximaCobrancaEm,
    novaTentativaEm: a.novaTentativaEm,
    vencidaEm: a.vencidaEm,
    canceladaEm: a.canceladaEm,
    encerradaEm: a.encerradaEm,
    provedor: a.provedor,
    idNoProvedor: a.idNoProvedor,
  }
}

/** Os campos da máquina de estados mais a descida marcada, para as regras dos planos (seção 20). */
function dadosDoPlano(a: Assinatura): DadosDaAssinatura & { descidaDoPlanoEm: Instante | null } {
  return { ...dadosDaAssinatura(a), descidaDoPlanoEm: a.descidaDoPlanoEm }
}

/**
 * Campos para quem volta (reativa ou refaz a reserva) ficar no Essencial (seção 20): o preço de
 * quem volta é sempre o do Essencial (`precoTravadoDeQuemSaiuDoCompleto`). Quem estava no Completo
 * guarda em `descidaDoPlanoEm` quando o Completo acabou (a marca, ou o fim do período pago). Já no
 * Essencial, nada.
 */
function voltaAoEssencial(
  a: Pick<Assinatura, 'plano' | 'descidaDoPlanoEm' | 'periodoAte' | 'precoAntesDoCompletoCentavos'>,
  agora: Instante,
): Partial<Pick<Assinatura, 'plano' | 'descidaDoPlanoEm' | 'precoAntesDoCompletoCentavos'>> {
  if (a.plano !== 'crescimento') {
    return a.precoAntesDoCompletoCentavos === null ? {} : { precoAntesDoCompletoCentavos: null }
  }
  return {
    plano: 'inicial',
    descidaDoPlanoEm: Math.min(a.descidaDoPlanoEm ?? a.periodoAte ?? agora, agora),
    precoAntesDoCompletoCentavos: null,
  }
}

/**
 * Preço mensal do Essencial travado de quem esteve no Completo (seções 20 e 21), ou `null` para
 * seguir a regra de sempre (`precoDeQuemVolta`). O último pagamento de quem esteve no Completo é do
 * Completo: por ele, quem pagava menos voltaria mais caro, e o preço travado nunca sobe sozinho. No
 * Completo, vale o de depois de descer (`precoDepoisDeDescer`: o guardado antes da subida, com o
 * teto de R$ 47,90); no Essencial que já desceu (`descidaDoPlanoEm` como registro), o gravado.
 * Quem chama ainda aplica o teto de quem volta (`tetoDoNovo`). Calcule antes de `voltaAoEssencial`,
 * que zera o preço guardado.
 */
function precoTravadoDeQuemSaiuDoCompleto(
  a: Pick<
    Assinatura,
    'plano' | 'ciclo' | 'precoCentavos' | 'descidaDoPlanoEm' | 'precoAntesDoCompletoCentavos'
  >,
): number | null {
  if (a.ciclo !== 'mensal') return null
  if (a.plano === 'crescimento') {
    return precoDepoisDeDescer('mensal', a.precoAntesDoCompletoCentavos)
  }
  return a.descidaDoPlanoEm !== null ? comTetoDoPrecoVigente(a.precoCentavos) : null
}

/**
 * Campos da reserva de quem assina o Completo direto (seções 20 e 21): o preço de tabela do ciclo,
 * sem oferta de recuperação. Quem já
 * pagou o mensal guarda o preço travado do Essencial (`precoTravado`), com o teto de R$ 47,90, em
 * `precoAntesDoCompletoCentavos`; sem ele (nunca pagou, ou no anual), guarda a tabela do Essencial
 * do ciclo (`precoDepoisDeDescer`). Sempre gravado: a descida não depende de conta, e o código de
 * antes lê um valor certo numa reversão.
 */
function camposDoCompleto(
  ciclo: CicloDaAssinatura,
  precoTravado: number | null,
): Pick<
  Assinatura,
  'plano' | 'descidaDoPlanoEm' | 'precoAntesDoCompletoCentavos' | 'precoCentavos'
> {
  return {
    plano: 'crescimento',
    descidaDoPlanoEm: null,
    precoAntesDoCompletoCentavos: precoDepoisDeDescer(
      ciclo,
      ciclo === 'mensal' ? precoTravado : null,
    ),
    precoCentavos: precoDoPlano('crescimento', ciclo),
  }
}

/**
 * A cobrança aberta como Essencial vale para a assinatura que virou Completo de cortesia (seção 21,
 * migração de 11/12/2026): a renovação do cartão aberta, ou a parcela do Pix Automático registrada
 * antes da migração, cobra os mesmos R$ 97 e não pode cair em "plano diferente". Só a mensalidade
 * aberta até o instante da cortesia; depois dele toda cobrança já nasce como Completo.
 */
function cobrancaDoEssencialQueValeNaCortesia(
  pagamento: Pick<Pagamento, 'plano' | 'tipo' | 'criadoEm'>,
  a: Pick<Assinatura, 'plano' | 'completoDeCortesiaEm'>,
): boolean {
  return (
    pagamento.plano === 'inicial' &&
    pagamento.tipo === 'mensalidade' &&
    a.plano === 'crescimento' &&
    a.completoDeCortesiaEm !== null &&
    pagamento.criadoEm <= a.completoDeCortesiaEm
  )
}

/** Carimbo da escrita: sempre diferente do anterior, para a trava otimista funcionar. */
function carimbo(a: Assinatura, agora: Instante): Instante {
  return Math.max(agora, a.atualizadoEm + 1)
}

// ---------------------------------------------------------------------------------------------
// Contagens em SQL para o painel administrativo, a página de assinatura e a landing. Só contam
// quem realmente pagou: reserva aguardando pagamento não conta (decisão do fundador, 16/11/2026).
// ---------------------------------------------------------------------------------------------

/**
 * Assinante pagante agora: assinatura ativa, ou em nova tentativa de cobrança depois de já ter
 * pago (`iniciada_em`). A conta do fundador (`isenta`) não entra.
 */
function paganteSql(tabela: string): SQL {
  const c = (coluna: string) => sql.raw(`${tabela}.${coluna}`)
  return sql`(${c('meio')} <> 'isenta' and (
    ${c('estado')} = 'ativa'
    or (${c('estado')} = 'em_tentativa' and ${c('iniciada_em')} is not null)
  ))`
}

/** Cobrança pendente mais nova que isto trava o preço da reserva (`temCobrancaPendente`). */
export const JANELA_DA_COBRANCA_PENDENTE_MS = 24 * 60 * 60_000

// ---------------------------------------------------------------------------------------------
// Tipos de resultado
// ---------------------------------------------------------------------------------------------

/** De onde saiu o preço que a reserva fixa (`decidirReserva`), para a tela dizer o porquê. */
export type OrigemDoPreco =
  /** O preço já gravado fica (cobrança sem resposta). */
  | 'gravado'
  | 'anual'
  | 'crescimento'
  | 'recuperacao'
  /** O preço travado de quem já pagou (`precoDeQuemVolta`, ou o de quem saiu do Completo). */
  | 'volta'
  /** O preço de tabela de quem nunca pagou (com a chave `planos`, o teto do Essencial). */
  | 'tabela'

/** A decisão de `reservarVaga`, sem gravar (`decidirReserva`). */
type DecisaoDaReserva =
  | { tipo: 'isenta' }
  | { tipo: 'ja_assinante'; assinatura: Assinatura }
  | {
      tipo: 'reativar' | 'reservada'
      assinatura: Assinatura
      /** O que muda na linha; `null` quando nada muda. */
      campos: Partial<Assinatura> | null
      origem: OrigemDoPreco
    }
  | {
      tipo: 'nova'
      assinatura: Assinatura | null
      valores: DadosDaAssinatura & Partial<Assinatura>
      origem: OrigemDoPreco
    }

/** O preço que `reservarVaga` fixaria num plano e ciclo (`precosParaAssinar`). */
export interface PrecoParaAssinar {
  /** O preço de todo mês (ou do ano, no anual) que a reserva grava. */
  precoCentavos: number
  /** A primeira cobrança no cartão, quando é menor que o preço; senão `null`. */
  primeiroMesCentavos: number | null
  origem: OrigemDoPreco
  /** A oferta de recuperação que deu o preço, com o preço que ela risca; `null` sem ela. */
  desconto: {
    percentual: number
    validoAte: Instante
    cheioCentavos: number
    ultima: boolean
  } | null
}

/** Os preços da conta em cada plano e ciclo, como a reserva fixaria agora. */
export interface PrecosParaAssinar {
  /** Já pagou alguma vez (pago ou devolvido): a garantia de 7 dias é só da primeira assinatura. */
  jaPagou: boolean
  inicial: Record<CicloDaAssinatura, PrecoParaAssinar>
  crescimento: Record<CicloDaAssinatura, PrecoParaAssinar>
}

export type ResultadoDaReserva =
  /** Conta do fundador: não assina; a vaga dela é fixa, dentro das conexões contratadas. */
  | { resultado: 'isenta' }
  /** Vaga reservada (ou a reserva no prazo que já existia), aguardando o pagamento. */
  | { resultado: 'reservada'; assinatura: Assinatura }
  /** A conta já tem assinatura em dia (ativa ou em tentativa). */
  | { resultado: 'ja_assinante'; assinatura: Assinatura }
  /**
   * Vencida, ou encerrada há menos de 7 dias do vencimento: a vaga ainda é dela. Não precisa de
   * reserva: o próximo pagamento confirmado reativa (abra a cobrança direto).
   */
  | { resultado: 'reativar'; assinatura: Assinatura }

export interface FatoDoProvedor {
  provedor: ProvedorDePagamento
  /** Identificador da cobrança no provedor. É a chave da idempotência. */
  idNoProvedor: string
  agora: Instante
}

/**
 * Limite de tentativas conferido no mesmo lote atômico que grava a cobrança (cartão, adesão). Sem
 * isto, pedidos simultâneos liam todos "nenhuma tentativa" e todos cobravam.
 */
/**
 * Valor de `pagamentos.tentativa` da cobrança que a própria pessoa abriu com a assinatura em nova
 * tentativa (1 = renovação, 2 = nova tentativa automática). Não conta nas tentativas do período.
 */
export const TENTATIVA_DA_PESSOA = 0

export interface LimiteDeTentativas {
  /** Quantas cobranças da conta que casam com `padraoDasTentativas` cabem na janela. */
  teto: number
  janelaMs: number
  /** `LIKE` do `id_no_provedor` das cobranças que contam (ex.: `cartao:%:adesao:%`). */
  padraoDasTentativas: string
  /** Outra cobrança pendente do mesmo provedor criada há menos que isto barra esta. */
  janelaDaPendenteMs: number
  /**
   * As trocas do cartão da assinatura (`trocas_de_cartao`) também contam no teto: um teto só para
   * tudo o que a pessoa tenta com o cartão (adesão, "pagar agora", subida e troca).
   */
  somarTrocasDeCartao?: boolean
}

export type ResultadoDoFato =
  | {
      /** `aplicado`: a assinatura mudou. `repetido`: o fato já tinha sido registrado. */
      resultado: 'aplicado' | 'repetido'
      assinatura: Assinatura
      /** O que avisar ao usuário. A falha de cobrança e o vencimento já entram na fila de e-mail. */
      avisos: AvisoDaAssinatura[]
    }
  | { resultado: 'sem_assinatura' }
  /** Estorno de um pagamento que não está registrado como pago nesta conta. */
  | { resultado: 'pagamento_desconhecido' }
  /** Pago a menos que o preço da assinatura: registrado, sem liberar nada. Conferir à mão. */
  | { resultado: 'valor_divergente'; assinatura: Assinatura }
  /** Pago, mas a vaga já tinha sido liberada e não há outra: registrado; reembolsar. */
  | { resultado: 'sem_vaga'; assinatura: Assinatura }
  /**
   * O período que a parcela pagaria não começa em `periodoEsperadoDe` (outra parcela renovou antes):
   * nada foi gravado. Migração da faixa (seção 21): débito em dobro, devolvido à mão.
   */
  | { resultado: 'periodo_mudou'; assinatura: Assinatura }

export interface ResumoDaAssinatura {
  /** `isenta` para a conta do fundador; `sem_assinatura` se nunca reservou. */
  situacao: SituacaoDaAssinatura | 'isenta' | 'sem_assinatura'
  permissoes: Permissoes
  /** Assinatura com os prazos já aplicados até agora (o banco pode estar um ciclo atrasado). */
  assinatura: (DadosDaAssinatura & { id: string }) | null
  garantia: { prazoAte: Instante; vigente: boolean } | null
  removerConexaoEm: Instante | null
  /**
   * Trial dado pelo fundador (`contas.trial_ate`), ou `null` se a conta nunca teve. As permissões
   * acima já somam o que o trial libera.
   */
  trial?: { ate: Instante; vigente: boolean } | null
}

/** Resultado de `registrarCobrancaDaSubida`. */
export type CobrancaDaSubida =
  | { resultado: 'aberta'; pagamento: Pagamento; valorCentavos: number }
  | { resultado: 'recusada'; motivo: MotivoDaSubidaNegada }
  /** O lote atômico negou: outra cobrança pendente da conta, ou o teto de tentativas. */
  | { resultado: 'negada' }

/** Resultado de `confirmarSubidaPaga`. */
export type ConfirmacaoDaSubida =
  | { resultado: 'subiu' | 'repetido' | 'valor_divergente' | 'desconhecido' }
  /**
   * Pago, mas a subida já não cabia (cancelou, o período mudou) ou outra diferença do mesmo período
   * já valeu (`subida_duplicada`): devolver à mão.
   */
  | { resultado: 'recusada_depois_de_paga'; motivo: MotivoParaNaoSubir | 'subida_duplicada' }

/**
 * Começo do `pagamentos.erro` da diferença da subida paga que não valeu (abaixo do valor, recusada
 * depois de paga, duplicada). Linha paga com `erro` não deu o Completo: não conta como a subida do
 * período (estorno, outra confirmação) e já gerou aviso próprio (fora da lista do reembolso).
 */
export const PREFIXO_DA_SUBIDA_NAO_APLICADA = 'subida não aplicada: '

/** Resultado de `subirParaOCompleto` (seção 20). */
export type ResultadoDaSubida =
  | { resultado: 'subiu' | 'ja_completo'; assinatura: Assinatura }
  | { resultado: 'recusada'; motivo: MotivoParaNaoSubir }

export interface MudancaPorPrazo {
  contaId: IdConta
  de: SituacaoDaAssinatura
  para: SituacaoDaAssinatura
  avisos: AvisoDaAssinatura[]
}

// ---------------------------------------------------------------------------------------------
// Repositório da conta
// ---------------------------------------------------------------------------------------------

export function repositorioDeAssinaturas(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const permanencia = repositorioDePermanencia(d1, contaId)

  async function obter(): Promise<Assinatura | null> {
    // Há no máximo uma por conta (restrição única); a ordem protege contra histórico futuro.
    const [linha] = await escopo
      .selecionar(assinaturas)
      .orderBy(desc(assinaturas.atualizadoEm))
      .limit(1)
    // Nenhuma assinatura mensal cobra acima do preço vigente: quem lê daqui (reserva, reativação,
    // cobrança, Pix, telas) já recebe o preço com o teto, e o banco fica como está. No anual, o
    // preço do ano passa como está; no Completo mensal, o teto é a tabela dele, R$ 97 (seção 21).
    return linha
      ? {
          ...linha,
          precoCentavos: comTetoDoPrecoDoPlano(linha.precoCentavos, linha.ciclo, linha.plano),
        }
      : null
  }

  async function papel(): Promise<PapelDaConta | null> {
    return (await escopo.primeiro(contas))?.papel ?? null
  }

  async function pagamentoNoProvedor(
    provedor: ProvedorDePagamento,
    idNoProvedor: string,
  ): Promise<Pagamento | null> {
    return escopo.primeiro(
      pagamentos,
      and(eq(pagamentos.provedor, provedor), eq(pagamentos.idNoProvedor, idNoProvedor)),
    )
  }

  /**
   * Grava a cobrança nova só se o limite deixa, de forma atômica: insere e, no mesmo lote (uma
   * transação no D1, que executa uma escrita por vez), apaga a linha recém-inserida se a conta
   * passou do teto de tentativas na janela ou se já existe outra cobrança pendente recente do
   * mesmo provedor. Dois pedidos simultâneos nunca passam juntos: o lote do segundo já enxerga a
   * linha do primeiro. Devolve se a linha ficou (só quem a gravou segue para o provedor).
   */
  async function inserirDentroDoLimite(
    nova: Omit<typeof pagamentos.$inferInsert, 'contaId'> & {
      id: string
      provedor: ProvedorDePagamento
      criadoEm: Instante
    },
    limite: LimiteDeTentativas,
  ): Promise<boolean> {
    const desde = nova.criadoEm - limite.janelaMs
    const pendenteDesde = nova.criadoEm - limite.janelaDaPendenteMs
    // As contagens incluem a linha recém-inserida: acima do teto quer dizer que não cabia.
    const trocas = limite.somarTrocasDeCartao
      ? sql`(select count(*) from trocas_de_cartao t
          where t.conta_id = ${contaId} and t.criado_em > ${desde})`
      : sql`0`
    const passouDoTeto = sql`((select count(*) from pagamentos p
      where p.conta_id = ${contaId} and p.provedor = ${nova.provedor}
        and p.id_no_provedor like ${limite.padraoDasTentativas}
        and p.criado_em > ${desde}) + ${trocas}) > ${limite.teto}`
    const outraPendente = sql`exists (select 1 from pagamentos p
      where p.conta_id = ${contaId} and p.provedor = ${nova.provedor}
        and p.estado = 'pendente' and p.id <> ${nova.id}
        and p.criado_em > ${pendenteDesde})`
    const [, , ficou] = await escopo.lote([
      escopo.inserir(pagamentos, nova).onConflictDoNothing(),
      escopo.apagar(pagamentos, and(eq(pagamentos.id, nova.id), or(passouDoTeto, outraPendente))),
      escopo.selecionarCampos({ id: pagamentos.id }, pagamentos, eq(pagamentos.id, nova.id)),
    ])
    return ficou.length > 0
  }

  /**
   * A assinatura já teve pagamento (fora a cobrança `exceto`, que está sendo aplicada agora). Com
   * `ciclo`, só os pagamentos desse ciclo contam.
   */
  async function jaPagou(
    assinaturaId: string,
    exceto?: string,
    ciclo?: CicloDaAssinatura,
  ): Promise<boolean> {
    const pagos = await escopo.contar(
      pagamentos,
      and(
        eq(pagamentos.assinaturaId, assinaturaId),
        inArray(pagamentos.estado, ['pago', 'reembolsado']),
        exceto ? ne(pagamentos.id, exceto) : undefined,
        ciclo ? eq(pagamentos.ciclo, ciclo) : undefined,
      ),
    )
    return pagos > 0
  }

  /**
   * Há cobrança enviada e ainda sem resposta (das últimas 24 horas)? Enquanto houver, o preço da
   * reserva não muda: se a oferta de recuperação vencesse no meio, a cobrança confirmada depois
   * ficaria abaixo do preço novo (`valor_divergente`) e a pessoa pagaria sem ativar.
   */
  async function temCobrancaPendente(
    assinaturaId: string,
    agora: Instante,
    soMensalidade = false,
  ): Promise<boolean> {
    const pendentes = await escopo.contar(
      pagamentos,
      and(
        eq(pagamentos.assinaturaId, assinaturaId),
        eq(pagamentos.estado, 'pendente'),
        gt(pagamentos.criadoEm, agora - JANELA_DA_COBRANCA_PENDENTE_MS),
        soMensalidade ? eq(pagamentos.tipo, 'mensalidade') : undefined,
      ),
    )
    return pendentes > 0
  }

  /**
   * Outra diferença da subida do mesmo período (`periodoAte`) já paga e que valeu (sem marca de
   * não aplicada), fora a linha `exceto`.
   */
  async function outraSubidaQueValeu(periodoAte: Instante | null, exceto: string) {
    if (periodoAte === null) return false
    const n = await escopo.contar(
      pagamentos,
      and(
        eq(pagamentos.tipo, 'subida_de_plano'),
        eq(pagamentos.estado, 'pago'),
        isNull(pagamentos.erro),
        eq(pagamentos.periodoAte, periodoAte),
        ne(pagamentos.id, exceto),
      ),
    )
    return n > 0
  }

  /**
   * Valor do último pagamento recebido da assinatura (pago ou reembolsado), se houve, fora a
   * cobrança `exceto` (a que está sendo aplicada agora).
   */
  async function ultimoValorPago(assinaturaId: string, exceto?: string): Promise<number | null> {
    const [ultimo] = await escopo
      .selecionarCampos(
        { valorCentavos: pagamentos.valorCentavos },
        pagamentos,
        and(
          eq(pagamentos.assinaturaId, assinaturaId),
          inArray(pagamentos.estado, ['pago', 'reembolsado']),
          // A diferença da subida ao Completo não é preço de mensalidade (seção 20).
          eq(pagamentos.tipo, 'mensalidade'),
          exceto ? ne(pagamentos.id, exceto) : undefined,
        ),
      )
      .orderBy(desc(sql`coalesce(${pagamentos.pagoEm}, ${pagamentos.criadoEm})`))
      .limit(1)
    return ultimo?.valorCentavos ?? null
  }

  /**
   * O preço de quem volta (reativa ou assina de novo) e já pagou: o último valor efetivamente pago
   * (`pagamentos.estado = 'pago'`, o mais recente), com o teto do preço vigente. Regra do fundador
   * (30/11/2026): todo assinante segue pagando o preço que já pagava, na renovação e também se
   * cancelar, encerrar e voltar; nenhum desconto novo nem o fim de uma promoção muda isso.
   *
   * Descontos de uma parcela só não contam como preço: a parcela com o desconto de permanência
   * vale pelo preço sem o desconto.
   *
   * `null` = não há preço a manter: nunca pagou, ou o último pagamento foi estornado (o dinheiro
   * voltou; quem volta depois de um estorno paga o preço de hoje, como em `estornar`).
   *
   * É o preço do MENSAL: só pagamentos do ciclo mensal contam (seção 17). Pagamento do anual não
   * vira preço mensal travado; quem só pagou o anual e volta no mensal paga como quem nunca pagou.
   */
  async function precoDeQuemVolta(assinaturaId: string, exceto?: string): Promise<number | null> {
    const [ultimo] = await escopo
      .selecionarCampos(
        { id: pagamentos.id, estado: pagamentos.estado, valorCentavos: pagamentos.valorCentavos },
        pagamentos,
        and(
          eq(pagamentos.assinaturaId, assinaturaId),
          inArray(pagamentos.estado, ['pago', 'reembolsado']),
          eq(pagamentos.ciclo, 'mensal'),
          // A diferença da subida ao Completo não é preço de quem volta (seção 20).
          eq(pagamentos.tipo, 'mensalidade'),
          exceto ? ne(pagamentos.id, exceto) : undefined,
        ),
      )
      .orderBy(desc(sql`coalesce(${pagamentos.pagoEm}, ${pagamentos.criadoEm})`))
      .limit(1)
    if (!ultimo || ultimo.estado !== 'pago') return null
    const desconto = await permanencia.descontoDoPagamento(ultimo.id)
    const valor =
      ultimo.valorCentavos +
      (desconto && desconto.estado !== 'cancelada' ? desconto.valorCentavos : 0)
    return comTetoDoPrecoVigente(valor)
  }

  /**
   * O que decide o preço da reserva e não depende da assinatura (seção 17 e 20): ofertas de
   * recuperação e a chave `planos`. Lido uma vez por `reservarVaga` (e por `precosParaAssinar`).
   * TODO(E9.1): planos e preços do PJ Closer.
   */
  async function contextoDaReserva(agora: Instante) {
    // Contas que nunca receberam oferta seguem exatamente a regra de sempre.
    const ofertas = await repositorioDeRecuperacao(d1, contaId).listar()
    const vigente = ofertas.filter((o) => o.validaAte > agora && o.pagaEm === null).at(-1) ?? null
    const percentual = vigente?.percentual ?? null
    // Chave `planos` ligada (seções 20 e 21): o Essencial mensal de quem assina agora (nunca pagou)
    // tem o teto da tabela (`precoDoPlano`). Quem volta (vencida, encerrada ou reserva refeita
    // depois de pagar) paga o último valor pago com o mesmo teto. O assinante ativo não passa por
    // aqui. Desligada, nada muda.
    const doisPlanos = await planosLigados(d1)
    const tetoDoNovo = (preco: number) =>
      doisPlanos ? precoDoPlano('inicial', 'mensal', preco) : preco
    // A oferta de recuperação (só no Essencial mensal): com a chave ligada, o desconto é sobre o
    // Essencial; desligada, sobre o preço único. Fica travado como antes.
    const precoDaRecuperacao = (percentual: number | null) =>
      precoDaPrimeiraAssinatura(percentual, doisPlanos)
    // Preço mensal de quem volta do anual sem pagamento mensal: o de quem nunca pagou.
    const precoDeQuemNuncaPagouNoMensal = (
      pagouNoMensal: boolean,
    ): { preco: number; origem: OrigemDoPreco } => ({
      // Quem nunca pagou o mensal é Essencial novo: com a chave ligada, o teto do Essencial.
      preco: pagouNoMensal ? PRECO_CENTAVOS : tetoDoNovo(PRECO_CENTAVOS),
      origem: 'tabela',
    })
    return {
      ofertas,
      vigente,
      percentual,
      doisPlanos,
      tetoDoNovo,
      precoDaRecuperacao,
      precoDeQuemNuncaPagouNoMensal,
    }
  }

  /** O que a decisão da reserva lê do banco sobre a assinatura (`decidirReserva`). */
  type ConsultasDaReserva = {
    jaPagou: typeof jaPagou
    precoDeQuemVolta: typeof precoDeQuemVolta
    temCobrancaPendente: typeof temCobrancaPendente
  }
  const consultasDiretas: ConsultasDaReserva = { jaPagou, precoDeQuemVolta, temCobrancaPendente }

  /**
   * As mesmas consultas, lidas uma vez por argumento: `precosParaAssinar` decide as 4 combinações
   * de plano e ciclo sobre a mesma assinatura, e as respostas não mudam entre elas.
   */
  function consultasLidasUmaVez(): ConsultasDaReserva {
    const lidas = new Map<string, Promise<unknown>>()
    const umaVez =
      <A extends unknown[], R>(nome: string, f: (...args: A) => Promise<R>) =>
      (...args: A): Promise<R> => {
        const chave = `${nome}:${JSON.stringify(args)}`
        if (!lidas.has(chave)) lidas.set(chave, f(...args))
        return lidas.get(chave) as Promise<R>
      }
    return {
      jaPagou: umaVez('jaPagou', jaPagou),
      precoDeQuemVolta: umaVez('precoDeQuemVolta', precoDeQuemVolta),
      temCobrancaPendente: umaVez('temCobrancaPendente', temCobrancaPendente),
    }
  }

  /**
   * A decisão de `reservarVaga`, sem gravar nada: o que muda na assinatura (ou a reserva nova) e
   * de onde saiu o preço. Fonte única do preço de quem assina: `reservarVaga` grava o que ela
   * decide, e `precosParaAssinar` (a tela do /assinar) lê o mesmo, por plano e ciclo.
   *
   * O preço de quem nunca pagou é o único (R$ 97, `PRECO_CENTAVOS`; com a chave `planos`, o teto
   * do Essencial, R$ 47,90). Quem já pagou e volta (reativa a vencida ou encerrada, ou assina de
   * novo) paga o último valor efetivamente pago, com o teto do preço vigente (`precoDeQuemVolta`;
   * regra do fundador, 30/11/2026) e, com a chave ligada, o teto de R$ 47,90 (seção 21). Depois de
   * um estorno, volta ao preço único (com a chave, ao Essencial de tabela).
   *
   * Quem nunca pagou e tem uma oferta de recuperação no prazo leva o desconto dela em cima do
   * preço único (com a chave `planos`, em cima do Essencial mensal; só no Essencial mensal), e ele
   * fica travado enquanto a assinatura for mantida. A reserva ainda não paga
   * acompanha a oferta: ganha o desconto quando a oferta abre e o perde quando ela vence.
   *
   * `ciclo` (seção 17): no anual, o preço é sempre `PRECO_ANUAL_CENTAVOS`, sem nenhum desconto.
   * Quem tem assinatura em vigor recebe `ja_assinante`. A reserva ainda não paga troca de ciclo
   * (ou de plano) refazendo a reserva, salvo com cobrança sem resposta (aí o ciclo e o preço ficam
   * como estão). Quem volta (vencida ou encerrada com conexão) também pode trocar de ciclo;
   * voltando do anual para o mensal sem pagamento mensal, paga o preço de quem nunca pagou.
   */
  async function decidirReserva(
    a: Assinatura | null,
    dados: {
      meio: MeioDoAssinante
      agora: Instante
      ciclo?: CicloDaAssinatura
      plano?: PlanoDaAssinatura
      excetoPagamento?: string
    },
    contexto: Awaited<ReturnType<typeof contextoDaReserva>>,
    consultas: ConsultasDaReserva = consultasDiretas,
  ): Promise<DecisaoDaReserva> {
    const { agora } = dados
    const { jaPagou, precoDeQuemVolta, temCobrancaPendente } = consultas
    const ciclo = dados.ciclo ?? 'mensal'
    const planoPedido: PlanoDaAssinatura = dados.plano ?? 'inicial'
    const completo = planoPedido === 'crescimento'
    const anual = ciclo === 'anual'
    const { ofertas, percentual, tetoDoNovo, precoDaRecuperacao, precoDeQuemNuncaPagouNoMensal } =
      contexto

    if (a?.meio === 'isenta') return { tipo: 'isenta' }
    if (a && ocupaVaga(dadosDaAssinatura(a), agora)) {
      const atual = avancarNoTempo(dadosDaAssinatura(a), agora).assinatura
      const situacao = situacaoDaAssinatura(atual)
      // Vencida, ou encerrada com a conexão ainda de pé: a vaga continua dela; basta pagar.
      if (situacao === 'vencida_leitura' || situacao === 'encerrada') {
        // A vaga continua dela, pelo último valor que pagou.
        // Sem preço a manter (estorno), fica o gravado, que o estorno já pôs no vigente.
        // No anual, o preço do ano; do anual de volta ao mensal sem preço mensal a manter, o
        // de quem nunca pagou.
        let precoCentavos = a.precoCentavos
        let cicloDaVolta = a.ciclo
        let origem: OrigemDoPreco = 'gravado'
        // Quem volta, volta no Essencial (seção 20): o preço de quem volta é o do Essencial.
        let plano: Partial<Assinatura> = {}
        if (!(await temCobrancaPendente(a.id, agora))) {
          plano = voltaAoEssencial(a, agora)
          cicloDaVolta = ciclo
          if (anual) {
            precoCentavos = PRECO_ANUAL_CENTAVOS
            origem = 'anual'
          } else {
            const deVolta =
              precoTravadoDeQuemSaiuDoCompleto(a) ??
              (await precoDeQuemVolta(a.id, dados.excetoPagamento))
            if (deVolta !== null) {
              // Quem volta, com a chave ligada: no máximo o Essencial de tabela (seção 21).
              precoCentavos = tetoDoNovo(deVolta)
              origem = 'volta'
            } else if (a.ciclo === 'anual') {
              const nuncaPagouNoMensal = precoDeQuemNuncaPagouNoMensal(
                await jaPagou(a.id, dados.excetoPagamento, 'mensal'),
              )
              precoCentavos = nuncaPagouNoMensal.preco
              origem = nuncaPagouNoMensal.origem
            } else {
              // Sem preço a manter (estorno): o de hoje, que o estorno gravou; com a chave
              // ligada, o teto do Essencial novo.
              precoCentavos = tetoDoNovo(a.precoCentavos)
              origem = 'tabela'
            }
          }
          if (completo) {
            // Volta direto no Completo: o preço que pagaria no Essencial fica guardado para a
            // descida (só no mensal).
            const { precoCentavos: doCompleto, ...campos } = camposDoCompleto(
              cicloDaVolta,
              cicloDaVolta === 'mensal' ? precoCentavos : null,
            )
            plano = campos
            precoCentavos = doCompleto
            origem = 'crescimento'
          }
        }
        const muda =
          precoCentavos !== a.precoCentavos ||
          cicloDaVolta !== a.ciclo ||
          Object.keys(plano).length > 0
        return {
          tipo: 'reativar',
          assinatura: a,
          origem,
          campos: muda
            ? {
                ...plano,
                precoCentavos,
                ciclo: cicloDaVolta,
              }
            : null,
        }
      }
      if (situacao !== 'aguardando_pagamento') return { tipo: 'ja_assinante', assinatura: a }
      // Reserva no prazo: a mesma vaga serve; só troca o meio e o preço, se mudaram.
      let precoCentavos = a.precoCentavos
      let fundador = a.fundador
      let origem: OrigemDoPreco = 'gravado'
      let refazer = false
      if (a.iniciadaEm === null && !(await temCobrancaPendente(a.id, agora))) {
        if (a.ciclo !== ciclo || a.plano !== planoPedido) {
          // Trocou de ciclo ou de plano: refaz a reserva do zero, para decidir de novo o preço.
          refazer = true
        } else if (completo) {
          // O Completo não leva desconto nenhum: o preço é sempre o de tabela (seção 20).
          precoCentavos = precoDoPlano('crescimento', ciclo)
          fundador = false
          origem = 'crescimento'
        } else if (anual) {
          // O anual não leva desconto nenhum: o preço é sempre o do ano.
          precoCentavos = PRECO_ANUAL_CENTAVOS
          fundador = false
          origem = 'anual'
        } else {
          // A reserva ainda não paga acompanha a oferta de recuperação.
          const nuncaPagou = !(await jaPagou(a.id, dados.excetoPagamento))
          if (ofertas.length > 0 && nuncaPagou) {
            precoCentavos = precoDaRecuperacao(percentual)
            origem = percentual !== null ? 'recuperacao' : 'tabela'
          } else if (!nuncaPagou) {
            // Quem já pagou e voltou a reservar: o último valor que pagou (teto de R$ 97; com a
            // chave ligada, R$ 47,90, seção 21).
            const deVolta = await precoDeQuemVolta(a.id, dados.excetoPagamento)
            if (deVolta !== null) {
              precoCentavos = tetoDoNovo(deVolta)
              origem = 'volta'
            }
          }
          if (nuncaPagou) precoCentavos = tetoDoNovo(precoCentavos)
        }
      }
      if (!refazer) {
        const muda =
          a.meio !== dados.meio || a.precoCentavos !== precoCentavos || a.fundador !== fundador
        return {
          tipo: 'reservada',
          assinatura: a,
          origem,
          campos: muda ? { meio: dados.meio, precoCentavos, fundador } : null,
        }
      }
    }

    const voltando = a ? await jaPagou(a.id, dados.excetoPagamento) : false
    // Só pagamento do mensal vira preço de quem volta: quem só pagou o anual e volta no
    // mensal paga como quem nunca pagou (seção 17).
    const voltandoNoMensal =
      voltando && a ? await jaPagou(a.id, dados.excetoPagamento, 'mensal') : false
    // Quem volta paga o último valor que pagou; depois de um estorno, o preço de hoje. Com a chave
    // ligada, os dois com o teto do Essencial novo (seção 21).
    const lidoDeVolta = voltandoNoMensal
      ? (precoTravadoDeQuemSaiuDoCompleto(a!) ??
        (await precoDeQuemVolta(a!.id, dados.excetoPagamento)))
      : null
    const travadoDeVolta = lidoDeVolta === null ? null : tetoDoNovo(lidoDeVolta)
    const precoDeVolta = voltandoNoMensal ? (travadoDeVolta ?? tetoDoNovo(PRECO_CENTAVOS)) : null
    const reserva = novaReserva({ meio: dados.meio, agora, ciclo })
    const precoCentavos = anual
      ? PRECO_ANUAL_CENTAVOS
      : precoDeVolta !== null
        ? precoDeVolta
        : tetoDoNovo(precoDaRecuperacao(percentual))
    const origem: OrigemDoPreco = completo
      ? 'crescimento'
      : anual
        ? 'anual'
        : precoDeVolta !== null
          ? travadoDeVolta !== null
            ? 'volta'
            : 'tabela'
          : percentual !== null
            ? 'recuperacao'
            : 'tabela'
    return {
      tipo: 'nova',
      assinatura: a,
      origem,
      valores: {
        ...reserva,
        // A reserva refeita volta ao Essencial (seção 20); quem nunca pagou não tem registro de
        // fim do Completo (a reserva do Completo não paga só some).
        ...(a
          ? voltando || a.plano !== 'crescimento'
            ? voltaAoEssencial(a, agora)
            : {
                plano: 'inicial' as const,
                descidaDoPlanoEm: null,
                precoAntesDoCompletoCentavos: null,
              }
          : {}),
        provedor: null,
        idNoProvedor: null,
        // Quem volta mantém a marca antiga de fundador (só histórico).
        fundador: voltando ? a!.fundador : false,
        precoCentavos,
        // Assinando o Completo direto: o preço de tabela e o travado do Essencial guardado.
        ...(completo ? camposDoCompleto(ciclo, precoDeVolta) : {}),
      },
    }
  }

  /**
   * Os prazos já vencidos até `agora`, para gravar junto com uma troca de meio ou de vínculo com o
   * provedor. A tolerância do Pix Automático depende do meio e da recorrência vinculada
   * (`toleraAtrasoDoPix`): sem isto, uma linha ainda gravada como `ativa` que perde o vínculo
   * passaria a seguir os prazos do cartão, e a troca mudaria o passado (o vencimento, a leitura e a
   * remoção da conexão). Os avisos desses prazos entram na fila depois da troca (`avisarPrazos`).
   */
  function prazosEmDia(
    a: Assinatura,
    agora: Instante,
  ): { campos: Omit<DadosDaAssinatura, 'provedor' | 'idNoProvedor'>; avisos: AvisoDaAssinatura[] } {
    const decisao = avancarNoTempo(dadosDaAssinatura(a), agora)
    const campos: Omit<DadosDaAssinatura, 'provedor' | 'idNoProvedor'> & {
      provedor?: unknown
      idNoProvedor?: unknown
    } = { ...decisao.assinatura }
    delete campos.provedor
    delete campos.idNoProvedor
    return { campos, avisos: decisao.avisos }
  }

  async function avisarPrazos(avisos: AvisoDaAssinatura[], agora: Instante): Promise<void> {
    if (avisos.length === 0) return
    const gravada = await obter()
    if (gravada) await enfileirarAvisosDaAssinatura(d1, contaId, gravada, avisos, agora)
  }

  /** Grava a decisão da máquina de estados se ninguém alterou a assinatura nesse meio-tempo. */
  async function gravar(a: Assinatura, nova: DadosDaAssinatura, agora: Instante): Promise<boolean> {
    const linhas = await escopo
      .atualizar(
        assinaturas,
        { ...nova, atualizadoEm: carimbo(a, agora) },
        and(eq(assinaturas.id, a.id), eq(assinaturas.atualizadoEm, a.atualizadoEm)),
      )
      .returning({ id: assinaturas.id })
    return linhas.length > 0
  }

  /**
   * Aplica uma transição pura com trava otimista, relendo e repetindo se outra escrita passou na
   * frente. `null` quando a conta não tem assinatura.
   */
  async function transicionar(
    agora: Instante,
    decidir: (a: DadosDaAssinatura) => {
      mudou: boolean
      assinatura: DadosDaAssinatura
      avisos: AvisoDaAssinatura[]
    },
  ): Promise<ResultadoDoFato> {
    for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
      const a = await obter()
      if (!a) return { resultado: 'sem_assinatura' }
      const decisao = decidir(dadosDaAssinatura(a))
      if (!decisao.mudou) return { resultado: 'repetido', assinatura: a, avisos: [] }
      if (await gravar(a, decisao.assinatura, agora)) {
        const gravada = (await obter())!
        // Os avisos por e-mail (T47) entram na fila; nunca lança.
        await enfileirarAvisosDaAssinatura(d1, contaId, gravada, decisao.avisos, agora)
        return { resultado: 'aplicado', assinatura: gravada, avisos: decisao.avisos }
      }
    }
    throw new Error('A assinatura mudou várias vezes seguidas; tente de novo.')
  }

  /**
   * Altera o plano (e o preço que ele traz) com trava otimista, relendo se outra escrita passou na
   * frente. `decidir` recebe a assinatura lida (preço com o teto) e devolve os campos, ou `null`
   * para não mudar nada. `null` sem assinatura.
   */
  async function alterarPlano(
    agora: Instante,
    decidir: (
      a: Assinatura,
    ) => Partial<
      Pick<
        Assinatura,
        'plano' | 'descidaDoPlanoEm' | 'precoCentavos' | 'precoAntesDoCompletoCentavos'
      >
    > | null,
  ): Promise<Assinatura | null> {
    for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
      const a = await obter()
      if (!a) return null
      const campos = decidir(a)
      if (!campos) return a
      const gravadas = await escopo
        .atualizar(
          assinaturas,
          { ...campos, atualizadoEm: carimbo(a, agora) },
          and(eq(assinaturas.id, a.id), eq(assinaturas.atualizadoEm, a.atualizadoEm)),
        )
        .returning({ id: assinaturas.id })
      if (gravadas.length > 0) return obter()
    }
    throw new Error('A assinatura mudou várias vezes seguidas; tente de novo.')
  }

  /**
   * Estorno (ou contestação perdida) da diferença da subida: o Completo segue até o fim do período
   * pago e desce nele (`descidaDoPlanoEm = periodoAte`). Idempotente: com a descida já marcada, ou
   * fora do Completo, nada muda.
   */
  async function marcarDescidaPeloEstorno(agora: Instante): Promise<void> {
    await alterarPlano(agora, (a) =>
      a.plano === 'crescimento' && a.descidaDoPlanoEm === null && a.periodoAte !== null
        ? { descidaDoPlanoEm: a.periodoAte }
        : null,
    )
  }

  /**
   * Marca na conta o cancelamento pedido pelo usuário e a data de apagamento dos dados. Só grava
   * se a assinatura ficou mesmo sem continuidade (cancelada ou encerrada) e se ainda não há marca.
   */
  async function marcarCancelamentoPedido(a: Assinatura, agora: Instante): Promise<void> {
    if (a.meio === 'isenta') return
    if (a.canceladaEm === null && a.estado !== 'encerrada') return
    // Reserva nunca paga: só desfaz a reserva. A conta segue como usuário comum, sem a marca de
    // cancelada e sem apagar os dados (decisão do fundador, 16/11/2026).
    if (a.iniciadaEm === null && !(await jaPagou(a.id))) return
    // Encerrada não tem mais período pago pela frente: os 30 dias contam de agora.
    const fimDoPeriodoPago = a.estado === 'encerrada' ? null : a.periodoAte
    await escopo.atualizar(
      contas,
      { canceladaEm: agora, apagarEm: apagarDadosEm(fimDoPeriodoPago, agora), atualizadoEm: agora },
      and(ne(contas.papel, 'fundador'), isNull(contas.canceladaEm)),
    )
  }

  /**
   * Depois de um pagamento confirmado: quem voltou a assinar (a assinatura deixou de estar
   * cancelada) perde as duas marcas da conta; se a assinatura continua cancelada e o pagamento só
   * estendeu o período pago, a data de apagamento acompanha o novo fim do período.
   */
  async function acertarMarcaDeCancelamento(a: Assinatura, agora: Instante): Promise<void> {
    if (a.canceladaEm === null) {
      await escopo.atualizar(
        contas,
        { canceladaEm: null, apagarEm: null, atualizadoEm: agora },
        isNotNull(contas.canceladaEm),
      )
      return
    }
    if (a.estado === 'encerrada') return
    await escopo.atualizar(
      contas,
      { apagarEm: apagarDadosEm(a.periodoAte, agora), atualizadoEm: agora },
      isNotNull(contas.canceladaEm),
    )
  }

  /**
   * Depois de um pagamento que ativou a assinatura (primeira vez ou volta; renovação não conta):
   * marca a oferta de recuperação que foi usada e avisa o fundador. Melhor-esforço: nunca lança.
   */
  async function registrarVenda(
    antes: Assinatura,
    depois: Assinatura,
    pagamento: Pagamento,
    agora: Instante,
  ): Promise<void> {
    try {
      const renovacao =
        antes.estado === 'ativa' || (antes.estado === 'em_tentativa' && antes.iniciadaEm !== null)
      if (renovacao || depois.estado !== 'ativa') return
      const volta = await jaPagou(depois.id, pagamento.id)
      if (!volta) {
        const percentual = percentualNoPreco(depois.precoCentavos)
        if (percentual) await repositorioDeRecuperacao(d1, contaId).marcarPaga(percentual, agora)
      }
      await avisarAssinaturaPaga(
        d1,
        contaId,
        {
          pagamentoId: pagamento.id,
          valorCentavos: pagamento.valorCentavos,
          meio: depois.meio,
          fundador: depois.fundador,
          volta,
          ciclo: pagamento.ciclo,
          parcelas: pagamento.parcelas,
          precoCentavos: depois.precoCentavos,
        },
        agora,
      )
    } catch (erro) {
      console.error('assinatura: venda sem registro na recuperação', {
        contaId,
        erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
      })
    }
  }

  const repositorio = {
    obter,

    /**
     * O preço que esta conta paga se voltar agora (`precoDeQuemVolta`), ou `null` se não há preço a
     * manter (nunca pagou, ou o último pagamento foi estornado). Para a tela mostrar o mesmo preço
     * que `reservarVaga` vai gravar.
     */
    async precoDeVolta(): Promise<number | null> {
      const a = await obter()
      return a ? precoDeQuemVolta(a.id) : null
    },

    /**
     * A conta pode reservar o anual agora (`podeAssinarOAnual`, seção 17)? Não com assinatura em
     * vigor (ativa, em nova tentativa ou cancelada ainda no período) nem na conta do fundador.
     */
    async podeAssinarOAnual(agora: Instante): Promise<boolean> {
      const [conta, a] = await Promise.all([escopo.primeiro(contas), obter()])
      if (!conta || conta.papel === 'fundador') return false
      return podeAssinarOAnual(a ? dadosDaAssinatura(a) : null, agora)
    },

    /** Pagamentos da conta, do mais recente ao mais antigo. */
    async historico(limite = 24): Promise<Pagamento[]> {
      return escopo.selecionar(pagamentos).orderBy(desc(pagamentos.criadoEm)).limit(limite)
    },

    /** Situação, permissões, garantia e prazos, para as telas. */
    async resumo(agora: Instante): Promise<ResumoDaAssinatura> {
      const [conta, a] = await Promise.all([escopo.primeiro(contas), obter()])
      const papelDaConta = conta?.papel ?? null
      const trialAte = conta?.trialAte ?? null
      const trial = trialAte === null ? null : { ate: trialAte, vigente: agora < trialAte }
      if (papelDaConta === 'fundador' || a?.meio === 'isenta') {
        return {
          situacao: 'isenta',
          permissoes: permissoesDaAssinatura(null, agora, 'fundador'),
          assinatura: a ? { id: a.id, ...dadosDaAssinatura(a) } : null,
          garantia: null,
          removerConexaoEm: null,
          trial: null,
        }
      }
      if (!a) {
        return {
          situacao: 'sem_assinatura',
          permissoes: permissoesDaAssinatura(null, agora, 'cliente', trialAte),
          assinatura: null,
          garantia: null,
          removerConexaoEm: null,
          trial,
        }
      }
      const atual = avancarNoTempo(dadosDaAssinatura(a), agora).assinatura
      return {
        situacao: situacaoDaAssinatura(atual),
        permissoes: permissoesDaAssinatura(atual, agora, 'cliente', trialAte),
        assinatura: { id: a.id, ...atual },
        garantia: garantia(atual, agora),
        removerConexaoEm: removerConexaoEm(atual, agora),
        trial,
      }
    },

    /**
     * Reserva a vaga da conta para assinar. Não trava por capacidade: a plataforma não tem limite
     * de conexões (`SEM_LIMITE_DE_CONEXOES`) e a lista de espera saiu do produto.
     *
     * O preço de quem nunca pagou é o único (R$ 97, `PRECO_CENTAVOS`), igual para todos desde
     * 29/11/2026. Quem já pagou e volta (reativa a vencida ou encerrada, ou assina de novo) paga o
     * último valor efetivamente pago, com o teto de R$ 97 (`precoDeQuemVolta`; regra do fundador,
     * 30/11/2026): R$ 58,80, R$ 44,10 ou R$ 77,60 continuam valendo. Depois de um estorno, volta
     * ao preço único.
     *
     * Quem nunca pagou e tem uma oferta de recuperação no prazo leva o desconto dela em cima do
     * preço único (com a chave `planos`, em cima do Essencial mensal; só no Essencial mensal), e
     * ele fica travado enquanto a assinatura for mantida. A reserva ainda não paga
     * acompanha a oferta: ganha o desconto quando a oferta abre e o perde quando ela vence.
     *
     * `ciclo` (seção 17; padrão `mensal`): no anual, o preço é sempre `PRECO_ANUAL_CENTAVOS`, sem
     * nenhum desconto. Quem tem assinatura em vigor
     * recebe `ja_assinante`, como hoje (`podeAssinarOAnual`). A reserva ainda não paga troca de
     * ciclo refazendo a reserva, salvo com cobrança sem resposta (aí o ciclo e o preço ficam como
     * estão: confira `assinatura.ciclo` no resultado). Quem volta (vencida ou encerrada com
     * conexão) também pode trocar de ciclo; voltando do anual para o mensal sem pagamento mensal,
     * paga o preço de quem nunca pagou.
     */
    async reservarVaga(dados: {
      meio: MeioDoAssinante
      agora: Instante
      ciclo?: CicloDaAssinatura
      /**
       * Plano (seção 20; padrão `essencial`, como sempre). `completo` só com a chave
       * `configuracoes.planos` ligada: quem chama confere antes (as rotas de pagamento). O
       * Completo sai pelo preço de tabela (`camposDoCompleto`), sem nenhuma oferta.
       */
      plano?: PlanoDaAssinatura
      /** Uso interno: pagamento atrasado que está sendo aplicado não conta como "já pagou". */
      excetoPagamento?: string
    }): Promise<ResultadoDaReserva> {
      const { agora } = dados
      const papelDaConta = await papel()
      if (!papelDaConta) throw new Error('Conta não encontrada.')
      if (papelDaConta === 'fundador') return { resultado: 'isenta' }
      const contexto = await contextoDaReserva(agora)

      for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
        const a = await obter()
        // As regras do preço moram em `decidirReserva`, a mesma leitura de `precosParaAssinar`
        // (o que a tela do /assinar mostra): aqui só se grava o que ela decidiu.
        const decisao = await decidirReserva(a, dados, contexto)
        switch (decisao.tipo) {
          case 'isenta':
            return { resultado: 'isenta' }
          case 'ja_assinante':
            return { resultado: 'ja_assinante', assinatura: decisao.assinatura }
          case 'reativar':
          case 'reservada': {
            const atual = decisao.assinatura
            if (decisao.campos) {
              // Trava otimista: dois pedidos ao mesmo tempo (planos diferentes) nunca misturam o
              // plano de um com o preço do outro. Quem perde lê de novo.
              const gravadas = await escopo
                .atualizar(
                  assinaturas,
                  { ...decisao.campos, atualizadoEm: carimbo(atual, agora) },
                  and(
                    eq(assinaturas.id, atual.id),
                    eq(assinaturas.atualizadoEm, atual.atualizadoEm),
                  ),
                )
                .returning({ id: assinaturas.id })
              if (gravadas.length === 0) continue
              return { resultado: decisao.tipo, assinatura: (await obter())! }
            }
            return decisao.tipo === 'reativar'
              ? { resultado: 'reativar', assinatura: atual }
              : { resultado: 'reservada', assinatura: (await obter())! }
          }
          case 'nova': {
            const escritas: unknown[] = a
              ? await escopo
                  .atualizar(
                    assinaturas,
                    { ...decisao.valores, atualizadoEm: carimbo(a, agora) },
                    and(eq(assinaturas.id, a.id), eq(assinaturas.atualizadoEm, a.atualizadoEm)),
                  )
                  .returning({ id: assinaturas.id })
              : await escopo
                  .inserir(assinaturas, {
                    id: crypto.randomUUID(),
                    ...decisao.valores,
                    criadoEm: agora,
                    atualizadoEm: agora,
                  })
                  .onConflictDoNothing()
                  .returning()
            if (escritas.length > 0) return { resultado: 'reservada', assinatura: (await obter())! }
            // Outra escrita passou na frente (dois cliques): lê de novo.
            continue
          }
        }
      }
      throw new Error('Não foi possível reservar a vaga; tente de novo.')
    },

    /**
     * O que `reservarVaga` cobraria desta conta agora, em cada plano e ciclo (seção 20), sem gravar
     * nada: a mesma decisão (`decidirReserva`), para a tela do /assinar mostrar exatamente o preço
     * que a reserva vai fixar. Traz também a primeira cobrança no cartão (`valorDaAdesao`), a oferta
     * de recuperação que deu o preço, e
     * se a conta já pagou alguma vez (a garantia de 7 dias é só da primeira assinatura). `null` na
     * conta do fundador (isenta) e para quem já assina (em vigor: não há o que reservar).
     */
    async precosParaAssinar(agora: Instante): Promise<PrecosParaAssinar | null> {
      const papelDaConta = await papel()
      if (!papelDaConta || papelDaConta === 'fundador') return null
      const [contexto, a] = await Promise.all([contextoDaReserva(agora), obter()])
      // O que é igual nas 4 combinações (pagamentos, preço de quem volta, cobrança pendente) é lido
      // uma vez; a decisão é a mesma de `reservarVaga`.
      const consultas = consultasLidasUmaVez()
      const nuncaPagou = a ? !(await consultas.jaPagou(a.id)) : true
      const { vigente } = contexto
      const cheioDaRecuperacao = contexto.tetoDoNovo(contexto.precoDaRecuperacao(null))
      /** Preço de tabela da combinação para quem assina agora (sem oferta nenhuma). */
      const deTabela = (plano: PlanoDaAssinatura, ciclo: CicloDaAssinatura): PrecoParaAssinar => ({
        precoCentavos:
          plano === 'crescimento'
            ? precoDoPlano('crescimento', ciclo)
            : ciclo === 'anual'
              ? PRECO_ANUAL_CENTAVOS
              : cheioDaRecuperacao,
        primeiroMesCentavos: null,
        origem: 'tabela',
        desconto: null,
      })
      const lerPreco = async (
        plano: PlanoDaAssinatura,
        ciclo: CicloDaAssinatura,
      ): Promise<PrecoParaAssinar | null> => {
        const decisao = await decidirReserva(
          a,
          { meio: 'cartao', agora, ciclo, plano },
          contexto,
          consultas,
        )
        if (decisao.tipo === 'isenta' || decisao.tipo === 'ja_assinante') return null
        const final = (
          decisao.tipo === 'nova'
            ? { ...(a ?? {}), plano: 'inicial', ...decisao.valores }
            : { ...decisao.assinatura, ...(decisao.campos ?? {}) }
        ) as Assinatura
        // Reserva com cobrança sem resposta: ela não troca de plano nem de ciclo até a resposta, e
        // a decisão devolve a própria reserva. As outras combinações mostram o preço de tabela.
        if ((final.plano ?? 'inicial') !== plano || (final.ciclo ?? 'mensal') !== ciclo) {
          return deTabela(plano, ciclo)
        }
        // A primeira cobrança no cartão.
        const adesao = await repositorio.valorDaAdesao({ ...final, meio: 'cartao' }, agora)
        // Reserva com cobrança sem resposta (`gravado`): o preço é o gravado; a oferta de
        // recuperação aparece se foi ela que o deu.
        const gravado = decisao.origem === 'gravado'
        const daRecuperacao =
          decisao.origem === 'recuperacao' || (gravado && plano === 'inicial' && nuncaPagou)
        return {
          precoCentavos: final.precoCentavos,
          primeiroMesCentavos: adesao < final.precoCentavos ? adesao : null,
          origem: decisao.origem,
          desconto:
            daRecuperacao && vigente && cheioDaRecuperacao > final.precoCentavos
              ? {
                  percentual: vigente.percentual,
                  validoAte: vigente.validaAte,
                  cheioCentavos: cheioDaRecuperacao,
                  ultima: ehUltimaOferta(vigente.numero),
                }
              : null,
        }
      }
      const [essencialMensal, essencialAnual, completoMensal, completoAnual] = await Promise.all([
        lerPreco('inicial', 'mensal'),
        lerPreco('inicial', 'anual'),
        lerPreco('crescimento', 'mensal'),
        lerPreco('crescimento', 'anual'),
      ])
      if (!essencialMensal || !essencialAnual || !completoMensal || !completoAnual) return null
      return {
        jaPagou: !nuncaPagou,
        inicial: { mensal: essencialMensal, anual: essencialAnual },
        crescimento: { mensal: completoMensal, anual: completoAnual },
      }
    },

    /**
     * Valor da primeira cobrança no cartão (a adesão): o preço gravado. No anual o valor é o total
     * das `parcelas`. `agora` fica na assinatura para as regras de adesão que vierem (E9.1).
     */
    async valorDaAdesao(
      a: Assinatura,
      _agora: Instante,
      parcelas: ParcelasDoAnual = 1,
    ): Promise<number> {
      return a.ciclo === 'anual' ? totalDoAnual(parcelas, a.precoCentavos) : a.precoCentavos
    },

    /**
     * Guarda os identificadores do cliente e da assinatura no provedor. Grava junto os prazos já
     * vencidos (`prazosEmDia`), com trava otimista: mudar o vínculo não pode mudar o passado.
     */
    async vincularProvedor(dados: {
      provedor: ProvedorDePagamento
      idDoClienteNoProvedor?: string | null
      idNoProvedor?: string | null
      agora: Instante
    }): Promise<Assinatura | null> {
      for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
        const a = await obter()
        if (!a) return null
        const prazos = prazosEmDia(a, dados.agora)
        const gravadas = await escopo
          .atualizar(
            assinaturas,
            {
              ...prazos.campos,
              provedor: dados.provedor,
              ...(dados.idDoClienteNoProvedor !== undefined
                ? { idDoClienteNoProvedor: dados.idDoClienteNoProvedor }
                : {}),
              ...(dados.idNoProvedor !== undefined ? { idNoProvedor: dados.idNoProvedor } : {}),
              atualizadoEm: carimbo(a, dados.agora),
            },
            and(eq(assinaturas.id, a.id), eq(assinaturas.atualizadoEm, a.atualizadoEm)),
          )
          .returning({ id: assinaturas.id })
        if (gravadas.length > 0) {
          await avisarPrazos(prazos.avisos, dados.agora)
          return obter()
        }
      }
      throw new Error('A assinatura mudou várias vezes seguidas; tente de novo.')
    },

    /**
     * Vincula a recorrência recém-criada só se o vínculo ainda é o que quem criou viu antes
     * (`esperado`), conferido no mesmo comando do D1. Dois inícios simultâneos do Pix criam duas
     * recorrências; só a primeira fica vinculada e a outra perde a corrida (`false`): quem a criou
     * cancela na Woovi e mostra a que ficou. Como `vincularProvedor`, grava os prazos em dia.
     */
    async vincularRecorrenciaSe(dados: {
      provedor: ProvedorDePagamento
      idNoProvedor: string
      /** `provedor` e `idNoProvedor` lidos antes de criar a recorrência. */
      esperado: { provedor: ProvedorDePagamento | null; idNoProvedor: string | null }
      agora: Instante
    }): Promise<boolean> {
      const { esperado } = dados
      for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
        const a = await obter()
        if (!a) return false
        if (a.provedor !== esperado.provedor || a.idNoProvedor !== esperado.idNoProvedor) {
          return false
        }
        const prazos = prazosEmDia(a, dados.agora)
        const gravadas = await escopo
          .atualizar(
            assinaturas,
            {
              ...prazos.campos,
              provedor: dados.provedor,
              idNoProvedor: dados.idNoProvedor,
              atualizadoEm: carimbo(a, dados.agora),
            },
            and(
              eq(assinaturas.id, a.id),
              eq(assinaturas.atualizadoEm, a.atualizadoEm),
              esperado.provedor === null
                ? isNull(assinaturas.provedor)
                : eq(assinaturas.provedor, esperado.provedor),
              esperado.idNoProvedor === null
                ? isNull(assinaturas.idNoProvedor)
                : eq(assinaturas.idNoProvedor, esperado.idNoProvedor),
            ),
          )
          .returning({ id: assinaturas.id })
        if (gravadas.length > 0) {
          await avisarPrazos(prazos.avisos, dados.agora)
          return true
        }
        // Outra escrita passou na frente: lê de novo e confere o vínculo outra vez.
      }
      throw new Error('A assinatura mudou várias vezes seguidas; tente de novo.')
    },

    /**
     * Registra uma cobrança aberta no provedor, antes do resultado. Devolve o valor a cobrar: é o
     * preço gravado na assinatura (o preço único ou o que ela já tinha), nunca um valor do navegador.
     * Tira a assinatura da lista de `cobrancasDevidas` até o resultado chegar. Idempotente pelo
     * identificador da cobrança.
     *
     * Com `limite` (adesão no cartão), a cobrança só fica gravada se, no mesmo lote atômico, a
     * conta estiver abaixo do teto e sem outra pendente recente: devolve `null` sem mexer na
     * assinatura quando o limite barra. Só quem recebe a cobrança de volta pode enviá-la.
     *
     * `parcelas` (seção 17): só vale na adesão do anual; o valor devolvido é então o total das
     * parcelas (`totalDoAnual`), com o acréscimo do parcelado. No mensal e na renovação do anual,
     * sempre 1. O pagamento grava o ciclo da assinatura e as parcelas.
     */
    async registrarCobrancaCriada(
      fato: FatoDoProvedor & {
        parcelas?: ParcelasDoAnual
        /**
         * A própria pessoa paga a renovação com a assinatura em nova tentativa (#547). A cobrança
         * fica marcada (`tentativa` 0): se for recusada, não conta como nova tentativa automática
         * (`registrarFalhaDeCobranca`).
         */
        pelaPessoa?: boolean
      },
      limite?: LimiteDeTentativas,
    ): Promise<{
      pagamento: Pagamento
      valorCentavos: number
    } | null> {
      // Descida do Completo já vencida (seção 20): aplica antes de calcular o valor, para a
      // renovação sair com o preço do Essencial. Idempotente; sem descida, não grava nada.
      await repositorio.aplicarDescidaDoPlano(fato.agora)
      const a = await obter()
      if (!a || a.meio === 'isenta') return null
      const atual = avancarNoTempo(dadosDaAssinatura(a), fato.agora).assinatura
      // Nova tentativa: a assinatura já estava gravada em tentativa por uma falha anterior.
      const novaTentativa = a.estado === 'em_tentativa' && a.iniciadaEm !== null
      const renovacao = atual.iniciadaEm !== null
      const periodo = renovacao ? periodoDoPagamento(atual, fato.agora) : null
      // Oferta de permanência aceita: a mensalidade do cartão sai com o desconto. Só na cobrança
      // da assinatura em dia (renovação ou nova tentativa), nunca numa adesão nova.
      // Nunca no anual (seção 17): a renovação dele cobra o preço gravado, sem desconto nenhum.
      const desconto =
        a.meio === 'cartao' &&
        a.ciclo !== 'anual' &&
        renovacao &&
        a.canceladaEm === null &&
        (a.estado === 'ativa' || a.estado === 'em_tentativa')
          ? await permanencia.proximaPrevista(a.id, fato.agora)
          : null
      // Parcelado só com a pessoa presente no anual: adesão, ou volta depois de vencer ou encerrar
      // (a reativação também tem `iniciadaEm`). A renovação do anual em vigor é sempre em 1x.
      const emVigor = renovacao && (atual.estado === 'ativa' || atual.estado === 'em_tentativa')
      const parcelas: ParcelasDoAnual = a.ciclo === 'anual' && !emVigor ? (fato.parcelas ?? 1) : 1
      const valorCentavos =
        a.ciclo === 'anual'
          ? // O preço gravado, ou o total das parcelas (`totalDoAnual`, `valorDaAdesao`).
            await repositorio.valorDaAdesao(a, fato.agora, parcelas)
          : renovacao
            ? // Nunca negativa nem abaixo do mínimo (o desconto foi calculado sobre o preço de
              // antes da migração da faixa, seção 21).
              valorDaRenovacaoComDesconto(a.precoCentavos, desconto?.valorCentavos ?? 0)
            : await repositorio.valorDaAdesao(a, fato.agora)
      const nova = {
        id: crypto.randomUUID(),
        assinaturaId: a.id,
        provedor: fato.provedor,
        meio: a.meio,
        idNoProvedor: fato.idNoProvedor,
        valorCentavos,
        ciclo: a.ciclo,
        plano: a.plano,
        parcelas,
        estado: 'pendente' as const,
        tentativa: fato.pelaPessoa && emVigor ? TENTATIVA_DA_PESSOA : novaTentativa ? 2 : 1,
        periodoDe: periodo?.periodoDe ?? null,
        periodoAte: periodo?.periodoAte ?? null,
        criadoEm: fato.agora,
        atualizadoEm: fato.agora,
      }
      if (!limite) {
        await escopo.inserir(pagamentos, nova).onConflictDoNothing()
      } else if (!(await inserirDentroDoLimite(nova, limite))) {
        return null
      }
      await escopo.atualizar(
        assinaturas,
        { proximaCobrancaEm: null, atualizadoEm: carimbo(a, fato.agora) },
        eq(assinaturas.id, a.id),
      )
      const pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
      if (
        pagamento &&
        desconto &&
        pagamento.estado === 'pendente' &&
        pagamento.valorCentavos === valorCentavos
      ) {
        await permanencia.ligarCobranca(desconto.id, pagamento.id, fato.agora)
      }
      return pagamento ? { pagamento, valorCentavos: pagamento.valorCentavos } : null
    },

    /**
     * Desfaz uma cobrança gravada por `registrarCobrancaCriada` que nunca chegou ao provedor (a
     * etapa antes da cobrança falhou). Só apaga se ela continua pendente: sem isto, a tentativa
     * ficava presa como "em processamento" até a conciliação. Não mexe na assinatura.
     */
    async desfazerCobrancaNaoEnviada(fato: Omit<FatoDoProvedor, 'agora'>): Promise<void> {
      await escopo.apagar(
        pagamentos,
        and(
          eq(pagamentos.provedor, fato.provedor),
          eq(pagamentos.idNoProvedor, fato.idNoProvedor),
          eq(pagamentos.estado, 'pendente'),
        ),
      )
    },

    /**
     * Desfaz a cobrança que a própria pessoa abriu em nova tentativa e que nunca chegou ao
     * provedor, e devolve a assinatura à lista de cobranças devidas na data já marcada.
     */
    async desfazerCobrancaDaPessoa(fato: FatoDoProvedor): Promise<void> {
      await repositorio.desfazerCobrancaNaoEnviada(fato)
      await transicionar(fato.agora, (dados) => retomarTentativaAutomatica(dados, fato.agora))
    },

    /**
     * Quanto a renovação cobra agora no cartão: o preço gravado, com o desconto da oferta de
     * permanência quando ele vale para a próxima mensalidade. É a mesma conta de
     * `registrarCobrancaCriada`; serve para a tela mostrar o valor antes de cobrar.
     */
    async valorDaRenovacao(a: Assinatura, agora: Instante): Promise<number> {
      // Com a descida do Completo já valendo, o preço de depois de descer (seção 20).
      const preco = precoNaData(a, agora)
      if (a.ciclo === 'anual') return preco
      const desconto =
        a.meio === 'cartao' && a.canceladaEm === null
          ? await permanencia.proximaPrevista(a.id, agora)
          : null
      return valorDaRenovacaoComDesconto(preco, desconto?.valorCentavos ?? 0)
    },

    /**
     * Pagamento confirmado pelo provedor (aviso já conferido no servidor). Ativa ou renova a
     * assinatura pelo período do pagamento. Repetir o mesmo aviso não muda nada.
     *
     * `recorrencia`: a parcela é desta recorrência do Pix Automático (conferida na Woovi). Se ela é
     * a vinculada à assinatura, vale o valor da própria recorrência, combinado quando ela foi criada
     * (o que a Woovi informa; sem ele, o último valor pago): um preço recalculado depois (oferta
     * vencida, reserva refeita) não deixa a parcela em `valor_divergente` nem
     * grava um preço maior por cima do que a recorrência cobra. A reserva que venceu antes do
     * pagamento (24 h) é refeita mantendo a recorrência, esse preço e a marca de fundador dela.
     */
    async registrarPagamentoConfirmado(
      fato: FatoDoProvedor & {
        valorCentavos: number
        pagoEm: Instante
        recorrencia?: { id: string; valorCentavos: number | null }
        /**
         * Só grava se o período pago começar aqui (migração da faixa, seção 21: a renovação pelo
         * Pix novo ou pela recorrência antiga nunca estende o período que a outra já renovou).
         * Diferente: `periodo_mudou`, sem gravar nada.
         */
        periodoEsperadoDe?: Instante
        /**
         * Parcelas no cartão (anual). Sem informar, ficam as da cobrança gravada (ou 1). No anual,
         * `valorCentavos` é o total das parcelas.
         */
        parcelas?: ParcelasDoAnual
      },
    ): Promise<ResultadoDoFato> {
      const { agora } = fato
      // A renovação do Completo voltou a valer depois de uma descida do mesmo período (abaixo): a
      // descida é marcada de novo para o fim do período pago.
      let descerDepoisDaConfirmacao = false
      // A diferença da subida ao Completo tem regra própria (`confirmarSubidaPaga`): não cobre
      // período nem ativa a assinatura.
      if (
        (await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor))?.tipo === 'subida_de_plano'
      ) {
        const r = await repositorio.confirmarSubidaPaga(fato)
        const a = await obter()
        if (!a) return { resultado: 'sem_assinatura' }
        if (r.resultado === 'subiu') return { resultado: 'aplicado', assinatura: a, avisos: [] }
        if (r.resultado === 'repetido') return { resultado: 'repetido', assinatura: a, avisos: [] }
        return { resultado: 'valor_divergente', assinatura: a }
      }
      for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
        const a = await obter()
        if (!a) return { resultado: 'sem_assinatura' }
        // A parcela é da recorrência vinculada a esta assinatura, que ainda não caducou: reserva
        // (no prazo ou vencida antes do pagamento), em dia ou em nova tentativa. Depois de vencer,
        // valem as regras de sempre (quem volta paga o último valor que pagou, `precoDeQuemVolta`).
        const situacaoAgora = situacaoDaAssinatura(
          avancarNoTempo(dadosDaAssinatura(a), agora).assinatura,
        )
        const daRecorrencia =
          fato.recorrencia !== undefined &&
          a.meio === 'pix_automatico' &&
          a.provedor === fato.provedor &&
          a.idNoProvedor === fato.recorrencia.id &&
          (a.iniciadaEm === null
            ? // Reserva: no prazo, ou vencida há pouco (o teto impede QR de oferta antiga).
              agora - (a.novaTentativaEm ?? a.encerradaEm ?? agora) <=
              JANELA_DA_RESERVA_PAGA_COM_ATRASO_MS
            : situacaoAgora === 'ativa' || situacaoAgora === 'em_tentativa')
        let pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
        if (pagamento?.estado === 'reembolsado') {
          return { resultado: 'repetido', assinatura: a, avisos: [] }
        }
        if (pagamento?.estado !== 'pago') {
          const atual = avancarNoTempo(dadosDaAssinatura(a), agora).assinatura
          const periodo =
            pagamento?.periodoDe != null && pagamento.periodoAte != null
              ? { periodoDe: pagamento.periodoDe, periodoAte: pagamento.periodoAte }
              : periodoDoPagamento(atual, fato.pagoEm)
          if (
            fato.periodoEsperadoDe !== undefined &&
            periodo.periodoDe !== fato.periodoEsperadoDe
          ) {
            return { resultado: 'periodo_mudou', assinatura: a }
          }
          await escopo
            .inserir(pagamentos, {
              id: crypto.randomUUID(),
              assinaturaId: a.id,
              provedor: fato.provedor,
              meio: a.meio,
              idNoProvedor: fato.idNoProvedor,
              valorCentavos: fato.valorCentavos,
              ciclo: a.ciclo,
              plano: a.plano,
              parcelas: fato.parcelas ?? 1,
              estado: 'pago',
              tentativa: 1,
              periodoDe: periodo.periodoDe,
              periodoAte: periodo.periodoAte,
              pagoEm: fato.pagoEm,
              criadoEm: agora,
              atualizadoEm: agora,
            })
            .onConflictDoUpdate({
              target: [pagamentos.provedor, pagamentos.idNoProvedor],
              set: {
                estado: 'pago',
                valorCentavos: fato.valorCentavos,
                // O ciclo fica o da cobrança gravada; as parcelas, só se o provedor informou.
                ...(fato.parcelas !== undefined ? { parcelas: fato.parcelas } : {}),
                periodoDe: periodo.periodoDe,
                periodoAte: periodo.periodoAte,
                pagoEm: fato.pagoEm,
                erro: null,
                atualizadoEm: agora,
              },
              // O pagamento de outra conta com o mesmo identificador nunca é tocado.
              setWhere: and(
                eq(pagamentos.contaId, contaId),
                inArray(pagamentos.estado, ['pendente', 'falhou']),
              ),
            })
          pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
          if (!pagamento) return { resultado: 'pagamento_desconhecido' }
        }
        if (pagamento.estado !== 'pago' || pagamento.periodoAte === null) {
          return { resultado: 'repetido', assinatura: a, avisos: [] }
        }
        // Cobrança aberta num ciclo e confirmada depois de a reserva trocar de ciclo (a cobrança
        // sem resposta passou da janela de 24 horas): o anual pago nunca vira um mês do mensal, nem
        // o contrário. Fica registrada, sem liberar nada; o fundador confere e devolve.
        if (pagamento.ciclo !== a.ciclo) {
          console.error('ALERTA pagamento de um ciclo numa assinatura de outro: conferir à mão', {
            contaId,
            pagamentoId: pagamento.id,
            cicloDoPagamento: pagamento.ciclo,
            cicloDaAssinatura: a.ciclo,
          })
          return { resultado: 'valor_divergente', assinatura: a }
        }
        // O mesmo para o plano (seção 20): a cobrança do Completo sem resposta, confirmada depois de
        // a pessoa reservar e pagar o Essencial, nunca vira um mês do Essencial em silêncio (nem o
        // contrário). Fica registrada; o fundador confere e devolve. Sem plano gravado (pagamento
        // de antes da seção 20), como antes.
        // Exceção segura: a renovação do Completo confirmada depois de a descida do MESMO período
        // ter sido aplicada (o período pago começa onde o Completo acabou). A pessoa pagou o Completo
        // por este período: ele vale como Completo pago, e a descida fica marcada para o fim dele.
        if (
          pagamento.plano === 'crescimento' &&
          a.plano === 'inicial' &&
          a.descidaDoPlanoEm !== null &&
          pagamento.periodoDe !== null &&
          pagamento.periodoDe === a.descidaDoPlanoEm
        ) {
          await alterarPlano(agora, (atual) =>
            atual.plano === 'inicial' && atual.descidaDoPlanoEm === pagamento!.periodoDe
              ? {
                  plano: 'crescimento',
                  descidaDoPlanoEm: null,
                  precoAntesDoCompletoCentavos: atual.precoCentavos,
                  precoCentavos: precoDepoisDeSubir(atual.ciclo),
                }
              : null,
          )
          descerDepoisDaConfirmacao = true
          continue
        }
        if (
          pagamento.plano != null &&
          pagamento.plano !== a.plano &&
          !cobrancaDoEssencialQueValeNaCortesia(pagamento, a)
        ) {
          console.error('ALERTA pagamento de um plano numa assinatura de outro: devolver à mão', {
            contaId,
            pagamentoId: pagamento.id,
            planoDoPagamento: pagamento.plano,
            planoDaAssinatura: a.plano,
          })
          return { resultado: 'valor_divergente', assinatura: a }
        }
        // A cobrança aberta com o desconto da oferta de permanência vale pelo preço com desconto.
        const desconto = await permanencia.descontoDoPagamento(pagamento.id)
        // O desconto de permanência, como na cobrança: sobre o preço vigente, nunca abaixo do mínimo
        // (`valorDaRenovacaoComDesconto`).
        const minimoPeloPreco = valorDaRenovacaoComDesconto(
          a.precoCentavos,
          desconto && desconto.estado !== 'cancelada' ? desconto.valorCentavos : 0,
        )
        // Parcela da recorrência vinculada: vale o valor combinado com ela, mesmo que o preço tenha
        // sido recalculado para cima depois.
        const valorDaRecorrencia = daRecorrencia
          ? (fato.recorrencia!.valorCentavos ?? (await ultimoValorPago(a.id, pagamento.id)))
          : null
        const minimo =
          valorDaRecorrencia === null
            ? minimoPeloPreco
            : Math.min(minimoPeloPreco, valorDaRecorrencia)
        if (pagamento.valorCentavos < minimo) {
          return { resultado: 'valor_divergente', assinatura: a }
        }
        // Completo mensal pago acima da tabela (seção 21: R$ 97 fixo para todos; só no Pix
        // Automático com a recorrência criada num valor maior): o período vale, e o fundador devolve
        // a diferença à mão. Repetir não avisa de novo (a chave é a parcela).
        if (
          (pagamento.plano ?? a.plano) === 'crescimento' &&
          pagamento.ciclo === 'mensal' &&
          pagamento.tipo === 'mensalidade' &&
          pagamento.valorCentavos > PRECO_DO_COMPLETO_MENSAL_CENTAVOS
        ) {
          await avisarCompletoPagoAcimaDaTabela(
            d1,
            contaId,
            {
              pagamentoId: pagamento.id,
              pagoCentavos: pagamento.valorCentavos,
              tabelaCentavos: PRECO_DO_COMPLETO_MENSAL_CENTAVOS,
            },
            agora,
          )
        }
        // Cartão: a parcela com desconto fica `aplicada`; Pix: a parcela paga vira pendência de
        // devolução do fundador. Repetir não muda nada.
        await permanencia.aoConfirmarPagamento(pagamento, agora)

        const decisao = confirmarPagamento(dadosDaAssinatura(a), {
          pagoEm: pagamento.pagoEm ?? fato.pagoEm,
          periodoAte: pagamento.periodoAte,
          agora,
        })
        if (decisao.resultado === 'sem_vaga') {
          // A reserva expirou e a vaga foi liberada. Se ainda houver vaga, reserva de novo e aplica.
          if (a.meio === 'isenta') return { resultado: 'sem_vaga', assinatura: a }
          const reserva = await repositorio.reservarVaga({
            meio: a.meio,
            agora,
            ciclo: a.ciclo,
            // O plano da reserva que foi paga (seção 20): o Completo pago não vira Essencial.
            plano: a.plano,
            excetoPagamento: pagamento.id,
          })
          if (reserva.resultado !== 'reservada') return { resultado: 'sem_vaga', assinatura: a }
          if (daRecorrencia && valorDaRecorrencia !== null) {
            // A parcela é da recorrência que esta reserva criou: a reserva refeita (que recalcula o
            // preço e apaga o vínculo) mantém o vínculo, o preço que a recorrência cobra e a marca
            // de fundador daquela reserva.
            const refeita = reserva.assinatura
            await escopo.atualizar(
              assinaturas,
              {
                provedor: a.provedor,
                idNoProvedor: a.idNoProvedor,
                precoCentavos: valorDaRecorrencia,
                fundador: a.fundador,
                atualizadoEm: carimbo(refeita, agora),
              },
              eq(assinaturas.id, refeita.id),
            )
          }
          continue
        }
        if (!decisao.mudou) {
          // Aviso repetido: confere as marcas de novo, caso a escrita anterior tenha parado no meio.
          if (a.canceladaEm === null && a.estado === 'ativa') {
            await acertarMarcaDeCancelamento(a, agora)
          }
          return { resultado: 'repetido', assinatura: a, avisos: [] }
        }
        // A recorrência continua cobrando o valor dela: o preço gravado não fica acima disso.
        const nova =
          valorDaRecorrencia !== null &&
          decisao.assinatura.canceladaEm === null &&
          decisao.assinatura.precoCentavos > valorDaRecorrencia
            ? { ...decisao.assinatura, precoCentavos: valorDaRecorrencia }
            : decisao.assinatura
        if (await gravar(a, nova, agora)) {
          if (descerDepoisDaConfirmacao) await marcarDescidaPeloEstorno(agora)
          const gravada = (await obter())!
          await acertarMarcaDeCancelamento(gravada, agora)
          await enfileirarAvisosDaAssinatura(d1, contaId, gravada, decisao.avisos, agora)
          await registrarVenda(a, gravada, pagamento, agora)
          return { resultado: 'aplicado', assinatura: gravada, avisos: decisao.avisos }
        }
      }
      throw new Error('A assinatura mudou várias vezes seguidas; tente de novo.')
    },

    /**
     * Cobrança recusada pelo provedor. Enquanto houver nova tentativa a fazer no período (três no
     * cartão, uma nos outros meios; `falharCobranca`), abre a próxima, com aviso; a recusa da
     * última vence a assinatura. Cada cobrança conta uma vez.
     */
    async registrarFalhaDeCobranca(
      fato: FatoDoProvedor & {
        valorCentavos?: number
        erro?: string | null
        /** O provedor já tentou de novo e desistiu (recusa do Pix Automático): vence na hora. */
        definitiva?: boolean
      },
    ): Promise<ResultadoDoFato> {
      const a = await obter()
      if (!a) return { resultado: 'sem_assinatura' }
      const erro = fato.erro?.slice(0, 500) ?? null
      // Subida ao Completo recusada (ou sem resposta): só a linha dela muda. A assinatura segue
      // como estava; não conta como nova tentativa nem mexe na renovação (seção 20).
      if (
        (await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor))?.tipo === 'subida_de_plano'
      ) {
        await escopo.atualizar(
          pagamentos,
          { estado: 'falhou', falhouEm: fato.agora, erro, atualizadoEm: fato.agora },
          and(
            eq(pagamentos.provedor, fato.provedor),
            eq(pagamentos.idNoProvedor, fato.idNoProvedor),
            eq(pagamentos.estado, 'pendente'),
          ),
        )
        return { resultado: 'repetido', assinatura: a, avisos: [] }
      }
      // Falha sem cobrança aberta antes (Pix): o período é o que estava sendo cobrado.
      const atual = avancarNoTempo(dadosDaAssinatura(a), fato.agora).assinatura
      const periodo = atual.iniciadaEm !== null ? periodoDoPagamento(atual, fato.agora) : null
      const [marcada] = await escopo
        .inserir(pagamentos, {
          id: crypto.randomUUID(),
          assinaturaId: a.id,
          provedor: fato.provedor,
          meio: a.meio,
          idNoProvedor: fato.idNoProvedor,
          valorCentavos: fato.valorCentavos ?? a.precoCentavos,
          ciclo: a.ciclo,
          plano: a.plano,
          estado: 'falhou',
          periodoDe: periodo?.periodoDe ?? null,
          periodoAte: periodo?.periodoAte ?? null,
          falhouEm: fato.agora,
          erro,
          criadoEm: fato.agora,
          atualizadoEm: fato.agora,
        })
        .onConflictDoUpdate({
          target: [pagamentos.provedor, pagamentos.idNoProvedor],
          set: { estado: 'falhou', falhouEm: fato.agora, erro, atualizadoEm: fato.agora },
          setWhere: and(eq(pagamentos.contaId, contaId), eq(pagamentos.estado, 'pendente')),
        })
        .returning()
      if (!marcada) return { resultado: 'repetido', assinatura: a, avisos: [] }
      // Pagamento que a própria pessoa tentou em nova tentativa: não gasta as tentativas
      // automáticas. A assinatura só volta a ficar devida na data que já estava marcada.
      if (marcada.tentativa === TENTATIVA_DA_PESSOA) {
        return transicionar(fato.agora, (dados) => retomarTentativaAutomatica(dados, fato.agora))
      }
      // Quantas cobranças deste mesmo período já falharam (contando esta).
      const falhasNoPeriodo =
        marcada.periodoDe === null
          ? 1
          : await escopo.contar(
              pagamentos,
              and(
                eq(pagamentos.assinaturaId, a.id),
                eq(pagamentos.estado, 'falhou'),
                eq(pagamentos.periodoDe, marcada.periodoDe),
                ne(pagamentos.tentativa, TENTATIVA_DA_PESSOA),
              ),
            )
      return transicionar(fato.agora, (dados) =>
        falharCobranca(dados, { agora: fato.agora, falhasNoPeriodo, definitiva: fato.definitiva }),
      )
    },

    /**
     * Cancelamento pelo usuário (tela) ou pelo provedor (autorização do Pix revogada). Não há mais
     * cobrança, o preço gravado se perde e o acesso segue até o fim do período pago.
     *
     * `pedidoPeloUsuario`: `true` só quando o próprio usuário pediu o cancelamento (tela Conta,
     * cancelar o Pix pela tela). Só nesse caso a conta ganha a marca de cancelamento
     * (`contas.cancelada_em`) e a data de apagamento dos dados (`contas.apagar_em` = fim do período
     * pago + 30 dias), que a rotina de expurgo lê. Cancelamento vindo do provedor (`false`) não
     * grava a marca: os dados ficam guardados. Voltar a assinar (pagamento confirmado) desfaz as
     * duas marcas. Repetir o pedido não empurra a data.
     */
    async registrarCancelamento(dados: {
      agora: Instante
      pedidoPeloUsuario: boolean
    }): Promise<ResultadoDoFato> {
      const fato = await transicionar(dados.agora, (a) => cancelar(a, { agora: dados.agora }))
      // As mensalidades com desconto que ainda não foram cobradas não valem mais.
      if (fato.resultado === 'aplicado' || fato.resultado === 'repetido') {
        await permanencia.encerrarPrevistas(dados.agora)
      }
      if (
        dados.pedidoPeloUsuario &&
        (fato.resultado === 'aplicado' || fato.resultado === 'repetido')
      ) {
        await marcarCancelamentoPedido(fato.assinatura, dados.agora)
      }
      return fato
    },

    /**
     * Troca o meio de pagamento da assinatura (ao reativar por outro meio, por exemplo do cartão
     * para o Pix). Limpa o vínculo com o provedor antigo (`provedor`, `idNoProvedor` e
     * `idDoClienteNoProvedor`): os avisos dele deixam de achar esta conta, e o provedor novo é
     * vinculado depois com `vincularProvedor`. Quem chama encerra antes a recorrência no provedor
     * antigo. Com o mesmo meio, não muda nada. `null` sem assinatura ou em conta isenta.
     */
    async trocarMeio(dados: {
      meio: MeioDoAssinante
      agora: Instante
    }): Promise<Assinatura | null> {
      for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
        const a = await obter()
        if (!a || a.meio === 'isenta') return null
        if (a.meio === dados.meio) return a
        // Os prazos vencidos sob o meio antigo ficam gravados (`prazosEmDia`).
        const prazos = prazosEmDia(a, dados.agora)
        const gravadas = await escopo
          .atualizar(
            assinaturas,
            {
              ...prazos.campos,
              meio: dados.meio,
              provedor: null,
              idNoProvedor: null,
              idDoClienteNoProvedor: null,
              atualizadoEm: carimbo(a, dados.agora),
            },
            and(eq(assinaturas.id, a.id), eq(assinaturas.atualizadoEm, a.atualizadoEm)),
          )
          .returning({ id: assinaturas.id })
        if (gravadas.length > 0) {
          await avisarPrazos(prazos.avisos, dados.agora)
          return obter()
        }
      }
      throw new Error('A assinatura mudou várias vezes seguidas; tente de novo.')
    },

    // -------------------------------------------------------------------------------------------
    // Planos Essencial e Completo (seção 20). A chave `configuracoes.planos` controla só a venda:
    // abrir a cobrança da subida (`registrarCobrancaDaSubida`) confere a chave; gravar a subida já
    // paga, descer e desfazer a descida não dependem dela. A cobrança no provedor fica com quem chama.
    // -------------------------------------------------------------------------------------------

    /**
     * Grava a subida para o Completo depois de a diferença de agora (`valorDaSubidaAgora`) passar:
     * plano `completo`, sem descida marcada, o preço travado de antes guardado
     * (`precoAntesDoCompletoCentavos`) e o recorrente = tabela do Completo (`precoDepoisDeSubir`,
     * seção 21).
     * Recusa pelas regras de `podeSubirParaOCompleto` (ativa e paga, em dia, sem cancelamento, fora
     * do Pix Automático); não olha a chave `planos` (a venda já foi conferida na entrada). Repetir
     * não soma de novo (`ja_completo`).
     *
     * `confirmacao`: a diferença paga cobre o período que termina em `periodoAte`; só sobe dentro
     * dele e sem renovação (mensalidade) aberta (`podeSubirParaOCompleto`, `periodo_mudou`).
     */
    async subirParaOCompleto(
      agora: Instante,
      confirmacao?: { periodoAte: Instante | null },
    ): Promise<ResultadoDaSubida> {
      const lida = confirmacao ? await obter() : null
      const renovacaoAberta = lida ? await temCobrancaPendente(lida.id, agora, true) : false
      const saida: { recusa?: MotivoParaNaoSubir; jaCompleto?: boolean } = {}
      const a = await alterarPlano(agora, (atual) => {
        saida.recusa = undefined
        saida.jaCompleto = planoEm(atual, agora) === 'crescimento'
        if (saida.jaCompleto) return null
        const decisao = podeSubirParaOCompleto(
          dadosDoPlano(atual),
          agora,
          renovacaoAberta,
          confirmacao,
        )
        if (!decisao.pode) {
          saida.recusa = decisao.motivo
          return null
        }
        // Descida vencida e ainda não aplicada: o preço de partida é o de depois de descer.
        const travado =
          atual.plano === 'crescimento'
            ? precoDepoisDeDescer(atual.ciclo, atual.precoAntesDoCompletoCentavos)
            : atual.precoCentavos
        // Seção 21: o recorrente passa à tabela do Completo; o travado fica para a descida.
        return {
          plano: 'crescimento',
          descidaDoPlanoEm: null,
          precoAntesDoCompletoCentavos: travado,
          precoCentavos: precoDepoisDeSubir(atual.ciclo),
        }
      })
      if (!a) return { resultado: 'recusada', motivo: 'sem_assinatura_em_dia' }
      if (saida.recusa) return { resultado: 'recusada', motivo: saida.recusa }
      if (saida.jaCompleto) return { resultado: 'ja_completo', assinatura: a }
      return { resultado: 'subiu', assinatura: a }
    },

    /**
     * A conta pode subir para o Completo agora (`podeSubirParaOCompleto`, com a cobrança pendente
     * conferida)? Para a tela; não confere a chave (quem chama confere antes). Aplica antes a
     * descida já vencida (`aplicarDescidaDoPlano`, idempotente), para responder o estado real.
     */
    async decisaoDaSubida(agora: Instante): Promise<DecisaoDaSubida> {
      const a = await repositorio.aplicarDescidaDoPlano(agora)
      if (!a) return { pode: false, motivo: 'sem_assinatura_em_dia' }
      return podeSubirParaOCompleto(dadosDoPlano(a), agora, await temCobrancaPendente(a.id, agora))
    },

    /**
     * Abre a cobrança da diferença da subida ao Completo (seção 20): uma linha em `pagamentos` com
     * `tipo = 'subida_de_plano'`, o valor de `valorDaSubidaAgora` e, em `periodoAte`, o fim do
     * período que a diferença cobre (sem `periodoDe`: não é mensalidade). Não mexe na assinatura
     * (nem na próxima cobrança). Grava pelo mesmo lote atômico da adesão (`inserirDentroDoLimite`):
     * duas abas nunca abrem duas cobranças, e a renovação não sai enquanto esta espera resposta.
     */
    async registrarCobrancaDaSubida(
      fato: FatoDoProvedor,
      limite: LimiteDeTentativas,
    ): Promise<CobrancaDaSubida> {
      // A entrada da venda: só aqui (e na tela) a chave conta.
      if (!(await planosLigados(d1))) return { resultado: 'recusada', motivo: 'planos_desligados' }
      const a = await repositorio.aplicarDescidaDoPlano(fato.agora)
      if (!a) return { resultado: 'recusada', motivo: 'sem_assinatura_em_dia' }
      const decisao = podeSubirParaOCompleto(
        dadosDoPlano(a),
        fato.agora,
        await temCobrancaPendente(a.id, fato.agora),
      )
      if (!decisao.pode) return { resultado: 'recusada', motivo: decisao.motivo }
      const valorCentavos = valorDaSubidaAgora(a, fato.agora)
      if (valorCentavos < VALOR_MINIMO_DA_SUBIDA_CENTAVOS) {
        return { resultado: 'recusada', motivo: 'abaixo_do_minimo' }
      }
      const nova = {
        id: crypto.randomUUID(),
        assinaturaId: a.id,
        provedor: fato.provedor,
        meio: a.meio,
        idNoProvedor: fato.idNoProvedor,
        valorCentavos,
        ciclo: a.ciclo,
        plano: 'crescimento' as const,
        parcelas: 1,
        estado: 'pendente' as const,
        tipo: 'subida_de_plano' as const,
        tentativa: 1,
        periodoDe: null,
        periodoAte: a.periodoAte,
        criadoEm: fato.agora,
        atualizadoEm: fato.agora,
      }
      if (!(await inserirDentroDoLimite(nova, limite))) return { resultado: 'negada' }
      const pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
      return pagamento
        ? { resultado: 'aberta', pagamento, valorCentavos: pagamento.valorCentavos }
        : { resultado: 'negada' }
    },

    /**
     * A cobrança da subida foi paga (resposta da criação, aviso ou conciliação). Idempotente: só
     * quem tira a linha de pendente (ou falhou) aplica a subida (`subirParaOCompleto`); aviso
     * repetido, ou o mesmo pagamento depois de uma descida, não sobe de novo sem cobrar. A subida é
     * gravada antes da linha virar paga: se a escrita parar no meio, o próximo aviso acha a linha
     * ainda pendente e a subida já feita (`ja_completo`), e só marca o pagamento.
     */
    async confirmarSubidaPaga(
      fato: FatoDoProvedor & { valorCentavos: number; pagoEm: Instante },
    ): Promise<ConfirmacaoDaSubida> {
      const pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
      if (!pagamento || pagamento.tipo !== 'subida_de_plano') return { resultado: 'desconhecido' }
      if (pagamento.estado === 'pago' || pagamento.estado === 'reembolsado') {
        return { resultado: 'repetido' }
      }
      // `erro` marca a diferença paga que não valeu (`PREFIXO_DA_SUBIDA_NAO_APLICADA`).
      const marcarPago = (erro: string | null = null) =>
        escopo
          .atualizar(
            pagamentos,
            {
              estado: 'pago',
              valorCentavos: fato.valorCentavos,
              pagoEm: fato.pagoEm,
              erro,
              atualizadoEm: fato.agora,
            },
            and(
              eq(pagamentos.id, pagamento.id),
              inArray(pagamentos.estado, ['pendente', 'falhou']),
            ),
          )
          .returning({ id: pagamentos.id })
      const real = (centavos: number) => `R$ ${(centavos / 100).toFixed(2).replace('.', ',')}`
      if (fato.valorCentavos < pagamento.valorCentavos) {
        if ((await marcarPago(`${PREFIXO_DA_SUBIDA_NAO_APLICADA}valor_divergente`)).length > 0) {
          console.error('ALERTA subida ao Completo paga abaixo do valor: conferir à mão', {
            contaId,
            pagamentoId: pagamento.id,
            cobrado: pagamento.valorCentavos,
            pago: fato.valorCentavos,
          })
          await avisarFundador(
            d1,
            {
              chave: `subida-abaixo-do-valor:${pagamento.id}`,
              texto: [
                '🚨 Subida ao Completo paga abaixo do valor',
                `Conta: ${contaId}`,
                `Cobrado: ${real(pagamento.valorCentavos)} · pago: ${real(fato.valorCentavos)}`,
                `Cobrança no provedor: ${pagamento.idNoProvedor ?? 'sem referência'}`,
                'O plano não mudou. Confira e devolva o valor pelo painel do provedor.',
              ].join('\n'),
            },
            fato.agora,
          )
        }
        return { resultado: 'valor_divergente' }
      }
      const recusar = async (motivo: MotivoParaNaoSubir | 'subida_duplicada') => {
        // O aviso ao fundador para devolver sai de quem chama (`aplicarCobrancaDaSubida`).
        if ((await marcarPago(`${PREFIXO_DA_SUBIDA_NAO_APLICADA}${motivo}`)).length === 0) {
          return { resultado: 'repetido' as const }
        }
        console.error('ALERTA subida ao Completo paga e não aplicada: devolver a diferença à mão', {
          contaId,
          pagamentoId: pagamento.id,
          valorCentavos: fato.valorCentavos,
          motivo,
        })
        return { resultado: 'recusada_depois_de_paga' as const, motivo }
      }
      // Outra diferença do mesmo período já valeu, ou esta tentativa foi dada como falha e a conta
      // já está no Completo (outra tentativa passou): esta não sobe de novo, é devolvida.
      const atual = await obter()
      if (
        (await outraSubidaQueValeu(pagamento.periodoAte, pagamento.id)) ||
        (pagamento.estado === 'falhou' &&
          atual !== null &&
          planoEm(atual, fato.agora) === 'crescimento')
      ) {
        return recusar('subida_duplicada')
      }
      // Independe da chave `planos` (a venda já foi conferida ao abrir a cobrança). Só dentro do
      // período que a diferença cobre e sem renovação aberta (`periodo_mudou`, `pagamento_pendente`).
      const subida = await repositorio.subirParaOCompleto(fato.agora, {
        periodoAte: pagamento.periodoAte,
      })
      if (subida.resultado === 'recusada') return recusar(subida.motivo)
      if ((await marcarPago()).length === 0) return { resultado: 'repetido' }
      if (subida.assinatura.periodoAte !== pagamento.periodoAte) {
        // Só no `ja_completo` de uma escrita que parou no meio com o período já trocado.
        console.error('ALERTA subida ao Completo paga depois da renovação: conferir a diferença', {
          contaId,
          pagamentoId: pagamento.id,
        })
        await avisarFundador(
          d1,
          {
            chave: `subida-depois-da-renovacao:${pagamento.id}`,
            texto: [
              '🚨 Subida ao Completo confirmada depois da renovação',
              `Conta: ${contaId}`,
              `Valor: ${real(fato.valorCentavos)}`,
              `Cobrança no provedor: ${pagamento.idNoProvedor ?? 'sem referência'}`,
              'A diferença cobria o período anterior. Confira o plano e o valor da renovação.',
            ].join('\n'),
          },
          fato.agora,
        )
      }
      return { resultado: 'subiu' }
    },

    /**
     * A diferença da subida foi estornada (contestação perdida ou devolução no provedor). A
     * assinatura não encerra: o Completo segue até o fim do período pago e a descida fica marcada
     * para ele (`descidaDoPlanoEm = periodoAte`, idempotente); o fundador é avisado (alerta). Só
     * marca a descida se esta diferença valeu (sem a marca de não aplicada) e nenhuma outra do mesmo
     * período valeu: o estorno de uma duplicada não tira o Completo que a outra pagou.
     */
    async registrarEstornoDaSubida(
      fato: FatoDoProvedor,
    ): Promise<'estornado' | 'repetido' | 'desconhecido'> {
      const marcarDescidaSeValia = async (linha: {
        id: string
        erro: string | null
        periodoAte: Instante | null
      }) => {
        if (linha.erro?.startsWith(PREFIXO_DA_SUBIDA_NAO_APLICADA)) return
        if (await outraSubidaQueValeu(linha.periodoAte, linha.id)) return
        await marcarDescidaPeloEstorno(fato.agora)
      }
      const marcados = await escopo
        .atualizar(
          pagamentos,
          { estado: 'reembolsado', reembolsadoEm: fato.agora, atualizadoEm: fato.agora },
          and(
            eq(pagamentos.provedor, fato.provedor),
            eq(pagamentos.idNoProvedor, fato.idNoProvedor),
            eq(pagamentos.tipo, 'subida_de_plano'),
            eq(pagamentos.estado, 'pago'),
          ),
        )
        .returning({ id: pagamentos.id, erro: pagamentos.erro, periodoAte: pagamentos.periodoAte })
      if (marcados.length > 0) {
        console.error('ALERTA diferença da subida ao Completo estornada: conferir o plano', {
          contaId,
          pagamentoId: marcados[0]!.id,
        })
        await marcarDescidaSeValia(marcados[0]!)
        return 'estornado'
      }
      const pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
      if (pagamento?.tipo !== 'subida_de_plano') return 'desconhecido'
      if (pagamento.estado === 'pendente' || pagamento.estado === 'falhou') {
        // Estornada antes de ser registrada como paga: para nós, a cobrança não entrou.
        await escopo.atualizar(
          pagamentos,
          { estado: 'falhou', falhouEm: fato.agora, atualizadoEm: fato.agora },
          and(eq(pagamentos.id, pagamento.id), eq(pagamentos.estado, 'pendente')),
        )
        // A subida pode ter sido gravada antes de a linha virar paga (`confirmarSubidaPaga`).
        await marcarDescidaSeValia(pagamento)
        return 'estornado'
      }
      // Repetido: confere a descida de novo, caso a escrita anterior tenha parado no meio.
      if (pagamento.estado === 'reembolsado') await marcarDescidaSeValia(pagamento)
      return 'repetido'
    },

    /**
     * Marca a descida do Completo para o Essencial no fim do período pago (`marcarDescida`). O
     * Completo segue valendo até lá (`planoEm`). Não depende da chave `planos`. Recusa sem a
     * assinatura ativa e em dia, ou com cancelamento pedido (`assinatura_nao_permite`), com o período
     * vencido ou cobrança pendente (`marcarDescida`). `null` sem assinatura.
     */
    async pedirDescidaParaOEssencial(agora: Instante): Promise<DecisaoDaDescida | null> {
      const lida = await obter()
      if (!lida) return null
      const pendente = await temCobrancaPendente(lida.id, agora)
      const saida: { decisao?: DecisaoDaDescida } = {}
      const a = await alterarPlano(agora, (atual) => {
        const avancada = avancarNoTempo(dadosDaAssinatura(atual), agora).assinatura
        if (
          atual.meio === 'isenta' ||
          avancada.iniciadaEm === null ||
          avancada.canceladaEm !== null
        ) {
          saida.decisao = { pode: false, motivo: 'assinatura_nao_permite' }
          return null
        }
        // Renovação em curso (período vencido ou cobrança sem resposta): motivo próprio, antes da
        // situação, que já sai de "ativa" quando o período acaba.
        if (
          atual.plano === 'crescimento' &&
          atual.descidaDoPlanoEm === null &&
          ((atual.periodoAte !== null && atual.periodoAte <= agora) || pendente)
        ) {
          saida.decisao = marcarDescida(atual, agora, pendente)
          return null
        }
        if (situacaoDaAssinatura(avancada) !== 'ativa') {
          saida.decisao = { pode: false, motivo: 'assinatura_nao_permite' }
          return null
        }
        if (atual.meio === 'pix_automatico' && atual.plano === 'crescimento') {
          saida.decisao = { pode: false, motivo: 'pix_automatico' }
          return null
        }
        const decisao = marcarDescida(atual, agora, pendente)
        saida.decisao = decisao
        return decisao.pode ? { descidaDoPlanoEm: decisao.descidaEm } : null
      })
      return a ? (saida.decisao ?? null) : null
    },

    /**
     * Desfaz a descida marcada (a pessoa desistiu de descer), só antes da data dela e ainda no
     * Completo. Fora disso, nada muda.
     */
    async desfazerDescidaDoPlano(agora: Instante): Promise<Assinatura | null> {
      return alterarPlano(agora, (a) =>
        a.plano === 'crescimento' && a.descidaDoPlanoEm !== null && agora < a.descidaDoPlanoEm
          ? { descidaDoPlanoEm: null }
          : null,
      )
    },

    /**
     * Aplica a descida que já venceu (`planoEm` em `agora` diz Essencial): plano `essencial` e o
     * preço volta ao travado de antes da subida (`precoDepoisDeDescer`). `descidaDoPlanoEm` fica
     * como registro de quando o Completo acabou (início da saída dos sites). Idempotente: sem
     * descida vencida, nada muda. `registrarCobrancaCriada` chama antes de calcular o valor, então a
     * renovação já sai com o preço do Essencial.
     */
    async aplicarDescidaDoPlano(agora: Instante): Promise<Assinatura | null> {
      return alterarPlano(agora, (a) =>
        a.plano === 'crescimento' && planoEm(a, agora) === 'inicial'
          ? {
              plano: 'inicial',
              precoAntesDoCompletoCentavos: null,
              precoCentavos: precoDepoisDeDescer(a.ciclo, a.precoAntesDoCompletoCentavos),
            }
          : null,
      )
    },

    /**
     * Estorno de um pagamento (garantia, contestação ou devolução manual): encerra na hora. Só vale
     * para pagamento registrado como pago nesta conta; repetir não muda nada.
     */
    async registrarEstorno(fato: FatoDoProvedor): Promise<ResultadoDoFato> {
      // Estorno da diferença da subida: a assinatura não encerra (`registrarEstornoDaSubida`).
      if (
        (await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor))?.tipo === 'subida_de_plano'
      ) {
        await repositorio.registrarEstornoDaSubida(fato)
        const a = await obter()
        return a
          ? { resultado: 'repetido', assinatura: a, avisos: [] }
          : { resultado: 'sem_assinatura' }
      }
      const marcados = await escopo
        .atualizar(
          pagamentos,
          { estado: 'reembolsado', reembolsadoEm: fato.agora, atualizadoEm: fato.agora },
          and(
            eq(pagamentos.provedor, fato.provedor),
            eq(pagamentos.idNoProvedor, fato.idNoProvedor),
            eq(pagamentos.estado, 'pago'),
          ),
        )
        .returning({ id: pagamentos.id })
      if (marcados.length === 0) {
        const pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
        const a = await obter()
        if (pagamento?.estado === 'reembolsado' && a) {
          return { resultado: 'repetido', assinatura: a, avisos: [] }
        }
        return { resultado: 'pagamento_desconhecido' }
      }
      await permanencia.encerrarPrevistas(fato.agora)
      return transicionar(fato.agora, (a) => estornar(a, { agora: fato.agora }))
    },
  }
  return repositorio
}

// ---------------------------------------------------------------------------------------------
// Consultas da plataforma (atravessam contas)
// ---------------------------------------------------------------------------------------------

/**
 * Assinantes pagantes agora e quanto pagam por mês, somados (MRR). A assinatura cancelada que
 * ainda está no período pago não renova: fica fora dos pagantes e do MRR (entra no churn).
 */
export interface AssinantesPagantes {
  quantidade: number
  /**
   * Soma do preço mensal de cada assinatura pagante que vai renovar, em centavos: no mensal, o
   * preço gravado (com o teto do vigente); no anual, o preço gravado do ano dividido por 12.
   */
  mrrCentavos: number
  /** Dessas, quantas têm a marca do antigo preço de fundador (até 29/11/2026). */
  deFundador: number
}

/** As contas de teste ficam fora dos números do painel. */
function foraDeTesteSql(): SQL {
  return sql`not exists (select 1 from contas ct
    where ct.id = ${assinaturas.contaId} and ct.teste = 1)`
}

/**
 * Assinantes pagantes, para o painel administrativo. Só conta; não lê dado de nenhuma conta. As
 * contas marcadas como teste ficam de fora.
 */
export async function assinantesPagantes(d1: D1Database): Promise<AssinantesPagantes> {
  const descendo = sql`(${assinaturas.plano} in ('crescimento', 'completo')
    and ${assinaturas.descidaDoPlanoEm} is not null)`
  const [linha] = await entreContas(
    d1,
    'painel: contagem agregada dos assinantes pagantes, sem dado de conta',
  ).selecionarCampos(
    {
      quantidade: sql<number>`count(*)`,
      // O que vai renovar (`precoNaData` na próxima cobrança): no Completo com descida marcada, o
      // preço de depois de descer (`precoDepoisDeDescer`: o travado de antes com o teto do
      // Essencial de tabela, ou a tabela). Mensal: com o teto do plano, como na cobrança
      // (`comTetoDoPrecoDoPlano`). Anual: o preço do ano dividido por 12 (seção 17).
      mrrCentavos: sql<number>`coalesce(sum(case
        when ${descendo} and ${assinaturas.ciclo} = 'anual'
        then cast(round(min(coalesce(${assinaturas.precoAntesDoCompletoCentavos},
          ${PRECO_DO_ESSENCIAL_ANUAL_CENTAVOS}), ${PRECO_DO_ESSENCIAL_ANUAL_CENTAVOS}) / 12.0) as integer)
        when ${assinaturas.ciclo} = 'anual'
        then cast(round(${assinaturas.precoCentavos} / 12.0) as integer)
        when ${descendo}
        then min(coalesce(${assinaturas.precoAntesDoCompletoCentavos},
          ${PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS}), ${PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS})
        when ${assinaturas.plano} = 'escala'
        then ${assinaturas.precoCentavos}
        when ${assinaturas.plano} in ('crescimento', 'completo')
        then min(${assinaturas.precoCentavos}, ${PRECO_DO_COMPLETO_MENSAL_CENTAVOS})
        else min(${assinaturas.precoCentavos}, ${PRECO_CENTAVOS}) end), 0)`,
      deFundador: sql<number>`coalesce(sum(case when ${assinaturas.fundador} = 1 then 1 else 0 end), 0)`,
    },
    assinaturas,
    sql`(${paganteSql('assinaturas')} and ${assinaturas.canceladaEm} is null
      and ${foraDeTesteSql()})`,
  )
  return {
    quantidade: Number(linha?.quantidade ?? 0),
    mrrCentavos: Number(linha?.mrrCentavos ?? 0),
    deFundador: Number(linha?.deFundador ?? 0),
  }
}

/** Quem cancelou num período e quanto pagava por mês. */
export interface SaidasDoPeriodo {
  /**
   * Assinaturas já pagas que cancelaram no período, por qualquer caminho: a tela Conta, o reembolso
   * pelo painel (o estorno grava `cancelada_em`) ou o Pix Automático cancelado no banco. Quem
   * voltou a assinar perde a marca e não conta.
   */
  quantidade: number
  /**
   * Soma do valor mensal que essas contas pagavam: o último pagamento, mesmo reembolsado (o
   * cancelamento grava o preço cheio por cima do preço antigo, então o preço gravado não serve).
   * Pagamento do anual entra pelo preço do ano dividido por 12.
   */
  valorCentavos: number
}

/** Saídas (churn) desde `desde`, para o painel administrativo. Só conta. */
export async function saidasDoPeriodo(d1: D1Database, desde: Instante): Promise<SaidasDoPeriodo> {
  // No anual, o valor por mês é o preço do ano dividido por 12 (sem o acréscimo do parcelado).
  const ultimoValor = sql`coalesce((select case when p.ciclo = 'anual'
      then cast(round((case when ${assinaturas.ciclo} = 'anual' then ${assinaturas.precoCentavos}
        else ${PRECO_ANUAL_CENTAVOS} end) / 12.0) as integer)
      else p.valor_centavos end from pagamentos p
    where p.assinatura_id = ${assinaturas.id} and p.estado in ('pago', 'reembolsado')
      and p.tipo = 'mensalidade'
    order by coalesce(p.pago_em, p.criado_em) desc limit 1), 0)`
  const [linha] = await entreContas(
    d1,
    'painel: contagem agregada das saídas do mês, sem dado de conta',
  ).selecionarCampos(
    {
      quantidade: sql<number>`count(*)`,
      valorCentavos: sql<number>`coalesce(sum(${ultimoValor}), 0)`,
    },
    assinaturas,
    sql`(${assinaturas.meio} <> 'isenta' and ${assinaturas.canceladaEm} >= ${desde}
      and (${assinaturas.iniciadaEm} is not null or exists (select 1 from pagamentos pp
        where pp.assinatura_id = ${assinaturas.id} and pp.estado in ('pago', 'reembolsado')))
      and ${foraDeTesteSql()})`,
  )
  return {
    quantidade: Number(linha?.quantidade ?? 0),
    valorCentavos: Number(linha?.valorCentavos ?? 0),
  }
}

/** Conta dona de uma assinatura no provedor (aviso do provedor chega sem conta). */
export async function contaDaAssinaturaNoProvedor(
  d1: D1Database,
  provedor: ProvedorDePagamento,
  ids: { idNoProvedor?: string; idDoClienteNoProvedor?: string },
): Promise<IdConta | null> {
  const filtros: SQL[] = []
  if (ids.idNoProvedor) filtros.push(eq(assinaturas.idNoProvedor, ids.idNoProvedor))
  if (ids.idDoClienteNoProvedor) {
    filtros.push(eq(assinaturas.idDoClienteNoProvedor, ids.idDoClienteNoProvedor))
  }
  if (filtros.length === 0) return null
  const [linha] = await entreContas(d1, 'aviso de pagamento: achar a conta pela assinatura')
    .selecionarCampos(
      { contaId: assinaturas.contaId },
      assinaturas,
      and(eq(assinaturas.provedor, provedor), or(...filtros)),
    )
    .limit(1)
  return linha?.contaId ?? null
}

/** Conta dona de uma cobrança no provedor. */
export async function contaDoPagamentoNoProvedor(
  d1: D1Database,
  provedor: ProvedorDePagamento,
  idNoProvedor: string,
): Promise<IdConta | null> {
  const [linha] = await entreContas(d1, 'aviso de pagamento: achar a conta pela cobrança')
    .selecionarCampos(
      { contaId: pagamentos.contaId },
      pagamentos,
      and(eq(pagamentos.provedor, provedor), eq(pagamentos.idNoProvedor, idNoProvedor)),
    )
    .limit(1)
  return linha?.contaId ?? null
}

/**
 * Rotina de prazos: grava as mudanças que o tempo causou (fim do período, fim da nova tentativa,
 * fim dos 3 dias de leitura, reserva expirada) e devolve o que mudou, com os avisos. A falha de
 * cobrança e o vencimento entram na fila de e-mail (T47).
 * As permissões já valem sem isto (são calculadas com o relógio); a rotina deixa o banco em dia
 * para as telas, os avisos e a capacidade.
 */
export async function aplicarPrazos(
  d1: D1Database,
  agora: Instante,
  limite = 200,
): Promise<MudancaPorPrazo[]> {
  const escopo = entreContas(d1, 'rotina de prazos da assinatura')
  const candidatas = await escopo
    .selecionar(
      assinaturas,
      and(
        ne(assinaturas.estado, 'encerrada'),
        ne(assinaturas.meio, 'isenta'),
        or(
          lte(assinaturas.periodoAte, agora),
          lte(assinaturas.novaTentativaEm, agora),
          lte(assinaturas.vencidaEm, agora),
        ),
      ),
    )
    .limit(limite)
  const mudancas: MudancaPorPrazo[] = []
  for (const a of candidatas) {
    const dados = dadosDaAssinatura(a)
    const decisao = avancarNoTempo(dados, agora)
    if (!decisao.mudou) continue
    const gravadas = await escopo
      .atualizar(
        assinaturas,
        { ...decisao.assinatura, atualizadoEm: carimbo(a, agora) },
        and(eq(assinaturas.id, a.id), eq(assinaturas.atualizadoEm, a.atualizadoEm)) as SQL,
      )
      .returning({ id: assinaturas.id })
    // Se outra escrita passou na frente, a próxima execução da rotina confere de novo.
    if (gravadas.length === 0) continue
    await enfileirarAvisosDaAssinatura(
      d1,
      a.contaId,
      { ...decisao.assinatura, id: a.id },
      decisao.avisos,
      agora,
    )
    mudancas.push({
      contaId: a.contaId,
      de: situacaoDaAssinatura(dados),
      para: situacaoDaAssinatura(decisao.assinatura),
      avisos: decisao.avisos,
    })
  }
  return mudancas
}

export interface CobrancaDevida {
  contaId: IdConta
  assinaturaId: string
  valorCentavos: number
  meio: MeioDoAssinante
  /** 1 = renovação; 2 = qualquer nova tentativa depois de falha (no cartão são até três). */
  tentativa: 1 | 2
}

/**
 * Assinaturas com cobrança vencida (renovação ou nova tentativa), para o cobrador do cartão. O
 * Pix Automático é cobrado pela própria Woovi e fica de fora por padrão. Depois de abrir a cobrança
 * no provedor, chame `registrarCobrancaCriada` (tira a assinatura desta lista).
 */
export async function cobrancasDevidas(
  d1: D1Database,
  agora: Instante,
  meio: MeioDoAssinante = 'cartao',
  limite = 100,
): Promise<CobrancaDevida[]> {
  const linhas = await entreContas(d1, 'cobrador: assinaturas com cobrança vencida')
    .selecionar(
      assinaturas,
      and(
        eq(assinaturas.meio, meio),
        inArray(assinaturas.estado, ['ativa', 'em_tentativa']),
        isNotNull(assinaturas.iniciadaEm),
        sql`${assinaturas.canceladaEm} is null`,
        lte(assinaturas.proximaCobrancaEm, agora),
      ),
    )
    .limit(limite)
  return linhas.map((a) => ({
    contaId: a.contaId,
    assinaturaId: a.id,
    // O plano que vale na data da cobrança: com a descida do Completo marcada até ela, o preço de
    // depois de descer (seção 20; `registrarCobrancaCriada` aplica a descida ao cobrar).
    valorCentavos: precoNaData(a, a.proximaCobrancaEm ?? agora),
    meio,
    tentativa: a.estado === 'em_tentativa' ? 2 : 1,
  }))
}

export interface RecorrenciaParaConferir {
  contaId: IdConta
  assinaturaId: string
  idRecorrencia: string
  /** `reserva`: a primeira parcela ainda não entrou; `renovacao`: a parcela do mês. */
  tipo: 'reserva' | 'renovacao'
  /** Quando a reserva foi aberta (fim da validade menos 24 h); `null` na renovação. */
  reservadaEm: Instante | null
}

/**
 * Recorrências do Pix Automático cuja parcela pode ter sido paga sem o aviso chegar, para a
 * conferência do motor consultar na Woovi:
 * - reserva aguardando o pagamento, ou vencida há até `janelaDaReservaVencidaMs` (a Woovi cobra
 *   mesmo depois da nossa validade de 24 h);
 * - assinatura em dia ou em nova tentativa, sem cancelamento, com o período terminando em até
 *   `antecedenciaMs` ou terminado há até `toleranciaMs` (a Woovi tenta por até 7 dias).
 */
export async function recorrenciasDoPixParaConferir(
  d1: D1Database,
  agora: Instante,
  prazos: { janelaDaReservaVencidaMs: number; antecedenciaMs: number; toleranciaMs: number },
  limite = 200,
): Promise<RecorrenciaParaConferir[]> {
  const base = and(
    eq(assinaturas.meio, 'pix_automatico'),
    eq(assinaturas.provedor, 'woovi'),
    isNotNull(assinaturas.idNoProvedor),
  )
  const banco = entreContas(d1, 'conferência das parcelas do Pix sem aviso')
  // Duas consultas, cada uma com o seu teto: as reservas vêm primeiro e da mais nova para a mais
  // antiga (é quem está esperando na tela), e nunca ficam atrás das renovações quando há muitas.
  const reservas = await banco
    .selecionar(
      assinaturas,
      and(
        base,
        isNull(assinaturas.iniciadaEm),
        or(
          and(
            inArray(assinaturas.estado, ['pendente', 'em_tentativa']),
            gt(assinaturas.novaTentativaEm, agora - prazos.janelaDaReservaVencidaMs),
          ),
          and(
            eq(assinaturas.estado, 'encerrada'),
            gt(assinaturas.encerradaEm, agora - prazos.janelaDaReservaVencidaMs),
          ),
        ),
      ),
    )
    .orderBy(desc(assinaturas.atualizadoEm))
    .limit(limite)
  // Renovações: primeiro as que venceram há mais tempo (as mais perto de perder a tolerância).
  const renovacoes = await banco
    .selecionar(
      assinaturas,
      and(
        base,
        isNotNull(assinaturas.iniciadaEm),
        inArray(assinaturas.estado, ['ativa', 'em_tentativa']),
        isNull(assinaturas.canceladaEm),
        lte(assinaturas.periodoAte, agora + prazos.antecedenciaMs),
        gt(assinaturas.periodoAte, agora - prazos.toleranciaMs),
      ),
    )
    .orderBy(assinaturas.periodoAte)
    .limit(limite)
  const linhas = [...reservas, ...renovacoes]
  return linhas.map((a) => ({
    contaId: a.contaId,
    assinaturaId: a.id,
    idRecorrencia: a.idNoProvedor!,
    tipo: a.iniciadaEm === null ? 'reserva' : 'renovacao',
    reservadaEm:
      a.iniciadaEm === null
        ? (a.novaTentativaEm ?? a.encerradaEm ?? agora) - VALIDADE_DA_RESERVA_MS
        : null,
  }))
}

/**
 * Contas encerradas por estorno (pagamento devolvido depois do vencimento gravado) que ainda têm
 * conexão viva. Não esperam os 7 dias de carência: o estorno não tem volta, e a instância no
 * WhatsMiau sai na hora. Entra aqui a remoção que falhou no reembolso pelo painel ou no aviso do
 * provedor, para a rotina tentar de novo. Quem remove confere a situação de novo (trial em vigor
 * mantém a conexão).
 */
export async function conexoesDeContasEstornadas(d1: D1Database, limite = 100): Promise<IdConta[]> {
  const linhas = await entreContas(d1, 'rotina de remoção de conexões de contas estornadas')
    .selecionarCampos(
      { contaId: assinaturas.contaId },
      assinaturas,
      and(
        eq(assinaturas.estado, 'encerrada'),
        ne(assinaturas.meio, 'isenta'),
        isNotNull(assinaturas.vencidaEm),
        sql`exists (select 1 from ${pagamentos} p where p.conta_id = ${assinaturas.contaId}
          and p.estado = 'reembolsado' and p.reembolsado_em >= ${assinaturas.vencidaEm})`,
        sql`exists (select 1 from ${conexoes} where ${conexoes.contaId} = ${assinaturas.contaId} and ${conexoes.removidaEm} is null)`,
      ),
    )
    .limit(limite)
  return linhas.map((linha) => linha.contaId)
}

/**
 * Contas cuja conexão do WhatsApp já deve ser removida (7 dias depois do vencimento). Só entram as
 * que ainda têm conexão viva (`removida_em is null`): depois de removida, a conta não volta à
 * lista. Quem remove chama o provedor de WhatsApp e marca a conexão como removida.
 */
export async function conexoesParaRemover(
  d1: D1Database,
  agora: Instante,
  limite = 100,
): Promise<IdConta[]> {
  const linhas = await entreContas(d1, 'rotina de remoção de conexões de assinatura vencida')
    .selecionarCampos(
      { contaId: assinaturas.contaId },
      assinaturas,
      and(
        inArray(assinaturas.estado, ['vencida_leitura', 'encerrada']),
        ne(assinaturas.meio, 'isenta'),
        lte(assinaturas.vencidaEm, agora - REMOCAO_DA_CONEXAO_MS),
        sql`exists (select 1 from ${conexoes} where ${conexoes.contaId} = ${assinaturas.contaId} and ${conexoes.removidaEm} is null)`,
      ),
    )
    .limit(limite)
  const conexaoViva = sql`exists (select 1 from ${conexoes} where ${conexoes.contaId} = ${contas.contaId} and ${conexoes.removidaEm} is null)`
  // Trial dado pelo fundador que acabou (sem carência), com conexão viva. Quem também tem assinatura
  // em dia passa por aqui, mas a rotina confere as permissões de novo (`manterConexao`) antes de
  // remover.
  const doTrial = await entreContas(d1, 'rotina de remoção de conexões de trial vencido')
    .selecionarCampos(
      { contaId: contas.contaId },
      contas,
      and(lte(contas.trialAte, agora), conexaoViva),
    )
    .limit(limite)
  // Conta de cliente sem assinatura nenhuma e sem trial em curso, com conexão viva: é a isenção
  // removida pelo painel (ela apaga a assinatura). Sem acesso, a instância não fica parada.
  const semAcesso = await entreContas(d1, 'rotina de remoção de conexões de contas sem acesso')
    .selecionarCampos(
      { contaId: contas.contaId },
      contas,
      and(
        ne(contas.papel, 'fundador'),
        or(isNull(contas.trialAte), lte(contas.trialAte, agora)),
        sql`not exists (select 1 from ${assinaturas} where ${assinaturas.contaId} = ${contas.contaId})`,
        conexaoViva,
      ),
    )
    .limit(limite)
  return [...new Set([...linhas, ...doTrial, ...semAcesso].map((linha) => linha.contaId))].slice(
    0,
    limite,
  )
}
