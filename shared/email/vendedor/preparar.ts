// Conferência e montagem dos e-mails do vendedor na hora do envio (`shared/email/envio.ts`). Entre o
// e-mail entrar na fila e sair, a pessoa pode ter reconectado o número, buscado empresas, recebido
// uma interessada, pedido para não receber ou cancelado: tudo é lido de novo aqui.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../contratos/conta'
import type { Instante } from '../../contratos/tempo'
import {
  emailDoVendedorLigado,
  repositorioDosEmailsDoVendedor,
} from '../../db/repos/emails-do-vendedor/emails-do-vendedor'
import { linkDeDescadastroDosLembretes } from '../descadastro'
import { primeiroNome } from '../recuperacao'
import type { TextoDoEmail } from '../textos'
import {
  VALIDADE_DO_VENDEDOR_PARADO_MS,
  motivoDoVendedorParado,
  proximoPasso,
  resumoAindaVale,
  segundaDaChave,
  semanaDaSegunda,
  somarNumeros,
  type MotivoDoVendedorParado,
} from './regras'
import { enderecoDoSite, montarEmailDoVendedorParado, montarResumoSemanal } from './textos'

export type EmailDoVendedorPreparado = { descartar: string } | { texto: TextoDoEmail }

export interface ContextoDoEnvio {
  siteUrl: string | null | undefined
  agora: Instante
  nome: string | null
  /** Segredo do link de descadastro (`shared/email/descadastro.ts`). */
  segredo?: string | null
}

/**
 * Os vendedores parados da conta agora, com o motivo. Vazio: todos andando. Usado na escolha (motor)
 * e na conferência do envio, com a mesma regra.
 */
export async function vendedoresParados(
  d1: D1Database,
  contaId: IdConta,
  primeiroPagoEm: Instante,
  agora: Instante,
): Promise<{
  parados: { vendedorId: string; nome: string; motivo: MotivoDoVendedorParado }[]
  ativos: number
}> {
  const vendedores = await repositorioDosEmailsDoVendedor(d1, contaId).vendedores()
  const parados = vendedores.flatMap((v) => {
    const motivo = motivoDoVendedorParado(v, primeiroPagoEm, agora)
    return motivo ? [{ vendedorId: v.vendedorId, nome: v.nome, motivo }] : []
  })
  return { parados, ativos: vendedores.length }
}

/** E-mail do vendedor parado (dia 4): ainda vale? Monta com a situação de agora. */
export async function prepararEmailDoVendedorParado(
  d1: D1Database,
  email: { contaId: IdConta },
  contexto: ContextoDoEnvio,
): Promise<EmailDoVendedorPreparado> {
  const { contaId } = email
  const { agora } = contexto
  if (!(await emailDoVendedorLigado(d1, 'vendedor_parado'))) {
    return { descartar: 'o e-mail do vendedor parado está desligado' }
  }
  const repo = repositorioDosEmailsDoVendedor(d1, contaId)
  const { primeiroPagoEm, naoRecebe } = await repo.elegibilidade()
  if (naoRecebe) return { descartar: naoRecebe }
  if (primeiroPagoEm === null || agora - primeiroPagoEm >= VALIDADE_DO_VENDEDOR_PARADO_MS) {
    return { descartar: 'passou a primeira semana da assinatura' }
  }
  if ((await repo.interessadasAteHoje()) > 0) {
    return { descartar: 'uma empresa já se interessou' }
  }
  const { parados, ativos } = await vendedoresParados(d1, contaId, primeiroPagoEm, agora)
  if (parados.length === 0) return { descartar: 'o vendedor voltou a andar' }
  return {
    texto: montarEmailDoVendedorParado({
      parados,
      variosVendedores: ativos > 1,
      primeiroNome: primeiroNome(contexto.nome),
      site: enderecoDoSite(contexto.siteUrl),
      linkDeDescadastro: await linkDeDescadastroDosLembretes(
        contexto.segredo,
        contexto.siteUrl,
        contaId,
      ),
    }),
  }
}

/** Resumo semanal: ainda vale? Monta com os números da semana e a fila de agora. */
export async function prepararResumoSemanal(
  d1: D1Database,
  email: { contaId: IdConta; chave: string },
  contexto: ContextoDoEnvio,
): Promise<EmailDoVendedorPreparado> {
  const { contaId } = email
  const segunda = segundaDaChave(email.chave)
  if (!segunda) return { descartar: 'resumo sem a semana na chave' }
  if (!(await emailDoVendedorLigado(d1, 'resumo_semanal'))) {
    return { descartar: 'o resumo semanal está desligado' }
  }
  const semana = semanaDaSegunda(segunda)
  if (!resumoAindaVale(semana, contexto.agora)) {
    return { descartar: 'passou a vez do resumo desta semana' }
  }
  const repo = repositorioDosEmailsDoVendedor(d1, contaId)
  const { naoRecebe } = await repo.elegibilidade()
  if (naoRecebe) return { descartar: naoRecebe }

  const [vendedores, numeros, esperando] = await Promise.all([
    repo.vendedores(),
    repo.numerosDaSemana(semana.de, semana.ate),
    repo.esperandoResposta(),
  ])
  if (vendedores.length === 0) return { descartar: 'a conta não tem vendedor ativo' }
  const zero = { abordadas: 0, responderam: 0, interessadas: 0 }
  const porVendedor = vendedores.map((situacao) => ({
    situacao,
    numeros: numeros.get(situacao.vendedorId) ?? zero,
  }))
  return {
    texto: montarResumoSemanal({
      semana,
      vendedores: porVendedor,
      // A conta inteira, inclusive conversas de vendedor que já foi encerrado.
      total: somarNumeros([...numeros.values()]),
      passo: proximoPasso(vendedores, esperando),
      primeiroNome: primeiroNome(contexto.nome),
      site: enderecoDoSite(contexto.siteUrl),
      linkDeDescadastro: await linkDeDescadastroDosLembretes(
        contexto.segredo,
        contexto.siteUrl,
        contaId,
      ),
    }),
  }
}
