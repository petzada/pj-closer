import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import type { EmailParaEnviar, ProvedorDeEmail } from '../../../contratos/email'
import { HORA_MS } from '../../../contratos/tempo'
import { enviarEmailsPendentes } from '../../../email/envio'
import { daConta } from '../../dono'
import { assinaturas, contas, pagamentos } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste } from '../../testes/isolamento'
import { repositorioDeEmails } from '../emails/emails'
import {
  contasParaNovidade,
  enfileirarNovidade,
  ligarNovidade,
  novidadeLigada,
  publicoDaNovidade,
  resumoDaNovidade,
} from './novidade-da-receita'

const AGORA = 1_800_000_000_000
const DIA = 24 * HORA_MS

beforeEach(async () => {
  await ligarNovidade(bancoDeTeste(), true, AGORA)
})

async function conta(apelido = 'novidade'): Promise<IdConta> {
  return criarContaDeTeste(bancoDeTeste(), apelido)
}

/** Assinatura no estado dado, com um pagamento (`pago` ou `reembolsado`) se pedido. */
async function assinatura(
  contaId: IdConta,
  estado: 'pendente' | 'ativa' | 'encerrada' | 'vencida_leitura',
  pagamento?: 'pago' | 'reembolsado',
) {
  const escopo = daConta(bancoDeTeste(), contaId)
  const assinaturaId = crypto.randomUUID()
  await escopo.inserir(assinaturas, {
    id: assinaturaId,
    estado,
    meio: 'cartao',
    precoCentavos: 9_700,
    criadoEm: AGORA - 40 * DIA,
    atualizadoEm: AGORA - 40 * DIA,
  })
  if (pagamento) {
    await escopo.inserir(pagamentos, {
      id: crypto.randomUUID(),
      assinaturaId,
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: `nov-${crypto.randomUUID()}`,
      valorCentavos: 9_700,
      estado: pagamento,
      pagoEm: AGORA - 30 * DIA,
      reembolsadoEm: pagamento === 'reembolsado' ? AGORA - 25 * DIA : null,
      criadoEm: AGORA - 30 * DIA,
      atualizadoEm: AGORA - 25 * DIA,
    })
  }
}

async function publicos(ids: IdConta[]) {
  const todas = await contasParaNovidade(bancoDeTeste(), AGORA, 5000)
  return Object.fromEntries(
    ids.map((id) => [id, todas.find((c) => c.contaId === id)?.publico ?? null]),
  )
}

describe('público da novidade da Receita', () => {
  it('nunca pagou vai como `nao_assinou`; pagou e saiu (com reembolso ou não) vai como `saiu`', async () => {
    const cadastro = await conta()
    const checkout = await conta()
    await assinatura(checkout, 'pendente')
    const reembolsado = await conta()
    await assinatura(reembolsado, 'encerrada', 'reembolsado')
    await daConta(bancoDeTeste(), reembolsado).atualizar(contas, {
      canceladaEm: AGORA - 25 * DIA,
      apagarEm: AGORA + 5 * DIA,
    })
    const vencido = await conta()
    await assinatura(vencido, 'encerrada', 'pago')

    expect(await publicos([cadastro, checkout, reembolsado, vencido])).toEqual({
      [cadastro]: 'nao_assinou',
      [checkout]: 'nao_assinou',
      [reembolsado]: 'saiu',
      [vencido]: 'saiu',
    })
    expect(await publicoDaNovidade(bancoDeTeste(), reembolsado, AGORA)).toBe('saiu')
  })

  it('fica de fora quem assina, mesmo com o cancelamento pedido, ou está vencido em leitura', async () => {
    const ativa = await conta()
    await assinatura(ativa, 'ativa', 'pago')
    const cancelando = await conta()
    await assinatura(cancelando, 'ativa', 'pago')
    await daConta(bancoDeTeste(), cancelando).atualizar(contas, { canceladaEm: AGORA - DIA })
    const leitura = await conta()
    await assinatura(leitura, 'vencida_leitura', 'pago')
    expect(await publicos([ativa, cancelando, leitura])).toEqual({
      [ativa]: null,
      [cancelando]: null,
      [leitura]: null,
    })
  })

  it('fica de fora o fundador, a conta de teste, quem pediu para não receber, o trial e o apagamento próximo', async () => {
    const d1 = bancoDeTeste()
    const fundador = await conta()
    await daConta(d1, fundador).atualizar(contas, { papel: 'fundador' })
    const teste = await conta()
    await daConta(d1, teste).atualizar(contas, { teste: true })
    const recusou = await conta()
    await daConta(d1, recusou).atualizar(contas, { ofertasRecusadasEm: AGORA - DIA })
    const trial = await conta()
    await daConta(d1, trial).atualizar(contas, { trialAte: AGORA + DIA })
    const apagando = await conta()
    await daConta(d1, apagando).atualizar(contas, { apagarEm: AGORA + HORA_MS })
    const ids = [fundador, teste, recusou, trial, apagando]
    expect(Object.values(await publicos(ids))).toEqual(ids.map(() => null))
  })

  it('cada conta entra na fila uma vez só', async () => {
    const d1 = bancoDeTeste()
    const contaId = await conta()
    expect(await enfileirarNovidade(d1, contaId, 'nao_assinou', AGORA)).toBe(true)
    expect(await enfileirarNovidade(d1, contaId, 'nao_assinou', AGORA)).toBe(false)
    expect((await publicos([contaId]))[contaId]).toBeNull()
    const [email] = await repositorioDeEmails(d1, contaId).listar()
    expect(email).toMatchObject({ tipo: 'novidade_da_receita', dados: { novidade: 'nao_assinou' } })
  })

  it('a chave começa desligada e o resumo conta o que falta', async () => {
    const d1 = bancoDeTeste()
    await ligarNovidade(d1, false, AGORA)
    expect(await novidadeLigada(d1)).toBe(false)
    const resumo = await resumoDaNovidade(d1, AGORA)
    expect(resumo.ligada).toBe(false)
    expect(resumo.faltam.naoAssinou).toBeGreaterThan(0)
  })
})

