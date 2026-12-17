// CNPJ da conta (RF1, E1.1): grava o CNPJ e a razão social em `contas` e lê a empresa no banco da
// Receita. Fala com o banco principal só por `daConta`: o "mesmo CNPJ não abre duas contas" vem do
// índice único `contas_cnpj_uq`, sem ler a conta de ninguém.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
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

export function repositorioDoCnpjDaConta(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /** O CNPJ da conta, ou `null` se ela ainda não informou. */
    async obter(): Promise<CnpjDaConta | null> {
      const [linha] = await escopo.selecionarCampos(
        { cnpj: contas.cnpj, razaoSocial: contas.razaoSocial },
        contas,
      )
      return linha?.cnpj ? { cnpj: linha.cnpj, razaoSocial: linha.razaoSocial } : null
    },

    /**
     * Grava o CNPJ (já conferido: `lerCnpj` e a consulta à Receita) e a razão social. Enquanto o
     * onboarding não termina, a pessoa pode corrigir o CNPJ; depois, só o mesmo CNPJ passa.
     */
    async gravar(dados: CnpjDaConta, agora: Instante): Promise<GravacaoDoCnpj> {
      const atual = await escopo.primeiro(contas)
      if (!atual) throw new Error('Conta não encontrada.')
      if (atual.cnpj && atual.cnpj !== dados.cnpj && atual.onboardingConcluidoEm !== null) {
        return 'travado'
      }
      try {
        await escopo.atualizar(contas, {
          cnpj: dados.cnpj,
          razaoSocial: dados.razaoSocial,
          atualizadoEm: agora,
        })
      } catch (erro) {
        if (violouCnpjUnico(erro)) return 'em_outra_conta'
        throw erro
      }
      return 'gravado'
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
