// Repositório dos e-mails do vendedor (issue #675): o do vendedor parado no 4º dia e o resumo
// semanal. Regras puras em `shared/email/vendedor/regras.ts`; textos em
// `shared/email/vendedor/textos.ts`.
//
// Quem chama:
// - motor (`motor/src/emails-do-vendedor`): `contasNaVezDoVendedorParado`, `contasNaVezDoResumo`,
//   `passadaDevida`, `emailDoVendedorLigado` e o repositório da conta (situação dos vendedores e
//   fila do e-mail);
// - envio de e-mail (`shared/email/vendedor/preparar.ts`): o repositório da conta, para conferir e
//   montar com os números de agora.
//
// Custo no D1 (#674): as escolhas partem das assinaturas ativas (índice `assinaturas_estado_idx`),
// rodam só em horário comercial e com intervalo próprio (`passadaDevida`); a situação de cada
// vendedor e a fila são lidas só das contas escolhidas, nunca de todas a cada minuto.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, gte, inArray, isNull, lt, ne, sql, type SQL } from 'drizzle-orm'
import {
  CHAVE_DO_EMAIL_DO_VENDEDOR_PARADO,
  PAUSA_ENTRE_EMAILS_MS,
  RESUMOS_POR_PASSADA,
  TIPOS_QUE_NAO_SEGURAM,
  VEZ_DO_VENDEDOR_PARADO_ATE_MS,
  VEZ_DO_VENDEDOR_PARADO_DESDE_MS,
  chaveDoResumoSemanal,
  type NumerosDaSemana,
  type SemanaDoResumo,
  type SituacaoDoVendedor,
} from '../../../email/vendedor/regras'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { Instante } from '../../../contratos/tempo'
import { daConta, entreContas, global } from '../../dono'
import {
  assinaturas,
  campanhas,
  conexoes,
  configuracoes,
  contas,
  conversas,
  estadosDeEnvioDosVendedores,
  filaDeEnvio,
  pagamentos,
  vendedores,
} from '../../esquema'
import { repositorioDeEmails } from '../emails/emails'

/** Os dois e-mails deste repositório. */
export type EmailDoVendedor = 'vendedor_parado' | 'resumo_semanal'

/** Quem pode receber os e-mails do vendedor, lido na hora (a escolha e o envio conferem igual). */
export interface ElegibilidadeDaConta {
  /** Primeiro pagamento confirmado (pago ou reembolsado depois). `null`: nunca pagou. */
  primeiroPagoEm: Instante | null
  /** Por que a conta não recebe, ou `null` se recebe. */
  naoRecebe: string | null
}

// ---------------------------------------------------------------------------------------------
// Repositório da conta
// ---------------------------------------------------------------------------------------------

