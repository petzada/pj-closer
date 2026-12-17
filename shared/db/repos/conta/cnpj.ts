// CNPJ da conta (RF1, E1.1): grava o CNPJ e a razão social em `contas` e lê a empresa no banco da
// Receita. Fala com o banco principal só por `daConta`: o "mesmo CNPJ não abre duas contas" vem do
// índice único `contas_cnpj_uq`, sem ler a conta de ninguém.
import type { D1Database } from '@cloudflare/workers-types'
import { eq, isNull, or } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, daReceita } from '../../dono'
import { contas } from '../../esquema'
import { empresas } from '../../receita/esquema'
import { municipioPorCodigo } from '../receita/base'

/** O CNPJ gravado na conta, com a razão social que veio da Receita. */
export interface CnpjDaConta {
  cnpj: string
  razaoSocial: string | null
}

/**
 * Resultado de gravar o CNPJ:
 * - `gravado`: a conta ficou com o CNPJ (também quando já era o dela);
 * - `em_outra_conta`: o CNPJ já abriu outra conta (RF1);
 * - `travado`: a conta já concluiu o onboarding com outro CNPJ, que não muda mais por aqui.
 */
export type GravacaoDoCnpj = 'gravado' | 'em_outra_conta' | 'travado'

/** O erro do D1 é a violação do índice único do CNPJ (a mensagem pode vir na causa, pelo Drizzle). */
function violouCnpjUnico(erro: unknown): boolean {
  for (let atual = erro, voltas = 0; atual && voltas < 5; voltas++) {
    const mensagem = atual instanceof Error ? atual.message : String(atual)
    if (/UNIQUE constraint failed: contas\.cnpj/i.test(mensagem)) return true
    atual = atual instanceof Error ? atual.cause : null
  }
  return false
}

/**
 * O CNPJ pode entrar na conta: enquanto o onboarding não terminou, qualquer um (a pessoa corrige);
 * depois, só o mesmo. A mesma condição vale dentro da gravação, que é atômica.
 */
function cnpjAberto(cnpj: string) {
  return or(isNull(contas.onboardingConcluidoEm), eq(contas.cnpj, cnpj))
}

export function repositorioDoCnpjDaConta(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /**
     * O CNPJ da conta, ou `null` se ela ainda não informou. `razaoSocial` `null` com CNPJ: a
     * Receita estava fora no cadastro e a situação ainda não foi conferida (`gravar`).
     */
    async obter(): Promise<CnpjDaConta | null> {
      const [linha] = await escopo.selecionarCampos(
        { cnpj: contas.cnpj, razaoSocial: contas.razaoSocial },
        contas,
      )
      return linha?.cnpj ? { cnpj: linha.cnpj, razaoSocial: linha.razaoSocial } : null
    },

    /** A trava, conferida antes da consulta externa: `false` se o CNPJ não pode mais entrar. */
    async podeGravar(cnpj: string): Promise<boolean> {
      return (await escopo.contar(contas, cnpjAberto(cnpj))) > 0
    },

    /**
     * Grava o CNPJ (já conferido por `lerCnpj`) e a razão social, numa só escrita condicionada à
     * trava (`cnpjAberto`): sem linha afetada, `travado`. `razaoSocial` `null` marca o CNPJ que
     * entrou sem a conferência da Receita (serviços fora), a conferir depois (#105); se o CNPJ já
     * era o da conta, a razão social conferida antes fica.
     */
    async gravar(dados: CnpjDaConta, agora: Instante): Promise<GravacaoDoCnpj> {
      const atual = dados.razaoSocial === null ? await this.obter() : null
      // Mesmo CNPJ sem conferência nova: a razão social conferida antes fica.
      const valores =
        atual?.cnpj === dados.cnpj
          ? { cnpj: dados.cnpj, atualizadoEm: agora }
          : { cnpj: dados.cnpj, razaoSocial: dados.razaoSocial, atualizadoEm: agora }
      try {
        const linhas = await escopo
          .atualizar(contas, valores, cnpjAberto(dados.cnpj))
          .returning({ contaId: contas.contaId })
        return linhas.length > 0 ? 'gravado' : 'travado'
      } catch (erro) {
        if (violouCnpjUnico(erro)) return 'em_outra_conta'
        throw erro
      }
    },
  }
}

/** Empresa achada no banco da Receita. */
export interface EmpresaDaReceita {
  razaoSocial: string
  /** Nome do município, com acentos. `null` se o código não está na tabela. */
  municipio: string | null
  uf: string | null
}

/**
 * A empresa no banco da Receita, ou `null` se ela não está lá. O banco só guarda o recorte da busca
 * (matrizes ativas abertas há até 12 meses): estar lá quer dizer ativa; não estar não diz nada.
 */
export async function empresaNaReceita(
  receita: D1Database,
  cnpj: string,
): Promise<EmpresaDaReceita | null> {
  const empresa = await daReceita(receita).primeiro(empresas, eq(empresas.cnpj, cnpj))
  if (!empresa) return null
  const municipio = await municipioPorCodigo(receita, empresa.municipio)
  return {
    razaoSocial: empresa.razaoSocial,
    municipio: municipio?.nome ?? null,
    uf: municipio?.uf ?? null,
  }
}
