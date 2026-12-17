// Cadastro do CNPJ da conta (RF1, E1.1): sem CNPJ válido e ativo não há conta, e o mesmo CNPJ não
// abre duas contas. A tela é o quadro 01 do onboarding (E2); a rota é `PUT /api/conta/cnpj`.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import { repositorioDoCnpjDaConta } from '../db/repos/conta/cnpj'
import { formatarCnpj, lerCnpj } from './cnpj'
import { consultarCnpj, type DependenciasDaConsulta, type EmpresaDoCnpj } from './consulta-do-cnpj'

export interface DependenciasDoCadastro extends DependenciasDaConsulta {
  d1: D1Database
  /** Sempre da sessão, nunca do pedido. */
  contaId: IdConta
  agora: Instante
}

/** Por que o CNPJ não entrou. */
export type RecusaDoCnpj =
  'invalido' | 'nao_encontrado' | 'inativo' | 'em_outra_conta' | 'travado' | 'indisponivel'

/** Mensagens para a pessoa (onboarding, quadro 09). */
export const MENSAGEM_DA_RECUSA: Record<RecusaDoCnpj, string> = {
  invalido: 'Esse CNPJ não existe. Confira os números.',
  nao_encontrado: 'Não achamos esse CNPJ na Receita. Confira os números.',
  inativo: 'Esse CNPJ não está ativo na Receita. A conta precisa de uma empresa ativa.',
  em_outra_conta:
    'Esse CNPJ já tem uma conta no PJ Closer. Peça ao gestor dela um convite para entrar.',
  travado: 'O CNPJ da conta não muda depois do onboarding. Fale com o suporte.',
  indisponivel: 'Não deu para consultar a Receita agora. Tente de novo em instantes.',
}

export type CadastroDoCnpj =
  | { ok: true; cnpj: string; cnpjFormatado: string; empresa: EmpresaDoCnpj }
  | { ok: false; recusa: RecusaDoCnpj; mensagem: string }

function recusar(recusa: RecusaDoCnpj): CadastroDoCnpj {
  return { ok: false, recusa, mensagem: MENSAGEM_DA_RECUSA[recusa] }
}

/**
 * Confere o CNPJ digitado (dígitos verificadores, depois a Receita: empresa ativa) e o grava na
 * conta. A ordem evita consultar a Receita com CNPJ que nem fecha a conta.
 */
export async function cadastrarCnpj(
  dependencias: DependenciasDoCadastro,
  digitado: string,
): Promise<CadastroDoCnpj> {
  const cnpj = lerCnpj(digitado)
  if (!cnpj) return recusar('invalido')

  const consulta = await consultarCnpj(dependencias, cnpj)
  if (consulta.situacao !== 'ativa') {
    return recusar(consulta.situacao === 'inativa' ? 'inativo' : consulta.situacao)
  }

  const gravacao = await repositorioDoCnpjDaConta(dependencias.d1, dependencias.contaId).gravar(
    { cnpj, razaoSocial: consulta.empresa.razaoSocial },
    dependencias.agora,
  )
  if (gravacao !== 'gravado') return recusar(gravacao)
  return { ok: true, cnpj, cnpjFormatado: formatarCnpj(cnpj), empresa: consulta.empresa }
}
