// Exclusão da conta pelo próprio usuário (tema 11 de `docs/prd.md`).
//
// Duas metades:
// - o pedido, da conta logada (`repositorioDeExclusao`, porta `daConta`): diz se a conta pode ser
//   excluída e o que falta, e grava a marca `contas.exclusao_pedida_em` com os envios pausados. A
//   marca é o que faz o expurgo (`motor/src/manutencao/expurgo.ts`) apagar a conta quando vence o
//   prazo para desistir (`PRAZO_PARA_DESISTIR_DA_EXCLUSAO_MS`); até lá, `manter` tira a marca;
// - o que fica depois do apagamento (porta `global`), usado pelo expurgo: os registros de cobrança
//   sem dono nem dado pessoal (5 anos), a marca contra novo teste grátis (hash do e-mail e do
//   WhatsApp, 12 meses), os bloqueios com a origem anulada, os avisos ao fundador da conta apagados
//   e a auditoria da exclusão sem dado pessoal.
//
// Pode excluir quem não tem assinatura em vigor com renovação, nem vendedor adicional em cobrança
// (item 2). Vale para conta sem assinatura, encerrada,
// reembolsada, vencida, em trial ou isenta. O fundador nunca é excluído por aqui.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, inArray, isNotNull, isNull, lte, ne, sql, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import {
  CONFIRMACAO_DA_EXCLUSAO,
  GUARDA_DOS_REGISTROS_DE_COBRANCA_MS,
  VALIDADE_DA_MARCA_DE_TESTE_GRATIS_MS,
  type TipoDaMarcaDeTesteGratis,
  type TipoDoRegistroDeCobranca,
} from '../../../contratos/exclusao'
import type { Instante } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import {
  acoesAdministrativas,
  avisosAoFundador,
  bloqueios,
  contas,
  estadosDeEnvioDosVendedores,
  marcasDeTesteGratis,
  pagamentos,
  pagamentosDeAdicionais,
  registrosDeCobranca,
  usuarios,
} from '../../esquema'

// ---------------------------------------------------------------------------------------------
// Pedido de exclusão (conta logada)
// ---------------------------------------------------------------------------------------------

/**
 * O que impede a exclusão agora, na ordem em que a tela mostra:
 * - `assinatura`: assinatura paga em vigor com renovação (ativa ou em nova tentativa, sem
 *   cancelamento). Cancelar antes, na Conta;
 * - `vendedor_adicional`: vendedor adicional pago em cobrança (ativo ou em nova tentativa, sem
 *   cancelamento). Remover antes, na página do vendedor.
 */
export const PENDENCIAS_DA_EXCLUSAO = ['assinatura', 'vendedor_adicional'] as const
export type PendenciaDaExclusao = (typeof PENDENCIAS_DA_EXCLUSAO)[number]

export interface SituacaoDaExclusao {
  /** `true`: o botão libera e o pedido é aceito. */
  podeExcluir: boolean
  /** A conta do fundador nunca é excluída por este caminho. */
  fundador: boolean
  /** O que falta resolver antes (vazio quando pode excluir ou já pediu). */
  pendencias: PendenciaDaExclusao[]
  /** Quando o pedido já foi feito (`null`: ainda não). Desfaz-se com `manter` até o prazo. */
  exclusaoPedidaEm: Instante | null
}

export type ResultadoDoPedidoDeExclusao =
  | {
      ok: true
      exclusaoPedidaEm: Instante
      /** O pedido já existia (repetição do clique ou de outra aba): nada mudou. */
      jaPedida: boolean
    }
  | { ok: false; motivo: 'confirmacao_invalida' | 'fundador' | 'conta_inexistente' }
  | { ok: false; motivo: 'pendencias'; pendencias: PendenciaDaExclusao[] }

/**
 * Assinatura paga com renovação: ativa ou em nova tentativa (já paga uma vez), sem cancelamento.
 * O Pix Automático ainda pendente (aberto e não autorizado) não trava o pedido: o expurgo encerra
 * a recorrência dele na Woovi antes de apagar a conta (`motor/src/manutencao/expurgo.ts`).
 */
