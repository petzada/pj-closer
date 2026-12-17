// Usuários da conta (RF2, RF3): o gestor e os responsáveis. Base da M0.3; o E1 (conta e papéis)
// completa o convite, o aceite e a guarda por papel. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import {
  gestorPrincipalDa,
  type IdUsuarioDaConta,
  type PapelNaConta,
} from '../../../contratos/usuarios-da-conta'
import { daConta, entreContas, type Linha } from '../../dono'
import { usuariosDaConta } from '../../esquema'

export type UsuarioDaConta = Linha<typeof usuariosDaConta>

export interface NovoConvite {
  email: string
  papel: PapelNaConta
  /** Hash (SHA-256) do token do link; o token em claro nunca vem para cá. */
  conviteHash: string
}

export function repositorioDeUsuariosDaConta(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /** Todos menos os removidos, do mais antigo ao mais novo. */
    async listar(): Promise<UsuarioDaConta[]> {
      return escopo
        .selecionar(usuariosDaConta, ne(usuariosDaConta.estado, 'removido'))
        .orderBy(asc(usuariosDaConta.criadoEm))
    },

    async obter(id: IdUsuarioDaConta): Promise<UsuarioDaConta | null> {
      return escopo.primeiro(usuariosDaConta, eq(usuariosDaConta.id, id))
    },

    /** O usuário da conta ligado a um login (`user.id`), se houver e não estiver removido. */
    async doLogin(usuarioId: string): Promise<UsuarioDaConta | null> {
      return escopo.primeiro(
        usuariosDaConta,
        and(eq(usuariosDaConta.usuarioId, usuarioId), ne(usuariosDaConta.estado, 'removido')),
      )
    },

    /**
     * A linha do gestor que criou a conta (id e login iguais aos da conta), criada se ainda não
     * existe: a migration 0002 criou para as contas de antes dela, e `garantirConta` ainda não cria
     * para as novas. Devolve a linha como está (pode estar `removido`), ou `null` se não deu para
     * criar (o e-mail já está na conta).
     */
    async garantirGestorPrincipal(
      dados: { nome: string | null; email: string },
      agora: Instante,
    ): Promise<UsuarioDaConta | null> {
      const id = gestorPrincipalDa(contaId)
      const existente = await escopo.primeiro(usuariosDaConta, eq(usuariosDaConta.id, id))
      if (existente) return existente
      await escopo
        .inserir(usuariosDaConta, {
          id,
          usuarioId: contaId,
          papel: 'gestor',
          nome: dados.nome,
          email: dados.email.trim().toLowerCase(),
          estado: 'ativo',
          aceitoEm: agora,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
      return escopo.primeiro(usuariosDaConta, eq(usuariosDaConta.id, id))
    },

    /** Grava o convite. `null` se o e-mail já está na conta. */
    async convidar(convite: NovoConvite, agora: Instante): Promise<UsuarioDaConta | null> {
      const [linha] = await escopo
        .inserir(usuariosDaConta, {
          id: crypto.randomUUID() as IdUsuarioDaConta,
          papel: convite.papel,
          email: convite.email.trim().toLowerCase(),
          conviteHash: convite.conviteHash,
          estado: 'convidado',
          convidadoEm: agora,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      return linha ?? null
    },

    /** Informa o WhatsApp do usuário (RF3). Só dígitos, com DDI. */
    async definirWhatsapp(
      id: IdUsuarioDaConta,
      whatsapp: string,
      agora: Instante,
    ): Promise<boolean> {
      const linhas = await escopo
        .atualizar(usuariosDaConta, { whatsapp, atualizadoEm: agora }, eq(usuariosDaConta.id, id))
        .returning({ id: usuariosDaConta.id })
      return linhas.length > 0
    },

    /** Tira o usuário da conta. A linha fica (os desfechos dele continuam apontando para ela). */
    async remover(id: IdUsuarioDaConta, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          usuariosDaConta,
          { estado: 'removido', removidoEm: agora, conviteHash: null, atualizadoEm: agora },
          and(eq(usuariosDaConta.id, id), ne(usuariosDaConta.estado, 'removido')),
        )
        .returning({ id: usuariosDaConta.id })
      return linhas.length > 0
    },
  }
}

// Os dois abaixo atravessam contas: é por eles que a sessão (`src/lib/sessao.ts`) descobre a conta de
// quem entrou, antes de saber qual é. A única chave é o login já autenticado, então ninguém lê
// linha de outra pessoa. Não use para mais nada.

/**
 * A linha ativa de um login (`user.id`), em qualquer conta. Há no máximo uma (índice único
 * `usuarios_da_conta_usuario_uq`, que esta consulta usa).
 */
export async function vinculoAtivoDoLogin(
  d1: D1Database,
  usuarioId: string,
): Promise<UsuarioDaConta | null> {
  if (!usuarioId) return null
  const [linha] = await entreContas(d1, 'sessão: a conta do próprio login')
    .selecionar(
      usuariosDaConta,
      and(
        eq(usuariosDaConta.usuarioId, usuarioId),
        isNull(usuariosDaConta.removidoEm),
        eq(usuariosDaConta.estado, 'ativo'),
      ),
    )
    .limit(1)
  return linha ?? null
}

/**
 * O login foi removido de alguma conta. Sem índice (varre a tabela): só a sessão chama, e só para
 * o login que ainda não tem conta (o primeiro acesso ou quem foi removido).
 */
export async function removidoDeAlgumaConta(d1: D1Database, usuarioId: string): Promise<boolean> {
  if (!usuarioId) return false
  const quantas = await entreContas(d1, 'sessão: o próprio login removido').contar(
    usuariosDaConta,
    and(eq(usuariosDaConta.usuarioId, usuarioId), eq(usuariosDaConta.estado, 'removido')),
  )
  return quantas > 0
}
