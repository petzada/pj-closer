// Repositório de contas. É também o exemplo de como todo repositório de tabela de cliente é
// escrito: recebe o D1 e a conta, e só fala com o banco por `daConta` (ver `shared/db/dono.ts`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, isNull, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm'
import {
  ETAPAS_DO_ONBOARDING,
  idConta,
  type EtapaDoOnboarding,
  type IdConta,
  type JanelaDeEnvio,
  type OrigemDaConta,
} from '../../../contratos/conta'
import { gestorPrincipalDa } from '../../../contratos/usuarios-da-conta'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { errosDaJanela } from '../../../regras/janela'
import { normalizarCelular } from '../../../regras/telefone'
import { daConta, global, type Linha } from '../../dono'
import { contas, usuarios, usuariosDaConta, vendedores } from '../../esquema'
import { repositorioDeVendedores, type Vendedor } from '../vendedores/vendedores'

export type Conta = Linha<typeof contas>

/**
 * A conta já passou do passo de contato (dias e horário de envio). Desde 25/11/2026 o passo vem
 * depois do pagamento e grava `contatoConfirmadoEm` (hoje no vendedor principal); quem informou o
 * contato no fluxo antigo tem o WhatsApp pessoal gravado ou a etapa `conexao`/`busca` (e a
 * migration 0028 também marcou essas).
 */
export function contatoConfirmado(
  conta: Pick<Conta, 'whatsappPessoal' | 'onboardingEtapa'>,
  principal: Pick<Vendedor, 'contatoConfirmadoEm'> | null,
): boolean {
  return (
    (principal?.contatoConfirmadoEm ?? null) !== null ||
    Boolean(conta.whatsappPessoal) ||
    conta.onboardingEtapa === 'conexao' ||
    conta.onboardingEtapa === 'busca'
  )
}

/**
 * Até quanto tempo depois do cadastro uma visita ainda conta como a origem da conta que nasceu sem
 * ela. Visita posterior a isso é de quem já é cliente: não diz de onde a conta veio.
 */
export const JANELA_DA_ORIGEM_ATRASADA_MS = 24 * 60 * 60 * 1000

/** A origem que chegou depois preenche a conta que nasceu sem? Só a visita da época do cadastro. */
export function origemAtrasada(
  conta: Pick<Conta, 'origem' | 'criadoEm'>,
  origem: OrigemDaConta | null,
): origem is OrigemDaConta {
  return (
    conta.origem === null &&
    origem !== null &&
    origem.visitaEm <= conta.criadoEm + JANELA_DA_ORIGEM_ATRASADA_MS
  )
}

/**
 * Devolve a conta do usuário logado, criando-a no primeiro acesso. O usuário mais antigo do login
 * é o fundador (opera o painel administrativo e não é cobrado); os demais são clientes.
 * `origem` (a primeira visita, lida do cookie) é gravada na criação: conta que já existe nunca
 * tem a origem trocada. A exceção é a conta que nasceu sem origem: a primeira origem válida da época
 * do cadastro (`origemAtrasada`) a preenche.
 *
 * A conta nova nasce no mesmo lote com o vendedor principal e com a linha do gestor que a criou em
 * `usuarios_da_conta` (RF2; id `gestorPrincipalDa`), com o nome e o e-mail do login. Conta antiga
 * sem essa linha ganha a sua na sessão (`garantirGestorPrincipal`, em `repos/conta/usuarios`).
 */
export async function garantirConta(
  d1: D1Database,
  usuarioId: string,
  agora: number,
  origem: OrigemDaConta | null = null,
): Promise<Conta> {
  const contaId = idConta(usuarioId)
  const escopo = daConta(d1, contaId)
  const existente = await escopo.primeiro(contas)
  if (existente) {
    if (!origemAtrasada(existente, origem)) return existente
    // A conta nasceu sem origem (o cookie não chegou no pedido que a criou: login aberto em outro
    // navegador, cookie que ainda não existia), e uma origem da época do cadastro chegou agora.
    await escopo.atualizar(contas, { origem, atualizadoEm: agora }, isNull(contas.origem))
    return { ...existente, origem }
  }

  const [maisAntigo] = await global(d1)
    .selecionar(usuarios)
    .orderBy(asc(usuarios.criadoEm), asc(usuarios.id))
    .limit(1)
  const login = await global(d1).primeiro(usuarios, eq(usuarios.id, usuarioId))
  if (!login) throw new Error('Não foi possível criar a conta: o login não existe.')
  // O vendedor principal nasce com a conta, no mesmo lote: sem ele a conta não confirma a janela nem
  // grava o perfil, e quem já tem conta não passa mais por aqui.
  await escopo.lote([
    escopo
      .inserir(contas, {
        papel: maisAntigo?.id === usuarioId ? 'fundador' : 'cliente',
        origem,
        criadoEm: agora,
        atualizadoEm: agora,
      })
      .onConflictDoNothing()
      .returning(),
    repositorioDeVendedores(d1, contaId).garantirPrincipal(agora),
    escopo
      .inserir(usuariosDaConta, {
        id: gestorPrincipalDa(contaId),
        usuarioId,
        papel: 'gestor',
        nome: login.nome || null,
        email: login.email.trim().toLowerCase(),
        estado: 'ativo',
        aceitoEm: agora,
        criadoEm: agora,
        atualizadoEm: agora,
      })
      .onConflictDoNothing(),
  ])

  const criada = await escopo.primeiro(contas)
  if (!criada) throw new Error('Não foi possível criar a conta.')
  return criada
}

