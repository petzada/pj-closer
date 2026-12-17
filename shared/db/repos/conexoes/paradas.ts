// Conexões paradas: instâncias do WhatsMiau que saem para não serem cobradas sem uso (decisão do
// fundador, 27/11/2026). O WhatsMiau cobra por instância existente; voltar é conectar de novo em
// `/numero`, numa instância nova. Quem remove é a rotina de manutenção do motor
// (`motor/src/manutencao/instancias-paradas.ts`), sem aviso ao usuário.
//
// As regras valem por conexão e por VENDEDOR (decisões, seção 16, "Instâncias e remoção"):
// - quem cancelou a assinatura e ainda está no período pago: a conexão do vendedor PRINCIPAL, 3
//   dias depois do cancelamento e 3 dias sem uso do principal (as exceções da conta do fundador, da
//   isenta e do trial valem só para ele);
// - vendedor adicional cancelado no período pago (regra 1): a conexão dele, 3 dias depois do
//   cancelamento e 3 dias sem uso DAQUELE vendedor (login e uso dos outros vendedores não contam;
//   vaga liberada pelo fundador não entra aqui);
// - conexão fora do ar há 7 dias, de qualquer conta e vendedor (regra 2).
// Depois do período pago de quem cancelou vale a regra do vencimento (7 dias, pelos Termos), em
// `conexoesParaRemover` (`shared/db/repos/assinaturas`); o fim do vendedor adicional (vencimento,
// fim do período, reembolso) é de `shared/vendedores/encerramento.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, isNull, lte, ne, sql, type SQL } from 'drizzle-orm'
import { CONEXAO_FORA_DO_AR_MS, OCIOSIDADE_DE_QUEM_CANCELOU_MS } from '../../../assinatura/plano'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { EstadoDaConexao } from '../../../contratos/whatsapp'
import type { Instante } from '../../../contratos/tempo'
import { entreContas } from '../../dono'
import { conexoes } from '../../esquema'

export interface ConexaoParada {
  contaId: IdConta
  /** O vendedor da conexão. */
  vendedorId: IdVendedor
  conexaoId: string
  instancia: string
  estado: EstadoDaConexao
}

const CAMPOS = {
  contaId: conexoes.contaId,
  vendedorId: conexoes.vendedorId,
  conexaoId: conexoes.id,
  instancia: conexoes.instancia,
  estado: conexoes.estado,
}

/**
 * Condição de "sem uso desde `corte`" do VENDEDOR da conexão. Conta como uso: envio feito por ele,
 * mensagem numa conversa dele (de qualquer lado), campanha dele criada, a conexão criada ou
 * conectada pela primeira vez e retomada de campanha ativa dele com a vez nos 3 dias em volta de
 * agora, com o número conectado (vai sair). `comLogin`: a conta aberta no app
 * (`contas.ultimo_acesso_em`: inclui ler o QR code em `/numero`) também conta (só para o principal).
 * `comPedidoDeConexao`: a conexão fora do ar mexida (pedido de conexão, QR code novo) também conta
 * (o adicional cancelado; seção 16, regra 1).
 *
 * Não contam: `atualizado_em` e `reconectada_em` da conexão conectada, que o WhatsMiau regrava a
 * cada queda e volta rápida (várias por semana, em todas as contas), o que segurava a instância de
 * quem cancelou para sempre; envio pendente sem vez marcada, que fica parado quando a campanha não
 * anda; e campanha com estado `ativa` sozinha, que não sai desse estado quando o estoque acaba.
 */
function semUsoDoVendedorDesde(
  corte: Instante,
  agora: Instante,
  opcoes: { comLogin: boolean; comPedidoDeConexao: boolean },
): SQL {
  const ate = agora + OCIOSIDADE_DE_QUEM_CANCELOU_MS
  const vendedor = conexoes.vendedorId
  return and(
    lte(conexoes.criadoEm, corte),
    sql`coalesce(${conexoes.conectadaEm}, 0) <= ${corte}`,
    opcoes.comLogin
      ? sql`not exists (select 1 from contas ct where ct.id = ${conexoes.contaId}
      and ct.ultimo_acesso_em > ${corte})`
      : undefined,
    opcoes.comPedidoDeConexao
      ? sql`not (${conexoes.estado} <> 'conectada' and ${conexoes.atualizadoEm} > ${corte})`
      : undefined,
    sql`not exists (select 1 from fila_de_envio f
      where f.conta_id = ${conexoes.contaId} and f.vendedor_id = ${vendedor}
        and f.enviado_em > ${corte})`,
    sql`not exists (select 1 from mensagens m join conversas cv on cv.id = m.conversa_id
      where m.conta_id = ${conexoes.contaId} and cv.vendedor_id = ${vendedor}
        and m.criado_em > ${corte})`,
    sql`not exists (select 1 from campanhas k
      where k.conta_id = ${conexoes.contaId} and k.vendedor_id = ${vendedor}
        and k.criado_em > ${corte})`,
    sql`not (${conexoes.estado} = 'conectada' and exists (select 1 from fila_de_envio f
      join campanhas k on k.id = f.campanha_id
      where f.conta_id = ${conexoes.contaId} and f.vendedor_id = ${vendedor}
        and f.estado = 'pendente' and k.estado = 'ativa'
        and f.nao_antes_de > ${corte} and f.nao_antes_de <= ${ate}))`,
  ) as SQL
}

