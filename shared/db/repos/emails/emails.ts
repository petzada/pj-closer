// Repositório da fila de saída dos e-mails (T47) e dos alertas ao fundador.
//
// Cada aviso entra com uma chave que identifica o fato (`enfileirar`); a restrição única
// (`conta_id`, `chave`) faz o mesmo fato virar um e-mail só, por mais que se repita. Quem envia
// (módulo `email` do motor, `shared/email/envio.ts`) reserva a linha antes de mandar
// (`reservar`: `pendente` vira `enviando`), então dois envios simultâneos nunca mandam o mesmo
// e-mail. Uma reserva que ficou parada (o Worker caiu no meio) volta a valer depois de
// `TRAVA_DO_ENVIO_MS`, e a nova tentativa usa a mesma chave de idempotência no provedor.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or, type SQL } from 'drizzle-orm'
import type { AvisoDaAssinatura } from '../../../assinatura/estados'
import type { IdConta } from '../../../contratos/conta'
import type { DadosDoEmail, EntregaDoEmail, TipoDeEmail } from '../../../contratos/email'
import { MINUTO_MS, type Instante } from '../../../contratos/tempo'
import { daConta, entreContas, global, type Linha } from '../../dono'
import { alertasDaPlataforma, emails, usuarios } from '../../esquema'

export type Email = Linha<typeof emails>

/** Reserva de envio que passou disto sem terminar é considerada abandonada. */
export const TRAVA_DO_ENVIO_MS = 10 * MINUTO_MS

export interface PedidoDeEmail {
  tipo: TipoDeEmail
  chave: string
  dados?: DadosDoEmail | null
  /** Não sai antes disto. Padrão: agora. */
  enviarAPartirDe?: Instante
}

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