export function repositorioDosEmailsDoVendedor(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /**
     * Cliente (sem fundador nem teste), sem pedido de cancelamento nem de não receber (o mesmo
     * descadastro dos lembretes), com a assinatura ativa e paga (sem isenção) e sem reembolso.
     */
    async elegibilidade(): Promise<ElegibilidadeDaConta> {
      const [conta, assinatura, pagos] = await Promise.all([
        escopo.primeiro(contas),
        escopo.primeiro(assinaturas),
        escopo
          .selecionarCampos(
            { estado: pagamentos.estado, primeiro: sql<number>`min(${pagamentos.pagoEm})` },
            pagamentos,
            and(
              inArray(pagamentos.estado, ['pago', 'reembolsado']),
              sql`${pagamentos.pagoEm} is not null`,
            ) as SQL,
          )
          .groupBy(pagamentos.estado),
      ])
      const primeiros = pagos.map((p) => Number(p.primeiro)).filter((n) => Number.isFinite(n))
      const primeiroPagoEm = primeiros.length ? Math.min(...primeiros) : null
      const naoRecebe = !conta
        ? 'a conta não existe mais'
        : conta.papel !== 'cliente'
          ? 'conta do fundador'
          : conta.teste
            ? 'conta de teste'
            : conta.canceladaEm !== null ||
                conta.apagarEm !== null ||
                (assinatura?.canceladaEm ?? null) !== null
              ? 'a conta pediu o cancelamento'
              : conta.ofertasRecusadasEm !== null
                ? 'a pessoa pediu para não receber estes e-mails'
                : assinatura?.estado !== 'ativa' || assinatura.meio === 'isenta'
                  ? 'a assinatura não está ativa'
                  : pagos.some((p) => p.estado === 'reembolsado')
                    ? 'o pagamento foi reembolsado'
                    : primeiroPagoEm === null
                      ? 'a conta nunca pagou'
                      : null
      return { primeiroPagoEm, naoRecebe }
    },

    /**
     * A situação de envio de cada vendedor ativo da conta (o principal primeiro), com a fila de
     * abordagens pendentes nas campanhas ativas e nas pausadas (numa consulta só, pela conta).
     */
    async vendedores(): Promise<SituacaoDoVendedor[]> {
      const [lista, vivas, estados, fila] = await Promise.all([
        escopo
          .selecionarCampos(
            {
              id: vendedores.id,
              nome: vendedores.nome,
              papel: vendedores.papel,
              janelaDias: vendedores.janelaDias,
            },
            vendedores,
            eq(vendedores.estado, 'ativo'),
          )
          .orderBy(asc(vendedores.criadoEm)),
        escopo.selecionarCampos(
          {
            vendedorId: conexoes.vendedorId,
            estado: conexoes.estado,
            conectadaEm: conexoes.conectadaEm,
          },
          conexoes,
          isNull(conexoes.removidaEm),
        ),
        escopo.selecionarCampos(
          {
            vendedorId: estadosDeEnvioDosVendedores.vendedorId,
            pausado: estadosDeEnvioDosVendedores.pausado,
            ultimoEnvioEm: estadosDeEnvioDosVendedores.ultimoEnvioEm,
          },
          estadosDeEnvioDosVendedores,
        ),
        escopo
          .selecionarCampos(
            {
              vendedorId: filaDeEnvio.vendedorId,
              ativas: sql<number>`sum(case when ${campanhas.estado} = 'ativa' then 1 else 0 end)`,
              pausadas: sql<number>`sum(case when ${campanhas.estado} = 'pausada' then 1 else 0 end)`,
            },
            filaDeEnvio,
            and(
              eq(filaDeEnvio.estado, 'pendente'),
              // O `+` tira o tipo da escolha do índice: sem ele, o D1 lê a fila de todas as contas.
              sql`+${filaDeEnvio.tipo} = 'abordagem'`,
              inArray(campanhas.estado, ['ativa', 'pausada']),
            ) as SQL,
          )
          .innerJoin(campanhas, eq(filaDeEnvio.campanhaId, campanhas.id))
          .groupBy(filaDeEnvio.vendedorId),
      ])
      const conexaoDe = new Map(vivas.map((c) => [c.vendedorId, c]))
      const estadoDe = new Map(estados.map((e) => [e.vendedorId, e]))
      const filaDe = new Map(fila.map((f) => [f.vendedorId, f]))
      const ordenada = [
        ...lista.filter((v) => v.papel === 'principal'),
        ...lista.filter((v) => v.papel !== 'principal'),
      ]
      return ordenada.map((v) => {
        return {
          vendedorId: v.id,
          nome: v.nome,
          conexao: conexaoDe.get(v.id)?.estado ?? null,
          conectadaEm: conexaoDe.get(v.id)?.conectadaEm ?? null,
          pausado: estadoDe.get(v.id)?.pausado ?? false,
          naFila: Number(filaDe.get(v.id)?.ativas ?? 0),
          naFilaPausada: Number(filaDe.get(v.id)?.pausadas ?? 0),
          ultimoEnvioEm: estadoDe.get(v.id)?.ultimoEnvioEm ?? null,
          diasDeEnvio: v.janelaDias,
        }
      })
    },

    /**
     * Números de cada vendedor na semana `[de, ate)`: empresas abordadas (primeira mensagem),
     * que responderam (a resposta automática não conta: o agente desfaz `respondeu_em` quando era
     * atendente virtual) e que se interessaram (passagem por interesse, `interessado_em`). Lê só as
     * conversas com mensagem desde `de` (índice `conversas_caixa_idx`): todo marco da semana
     * vem de uma mensagem da semana.
     */
    async numerosDaSemana(de: Instante, ate: Instante): Promise<Map<IdVendedor, NumerosDaSemana>> {
      const naSemana = (coluna: SQL) =>
        sql<number>`coalesce(sum(case when ${coluna} >= ${de} and ${coluna} < ${ate} then 1 else 0 end), 0)`
      const linhas = await escopo
        .selecionarCampos(
          {
            vendedorId: conversas.vendedorId,
            abordadas: naSemana(sql`${conversas.abordadoEm}`),
            responderam: naSemana(sql`${conversas.respondeuEm}`),
            interessadas: naSemana(sql`${conversas.interessadoEm}`),
          },
          conversas,
          and(gte(conversas.ultimaMensagemEm, de), eq(conversas.origem, 'bot')) as SQL,
        )
        .groupBy(conversas.vendedorId)
      return new Map(
        linhas.map((l) => [
          l.vendedorId,
          {
            abordadas: Number(l.abordadas),
            responderam: Number(l.responderam),
            interessadas: Number(l.interessadas),
          },
        ]),
      )
    },

    /** Empresas que já se interessaram (passagem por interesse), desde sempre. */
    async interessadasAteHoje(): Promise<number> {
      return escopo.contar(conversas, sql`${conversas.interessadoEm} is not null`)
    },

    /** Conversas abertas esperando a resposta da pessoa ("Esperam você"). */
    async esperandoResposta(): Promise<number> {
      return escopo.contar(
        conversas,
        and(eq(conversas.precisaDoUsuario, true), isNull(conversas.encerradaEm)) as SQL,
      )
    },

    /** Põe o e-mail na fila. `false` se ele já estava lá (a chave é única por conta). */
    async enfileirar(qual: EmailDoVendedor, chave: string, agora: Instante): Promise<boolean> {
      return repositorioDeEmails(d1, contaId).enfileirar({ tipo: qual, chave }, agora)
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Escolha das contas (rotina da plataforma, atravessa contas)
// ---------------------------------------------------------------------------------------------

const PRIMEIRO_PAGO = sql`(select min(p.pago_em) from pagamentos p where p.conta_id = ${assinaturas.contaId}
  and p.estado in ('pago', 'reembolsado') and p.pago_em is not null)`

/**
 * As condições que valem para os dois e-mails, a partir da assinatura ativa: cliente sem teste,
 * sem cancelamento nem descadastro, sem reembolso, e nenhum outro e-mail do PJ Closer (fora os de
 * conversa) na fila ou enviado nas últimas 24 h.
 */
function contaQueRecebe(agora: Instante): SQL {
  const recente = agora - PAUSA_ENTRE_EMAILS_MS
  const naoSeguram = sql.join(
    TIPOS_QUE_NAO_SEGURAM.map((tipo) => sql`${tipo}`),
    sql`, `,
  )
  return and(
    eq(assinaturas.estado, 'ativa'),
    ne(assinaturas.meio, 'isenta'),
    // Cancelada pelo provedor (Pix Automático desligado no banco): a marca fica só na assinatura.
    isNull(assinaturas.canceladaEm),
    eq(contas.papel, 'cliente'),
    eq(contas.teste, false),
    isNull(contas.canceladaEm),
    isNull(contas.apagarEm),
    isNull(contas.ofertasRecusadasEm),
    sql`not exists (select 1 from pagamentos p where p.conta_id = ${assinaturas.contaId}
      and p.estado = 'reembolsado')`,
    sql`not exists (select 1 from emails e where e.conta_id = ${assinaturas.contaId}
      and e.tipo not in (${naoSeguram}) and e.estado in ('pendente', 'enviando', 'enviado')
      and (e.criado_em >= ${recente} or e.enviado_em >= ${recente}))`,
  ) as SQL
}

/**
 * Contas na vez do e-mail do vendedor parado: o primeiro pagamento entre 3 e 6 dias atrás e o
 * e-mail ainda não está na fila. Quem está parado e sem interessada é decidido depois, conta a
 * conta (poucas: só quem pagou nesses 3 dias).
 */
export async function contasNaVezDoVendedorParado(
  d1: D1Database,
  agora: Instante,
  limite = 100,
): Promise<IdConta[]> {
  const linhas = await entreContas(d1, 'e-mail do vendedor parado: pagantes do 4º ao 6º dia')
    .selecionarCampos(
      { contaId: assinaturas.contaId },
      assinaturas,
      and(
        contaQueRecebe(agora),
        sql`${PRIMEIRO_PAGO} <= ${agora - VEZ_DO_VENDEDOR_PARADO_DESDE_MS}`,
        sql`${PRIMEIRO_PAGO} > ${agora - VEZ_DO_VENDEDOR_PARADO_ATE_MS}`,
        sql`not exists (select 1 from emails e where e.conta_id = ${assinaturas.contaId}
          and e.chave = ${CHAVE_DO_EMAIL_DO_VENDEDOR_PARADO})`,
      ) as SQL,
    )
    .innerJoin(contas, eq(contas.contaId, assinaturas.contaId))
    .orderBy(asc(assinaturas.criadoEm))
    .limit(limite)
  return linhas.map((l) => l.contaId)
}

/**
 * Contas na vez do resumo da `semana`: pagaram antes do começo da semana resumida (a semana
 * inteira foi de assinatura, e a primeira semana fica com os e-mails de ativação) e o resumo dela
 * ainda não está na fila. Até `limite` por passada, das contas mais antigas para as mais novas.
 */
export async function contasNaVezDoResumo(
  d1: D1Database,
  semana: SemanaDoResumo,
  agora: Instante,
  limite = RESUMOS_POR_PASSADA,
): Promise<IdConta[]> {
  const linhas = await entreContas(d1, `resumo semanal: contas da semana de ${semana.segunda}`)
    .selecionarCampos(
      { contaId: assinaturas.contaId },
      assinaturas,
      and(
        contaQueRecebe(agora),
        sql`${PRIMEIRO_PAGO} <= ${semana.de}`,
        sql`not exists (select 1 from emails e where e.conta_id = ${assinaturas.contaId}
          and e.chave = ${chaveDoResumoSemanal(semana.segunda)})`,
      ) as SQL,
    )
    .innerJoin(contas, eq(contas.contaId, assinaturas.contaId))
    .orderBy(asc(assinaturas.criadoEm))
    .limit(limite)
  return linhas.map((l) => l.contaId)
}

// ---------------------------------------------------------------------------------------------
// Chaves e passadas (tabela global `configuracoes`)
// ---------------------------------------------------------------------------------------------

const CHAVE_LIGADO: Record<EmailDoVendedor, string> = {
  vendedor_parado: 'email_vendedor_parado',
  resumo_semanal: 'email_resumo_semanal',
}

/**
 * O e-mail está ligado? Ligado por padrão (sem linha em `configuracoes`). Para desligar sem
 * deploy, grave `desligada` na chave (`email_vendedor_parado` ou `email_resumo_semanal`):
 * nenhum novo entra na fila e os que estavam nela são descartados no envio.
 */
export async function emailDoVendedorLigado(
  d1: D1Database,
  qual: EmailDoVendedor,
): Promise<boolean> {
  const linha = await global(d1).primeiro(
    configuracoes,
    eq(configuracoes.chave, CHAVE_LIGADO[qual]),
  )
  return linha?.valor !== 'desligada'
}

/** Liga ou desliga um dos e-mails (para o painel ou um teste). */
export async function ligarEmailDoVendedor(
  d1: D1Database,
  qual: EmailDoVendedor,
  ligado: boolean,
  agora: Instante,
): Promise<void> {
  const valor = ligado ? 'ligada' : 'desligada'
  await global(d1)
    .inserir(configuracoes, { chave: CHAVE_LIGADO[qual], valor, atualizadoEm: agora })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } })
}

/**
 * Reserva a passada `nome` se a última foi há `intervaloMs` ou mais (ou nunca houve). Atômico: com
 * duas rotinas ao mesmo tempo, só uma ganha. A rotina de e-mail roda a cada minuto; isto faz a
 * escolha das contas rodar só de tempos em tempos.
 */
export async function passadaDevida(
  d1: D1Database,
  nome: string,
  intervaloMs: number,
  agora: Instante,
): Promise<boolean> {
  const chave = `passada:${nome}`
  const reservadas = await global(d1)
    .inserir(configuracoes, { chave, valor: String(agora), atualizadoEm: agora })
    .onConflictDoUpdate({
      target: configuracoes.chave,
      set: { valor: String(agora), atualizadoEm: agora },
      setWhere: lt(configuracoes.atualizadoEm, agora - intervaloMs + 1),
    })
    .returning()
  return reservadas.length > 0
}