/**
 * Conexão viva do vendedor PRINCIPAL de quem cancelou e ainda está no período pago (assinatura
 * ativa ou em nova tentativa com `cancelada_em`), com o cancelamento há 3 dias ou mais e 3 dias sem
 * uso do principal (ou login na conta). Ficam de fora a conta do fundador, a isenta e a com trial em
 * vigor. `contaId` restringe a uma conta (para conferir de novo antes de remover).
 */
export async function conexoesOciosasDeQuemCancelou(
  d1: D1Database,
  agora: Instante,
  opcoes: { limite?: number; contaId?: IdConta } = {},
): Promise<ConexaoParada[]> {
  const corte = agora - OCIOSIDADE_DE_QUEM_CANCELOU_MS
  return entreContas(d1, 'rotina de conexões paradas: quem cancelou e não usa há 3 dias')
    .selecionarCampos(
      CAMPOS,
      conexoes,
      and(
        isNull(conexoes.removidaEm),
        sql`${conexoes.vendedorId} = ${conexoes.contaId}`,
        opcoes.contaId ? sql`${conexoes.contaId} = ${opcoes.contaId}` : undefined,
        sql`exists (select 1 from assinaturas a where a.conta_id = ${conexoes.contaId}
          and a.meio <> 'isenta' and a.estado in ('ativa', 'em_tentativa')
          and a.cancelada_em is not null and a.cancelada_em <= ${corte})`,
        sql`exists (select 1 from contas ct where ct.id = ${conexoes.contaId}
          and ct.papel <> 'fundador' and (ct.trial_ate is null or ct.trial_ate <= ${agora}))`,
        semUsoDoVendedorDesde(corte, agora, { comLogin: true, comPedidoDeConexao: false }),
      ),
    )
    .orderBy(asc(conexoes.atualizadoEm))
    .limit(opcoes.limite ?? 50)
}

/**
 * Seção 16, regra 1: conexão viva de vendedor adicional cancelado (`cancelado_em`) e ainda no
 * período pago, com o cancelamento há 3 dias ou mais e 3 dias sem uso DAQUELE vendedor. Login na
 * conta e uso dos outros vendedores não contam. As exceções da conta (fundador, isenta, trial) não
 * valem aqui, e a vaga liberada pelo fundador fica de fora (só cai na conexão fora do ar).
 * `conexaoId` restringe a uma conexão (para conferir de novo antes de remover).
 */
export async function conexoesOciosasDeAdicionalCancelado(
  d1: D1Database,
  agora: Instante,
  opcoes: { limite?: number; conexaoId?: string } = {},
): Promise<ConexaoParada[]> {
  const corte = agora - OCIOSIDADE_DE_QUEM_CANCELOU_MS
  return entreContas(d1, 'rotina de conexões paradas: vendedor adicional cancelado e sem uso')
    .selecionarCampos(
      CAMPOS,
      conexoes,
      and(
        isNull(conexoes.removidaEm),
        opcoes.conexaoId ? sql`${conexoes.id} = ${opcoes.conexaoId}` : undefined,
        sql`exists (select 1 from adicionais a where a.conta_id = ${conexoes.contaId}
          and a.vendedor_id = ${conexoes.vendedorId} and a.origem = 'paga'
          and a.estado in ('ativo', 'em_tentativa')
          and a.cancelado_em is not null and a.cancelado_em <= ${corte})`,
        semUsoDoVendedorDesde(corte, agora, { comLogin: false, comPedidoDeConexao: true }),
      ),
    )
    .orderBy(asc(conexoes.atualizadoEm))
    .limit(opcoes.limite ?? 50)
}

/**
 * Conexões vivas fora do ar há 7 dias, de qualquer conta: estado diferente de `conectada` e nada
 * mudou nelas desde então (criação, conexão, queda, QR code novo ou pedido de conexão em
 * `/numero`, que regrava `atualizado_em`). Quem remove confere antes com o provedor: o banco às
 * vezes marca "desconectada" com a sessão aberta.
 */
export async function conexoesForaDoAr(
  d1: D1Database,
  agora: Instante,
  limite = 50,
): Promise<ConexaoParada[]> {
  const corte = agora - CONEXAO_FORA_DO_AR_MS
  return entreContas(d1, 'rotina de conexões paradas: fora do ar há 7 dias')
    .selecionarCampos(
      CAMPOS,
      conexoes,
      and(
        isNull(conexoes.removidaEm),
        ne(conexoes.estado, 'conectada'),
        sql`max(${conexoes.criadoEm}, ${conexoes.atualizadoEm},
          coalesce(${conexoes.conectadaEm}, 0), coalesce(${conexoes.reconectadaEm}, 0),
          coalesce(${conexoes.desconectadaEm}, 0)) <= ${corte}`,
      ),
    )
    .orderBy(asc(conexoes.atualizadoEm))
    .limit(limite)
}
