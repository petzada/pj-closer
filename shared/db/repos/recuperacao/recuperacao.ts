// Repositório da recuperação: ofertas de desconto para quem criou a conta e não assinou
// (`shared/assinatura/recuperacao.ts`), o pedido de não receber mais e-mails de oferta e a chave
// liga/desliga da campanha.
//
// Quem chama:
// - módulo `recuperacao` do motor: `contasParaPrimeiraOferta`, `contasParaSegundaOferta`,
//   `abrirOferta` e `campanhaLigada`;
// - assinaturas (`reservarVaga`, pagamento confirmado): `listar`, `vigente` e `marcarPaga`;
// - envio de e-mail: `vigente`, `recusou` e `obter`;
// - telas: `vigente`, `ultima`, `recusarOfertas`; o painel lê `resumoDaRecuperacao` e muda
//   `ligarCampanha`.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  sql,
  type SQL,
} from 'drizzle-orm'
import {
  ESPERAS_DO_LEMBRETE_DE_ONBOARDING_MS,
  ETAPAS_DO_LEMBRETE_DE_ONBOARDING,
  IDADE_MAXIMA_PARA_LEMBRETE_DE_ONBOARDING_MS,
  INTERVALO_ENTRE_LEMBRETES_DE_ONBOARDING_MS,
  chaveDoLembreteDeOnboarding,
  type NumeroDoLembreteDeOnboarding,
  ESPERA_DA_RECUPERACAO_MS,
  ESPERA_DA_SEGUNDA_OFERTA_MS,
  IDADE_MAXIMA_PARA_OFERTA_MS,
  VALIDADE_DA_OFERTA_MS,
  lembreteDaOfertaEm,
  percentualDaOferta,
  CHAVE_DO_EMAIL_DO_CHECKOUT,
  ESPERA_DO_EMAIL_DO_CHECKOUT_MS,
  PRAZO_DO_EMAIL_DO_CHECKOUT_MS,
} from '../../../assinatura/recuperacao'
import type { IdConta } from '../../../contratos/conta'
import { TIPOS_DE_EMAIL_DE_OFERTA } from '../../../contratos/email'
import type { Instante } from '../../../contratos/tempo'
import { daConta, entreContas, global, type Linha } from '../../dono'
import {
  configuracoes,
  contas,
  emails,
  ofertasDeRecuperacao,
  pagamentos,
  passosDoPagamento,
  usuarios,
} from '../../esquema'
import { repositorioDeEmails } from '../emails/emails'

export type OfertaDeRecuperacao = Linha<typeof ofertasDeRecuperacao>

const CHAVE_DA_CAMPANHA = 'recuperacao'

/** Chave do e-mail na fila: um por oferta e por momento (a oferta e o lembrete). */
export function chaveDoEmailDaOferta(numero: number, momento: 'oferta' | 'lembrete'): string {
  return `recuperacao:${numero}:${momento}`
}