/**
 * De quanto em quanto tempo, no máximo, o último acesso é gravado: o bastante para os "48 h sem
 * entrar" dos e-mails de progresso, sem uma escrita no D1 a cada pedido.
 */
export const INTERVALO_DO_ULTIMO_ACESSO_MS = 15 * 60 * 1000

/** Redações do perfil pela IA que uma conta pode pedir por dia (onboarding e Conta, somadas). */
export const REDACOES_POR_DIA = 20

/** Dia em Brasília (UTC-3, sem horário de verão desde 2019), como `AAAA-MM-DD`. */
function diaDeBrasilia(agora: number): string {
  return new Date(agora - 3 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

export interface DadosDaConta {
  whatsappPessoal?: string | null
  janela?: JanelaDeEnvio
  onboardingEtapa?: EtapaDoOnboarding
}

export function repositorioDeContas(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  // A janela, o contato e a comemoração são do vendedor principal (`vendedores`).
  const doPrincipal = eq(vendedores.id, vendedorPrincipalDa(contaId))

  return {
    obter(): Promise<Conta | null> {
      return escopo.primeiro(contas)
    },

    /** A conta já passou do passo de contato (`contatoConfirmado`, com o vendedor principal). */
    async contatoConfirmado(): Promise<boolean> {
      const [conta, principal] = await Promise.all([
        escopo.primeiro(contas),
        escopo.primeiro(vendedores, doPrincipal),
      ])
      return conta !== null && contatoConfirmado(conta, principal)
    },

    /** Altera os dados da conta e devolve a conta atualizada (`null` se ela não existe). */
    async atualizar(dados: DadosDaConta, agora: number): Promise<Conta | null> {
      if (dados.janela) {
        await escopo.atualizar(
          vendedores,
          {
            janelaDias: dados.janela.dias,
            janelaInicioMinutos: dados.janela.inicioMinutos,
            janelaFimMinutos: dados.janela.fimMinutos,
            atualizadoEm: agora,
          },
          doPrincipal,
        )
      }
      await escopo.atualizar(contas, {
        ...(dados.whatsappPessoal !== undefined ? { whatsappPessoal: dados.whatsappPessoal } : {}),
        ...(dados.onboardingEtapa
          ? {
              onboardingEtapa: dados.onboardingEtapa,
              ...(dados.onboardingEtapa === 'concluido' ? { onboardingConcluidoEm: agora } : {}),
            }
          : {}),
        atualizadoEm: agora,
      })
      return escopo.primeiro(contas)
    },

    /**
     * Conta mais uma redação do perfil pela IA no dia de Brasília e diz se ela cabe no teto. A
     * conferência e a contagem são uma consulta só: pedidos simultâneos não passam do teto. Chame
     * antes de acionar o modelo (a tentativa conta, mesmo que a IA falhe).
     */
    async registrarRedacao(agora: number, teto = REDACOES_POR_DIA): Promise<boolean> {
      const dia = diaDeBrasilia(agora)
      const contadas = await escopo
        .atualizar(
          contas,
          {
            redacoesDia: dia,
            redacoesNoDia:
              sql`case when ${contas.redacoesDia} = ${dia} then ${contas.redacoesNoDia} + 1 else 1 end` as never,
          },
          or(
            isNull(contas.redacoesDia),
            ne(contas.redacoesDia, dia),
            lt(contas.redacoesNoDia, teto),
          ),
        )
        .returning({ contaId: contas.contaId })
      return contadas.length > 0
    },

    /**
     * Grava o WhatsApp pessoal (para onde vão os avisos) e a janela de envio, já conferidos: o
     * celular sai normalizado (`55` + DDD + número) e a janela respeita os limites da plataforma.
     * Lança `DadosDaContaInvalidos`, com mensagens prontas para a tela, se algo não passar.
     */
    /**
     * Grava a janela de envio e, se veio, o WhatsApp pessoal. Desde o número único (17/11/2026) o
     * pessoal é opcional: `undefined` mantém o que está gravado (o onboarding não pergunta mais),
     * vazio ou `null` apaga (a Conta tirou o número), e um texto precisa ser um celular válido.
     */
    async salvarAvisosEJanela(
      dados: { whatsappPessoal?: string | null; janela: JanelaDeEnvio },
      agora: number,
    ): Promise<Conta | null> {
      const informado = dados.whatsappPessoal?.trim()
      const celular = informado ? normalizarCelular(informado) : null
      const erros = errosDaJanela(dados.janela)
      if (informado && !celular) {
        erros.unshift('Informe um celular com DDD, por exemplo (11) 91234-5678.')
      }
      if (erros.length) throw new DadosDaContaInvalidos(erros)
      // A janela foi confirmada pela pessoa: o passo de contato não volta. Só a primeira vez grava.
      await escopo.atualizar(
        vendedores,
        { contatoConfirmadoEm: agora },
        and(doPrincipal, isNull(vendedores.contatoConfirmadoEm)) as SQL,
      )
      return this.atualizar(
        {
          ...(dados.whatsappPessoal !== undefined ? { whatsappPessoal: celular } : {}),
          janela: { ...dados.janela, dias: [...dados.janela.dias].sort((a, b) => a - b) },
        },
        agora,
      )
    },

    /**
     * Registra que a pessoa está usando a área logada agora. Grava no máximo uma vez a cada
     * `INTERVALO_DO_ULTIMO_ACESSO_MS` (a condição fica no próprio `update`, então pedidos
     * simultâneos não brigam). Não mexe em `atualizadoEm`: o lembrete de onboarding usa essa data
     * para saber se o cadastro está parado. `true` se gravou.
     */
    async registrarAcesso(agora: number): Promise<boolean> {
      const gravadas = await escopo
        .atualizar(
          contas,
          { ultimoAcessoEm: agora },
          or(
            isNull(contas.ultimoAcessoEm),
            lte(contas.ultimoAcessoEm, agora - INTERVALO_DO_ULTIMO_ACESSO_MS),
          ) as SQL,
        )
        .returning({ id: contas.contaId })
      return gravadas.length > 0
    },

    /**
     * Marca a comemoração da primeira resposta como vista. Só grava a primeira vez: fechar, abrir a
     * conversa e um segundo clique (ou outra aba) não mudam a data. `true` se gravou agora.
     */
    marcarComemoracaoVista(agora: number): Promise<boolean> {
      return repositorioDeVendedores(d1, contaId).marcarComemoracaoVista(
        vendedorPrincipalDa(contaId),
        agora,
      )
    },

    /**
     * Pedido de não receber mais e-mails de oferta e lembretes, vindo do link assinado do e-mail
     * (`shared/email/descadastro.ts`). Grava na mesma marca que as ofertas, a Black Friday, o
     * lembrete de onboarding e o progresso já respeitam. Só a primeira vez muda a data. `true` se
     * a conta existe (gravada agora ou antes).
     */
    async recusarEmailsDeMarketing(agora: number): Promise<boolean> {
      await escopo.atualizar(
        contas,
        { ofertasRecusadasEm: agora, atualizadoEm: agora },
        isNull(contas.ofertasRecusadasEm),
      )
      return (await escopo.primeiro(contas)) !== null
    },

    /**
     * Leva o onboarding até `etapa`. Nunca volta: se a conta já está nessa etapa ou adiante, nada
     * muda (o usuário pode rever um passo antigo sem perder o lugar, e a data de conclusão fica).
     */
    async avancarOnboarding(etapa: EtapaDoOnboarding, agora: number): Promise<Conta | null> {
      const conta = await escopo.primeiro(contas)
      if (!conta) return null
      const posicao = (valor: EtapaDoOnboarding) => ETAPAS_DO_ONBOARDING.indexOf(valor)
      if (posicao(etapa) <= posicao(conta.onboardingEtapa)) return conta
      return this.atualizar({ onboardingEtapa: etapa }, agora)
    },
  }
}

/** Dados da conta recusados. `erros` traz as mensagens em português, prontas para a tela. */
export class DadosDaContaInvalidos extends Error {
  constructor(public readonly erros: string[]) {
    super(erros.join(' '))
    this.name = 'DadosDaContaInvalidos'
  }
}
