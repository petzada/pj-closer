import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../shared/contratos/conta'
import { DIA_MS, HORA_MS } from '../../../shared/contratos/tempo'
import { daConta, global } from '../../../shared/db/dono'
import { assinaturas, buscas, contas, usuarios } from '../../../shared/db/esquema'
import { repositorioDeAcoesAdministrativas } from '../../../shared/db/repos/admin/acoes'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { br } from '../../../shared/regras/testes/apoio'
import { reporApagamentoDepoisDoTrial } from './fim-do-trial'
import { criarOrcamento } from './orcamento'
import { rotinaDeManutencao } from '.'

const T0 = br('2026-11-09T10:00')
/** Quando o usuário pediu o cancelamento. */
const PEDIDO = T0 + 2 * DIA_MS
/** A data de apagamento que valia antes do trial. */
const APAGAR_ANTES = PEDIDO + 30 * DIA_MS
/** Quando o fundador deu o trial. */
const CONCESSAO = T0 + 10 * DIA_MS
const FIM_DO_TRIAL = CONCESSAO + 7 * DIA_MS

const semLimite = () => criarOrcamento({ tempoMs: 60_000, lotes: 10_000 })
const contaDe = (d1: D1Database, contaId: IdConta) => daConta(d1, contaId).primeiro(contas)
const existe = async (d1: D1Database, contaId: IdConta) =>
  (await global(d1).primeiro(usuarios, eq(usuarios.id, contaId))) !== null

async function cenario(apelido: string) {
  const d1 = bancoDeTeste()
  const fundador = await criarContaDeTeste(d1, `fundador-${apelido}`)
  const contaId = await criarContaDeTeste(d1, apelido)
  // Um dado qualquer da conta, para o apagamento ter o que levar.
  await daConta(d1, contaId).inserir(buscas, {
    id: crypto.randomUUID(),
    nicho: 'clínica',
    cidade: 'Mauá',
    criadoEm: T0,
  })
  return { d1, contaId, acoes: repositorioDeAcoesAdministrativas(d1, fundador) }
}

/** A conta pediu o cancelamento: a marca e a data de apagamento ficam em `contas`. */
async function pedirCancelamento(d1: D1Database, contaId: IdConta) {
  await daConta(d1, contaId).atualizar(contas, { canceladaEm: PEDIDO, apagarEm: APAGAR_ANTES })
}

async function pagar(d1: D1Database, contaId: IdConta, agora: number) {
  const repo = repositorioDeAssinaturas(d1, contaId)
  await repo.reservarVaga({ meio: 'cartao', agora })
  const idNoProvedor = `cobranca-${contaId}-${agora}`
  await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
  await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: 14_700,
    pagoEm: agora,
    agora,
  })
  return repo
}