export function repositorioDeRecuperacao(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  const repositorio = {
    /** As ofertas da conta, da primeira à última. */
    listar(): Promise<OfertaDeRecuperacao[]> {
      return Promise.resolve(
        escopo.selecionar(ofertasDeRecuperacao).orderBy(asc(ofertasDeRecuperacao.numero)),
      )
    },

    obter(numero: number): Promise<OfertaDeRecuperacao | null> {
      return escopo.primeiro(ofertasDeRecuperacao, eq(ofertasDeRecuperacao.numero, numero))
    },

    /** A oferta que vale agora: no prazo e ainda não usada. */
    async vigente(agora: Instante): Promise<OfertaDeRecuperacao | null> {
      const [linha] = await escopo
        .selecionar(
          ofertasDeRecuperacao,
          and(gt(ofertasDeRecuperacao.validaAte, agora), isNull(ofertasDeRecuperacao.pagaEm)),
        )
        .orderBy(desc(ofertasDeRecuperacao.numero))
        .limit(1)
      return linha ?? null
    },

    /** A oferta mais recente, valendo ou não. */
    async ultima(): Promise<OfertaDeRecuperacao | null> {
      const [linha] = await escopo
        .selecionar(ofertasDeRecuperacao)
        .orderBy(desc(ofertasDeRecuperacao.numero))
        .limit(1)
      return linha ?? null
    },

    /** Cria a oferta `numero`, valendo a partir de agora. `null` se ela já existia. */
    async criar(numero: number, agora: Instante): Promise<OfertaDeRecuperacao | null> {
      const percentual = percentualDaOferta(numero)
      if (percentual === null) throw new Error(`Oferta de recuperação desconhecida: ${numero}.`)
      const novas = await escopo
        .inserir(ofertasDeRecuperacao, {
          id: crypto.randomUUID(),
          numero,
          percentual,
          token: crypto.randomUUID().replace(/-/g, ''),
          validaAte: agora + VALIDADE_DA_OFERTA_MS,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      return novas[0] ?? null
    },

    /** Marca como usada a oferta do percentual pago. `true` se marcou agora. */
    async marcarPaga(percentual: number, agora: Instante): Promise<boolean> {
      const marcadas = await escopo
        .atualizar(
          ofertasDeRecuperacao,
          { pagaEm: agora, atualizadoEm: agora },
          and(eq(ofertasDeRecuperacao.percentual, percentual), isNull(ofertasDeRecuperacao.pagaEm)),
        )
        .returning({ id: ofertasDeRecuperacao.id })
      return marcadas.length > 0
    },

    /** A pessoa pediu para não receber mais e-mails de oferta? */
    async recusou(): Promise<boolean> {
      return ((await escopo.primeiro(contas))?.ofertasRecusadasEm ?? null) !== null
    },

    /**
     * Pedido de não receber mais e-mails de oferta, vindo do link do e-mail (sem login). Só vale
     * com o `token` de uma oferta desta conta. O desconto já dado continua valendo na página.
     */
    async recusarOfertas(token: string, agora: Instante): Promise<boolean> {
      if (!token) return false
      const oferta = await escopo.primeiro(
        ofertasDeRecuperacao,
        eq(ofertasDeRecuperacao.token, token),
      )
      if (!oferta) return false
      await escopo.atualizar(
        contas,
        { ofertasRecusadasEm: agora, atualizadoEm: agora },
        isNull(contas.ofertasRecusadasEm),
      )
      return true
    },
  }
  return repositorio
}

// ---------------------------------------------------------------------------------------------
// Rotina da plataforma (atravessa contas)
// ---------------------------------------------------------------------------------------------

/**
 * A conta `coluna` ainda pode receber oferta: é de cliente, não pediu cancelamento, não recusou
 * ofertas, nunca pagou e não tem assinatura valendo (nem isenta).
 */
function podeReceberSql(coluna: SQL): SQL {
  return sql`(
    exists (select 1 from contas c where c.id = ${coluna} and c.papel = 'cliente'
      and c.cancelada_em is null and c.apagar_em is null and c.ofertas_recusadas_em is null)
    and not exists (select 1 from pagamentos p where p.conta_id = ${coluna}
      and p.estado in ('pago', 'reembolsado'))
    and not exists (select 1 from assinaturas a where a.conta_id = ${coluna}
      and (a.meio = 'isenta' or a.estado = 'ativa'))
  )`
}

/**
 * Contas criadas há 30 minutos ou mais, que já passaram das perguntas e do perfil (chegaram à
 * assinatura), nunca pagaram e ainda não receberam oferta. Quem parou antes recebe o lembrete de
 * onboarding, sem desconto (`contasParaLembreteDeOnboarding`). Conta criada há mais de
 * `IDADE_MAXIMA_PARA_OFERTA_MS` fica de fora.
 */
export async function contasParaPrimeiraOferta(
  d1: D1Database,
  agora: Instante,
  limite = 100,
): Promise<IdConta[]> {
  const linhas = await entreContas(d1, 'recuperação: contas que não assinaram, para a 1ª oferta')
    .selecionarCampos(
      { contaId: contas.contaId },
      contas,
      and(
        lte(contas.criadoEm, agora - ESPERA_DA_RECUPERACAO_MS),
        gte(contas.criadoEm, agora - IDADE_MAXIMA_PARA_OFERTA_MS),
        notInArray(contas.onboardingEtapa, [...ETAPAS_DO_LEMBRETE_DE_ONBOARDING]),
        sql`not exists (select 1 from ofertas_de_recuperacao o where o.conta_id = ${contas.contaId})`,
        podeReceberSql(sql`${contas.contaId}`),
      ),
    )
    .orderBy(asc(contas.criadoEm))
    .limit(limite)
  return linhas.map((linha) => linha.contaId)
}

/**
 * Contas cuja primeira oferta venceu há 24 horas ou mais (e há menos de `IDADE_MAXIMA_PARA_OFERTA_MS`),
 * sem pagamento e sem a segunda.
 */
export async function contasParaSegundaOferta(
  d1: D1Database,
  agora: Instante,
  limite = 100,
): Promise<IdConta[]> {
  const linhas = await entreContas(d1, 'recuperação: 1ª oferta vencida sem pagamento, para a 2ª')
    .selecionarCampos(
      { contaId: ofertasDeRecuperacao.contaId },
      ofertasDeRecuperacao,
      and(
        eq(ofertasDeRecuperacao.numero, 1),
        isNull(ofertasDeRecuperacao.pagaEm),
        lte(ofertasDeRecuperacao.validaAte, agora - ESPERA_DA_SEGUNDA_OFERTA_MS),
        gte(ofertasDeRecuperacao.validaAte, agora - IDADE_MAXIMA_PARA_OFERTA_MS),
        sql`not exists (select 1 from ofertas_de_recuperacao o2
          where o2.conta_id = ${ofertasDeRecuperacao.contaId} and o2.numero = 2)`,
        podeReceberSql(sql`${ofertasDeRecuperacao.contaId}`),
      ),
    )
    .orderBy(asc(ofertasDeRecuperacao.validaAte))
    .limit(limite)
  return linhas.map((linha) => linha.contaId)
}

/**
 * Abre a oferta `numero` para a conta e põe os dois e-mails na fila: a oferta agora e o lembrete
 * 6 horas antes do fim. `false` se a oferta já existia (nada muda, nenhum e-mail repete).
 */
export async function abrirOferta(
  d1: D1Database,
  contaId: IdConta,
  numero: number,
  agora: Instante,
): Promise<boolean> {
  const oferta = await repositorioDeRecuperacao(d1, contaId).criar(numero, agora)
  if (!oferta) return false
  const fila = repositorioDeEmails(d1, contaId)
  await fila.enfileirar(
    {
      tipo: 'recuperacao_oferta',
      chave: chaveDoEmailDaOferta(numero, 'oferta'),
      dados: { ofertaNumero: numero },
    },
    agora,
  )
  await fila.enfileirar(
    {
      tipo: 'recuperacao_lembrete',
      chave: chaveDoEmailDaOferta(numero, 'lembrete'),
      dados: { ofertaNumero: numero },
      enviarAPartirDe: lembreteDaOfertaEm(oferta.validaAte),
    },
    agora,
  )
  return true
}

// ---------------------------------------------------------------------------------------------
// Chave da campanha e painel administrativo
// ---------------------------------------------------------------------------------------------

/** A campanha está ligada? Sem registro, está: desligar é uma decisão do fundador no painel. */
export async function campanhaLigada(d1: D1Database): Promise<boolean> {
  const linha = await global(d1).primeiro(configuracoes, eq(configuracoes.chave, CHAVE_DA_CAMPANHA))
  return linha?.valor !== 'desligada'
}

export async function ligarCampanha(d1: D1Database, ligada: boolean, agora: Instante) {
  const valor = ligada ? 'ligada' : 'desligada'
  await global(d1)
    .inserir(configuracoes, { chave: CHAVE_DA_CAMPANHA, valor, atualizadoEm: agora })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } })
}

