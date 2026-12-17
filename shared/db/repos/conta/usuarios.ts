// Usuários da conta (RF2, RF3): o gestor e os responsáveis. Base da M0.3; o E1 (conta e papéis)
// completa o convite e o aceite. A visão do responsável vê e mexe só na própria linha, e o gestor
// que criou a conta não sai dela (E1.2); a guarda por papel está em `src/lib/sessao.ts` (M0.6). Fala
// com o banco por `daConta`, menos `vinculoAtivoDoLogin` e `vinculoInativoDoLogin`, que atravessam
// contas por `entreContas` e são de uso exclusivo da sessão (exceção registrada no AGENTS.md).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, isNull, ne, type SQL } from 'drizzle-orm'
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

/**
 * Quem olha (RF2): o gestor vê e mexe em todos os usuários da conta; o responsável só na própria
 * linha (ler e informar o WhatsApp dele). Mesmo formato de `visaoDaSessao` (`src/lib/sessao.ts`).
 */
export type VisaoDosUsuarios = { gestor: true } | { responsavelId: IdUsuarioDaConta }

/** Só o gestor faz isso (convidar, remover, criar a linha do gestor). */
export class SoOGestor extends Error {
  constructor() {
    super('Só o gestor da conta pode fazer isso.')
    this.name = 'SoOGestor'
  }
}

/** O gestor que criou a conta não sai dela: sem ele a conta fica sem dono. */
export class GestorPrincipalNaoSai extends Error {
  constructor() {
    super('O gestor que criou a conta não pode ser removido.')
    this.name = 'GestorPrincipalNaoSai'
  }
}

/**
 * Repositório dos usuários da conta. `visao` é a de quem pediu (`visaoDaSessao`); o padrão, o
 * gestor, é o da sessão, que acha a conta antes de saber o papel. Rota ou página com sessão passa
 * sempre a visão da sessão.
 */
export function repositorioDeUsuariosDaConta(
  d1: D1Database,
  contaId: IdConta,
  visao: VisaoDosUsuarios = { gestor: true },
) {
  const escopo = daConta(d1, contaId)
  const gestor = 'gestor' in visao

  /** Na visão do responsável, só a linha dele. */
  function daVisao(onde?: SQL): SQL | undefined {
    if (gestor) return onde
    return and(eq(usuariosDaConta.id, visao.responsavelId), onde)
  }

  function exigirGestor(): void {
    if (!gestor) throw new SoOGestor()
  }

  return {
    /** Todos menos os removidos (o responsável só se vê), do mais antigo ao mais novo. */
    async listar(): Promise<UsuarioDaConta[]> {
      return escopo
        .selecionar(usuariosDaConta, daVisao(ne(usuariosDaConta.estado, 'removido')))
        .orderBy(asc(usuariosDaConta.criadoEm))
    },

    async obter(id: IdUsuarioDaConta): Promise<UsuarioDaConta | null> {
      return escopo.primeiro(usuariosDaConta, daVisao(eq(usuariosDaConta.id, id)))
    },

    /** O usuário da conta ligado a um login (`user.id`), se houver e não estiver removido. */
    async doLogin(usuarioId: string): Promise<UsuarioDaConta | null> {
      return escopo.primeiro(
        usuariosDaConta,
        daVisao(
          and(eq(usuariosDaConta.usuarioId, usuarioId), ne(usuariosDaConta.estado, 'removido')),
        ),
      )
    },

    /**
     * A linha do gestor que criou a conta (id e login iguais aos da conta), criada se ainda não
     * existe: a migration 0002 criou para as contas de antes dela, e `garantirConta` ainda não cria
     * para as novas (#105). Devolve a linha como está (pode estar `removido`, de antes da trava),
     * ou `null` se não deu para criar (o e-mail já está na conta).
     */
    async garantirGestorPrincipal(
      dados: { nome: string | null; email: string },
      agora: Instante,
    ): Promise<UsuarioDaConta | null> {
      exigirGestor()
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

    /**
     * Grava o convite (só o gestor convida), de responsável ou de outro gestor (decisão do
     * fundador, E1.3). `null` se o e-mail já está na conta.
     */
    async convidar(convite: NovoConvite, agora: Instante): Promise<UsuarioDaConta | null> {
      exigirGestor()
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

    /**
     * Reenvia o convite (só o gestor): troca o hash do link e recomeça o prazo de 7 dias. Só para
     * quem ainda está `convidado`; o link antigo deixa de valer.
     */
    async renovarConvite(
      id: IdUsuarioDaConta,
      conviteHash: string,
      agora: Instante,
    ): Promise<UsuarioDaConta | null> {
      exigirGestor()
      const [linha] = await escopo
        .atualizar(
          usuariosDaConta,
          { conviteHash, convidadoEm: agora, atualizadoEm: agora },
          and(eq(usuariosDaConta.id, id), eq(usuariosDaConta.estado, 'convidado')),
        )
        .returning()
      return (linha as UsuarioDaConta | undefined) ?? null
    },

    /** Informa o WhatsApp do usuário (RF3): o gestor de qualquer um, o responsável só o dele. */
    async definirWhatsapp(
      id: IdUsuarioDaConta,
      whatsapp: string,
      agora: Instante,
    ): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          usuariosDaConta,
          { whatsapp, atualizadoEm: agora },
          daVisao(eq(usuariosDaConta.id, id)),
        )
        .returning({ id: usuariosDaConta.id })
      return linhas.length > 0
    },

    /**
     * Tira o usuário da conta (só o gestor). A linha fica (os desfechos dele continuam apontando
     * para ela). O gestor que criou a conta nunca sai (`GestorPrincipalNaoSai`), e a escrita também
     * o exclui: a conta sempre tem um gestor ativo.
     */
    async remover(id: IdUsuarioDaConta, agora: Instante): Promise<boolean> {
      exigirGestor()
      const principal = gestorPrincipalDa(contaId)
      if (id === principal) throw new GestorPrincipalNaoSai()
      const linhas = await escopo
        .atualizar(
          usuariosDaConta,
          { estado: 'removido', removidoEm: agora, conviteHash: null, atualizadoEm: agora },
          and(
            eq(usuariosDaConta.id, id),
            ne(usuariosDaConta.id, principal),
            ne(usuariosDaConta.estado, 'removido'),
          ),
        )
        .returning({ id: usuariosDaConta.id })
      return linhas.length > 0
    },
  }
}

