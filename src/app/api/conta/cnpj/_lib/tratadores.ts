// Tratadores de `/api/conta/cnpj` (RF1, E1.1). O `route.ts` só confere a sessão (`comGestor`, nível
// `login`: só o gestor, sem exigir o onboarding, porque o CNPJ é o quadro 01 dele); os testes chamam direto, com
// o D1 em memória e o `fetch` simulado. O `contaId` sai sempre da sessão.
//
// GET → 200 `CnpjNaTela` (`cnpj` `null` se a conta ainda não informou).
// PUT `{ cnpj: "00.000.000/0001-00" }` → 200 `CnpjNaTela` (com `empresa` quando a Receita
//     respondeu; `conferido: false` quando ela estava fora e o CNPJ entrou pelos dígitos); 422 CNPJ
//     inválido, não achado ou inativo; 409 CNPJ que já tem conta ou conta que já concluiu o
//     onboarding com outro. Erro: `{ erro, codigo }`, com `codigo` em `RecusaDoCnpj`.
import { z } from 'zod'
import { formatarCnpj } from '@shared/conta/cnpj'
import {
  cadastrarCnpj,
  type DependenciasDoCadastro,
  type RecusaDoCnpj,
} from '@shared/conta/cadastro'
import type { EmpresaDoCnpj } from '@shared/conta/consulta-do-cnpj'
import { repositorioDoCnpjDaConta } from '@shared/db/repos/conta/cnpj'
import { erroComCodigo, lerCorpo } from '../../../onboarding/_lib/http'

/** O que a tela recebe. */
export interface CnpjNaTela {
  /** Só os 14 caracteres; `null` sem CNPJ. */
  cnpj: string | null
  /** `00.000.000/0001-00`; `null` sem CNPJ. */
  cnpjFormatado: string | null
  razaoSocial: string | null
  /** A situação na Receita foi conferida (empresa ativa). `false` sem CNPJ ou com a Receita fora. */
  conferido: boolean
  /** Só no PUT, com a Receita conferida: cidade e UF da empresa, para o cartão de conferência. */
  empresa?: EmpresaDoCnpj | null
}

const STATUS_DA_RECUSA: Record<RecusaDoCnpj, number> = {
  invalido: 422,
  nao_encontrado: 422,
  inativo: 422,
  em_outra_conta: 409,
  travado: 409,
}

const CORPO = z.object({
  cnpj: z
    .string({ error: 'Informe o CNPJ da empresa.' })
    .trim()
    .min(1, 'Informe o CNPJ da empresa.')
    .max(40),
})

export async function lerCnpjDaConta(
  dependencias: Pick<DependenciasDoCadastro, 'd1' | 'contaId'>,
): Promise<Response> {
  const atual = await repositorioDoCnpjDaConta(dependencias.d1, dependencias.contaId).obter()
  const corpo: CnpjNaTela = {
    cnpj: atual?.cnpj ?? null,
    cnpjFormatado: atual ? formatarCnpj(atual.cnpj) : null,
    razaoSocial: atual?.razaoSocial ?? null,
    conferido: Boolean(atual?.razaoSocial),
  }
  return Response.json(corpo, { headers: { 'Cache-Control': 'no-store' } })
}

export async function gravarCnpjDaConta(
  requisicao: Request,
  dependencias: DependenciasDoCadastro,
): Promise<Response> {
  const lido = await lerCorpo(requisicao, CORPO)
  if (!lido.ok) return lido.resposta
  const cadastro = await cadastrarCnpj(dependencias, lido.dados.cnpj)
  if (!cadastro.ok) {
    return erroComCodigo(STATUS_DA_RECUSA[cadastro.recusa], cadastro.recusa, cadastro.mensagem)
  }
  const corpo: CnpjNaTela = {
    cnpj: cadastro.cnpj,
    cnpjFormatado: cadastro.cnpjFormatado,
    razaoSocial: cadastro.empresa?.razaoSocial ?? null,
    conferido: cadastro.conferido,
    empresa: cadastro.empresa,
  }
  return Response.json(corpo, { headers: { 'Cache-Control': 'no-store' } })
}