export interface AssinanteDaRecuperacao {
  contaId: IdConta
  nome: string
  email: string
  percentual: number
  /**
   * O que a pessoa pagou de fato: o valor do primeiro pagamento pago (ou depois reembolsado) da
   * assinatura. Não é `assinaturas.preco_centavos`, o preço atual da assinatura.
   */
  precoCentavos: number | null
  pagaEm: Instante
}

export interface ResumoDaRecuperacao {
  ligada: boolean
  /** Contas que receberam ao menos uma oferta. */
  contasComOferta: number
  /** E-mails de oferta e de lembrete que saíram. */
  emailsEnviados: number
  /** Contas que pagaram com o desconto (a oferta tem `paga_em`). */
  pagas: number
  /**
   * Das `pagas`, as que seguem assinando: assinatura ativa, ou em nova tentativa depois de já ter
   * pago, e sem pagamento reembolsado.
   */
  ativas: number
  /** Contas com uma oferta ainda no prazo e não usada: ficam fora da conversão. */
  emAberto: number
  /** Contas com a oferta decidida: pagaram ou o prazo acabou (`contasComOferta - emAberto`). */
  decididas: number
  /** `pagas` sobre `decididas`, de 0 a 1 (`null` sem nenhuma oferta decidida). */
  conversao: number | null
  /** As 200 assinaturas mais recentes pela oferta. Os totais acima não dependem deste limite. */
  assinantes: AssinanteDaRecuperacao[]
}

