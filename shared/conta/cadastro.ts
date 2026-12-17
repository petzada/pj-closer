// Cadastro do CNPJ da conta (RF1, E1.1): sem CNPJ válido não há conta, só empresa ativa entra, e o
// mesmo CNPJ não abre duas contas. A tela é o quadro 01 do onboarding (E2); a rota é
// `PUT /api/conta/cnpj`. A exigência do CNPJ nas guardas continua na #105.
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
export type RecusaDoCnpj = 'invalido' | 'nao_encontrado' | 'inativo' | 'em_outra_conta' | 'travado'

/** Mensagens para a pessoa (onboarding, quadro 09). */
export const MENSAGEM_DA_RECUSA: Record<RecusaDoCnpj, string> = {
  invalido: 'Esse CNPJ não existe. Confira os números.',
  nao_encontrado: 'Não achamos esse CNPJ na Receita. Confira os números.',
  inativo: 'Esse CNPJ não está ativo na Receita. A conta precisa de uma empresa ativa.',
  em_outra_conta:
    'Esse CNPJ já tem uma conta no PJ Closer. Peça ao gestor dela um convite para entrar.',
  travado: 'O CNPJ da conta não muda depois do onboarding. Fale com o suporte.',
}

/**
 * `empresa` `null` (com `conferido: false`): a Receita estava fora e o CNPJ entrou só pelos dígitos
 * (decisão do fundador); a situação fica para conferir depois (#105).
 */
export type CadastroDoCnpj =
  | {
      ok: true
      cnpj: string
      cnpjFormatado: string
      conferido: boolean
      empresa: EmpresaDoCnpj | null
    }
  | { ok: false; recusa: RecusaDoCnpj; mensagem: string }

function recusar(recusa: RecusaDoCnpj): CadastroDoCnpj {
  return { ok: false, recusa, mensagem: MENSAGEM_DA_RECUSA[recusa] }
}

/**
 * Confere o CNPJ digitado e o grava na conta, nesta ordem: dígitos verificadores, trava (conta que
 * já concluiu o onboarding com outro CNPJ), Receita (empresa ativa) e gravação. A Receita só é
 * consultada com CNPJ que pode entrar; se nenhum serviço responde, o CNPJ entra sem a conferência.
 */
export async function cadastrarCnpj(
  dependencias: DependenciasDoCadastro,
  digitado: string,
): Promise<CadastroDoCnpj> {
  const cnpj = lerCnpj(digitado)
  if (!cnpj) return recusar('invalido')

  const repositorio = repositorioDoCnpjDaConta(dependencias.d1, dependencias.contaId)
  if (!(await repositorio.podeGravar(cnpj))) return recusar('travado')

  const consulta = await consultarCnpj(dependencias, cnpj)
  if (consulta.situacao === 'inativa') return recusar('inativo')
  if (consulta.situacao === 'nao_encontrado') return recusar('nao_encontrado')
  const empresa = consulta.situacao === 'ativa' ? consulta.empresa : null

  const gravacao = await repositorio.gravar(
    { cnpj, razaoSocial: empresa?.razaoSocial ?? null },
    dependencias.agora,
  )
  if (gravacao !== 'gravado') return recusar(gravacao)
  return { ok: true, cnpj, cnpjFormatado: formatarCnpj(cnpj), conferido: empresa !== null, empresa }
}