export function repositorioDeEmails(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  async function atualizar(id: string, valores: Partial<Email>, alem?: SQL) {
    const linhas = await escopo
      .atualizar(emails, valores, and(eq(emails.id, id), alem) as SQL)
      .returning()
    return (linhas[0] as Email | undefined) ?? null
  }

  return {
    /** Põe o aviso na fila. `false` se o mesmo fato já tinha virado e-mail (nada muda). */
    async enfileirar(pedido: PedidoDeEmail, agora: Instante): Promise<boolean> {
      const novas = await escopo
        .inserir(emails, {
          id: crypto.randomUUID(),
          tipo: pedido.tipo,
          chave: pedido.chave,
          dados: pedido.dados ?? null,
          enviarAPartirDe: pedido.enviarAPartirDe ?? agora,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      return novas.length > 0
    },

    async listar(): Promise<Email[]> {
      return escopo.selecionar(emails).orderBy(asc(emails.criadoEm))
    },

    obter(id: string): Promise<Email | null> {
      return escopo.primeiro(emails, eq(emails.id, id))
    },

    /**
     * Reserva o e-mail para enviar agora. `null` se outro envio já pegou (ou se já saiu). Uma
     * reserva parada há mais de `TRAVA_DO_ENVIO_MS` pode ser retomada.
     */
    reservar(id: string, agora: Instante): Promise<Email | null> {
      return atualizar(
        id,
        { estado: 'enviando', atualizadoEm: agora },
        or(
          eq(emails.estado, 'pendente'),
          and(eq(emails.estado, 'enviando'), lte(emails.atualizadoEm, agora - TRAVA_DO_ENVIO_MS)),
        ),
      )
    },

    marcarEnviado(id: string, idNoProvedor: string | null, agora: Instante) {
      return atualizar(id, {
        estado: 'enviado',
        idNoProvedor,
        erro: null,
        enviadoEm: agora,
        atualizadoEm: agora,
      })
    },

    /** O aviso não vale mais (o cliente pagou, o número voltou, a passagem foi assumida). */
    marcarDescartado(id: string, motivo: string, agora: Instante) {
      return atualizar(id, {
        estado: 'descartado',
        erro: motivo.slice(0, 300),
        atualizadoEm: agora,
      })
    },

    /** Falha que vale repetir: volta para a fila, para sair a partir de `proximaEm`. */
    devolver(id: string, tentativas: number, erro: string, proximaEm: Instante, agora: Instante) {
      return atualizar(id, {
        estado: 'pendente',
        tentativas,
        erro: erro.slice(0, 300),
        enviarAPartirDe: proximaEm,
        atualizadoEm: agora,
      })
    },

    marcarFalhou(id: string, tentativas: number, erro: string, agora: Instante) {
      return atualizar(id, {
        estado: 'falhou',
        tentativas,
        erro: erro.slice(0, 300),
        atualizadoEm: agora,
      })
    },

    /**
     * As últimas entregas gravadas da conta (aviso da MillionSend, #165), da mais nova para a mais
     * velha. Decidem a supressão dos e-mails de marketing (`shared/email/supressao.ts`).
     */
    async ultimasEntregas(
      limite: number,
    ): Promise<{ entrega: EntregaDoEmail; entregaEm: Instante }[]> {
      const linhas = await escopo
        .selecionarCampos(
          { entrega: emails.entrega, entregaEm: emails.entregaEm },
          emails,
          and(isNotNull(emails.entrega), isNotNull(emails.entregaEm)) as SQL,
        )
        .orderBy(desc(emails.entregaEm))
        .limit(limite)
      return linhas as { entrega: EntregaDoEmail; entregaEm: Instante }[]
    },

    /** A conta já marcou algum e-mail nosso como spam (aviso da MillionSend, #165)? */
    async reclamou(): Promise<boolean> {
      return (await escopo.contar(emails, eq(emails.entrega, 'reclamacao'))) > 0
    },

    /** O nome do login da conta. */
    async nomeDoUsuario(): Promise<string | null> {
      const usuario = await global(d1).primeiro(usuarios, eq(usuarios.id, contaId))
      return usuario?.nome?.trim() || null
    },

    /** O e-mail do login da conta (para onde vão os avisos). */
    async enderecoDoUsuario(): Promise<string | null> {
      const usuario = await global(d1).primeiro(usuarios, eq(usuarios.id, contaId))
      return usuario?.email?.trim() || null
    },
  }
}

/** E-mails prontos para sair, em todas as contas (rotina do módulo `email` do motor). */
export async function emailsParaEnviar(
  d1: D1Database,
  agora: Instante,
  limite = 20,
): Promise<Email[]> {
  return await entreContas(d1, 'envio dos e-mails pendentes (rotina do motor)')
    .selecionar(
      emails,
      or(
        and(eq(emails.estado, 'pendente'), lte(emails.enviarAPartirDe, agora)),
        and(eq(emails.estado, 'enviando'), lte(emails.atualizadoEm, agora - TRAVA_DO_ENVIO_MS)),
      ),
    )
    .orderBy(asc(emails.enviarAPartirDe))
    .limit(limite)
}

/**
 * Grava o resultado da entrega que o aviso da MillionSend trouxe (#165), achando o e-mail pelo id
 * no provedor. Aguenta repetição e ordem trocada: um aviso mais velho que o gravado não muda nada.
 * Devolve o e-mail (sem o endereço) ou `null` se o id não é de um e-mail da fila (alertas ao
 * fundador, e-mails de teste).
 */
export async function registrarEntregaDoEmail(
  d1: D1Database,
  aviso: { idNoProvedor: string; entrega: EntregaDoEmail; em: Instante },
): Promise<{ id: string; contaId: IdConta; tipo: TipoDeEmail } | null> {
  const escopo = entreContas(d1, 'aviso de entrega da MillionSend: resultado da entrega do e-mail')
  const [email] = await escopo
    .selecionarCampos(
      { id: emails.id, contaId: emails.contaId, tipo: emails.tipo },
      emails,
      eq(emails.idNoProvedor, aviso.idNoProvedor),
    )
    .limit(1)
  if (!email) return null
  await escopo.atualizar(
    emails,
    { entrega: aviso.entrega, entregaEm: aviso.em },
    and(
      eq(emails.id, email.id),
      or(isNull(emails.entregaEm), lte(emails.entregaEm, aviso.em)),
    ) as SQL,
  )
  return email as { id: string; contaId: IdConta; tipo: TipoDeEmail }
}

/**
 * Grava a abertura ou o clique que o aviso da MillionSend trouxe, achando o e-mail pelo id no
 * provedor. Guarda só o horário do primeiro: aviso repetido ou mais novo não muda nada, e um mais
 * velho que chega depois (ordem trocada) passa a valer como o primeiro. Não toca na `entrega` (nem,
 * portanto, na supressão). Devolve se o id é de um e-mail da fila.
 */
export async function registrarInteracaoComOEmail(
  d1: D1Database,
  aviso: { idNoProvedor: string; interacao: 'abertura' | 'clique'; em: Instante },
): Promise<boolean> {
  const escopo = entreContas(d1, 'aviso da MillionSend: abertura e clique do e-mail')
  const coluna = aviso.interacao === 'abertura' ? emails.abertoEm : emails.clicadoEm
  const valores = aviso.interacao === 'abertura' ? { abertoEm: aviso.em } : { clicadoEm: aviso.em }
  const [email] = await escopo
    .selecionarCampos({ id: emails.id }, emails, eq(emails.idNoProvedor, aviso.idNoProvedor))
    .limit(1)
  if (!email) return false
  await escopo.atualizar(
    emails,
    valores,
    and(eq(emails.id, email.id), or(isNull(coluna), gt(coluna, aviso.em))) as SQL,
  )
  return true
}

/**
 * Põe na fila os e-mails que uma mudança da assinatura pede (`avisos` da máquina de estados). Só a
 * falha de cobrança e o vencimento viram e-mail; os demais avisos ficam na plataforma. A chave usa
 * a data da nova tentativa (ou do vencimento): o mesmo fato nunca manda dois e-mails. Nunca lança:
 * o aviso é melhor-esforço e não pode derrubar a cobrança.
 */
export async function enfileirarAvisosDaAssinatura(
  d1: D1Database,
  contaId: IdConta,
  assinatura: { id: string; novaTentativaEm: Instante | null; vencidaEm: Instante | null },
  avisos: readonly AvisoDaAssinatura[],
  agora: Instante,
): Promise<void> {
  if (avisos.length === 0) return
  try {
    const repo = repositorioDeEmails(d1, contaId)
    for (const aviso of new Set(avisos)) {
      if (aviso === 'cobranca_falhou') {
        await repo.enfileirar(
          {
            tipo: 'cobranca_falhou',
            chave: `cobranca_falhou:${assinatura.id}:${assinatura.novaTentativaEm ?? agora}`,
            dados: { novaTentativaEm: assinatura.novaTentativaEm },
          },
          agora,
        )
      } else if (aviso === 'vencida') {
        await repo.enfileirar(
          {
            tipo: 'assinatura_vencida',
            chave: `vencida:${assinatura.id}:${assinatura.vencidaEm ?? agora}`,
            dados: { vencidaEm: assinatura.vencidaEm },
          },
          agora,
        )
      }
    }
  } catch (erro) {
    console.error('e-mail: não foi possível pôr o aviso da assinatura na fila', {
      evento: 'email_fila_falhou',
      contaId,
      avisos,
      erro: texto(erro),
    })
  }
}

/**
 * Os e-mails do vendedor adicional (seção 16): a cobrança recusada e o vencimento, com o nome do
 * vendedor. A chave usa a data da nova tentativa (ou do vencimento): o mesmo fato manda um e-mail
 * só. Nunca lança.
 */
export async function enfileirarAvisosDoAdicional(
  d1: D1Database,
  contaId: IdConta,
  adicional: {
    id: string
    vendedor: string
    vendedorId: string
    novaTentativaEm: Instante | null
    vencidoEm: Instante | null
  },
  avisos: readonly string[],
  agora: Instante,
): Promise<void> {
  if (avisos.length === 0) return
  try {
    const repo = repositorioDeEmails(d1, contaId)
    for (const aviso of new Set(avisos)) {
      if (aviso === 'cobranca_falhou') {
        await repo.enfileirar(
          {
            tipo: 'adicional_cobranca_falhou',
            chave: `adicional_cobranca_falhou:${adicional.id}:${adicional.novaTentativaEm ?? agora}`,
            dados: {
              adicionalId: adicional.id,
              vendedor: adicional.vendedor,
              novaTentativaEm: adicional.novaTentativaEm,
            },
          },
          agora,
        )
      } else if (aviso === 'vencido') {
        await repo.enfileirar(
          {
            tipo: 'adicional_vencido',
            chave: `adicional_vencido:${adicional.id}:${adicional.vencidoEm ?? agora}`,
            dados: {
              adicionalId: adicional.id,
              vendedor: adicional.vendedor,
              vendedorId: adicional.vendedorId,
              vencidaEm: adicional.vencidoEm,
            },
          },
          agora,
        )
      }
    }
  } catch (erro) {
    console.error('e-mail: não foi possível pôr o aviso do vendedor adicional na fila', {
      evento: 'email_fila_falhou',
      contaId,
      avisos,
      erro: texto(erro),
    })
  }
}

/** Põe um aviso na fila sem lançar (para os pontos de chamada do motor). `true` se entrou agora. */
export async function enfileirarSemFalhar(
  d1: D1Database,
  contaId: IdConta,
  pedido: PedidoDeEmail,
  agora: Instante,
): Promise<boolean> {
  try {
    return await repositorioDeEmails(d1, contaId).enfileirar(pedido, agora)
  } catch (erro) {
    console.error('e-mail: não foi possível pôr o aviso na fila', {
      evento: 'email_fila_falhou',
      contaId,
      tipo: pedido.tipo,
      erro: texto(erro),
    })
    return false
  }
}

// ---------------------------------------------------------------------------------------------
// Alertas ao fundador (tabela global)
// ---------------------------------------------------------------------------------------------

/** Registra o alerta. `true` só para quem gravou primeiro: é quem manda o e-mail. */
export async function registrarAlerta(
  d1: D1Database,
  chave: string,
  agora: Instante,
): Promise<boolean> {
  const novas = await global(d1)
    .inserir(alertasDaPlataforma, { chave, criadoEm: agora })
    .onConflictDoNothing()
    .returning()
  return novas.length > 0
}

export async function marcarAlertaEnviado(
  d1: D1Database,
  chave: string,
  agora: Instante,
): Promise<void> {
  await global(d1).atualizar(
    alertasDaPlataforma,
    { enviadoEm: agora },
    eq(alertasDaPlataforma.chave, chave),
  )
}

/** Desfaz o registro de um alerta que não saiu, para a próxima conferência tentar de novo. */
export async function desfazerAlerta(d1: D1Database, chave: string): Promise<void> {
  await global(d1).apagar(alertasDaPlataforma, eq(alertasDaPlataforma.chave, chave))
}