/** Quantas assinaturas pela oferta a lista do painel mostra. */
export const LIMITE_DA_LISTA_DA_RECUPERACAO = 200

/** Contas por consulta ao buscar nomes e pagamentos da lista (o D1 limita os parâmetros a 100). */
const LOTE_DE_CONTAS = 50

/** A conta `coluna` não é a do fundador: ela fica fora dos números da campanha. */
function deClienteSql(coluna: SQL): SQL {
  return sql`not exists (select 1 from contas c where c.id = ${coluna} and c.papel = 'fundador')`
}

/**
 * A conta `coluna` segue assinando: assinatura ativa, ou em nova tentativa já tendo pago antes
 * (`iniciada_em` preenchida; sem ela é a reserva antiga, ainda sem pagamento), e nenhum pagamento
 * reembolsado.
 */
function assinaturaAtivaSql(coluna: SQL): SQL {
  return sql`(
    exists (select 1 from assinaturas a where a.conta_id = ${coluna}
      and (a.estado = 'ativa' or (a.estado = 'em_tentativa' and a.iniciada_em is not null)))
    and not exists (select 1 from pagamentos p where p.conta_id = ${coluna}
      and p.estado = 'reembolsado')
  )`
}

/** Números da campanha para o painel administrativo. A conta do fundador fica de fora. */
export async function resumoDaRecuperacao(
  d1: D1Database,
  agora: Instante = Date.now(),
): Promise<ResumoDaRecuperacao> {
  const plataforma = entreContas(d1, 'painel administrativo: números da campanha de recuperação')
  const deCliente = deClienteSql(sql`${ofertasDeRecuperacao.contaId}`)
  const paga = and(isNotNull(ofertasDeRecuperacao.pagaEm), deCliente)
  const [ligada, contasComOferta, emailsEnviados, pagas, ativas, emAberto, lista] =
    await Promise.all([
      campanhaLigada(d1),
      plataforma.contar(ofertasDeRecuperacao, and(eq(ofertasDeRecuperacao.numero, 1), deCliente)),
      plataforma.contar(
        emails,
        and(
          eq(emails.estado, 'enviado'),
          inArray(emails.tipo, [...TIPOS_DE_EMAIL_DE_OFERTA]),
          deClienteSql(sql`${emails.contaId}`),
        ),
      ),
      plataforma.contar(ofertasDeRecuperacao, paga),
      plataforma.contar(
        ofertasDeRecuperacao,
        and(paga, assinaturaAtivaSql(sql`${ofertasDeRecuperacao.contaId}`)),
      ),
      // Uma conta tem no máximo uma oferta no prazo: a 2ª só abre 24 h depois de a 1ª vencer.
      plataforma.contar(
        ofertasDeRecuperacao,
        and(
          gt(ofertasDeRecuperacao.validaAte, agora),
          isNull(ofertasDeRecuperacao.pagaEm),
          deCliente,
        ),
      ),
      plataforma
        .selecionar(ofertasDeRecuperacao, paga)
        .orderBy(desc(ofertasDeRecuperacao.pagaEm))
        .limit(LIMITE_DA_LISTA_DA_RECUPERACAO),
    ])
  // O D1 aceita no máximo 100 parâmetros por consulta: os nomes e os pagamentos vêm em lotes.
  const lotes: IdConta[][] = []
  for (let i = 0; i < lista.length; i += LOTE_DE_CONTAS)
    lotes.push(lista.slice(i, i + LOTE_DE_CONTAS).map((oferta) => oferta.contaId))
  const detalhes = await Promise.all(
    lotes.map((ids) =>
      Promise.all([
        global(d1).selecionarCampos(
          { id: usuarios.id, nome: usuarios.nome, email: usuarios.email },
          usuarios,
          inArray(usuarios.id, ids),
        ),
        plataforma
          .selecionarCampos(
            { contaId: pagamentos.contaId, valorCentavos: pagamentos.valorCentavos },
            pagamentos,
            and(
              inArray(pagamentos.contaId, ids),
              inArray(pagamentos.estado, ['pago', 'reembolsado']),
            ),
          )
          .orderBy(
            asc(sql`coalesce(${pagamentos.pagoEm}, ${pagamentos.criadoEm})`),
            asc(pagamentos.criadoEm),
          ),
      ]),
    ),
  )
  const pessoas = detalhes.flatMap(([lidas]) => lidas)
  const cobrancas = detalhes.flatMap(([, lidas]) => lidas)
  const pessoa = new Map(pessoas.map((p) => [p.id as string, p]))
  // Fica o primeiro pagamento de cada conta (a lista vem do mais antigo para o mais novo).
  const preco = new Map<string, number>()
  for (const cobranca of cobrancas)
    if (!preco.has(cobranca.contaId)) preco.set(cobranca.contaId, cobranca.valorCentavos)
  const decididas = contasComOferta - emAberto
  return {
    ligada,
    contasComOferta,
    emailsEnviados,
    pagas,
    ativas,
    emAberto,
    decididas,
    conversao: decididas > 0 ? pagas / decididas : null,
    assinantes: lista.map((oferta) => ({
      contaId: oferta.contaId,
      nome: pessoa.get(oferta.contaId)?.nome ?? '',
      email: pessoa.get(oferta.contaId)?.email ?? '',
      percentual: oferta.percentual,
      precoCentavos: preco.get(oferta.contaId) ?? null,
      pagaEm: oferta.pagaEm!,
    })),
  }
}

