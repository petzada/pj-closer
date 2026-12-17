// Usuários da conta (RF2, RF3): o gestor e os responsáveis. Base da M0.3; o E1 (conta e papéis)
// completa o convite, o aceite e a guarda por papel. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, ne } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdUsuarioDaConta, PapelNaConta } from '../../../contratos/usuarios-da-conta'
import { daConta, type Linha } from '../../dono'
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