function assinaturaComRenovacao(contaId: SQL): SQL {
  return sql`exists (select 1 from assinaturas a where a.conta_id = ${contaId}
    and a.meio <> 'isenta' and a.cancelada_em is null and a.iniciada_em is not null
    and a.estado in ('ativa', 'em_tentativa'))`
}

/** Vendedor adicional pago com cobrança que ainda vai sair (a vaga liberada não conta). */
function adicionalEmCobranca(contaId: SQL): SQL {
  return sql`exists (select 1 from adicionais ad where ad.conta_id = ${contaId}
    and ad.origem = 'paga' and ad.cancelado_em is null
    and ad.estado in ('ativo', 'em_tentativa'))`
}

const TRAVAS: Record<PendenciaDaExclusao, (contaId: SQL) => SQL> = {
  assinatura: assinaturaComRenovacao,
  vendedor_adicional: adicionalEmCobranca,
}

export function repositorioDeExclusao(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const idSql = sql`${contaId}`

  async function pendencias(): Promise<PendenciaDaExclusao[]> {
    const [linha] = await escopo.selecionarCampos(
      {
        assinatura: sql<number>`${TRAVAS.assinatura(idSql)}`,
        vendedor_adicional: sql<number>`${TRAVAS.vendedor_adicional(idSql)}`,
      },
      contas,
    )
    if (!linha) return []
    return PENDENCIAS_DA_EXCLUSAO.filter((p) => Number(linha[p]) === 1)
  }

  async function situacao(): Promise<SituacaoDaExclusao | null> {
    const conta = await escopo.primeiro(contas)
    if (!conta) return null
    const fundador = conta.papel === 'fundador'
    const exclusaoPedidaEm = conta.exclusaoPedidaEm ?? null
    const faltam = fundador || exclusaoPedidaEm !== null ? [] : await pendencias()
    return {
      podeExcluir: !fundador && exclusaoPedidaEm === null && faltam.length === 0,
      fundador,
      pendencias: faltam,
      exclusaoPedidaEm,
    }
  }

  return {
    /** O que a tela da Conta mostra antes do botão: se pode excluir e, se não, o que falta. */
    situacao,

    /**
     * Pede a exclusão. Confere a palavra de confirmação e, no mesmo comando que grava a marca, as
     * travas (assinatura com renovação, adicional ou complemento em cobrança) e o papel: um
     * pagamento que entrou entre a leitura da tela e o clique não passa. Os envios de todos os
     * vendedores ficam pausados (motivo `usuario`, por cima de qualquer outra pausa) no mesmo lote.
     * Repetir o pedido não muda nada (devolve `jaPedida`). Encerrar as sessões é de quem chama
     * (biblioteca de login).
     */
    async pedir(confirmacao: string, agora: Instante): Promise<ResultadoDoPedidoDeExclusao> {
      if (confirmacao.trim() !== CONFIRMACAO_DA_EXCLUSAO) {
        return { ok: false, motivo: 'confirmacao_invalida' }
      }
      const semTravas = and(
        ...PENDENCIAS_DA_EXCLUSAO.map((p) => sql`not ${TRAVAS[p](idSql)}`),
      ) as SQL
      const [marcadas] = await escopo.lote([
        escopo
          .atualizar(
            contas,
            { exclusaoPedidaEm: agora, atualizadoEm: agora },
            and(isNull(contas.exclusaoPedidaEm), ne(contas.papel, 'fundador'), semTravas) as SQL,
          )
          .returning({ id: contas.contaId }),
        // Só pausa se a marca existe (agora ou de um pedido anterior): o pedido recusado não
        // mexe nos envios.
        escopo.atualizar(
          estadosDeEnvioDosVendedores,
          { pausado: true, motivoDaPausa: 'usuario', pausadoEm: agora, atualizadoEm: agora },
          sql`exists (select 1 from contas c where c.id = ${contaId}
            and c.exclusao_pedida_em is not null and c.papel <> 'fundador')`,
        ),
      ])
      if ((marcadas as unknown[]).length > 0) {
        return { ok: true, exclusaoPedidaEm: agora, jaPedida: false }
      }
      const atual = await situacao()
      if (!atual) return { ok: false, motivo: 'conta_inexistente' }
      if (atual.fundador) return { ok: false, motivo: 'fundador' }
      if (atual.exclusaoPedidaEm !== null) {
        return { ok: true, exclusaoPedidaEm: atual.exclusaoPedidaEm, jaPedida: true }
      }
      return { ok: false, motivo: 'pendencias', pendencias: atual.pendencias }
    },

    /**
     * Desiste da exclusão dentro do prazo (`/entrar`, com o login de volta): tira a marca. Os
     * envios continuam pausados (o pedido pausou por cima de qualquer outra pausa, que não dá para
     * saber qual era): a pessoa retoma na tela do Número. Sem marca, não muda nada (`false`).
     */
    async manter(agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          contas,
          { exclusaoPedidaEm: null, atualizadoEm: agora },
          isNotNull(contas.exclusaoPedidaEm),
        )
        .returning({ id: contas.contaId })
      return linhas.length > 0
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Registros de cobrança (item 5)
// ---------------------------------------------------------------------------------------------

/** Linhas por `insert`: 11 campos por linha, abaixo dos 100 parâmetros do D1. */
const REGISTROS_POR_INSERCAO = 8

const ORIGENS_DOS_REGISTROS: readonly [
  TipoDoRegistroDeCobranca,
  typeof pagamentos | typeof pagamentosDeAdicionais,
][] = [
  ['assinatura', pagamentos],
  ['adicional', pagamentosDeAdicionais],
]

/**
 * Copia os pagamentos pagos e reembolsados da conta (assinatura e adicionais) para
 * `registros_de_cobranca`, sem `conta_id` nem dado pessoal: valor, data, forma, provedor,
 * identificador no provedor e estado, guardados por 5 anos a partir da cópia. Roda antes de o
 * expurgo apagar os pagamentos, nos dois apagamentos (exclusão e cancelamento). Repetir não
 * duplica (`(tipo, origem_id)` é único). Devolve quantos registros entraram agora.
 */
export async function copiarRegistrosDeCobranca(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<number> {
  const escopo = daConta(d1, contaId)
  const novos: (typeof registrosDeCobranca.$inferInsert)[] = []
  for (const [tipo, tabela] of ORIGENS_DOS_REGISTROS) {
    const t = tabela as typeof pagamentos
    const linhas = await escopo.selecionarCampos(
      {
        id: t.id,
        valorCentavos: t.valorCentavos,
        pagoEm: t.pagoEm,
        criadoEm: t.criadoEm,
        meio: t.meio,
        provedor: t.provedor,
        idNoProvedor: t.idNoProvedor,
        estado: t.estado,
      },
      tabela,
      inArray(t.estado, ['pago', 'reembolsado']),
    )
    for (const p of linhas) {
      novos.push({
        id: crypto.randomUUID(),
        tipo,
        origemId: p.id,
        valorCentavos: p.valorCentavos,
        pagoEm: p.pagoEm ?? p.criadoEm,
        meio: p.meio,
        provedor: p.provedor,
        idNoProvedor: p.idNoProvedor,
        estado: p.estado,
        expiraEm: agora + GUARDA_DOS_REGISTROS_DE_COBRANCA_MS,
        criadoEm: agora,
      })
    }
  }
  let entraram = 0
  for (let i = 0; i < novos.length; i += REGISTROS_POR_INSERCAO) {
    const feitos = await global(d1)
      .inserir(registrosDeCobranca, novos.slice(i, i + REGISTROS_POR_INSERCAO))
      .onConflictDoNothing()
      .returning()
    entraram += feitos.length
  }
  return entraram
}

// ---------------------------------------------------------------------------------------------
// Marca contra novo teste grátis (item 5)
// ---------------------------------------------------------------------------------------------

/** SHA-256 em hexadecimal. */
async function sha256(valor: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(valor))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** O que identifica a pessoa na marca: e-mail do login e WhatsApp pessoal, se houver. */
export interface IdentidadeDaMarca {
  email: string | null
  whatsapp: string | null
}

/**
 * Os hashes da marca. O e-mail vai sem espaços e em minúsculas; o WhatsApp, só com os dígitos (o
 * WhatsApp pessoal já é gravado assim, com DDI). Valor vazio não vira marca.
 */
export async function hashesDaMarca(
  identidade: IdentidadeDaMarca,
): Promise<{ hash: string; tipo: TipoDaMarcaDeTesteGratis }[]> {
  const email = identidade.email?.trim().toLowerCase() ?? ''
  const whatsapp = identidade.whatsapp?.replace(/\D/g, '') ?? ''
  const hashes: { hash: string; tipo: TipoDaMarcaDeTesteGratis }[] = []
  if (email) hashes.push({ hash: await sha256(`email:${email}`), tipo: 'email' })
  if (whatsapp) hashes.push({ hash: await sha256(`whatsapp:${whatsapp}`), tipo: 'whatsapp' })
  return hashes
}

/**
 * Grava (ou renova) a marca da pessoa por 12 meses a partir de `agora`. Só o hash fica: o valor em
 * claro nunca é gravado. Devolve quantas marcas foram gravadas.
 */
export async function gravarMarcasDeTesteGratis(
  d1: D1Database,
  identidade: IdentidadeDaMarca,
  agora: Instante,
): Promise<number> {
  const hashes = await hashesDaMarca(identidade)
  if (hashes.length === 0) return 0
  const expiraEm = agora + VALIDADE_DA_MARCA_DE_TESTE_GRATIS_MS
  await global(d1)
    .inserir(
      marcasDeTesteGratis,
      hashes.map((h) => ({ ...h, expiraEm, criadoEm: agora })),
    )
    .onConflictDoUpdate({ target: marcasDeTesteGratis.hash, set: { expiraEm } })
  return hashes.length
}

/** A pessoa (pelo e-mail ou pelo WhatsApp) excluiu uma conta nos últimos 12 meses? */
export async function temMarcaDeTesteGratis(
  d1: D1Database,
  identidade: IdentidadeDaMarca,
  agora: Instante,
): Promise<boolean> {
  const hashes = await hashesDaMarca(identidade)
  if (hashes.length === 0) return false
  const quantas = await global(d1).contar(
    marcasDeTesteGratis,
    and(
      inArray(
        marcasDeTesteGratis.hash,
        hashes.map((h) => h.hash),
      ),
      sql`${marcasDeTesteGratis.expiraEm} > ${agora}`,
    ) as SQL,
  )
  return quantas > 0
}

/** O e-mail do login e o WhatsApp pessoal da conta, para a marca. `null` sem a conta. */
export async function identidadeDaConta(
  d1: D1Database,
  contaId: IdConta,
): Promise<IdentidadeDaMarca | null> {
  const [conta, usuario] = await Promise.all([
    daConta(d1, contaId).primeiro(contas),
    global(d1).primeiro(usuarios, eq(usuarios.id, contaId)),
  ])
  if (!conta && !usuario) return null
  return { email: usuario?.email ?? null, whatsapp: conta?.whatsappPessoal ?? null }
}

/**
 * Consulta da criação do teste (trial dado pelo fundador no painel, `conceder_trial`): o e-mail ou
 * o WhatsApp desta conta pertencem a alguém que excluiu uma conta nos últimos 12 meses?
 */
export async function contaTemMarcaDeTesteGratis(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<boolean> {
  const identidade = await identidadeDaConta(d1, contaId)
  return identidade ? temMarcaDeTesteGratis(d1, identidade, agora) : false
}

// ---------------------------------------------------------------------------------------------
// Rastros da conta nas tabelas globais (itens 5 e 6) e auditoria (item 7)
// ---------------------------------------------------------------------------------------------

export interface RastrosLimpos {
  /** Bloqueios gerados pela conta que ficaram sem a origem (o bloqueio continua valendo). */
  bloqueios: number
  /** Ações do painel sobre a conta que ficaram sem `conta_alvo`. */
  acoesAdministrativas: number
  /** Avisos ao fundador da conta (com nome e e-mail no texto) apagados. */
  avisosAoFundador: number
}

/**
 * Tira a conta das tabelas globais que sobrevivem a ela: anula a origem dos bloqueios (o número
 * segue bloqueado para todos), anula a conta-alvo das ações do painel (a auditoria fica sem dono)
 * e apaga os avisos ao fundador da conta. O aviso é da conta quando a chave ou o texto trazem o id
 * dela, ou quando o texto traz o e-mail do login como `quem` escreve ("Nome (e-mail)" ou o e-mail
 * sozinho numa linha). Idempotente; roda antes de o usuário do login sair.
 */
export async function limparRastrosDaConta(
  d1: D1Database,
  contaId: IdConta,
  email: string | null,
): Promise<RastrosLimpos> {
  const plataforma = global(d1)
  const doEmail = email
    ? sql` or instr(${avisosAoFundador.texto}, ${`(${email})`}) > 0
        or instr(char(10) || ${avisosAoFundador.texto} || char(10), char(10) || ${email} || char(10)) > 0`
    : sql``
  const [bloqueiosAnulados, acoesAnuladas, avisosApagados] = await plataforma.lote([
    plataforma
      .atualizar(bloqueios, { origemConta: null }, eq(bloqueios.origemConta, contaId))
      .returning({ id: bloqueios.telefone }),
    plataforma
      .atualizar(
        acoesAdministrativas,
        { contaAlvo: null },
        eq(acoesAdministrativas.contaAlvo, contaId),
      )
      .returning({ id: acoesAdministrativas.id }),
    plataforma
      .apagar(
        avisosAoFundador,
        sql`instr(${avisosAoFundador.chave}, ${contaId}) > 0
          or instr(${avisosAoFundador.texto}, ${contaId}) > 0${doEmail}`,
      )
      .returning({ id: avisosAoFundador.chave }),
  ])
  return {
    bloqueios: (bloqueiosAnulados as unknown[]).length,
    acoesAdministrativas: (acoesAnuladas as unknown[]).length,
    avisosAoFundador: (avisosApagados as unknown[]).length,
  }
}

/**
 * Auditoria da exclusão concluída (`excluir_conta`, `shared/contratos/admin.ts`): sem dado pessoal
 * (`conta_alvo` e `telefone` nulos, autor `usuario`), só as contagens do que o expurgo apagou.
 */
export async function registrarExclusaoConcluida(
  d1: D1Database,
  contagens: Record<string, number>,
  agora: Instante,
): Promise<void> {
  await global(d1).inserir(acoesAdministrativas, {
    id: crypto.randomUUID(),
    tipo: 'excluir_conta',
    contaAlvo: null,
    telefone: null,
    detalhe: { linhas: contagens },
    autor: 'usuario',
    criadoEm: agora,
  })
}

/** Apaga os registros de cobrança (5 anos) e as marcas de teste grátis (12 meses) vencidos. */
export async function expurgarRegistrosEMarcasVencidos(
  d1: D1Database,
  agora: Instante,
): Promise<{ registrosDeCobranca: number; marcasDeTesteGratis: number }> {
  const plataforma = global(d1)
  const [registros, marcas] = await plataforma.lote([
    plataforma
      .apagar(registrosDeCobranca, lte(registrosDeCobranca.expiraEm, agora))
      .returning({ id: registrosDeCobranca.id }),
    plataforma
      .apagar(marcasDeTesteGratis, lte(marcasDeTesteGratis.expiraEm, agora))
      .returning({ id: marcasDeTesteGratis.hash }),
  ])
  return {
    registrosDeCobranca: (registros as unknown[]).length,
    marcasDeTesteGratis: (marcas as unknown[]).length,
  }
}