/**
 * Contas paradas no onboarding antes da assinatura que devem receber o lembrete `numero` agora:
 * paradas há tempo suficiente, criadas há no máximo 14 dias, sem esse lembrete na fila e, no caso do
 * segundo, com o primeiro enfileirado há pelo menos 20 horas. Mesmas exclusões da oferta (fundador,
 * quem pagou, cancelou ou pediu para não receber).
 */
export async function contasParaLembreteDeOnboarding(
  d1: D1Database,
  agora: Instante,
  numero: NumeroDoLembreteDeOnboarding,
  limite = 100,
): Promise<IdConta[]> {
  const parada = agora - ESPERAS_DO_LEMBRETE_DE_ONBOARDING_MS[numero - 1]
  const ultimaGravacao = sql`max(${contas.atualizadoEm}, coalesce((select p.atualizado_em
    from perfis_dos_vendedores p where p.vendedor_id = ${contas.contaId}), 0))`
  const anterior =
    numero === 1
      ? sql`1 = 1`
      : sql`exists (select 1 from emails e where e.conta_id = ${contas.contaId}
          and e.chave = ${chaveDoLembreteDeOnboarding(1)}
          and e.criado_em <= ${agora - INTERVALO_ENTRE_LEMBRETES_DE_ONBOARDING_MS})`
  const linhas = await entreContas(d1, `recuperação: onboarding parado, para o lembrete ${numero}`)
    .selecionarCampos(
      { contaId: contas.contaId },
      contas,
      and(
        inArray(contas.onboardingEtapa, [...ETAPAS_DO_LEMBRETE_DE_ONBOARDING]),
        gte(contas.criadoEm, agora - IDADE_MAXIMA_PARA_LEMBRETE_DE_ONBOARDING_MS),
        sql`${ultimaGravacao} <= ${parada}`,
        sql`not exists (select 1 from emails e where e.conta_id = ${contas.contaId}
          and e.chave = ${chaveDoLembreteDeOnboarding(numero)})`,
        anterior,
        podeReceberSql(sql`${contas.contaId}`),
      ),
    )
    .orderBy(asc(contas.criadoEm))
    .limit(limite)
  return linhas.map((linha) => linha.contaId)
}