describe('fim do trial de quem tinha pedido o cancelamento', () => {
  it('trial vence sem pagamento: a marca volta e a conta é apagada só 30 dias depois do fim do trial', async () => {
    const { d1, contaId, acoes } = await cenario('vence')
    await pedirCancelamento(d1, contaId)
    const trial = await acoes.executar(
      { tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 },
      CONCESSAO,
    )
    expect(trial.ok).toBe(true)
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })

    // Com o trial em vigor nada volta, nem depois da data de apagamento antiga.
    const durante = await rotinaDeManutencao(d1, FIM_DO_TRIAL - 60_000, semLimite())
    expect(durante.apagamentosRepostos).toBe(0)
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })

    // Repor a marca não muda o acesso de leitura que o fim do trial dá.
    const umDiaDepois = FIM_DO_TRIAL + DIA_MS
    const repo = repositorioDeAssinaturas(d1, contaId)
    const permissoesAntes = (await repo.resumo(umDiaDepois)).permissoes

    const depois = await rotinaDeManutencao(d1, FIM_DO_TRIAL + HORA_MS, semLimite())
    expect(depois.apagamentosRepostos).toBe(1)
    expect(depois.contas.contas).toBe(0)
    const apagarEm = FIM_DO_TRIAL + 30 * DIA_MS
    expect(await contaDe(d1, contaId)).toMatchObject({
      canceladaEm: PEDIDO,
      apagarEm,
      trialAte: FIM_DO_TRIAL,
    })
    expect((await repo.resumo(umDiaDepois)).permissoes).toEqual(permissoesAntes)

    await rotinaDeManutencao(d1, apagarEm - 60_000, semLimite())
    expect(await existe(d1, contaId)).toBe(true)
    const naData = await rotinaDeManutencao(d1, apagarEm, semLimite())
    expect(naData.contas.contas).toBe(1)
    expect(await existe(d1, contaId)).toBe(false)
  })

  it('rodar a rotina duas vezes não muda nada', async () => {
    const { d1, contaId, acoes } = await cenario('duas-vezes')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)

    expect(await reporApagamentoDepoisDoTrial(d1, FIM_DO_TRIAL + HORA_MS, semLimite())).toBe(1)
    const reposta = await contaDe(d1, contaId)
    expect(await reporApagamentoDepoisDoTrial(d1, FIM_DO_TRIAL + 5 * DIA_MS, semLimite())).toBe(0)
    expect(await contaDe(d1, contaId)).toEqual(reposta)
  })

  it('sem orçamento não faz nada e deixa para a próxima execução', async () => {
    const { d1, contaId, acoes } = await cenario('sem-orcamento')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)
    const agora = FIM_DO_TRIAL + HORA_MS
    expect(await reporApagamentoDepoisDoTrial(d1, agora, criarOrcamento({ lotes: 0 }))).toBe(0)
    expect((await contaDe(d1, contaId))?.canceladaEm ?? null).toBeNull()
    expect(await reporApagamentoDepoisDoTrial(d1, agora + HORA_MS, semLimite())).toBe(1)
    expect((await contaDe(d1, contaId))?.canceladaEm).toBe(PEDIDO)
  })

  it('quem pagou depois do trial não recebe a marca, nem quando essa assinatura acaba', async () => {
    const { d1, contaId, acoes } = await cenario('pagou')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)
    const repo = await pagar(d1, contaId, CONCESSAO + 3 * DIA_MS)
    expect((await repo.obter())?.estado).toBe('ativa')

    await rotinaDeManutencao(d1, FIM_DO_TRIAL + HORA_MS, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })

    // Meses depois a assinatura acaba por falta de pagamento: os dados ficam guardados.
    await daConta(d1, contaId).atualizar(assinaturas, {
      estado: 'encerrada',
      vencidaEm: FIM_DO_TRIAL + 30 * DIA_MS,
      encerradaEm: FIM_DO_TRIAL + 37 * DIA_MS,
      proximaCobrancaEm: null,
    })
    await rotinaDeManutencao(d1, FIM_DO_TRIAL + 120 * DIA_MS, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })
    expect(await existe(d1, contaId)).toBe(true)
  })

  it('pagamento devolvido depois do trial também conta: a marca não volta', async () => {
    const { d1, contaId, acoes } = await cenario('devolvido')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)
    const pagoEm = CONCESSAO + 3 * DIA_MS
    const repo = await pagar(d1, contaId, pagoEm)
    await repo.registrarEstorno({
      provedor: 'abacatepay',
      idNoProvedor: `cobranca-${contaId}-${pagoEm}`,
      agora: pagoEm + DIA_MS,
    })
    expect((await repo.obter())?.estado).toBe('encerrada')

    await rotinaDeManutencao(d1, FIM_DO_TRIAL + HORA_MS, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })
  })

  it('pagamento de antes do trial não segura: o ex-pagante que cancelou tem a marca de volta', async () => {
    const { d1, contaId, acoes } = await cenario('ex-pagante')
    await pagar(d1, contaId, T0 - 60 * DIA_MS)
    await daConta(d1, contaId).atualizar(assinaturas, {
      estado: 'encerrada',
      periodoAte: T0 - 30 * DIA_MS,
      vencidaEm: T0 - 30 * DIA_MS,
      encerradaEm: T0 - 23 * DIA_MS,
      proximaCobrancaEm: null,
    })
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)

    await rotinaDeManutencao(d1, FIM_DO_TRIAL + HORA_MS, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({
      canceladaEm: PEDIDO,
      apagarEm: FIM_DO_TRIAL + 30 * DIA_MS,
    })
  })

  it('conta que nunca tinha pedido o cancelamento não recebe marca', async () => {
    const { d1, contaId, acoes } = await cenario('nunca-pediu')
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)

    const resumo = await rotinaDeManutencao(d1, FIM_DO_TRIAL + 90 * DIA_MS, semLimite())
    expect(resumo.apagamentosRepostos).toBe(0)
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })
    expect(await existe(d1, contaId)).toBe(true)
  })

  it('trial repetido depois da volta da marca: vale a auditoria do último', async () => {
    const { d1, contaId, acoes } = await cenario('repetido')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)
    await rotinaDeManutencao(d1, FIM_DO_TRIAL + HORA_MS, semLimite())
    const primeiraData = FIM_DO_TRIAL + 30 * DIA_MS

    // Segundo trial: tira a marca que tinha voltado e guarda as datas dela.
    const segundaConcessao = FIM_DO_TRIAL + 10 * DIA_MS
    const segundo = await acoes.executar(
      { tipo: 'conceder_trial', contaAlvo: contaId, dias: 5, repetir: true },
      segundaConcessao,
    )
    expect(segundo).toMatchObject({
      ok: true,
      registro: { detalhe: { canceladaEmAnterior: PEDIDO, apagarEmAnterior: primeiraData } },
    })
    const fimDoSegundo = segundaConcessao + 5 * DIA_MS

    // Passou da data do primeiro trial, mas o segundo está em vigor: nada volta nem é apagado.
    await rotinaDeManutencao(d1, fimDoSegundo - 60_000, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })

    await rotinaDeManutencao(d1, fimDoSegundo + HORA_MS, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({
      canceladaEm: PEDIDO,
      apagarEm: fimDoSegundo + 30 * DIA_MS,
    })
    await rotinaDeManutencao(d1, primeiraData + DIA_MS, semLimite())
    expect(await existe(d1, contaId)).toBe(true)
    await rotinaDeManutencao(d1, fimDoSegundo + 30 * DIA_MS, semLimite())
    expect(await existe(d1, contaId)).toBe(false)
  })

  it('trial repetido com o primeiro ainda em curso: o pedido passa para a auditoria do último', async () => {
    const { d1, contaId, acoes } = await cenario('repetido-em-curso')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)

    const segundaConcessao = CONCESSAO + 3 * DIA_MS
    const segundo = await acoes.executar(
      { tipo: 'conceder_trial', contaAlvo: contaId, dias: 10, repetir: true },
      segundaConcessao,
    )
    expect(segundo).toMatchObject({
      ok: true,
      registro: {
        detalhe: {
          canceladaEmAnterior: PEDIDO,
          apagarEmAnterior: APAGAR_ANTES,
          pedidoHerdadoDoTrialAnterior: true,
        },
      },
    })
    const fimDoSegundo = segundaConcessao + 10 * DIA_MS

    await rotinaDeManutencao(d1, fimDoSegundo - 60_000, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })
    await rotinaDeManutencao(d1, fimDoSegundo + HORA_MS, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({
      canceladaEm: PEDIDO,
      apagarEm: fimDoSegundo + 30 * DIA_MS,
    })
  })

  it('trial repetido de quem pagou depois do primeiro: o pedido antigo não passa adiante', async () => {
    const { d1, contaId, acoes } = await cenario('repetido-pagou')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)
    await pagar(d1, contaId, CONCESSAO + DIA_MS)
    await daConta(d1, contaId).atualizar(assinaturas, {
      estado: 'encerrada',
      encerradaEm: FIM_DO_TRIAL + 40 * DIA_MS,
      proximaCobrancaEm: null,
    })

    const segundaConcessao = FIM_DO_TRIAL + 50 * DIA_MS
    const segundo = await acoes.executar(
      { tipo: 'conceder_trial', contaAlvo: contaId, dias: 5, repetir: true },
      segundaConcessao,
    )
    expect(segundo.ok).toBe(true)
    if (segundo.ok) expect(segundo.registro.detalhe).not.toHaveProperty('canceladaEmAnterior')

    await rotinaDeManutencao(d1, segundaConcessao + 60 * DIA_MS, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })
    expect(await existe(d1, contaId)).toBe(true)
  })

  it('conta isenta pelo fundador depois do trial: a rotina não repõe; a remoção da isenção, sim', async () => {
    const { d1, contaId, acoes } = await cenario('isenta-depois')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)
    await rotinaDeManutencao(d1, FIM_DO_TRIAL + HORA_MS, semLimite())
    expect((await contaDe(d1, contaId))?.canceladaEm).toBe(PEDIDO)

    // A isenção tira a marca que tinha voltado; removê-la não é assunto do trial.
    const isencao = FIM_DO_TRIAL + 2 * DIA_MS
    expect((await acoes.executar({ tipo: 'isentar_conta', contaAlvo: contaId }, isencao)).ok).toBe(
      true,
    )
    await rotinaDeManutencao(d1, isencao + HORA_MS, semLimite())
    expect(await contaDe(d1, contaId)).toMatchObject({ canceladaEm: null, apagarEm: null })
    // A isenção tinha tirado a marca que voltou: a remoção a repõe (#397), e a rotina não mexe.
    const remocao = isencao + DIA_MS
    expect(
      (await acoes.executar({ tipo: 'remover_isencao', contaAlvo: contaId }, remocao)).ok,
    ).toBe(true)
    expect(await contaDe(d1, contaId)).toMatchObject({
      canceladaEm: PEDIDO,
      apagarEm: remocao + 30 * DIA_MS,
    })
    const resumo = await rotinaDeManutencao(d1, remocao + HORA_MS, semLimite())
    expect(resumo.apagamentosRepostos).toBe(0)
  })

  it('só mexe na conta que tinha pedido o cancelamento, não na vizinha que também teve trial', async () => {
    const { d1, contaId, acoes } = await cenario('vizinha')
    const outra = await criarContaDeTeste(d1, 'outra-conta')
    await pedirCancelamento(d1, contaId)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 }, CONCESSAO)
    // A outra conta teve trial sem nunca ter cancelado.
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: outra, dias: 7 }, CONCESSAO)
    const antes = await contaDe(d1, outra)

    expect(await reporApagamentoDepoisDoTrial(d1, FIM_DO_TRIAL + HORA_MS, semLimite())).toBe(1)
    expect(await contaDe(d1, outra)).toEqual(antes)
  })
})