/**
 * Resultado do aceite do convite:
 * - `aceito`: o login ficou ativo na conta (também quando já estava, ao abrir o link de novo);
 * - `invalido`: o link não é de convite pendente desta conta (trocado, reenviado, removido);
 * - `vencido`: passou do prazo; o gestor reenvia;
 * - `outro_email`: o login não é o e-mail convidado;
 * - `login_em_outra_conta`: o login já está ativo em outra conta (uma conta por login).
 */
export type AceiteDoConvite =
  'aceito' | 'invalido' | 'vencido' | 'outro_email' | 'login_em_outra_conta'

/** O erro do D1 é o índice único de um login por conta (`usuarios_da_conta_usuario_uq`). */
function violouLoginUnico(erro: unknown): boolean {
  for (let atual = erro, voltas = 0; atual && voltas < 5; voltas++) {
    const mensagem = atual instanceof Error ? atual.message : String(atual)
    if (/UNIQUE constraint failed: usuarios_da_conta\.usuario_id/i.test(mensagem)) return true
    atual = atual instanceof Error ? atual.cause : null
  }
  return false
}

/** O convite do link na conta, só lido: a tela de confirmação mostra antes de aceitar. */
export type ConviteLido =
  | { situacao: 'aceito'; usuario: UsuarioDaConta }
  | { situacao: 'pendente'; convite: UsuarioDaConta }
  | { situacao: 'invalido' | 'vencido' | 'outro_email' }

/**
 * Lê o convite do link na conta, sem gravar nada (`daConta`: o convidado ainda não é da conta).
 * `aceito` quando o login já está ativo nela (abriu o link de novo depois de aceitar).
 */
export async function conviteNaConta(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    conviteHash: string
    login: string
    emailDoLogin: string
    vencido: (convidadoEm: Instante | null) => boolean
  },
): Promise<ConviteLido> {
  const escopo = daConta(d1, contaId)
  const jaAtivo = await escopo.primeiro(
    usuariosDaConta,
    and(eq(usuariosDaConta.usuarioId, dados.login), eq(usuariosDaConta.estado, 'ativo')),
  )
  if (jaAtivo) return { situacao: 'aceito', usuario: jaAtivo as UsuarioDaConta }

  const convite = (await escopo.primeiro(
    usuariosDaConta,
    and(
      eq(usuariosDaConta.conviteHash, dados.conviteHash),
      eq(usuariosDaConta.estado, 'convidado'),
    ),
  )) as UsuarioDaConta | undefined
  if (!convite) return { situacao: 'invalido' }
  if (dados.vencido(convite.convidadoEm)) return { situacao: 'vencido' }
  if (convite.email !== dados.emailDoLogin.trim().toLowerCase()) return { situacao: 'outro_email' }
  return { situacao: 'pendente', convite }
}