/** Põe o lembrete `numero` na fila da conta. `false` se ele já estava lá. */
export function enfileirarLembreteDeOnboarding(
  d1: D1Database,
  contaId: IdConta,
  numero: NumeroDoLembreteDeOnboarding,
  agora: Instante,
): Promise<boolean> {
  return repositorioDeEmails(d1, contaId).enfileirar(
    {
      tipo: 'onboarding_lembrete',
      chave: chaveDoLembreteDeOnboarding(numero),
      dados: { lembreteNumero: numero },
    },
    agora,
  )
}

// ---------------------------------------------------------------------------------------------
// Recuperação em 1 hora (entrega 4.7)
// ---------------------------------------------------------------------------------------------

/**
 * Contas que passaram pelo `/assinar` (a visita conta) e cujo último passo lá foi há 30 a 60
 * minutos, que nunca pagaram, podem receber e ainda não receberam este e-mail.
 */
export async function contasParaEmailDoCheckout(
  d1: D1Database,
  agora: Instante,
  limite = 100,
): Promise<IdConta[]> {
  const linhas = await entreContas(d1, 'recuperação em 1 hora: saiu do /assinar sem pagar')
    .selecionarCampos(
      {
        contaId: passosDoPagamento.contaId,
        ultimo: sql<number>`max(${passosDoPagamento.ultimaEm})`,
      },
      passosDoPagamento,
      and(
        podeReceberSql(sql`${passosDoPagamento.contaId}`),
        sql`exists (select 1 from passos_do_pagamento v where v.conta_id = ${passosDoPagamento.contaId}
          and v.passo = 'visitou')`,
        sql`not exists (select 1 from emails e where e.conta_id = ${passosDoPagamento.contaId}
          and e.chave = ${CHAVE_DO_EMAIL_DO_CHECKOUT})`,
      ),
    )
    .groupBy(passosDoPagamento.contaId)
    .having(
      and(
        lte(sql`max(${passosDoPagamento.ultimaEm})`, agora - ESPERA_DO_EMAIL_DO_CHECKOUT_MS),
        gt(sql`max(${passosDoPagamento.ultimaEm})`, agora - PRAZO_DO_EMAIL_DO_CHECKOUT_MS),
      ),
    )
    .limit(limite)
  return linhas.map((linha) => linha.contaId)
}

/** A conta ainda pode receber a recuperação: nunca pagou, não assina e não pediu para não receber. */
export async function podeReceberRecuperacao(d1: D1Database, contaId: IdConta): Promise<boolean> {
  const [linha] = await entreContas(d1, 'recuperação em 1 hora: confere na hora do envio')
    .selecionarCampos(
      { contaId: contas.contaId },
      contas,
      and(eq(contas.contaId, contaId), podeReceberSql(sql`${contas.contaId}`)),
    )
    .limit(1)
  return Boolean(linha)
}

/** A oferta de desconto (20% ou 25%) que vale agora para a conta, ou `null`. */
export async function ofertaValendo(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<{ percentual: number; validaAte: Instante } | null> {
  const [oferta] = await daConta(d1, contaId)
    .selecionar(
      ofertasDeRecuperacao,
      and(isNull(ofertasDeRecuperacao.pagaEm), gt(ofertasDeRecuperacao.validaAte, agora)),
    )
    .orderBy(desc(ofertasDeRecuperacao.numero))
    .limit(1)
  return oferta ? { percentual: oferta.percentual, validaAte: oferta.validaAte } : null
}
