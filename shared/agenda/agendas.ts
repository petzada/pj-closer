// O que o E6 grava nas agendas conectadas além da conexão (`shared/db/repos/agendas`): a renovação
// do acesso, a falha passageira e a queda (`expirada`). Fala com o banco só por `daConta`; a lista
// de conferência da rotina do motor atravessa contas por `entreContas`. O token chega aqui já
// cifrado e nunca vai para log.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, isNull, lte } from 'drizzle-orm'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { IdUsuarioDaConta } from '../contratos/usuarios-da-conta'
import { daConta, entreContas } from '../db/dono'
import { agendasConectadas } from '../db/esquema'
import type { AgendaConectada } from '../db/repos/agendas/agendas'

/** Texto de erro gravado na agenda: curto, sem token. */
function resumoDoErro(erro: string): string {
  return erro.slice(0, 300)
}

export function repositorioDaAgendaGoogle(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /** A agenda viva (não removida) do responsável, em qualquer estado. */
    async doResponsavel(responsavelId: IdUsuarioDaConta): Promise<AgendaConectada | null> {
      return escopo.primeiro(
        agendasConectadas,
        and(
          eq(agendasConectadas.responsavelId, responsavelId),
          eq(agendasConectadas.provedor, 'google'),
          isNull(agendasConectadas.removidaEm),
        ),
      )
    },

    /**
     * O acesso foi renovado: limpa o erro e marca a conferência (`atualizadoEm`). Com um token de
     * renovação novo do Google, ele substitui o antigo. Só vale para a agenda ainda conectada.
     */
    async registrarRenovacao(
      id: string,
      novoTokenCifrado: string | null,
      agora: Instante,
    ): Promise<void> {
      await escopo.atualizar(
        agendasConectadas,
        {
          erro: null,
          atualizadoEm: agora,
          ...(novoTokenCifrado ? { tokenCifrado: novoTokenCifrado } : {}),
        },
        and(
          eq(agendasConectadas.id, id),
          eq(agendasConectadas.estado, 'conectada'),
          isNull(agendasConectadas.removidaEm),
        ),
      )
    },

    /** Falha passageira (Google fora, configuração): a agenda segue conectada, com o erro anotado. */
    async registrarFalha(id: string, erro: string, agora: Instante): Promise<void> {
      await escopo.atualizar(
        agendasConectadas,
        { erro: resumoDoErro(erro), atualizadoEm: agora },
        and(eq(agendasConectadas.id, id), isNull(agendasConectadas.removidaEm)),
      )
    },

    /**
     * A conexão caiu (o Google não aceita mais o acesso). `true` só para quem fez a passagem de
     * `conectada` para `expirada`: é ele quem avisa o responsável, uma vez.
     */
    async marcarExpirada(id: string, erro: string, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          agendasConectadas,
          {
            estado: 'expirada',
            expiradaEm: agora,
            erro: resumoDoErro(erro),
            atualizadoEm: agora,
          },
          and(
            eq(agendasConectadas.id, id),
            eq(agendasConectadas.estado, 'conectada'),
            isNull(agendasConectadas.removidaEm),
          ),
        )
        .returning({ id: agendasConectadas.id })
      return linhas.length > 0
    },
  }
}

/**
 * Agendas conectadas sem conferência desde `antesDe` (rotina do motor: renova o acesso uma vez por
 * dia para descobrir a queda antes de um lead precisar de horário). As mais antigas primeiro.
 */
export async function agendasParaConferir(
  d1: D1Database,
  antesDe: Instante,
  limite: number,
): Promise<AgendaConectada[]> {
  return entreContas(d1, 'rotina da agenda: conferir as conexões do Google de todas as contas')
    .selecionar(
      agendasConectadas,
      and(
        eq(agendasConectadas.estado, 'conectada'),
        isNull(agendasConectadas.removidaEm),
        lte(agendasConectadas.atualizadoEm, antesDe),
      ),
    )
    .orderBy(asc(agendasConectadas.atualizadoEm), asc(agendasConectadas.id))
    .limit(limite)
}