function provedorSimulado() {
  const enviados: EmailParaEnviar[] = []
  const provedor: ProvedorDeEmail = {
    enviar: vi.fn(async (email: EmailParaEnviar) => {
      enviados.push(email)
      return { idNoProvedor: `id-${enviados.length}` }
    }),
  }
  return { provedor, enviados }
}

describe('envio da novidade', () => {
  it('sai com o HTML da marca, em nome do fundador; quem saiu recebe o WhatsApp de suporte', async () => {
    const d1 = bancoDeTeste()
    const novo = await conta('novo')
    const saiu = await conta('saiu')
    await assinatura(saiu, 'encerrada', 'reembolsado')
    await enfileirarNovidade(d1, novo, 'nao_assinou', AGORA)
    await enfileirarNovidade(d1, saiu, 'saiu', AGORA)

    const { provedor, enviados } = provedorSimulado()
    await enviarEmailsPendentes({
      d1,
      provedor: () => provedor,
      siteUrl: 'https://pj-closer.teste',
      agora: AGORA,
      segredoDoDescadastro: 'segredo-de-teste',
    })
    const paraNovo = enviados.find((e) => e.para === `${novo}@teste.invalid`)
    const paraSaiu = enviados.find((e) => e.para === `${saiu}@teste.invalid`)
    expect(paraNovo).toMatchObject({ nomeDoRemetente: 'Marcio do PJ Closer' })
    expect(paraNovo?.html).toContain('href="https://pj-closer.teste/assinar"')
    expect(paraNovo?.html).not.toContain('wa.me')
    expect(paraNovo?.texto).toContain('https://pj-closer.teste/assinar')
    expect(paraSaiu?.html).toContain('https://wa.me/5511999990000?text=')
    expect(paraSaiu?.html).toContain('/api/email/descadastro?t=')
  })

  it('é descartado se a conta assinou entre a fila e o envio, ou se a chave foi desligada', async () => {
    const d1 = bancoDeTeste()
    const assinou = await conta()
    await enfileirarNovidade(d1, assinou, 'nao_assinou', AGORA)
    await assinatura(assinou, 'ativa', 'pago')
    const { provedor, enviados } = provedorSimulado()
    await enviarEmailsPendentes({ d1, provedor: () => provedor, siteUrl: null, agora: AGORA })
    expect(enviados.some((e) => e.para === `${assinou}@teste.invalid`)).toBe(false)
    expect((await repositorioDeEmails(d1, assinou).listar())[0].estado).toBe('descartado')

    const desligada = await conta()
    await enfileirarNovidade(d1, desligada, 'nao_assinou', AGORA)
    await ligarNovidade(d1, false, AGORA)
    await enviarEmailsPendentes({ d1, provedor: () => provedor, siteUrl: null, agora: AGORA })
    expect((await repositorioDeEmails(d1, desligada).listar())[0]).toMatchObject({
      estado: 'descartado',
      erro: 'a campanha da novidade está desligada',
    })
  })
})