/**
 * Aceite do convite (RF3) na conta do link, por `daConta`: o convidado ainda não é da conta, então
 * não há visão. Grava `usuario_id`, `estado = 'ativo'` e `aceito_em` numa escrita só, condicionada
 * ao convite pendente com o mesmo hash, e apaga o hash (o link vale uma vez). O prazo vem de fora
 * (`conviteVencido`, `shared/conta/convite.ts`).
 */
export async function aceitarConviteComPapel(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    conviteHash: string
    /** Login autenticado (`user.id`). */
    login: string
    /** E-mail do login, para conferir com o do convite. */
    emailDoLogin: string
    vencido: (convidadoEm: Instante | null) => boolean
  },
  agora: Instante,
): Promise<{ resultado: AceiteDoConvite; papel: PapelNaConta | null }> {
  const escopo = daConta(d1, contaId)
  const lido = await conviteNaConta(d1, contaId, dados)
  if (lido.situacao === 'aceito') return { resultado: 'aceito', papel: lido.usuario.papel }
  if (lido.situacao !== 'pendente') return { resultado: lido.situacao, papel: null }
  const { convite } = lido

  // Outro pedido (o mesmo botão tocado duas vezes, duas abas) pode ter aceitado no meio: relê e, se
  // o login já está ativo nesta conta, o aceite valeu.
  async function releitura(
    senao: AceiteDoConvite,
  ): Promise<{ resultado: AceiteDoConvite; papel: PapelNaConta | null }> {
    const ativo = await escopo.primeiro(
      usuariosDaConta,
      and(eq(usuariosDaConta.usuarioId, dados.login), eq(usuariosDaConta.estado, 'ativo')),
    )
    return ativo
      ? { resultado: 'aceito', papel: (ativo as UsuarioDaConta).papel }
      : { resultado: senao, papel: null }
  }

  try {
    const linhas = await escopo
      .atualizar(
        usuariosDaConta,
        {
          usuarioId: dados.login,
          estado: 'ativo',
          aceitoEm: agora,
          conviteHash: null,
          atualizadoEm: agora,
        },
        and(
          eq(usuariosDaConta.id, convite.id),
          eq(usuariosDaConta.estado, 'convidado'),
          eq(usuariosDaConta.conviteHash, dados.conviteHash),
        ),
      )
      .returning({ id: usuariosDaConta.id })
    if (linhas.length > 0) return { resultado: 'aceito', papel: convite.papel }
    return releitura('invalido')
  } catch (erro) {
    if (violouLoginUnico(erro)) return releitura('login_em_outra_conta')
    throw erro
  }
}

/** Como `aceitarConviteComPapel`, só com o resultado. */
export async function aceitarConviteNaConta(
  ...argumentos: Parameters<typeof aceitarConviteComPapel>
): Promise<AceiteDoConvite> {
  return (await aceitarConviteComPapel(...argumentos)).resultado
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
 * O que o login tem fora das contas ativas: `removido` (saiu de alguma conta) ou `convidado`
 * (convite ligado ao login, ainda não ativo), nesta ordem de prioridade, ou `null`. Sem índice
 * (varre a tabela): só a sessão chama, e só para o login que não tem conta própria nem linha ativa
 * (o primeiro acesso ou quem foi removido).
 */
export async function vinculoInativoDoLogin(
  d1: D1Database,
  usuarioId: string,
): Promise<'removido' | 'convidado' | null> {
  if (!usuarioId) return null
  const linhas = await entreContas(d1, 'sessão: o próprio login fora das contas ativas')
    .selecionarCampos(
      { estado: usuariosDaConta.estado },
      usuariosDaConta,
      and(eq(usuariosDaConta.usuarioId, usuarioId), ne(usuariosDaConta.estado, 'ativo')),
    )
    .limit(10)
  if (linhas.some((linha) => linha.estado === 'removido')) return 'removido'
  return linhas.length > 0 ? 'convidado' : null
}
