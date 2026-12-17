// Exclusão da conta pelo próprio usuário (tema 11): o pedido (travas, marca e pausa), a cópia dos
// registros de cobrança, a marca contra novo teste grátis e a limpeza dos rastros globais.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS } from '../../../contratos/tempo'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta, global } from '../../dono'
import {
  acoesAdministrativas,
  avisosAoFundador,
  bloqueios,
  contas,
  estadosDeEnvioDosVendedores,
  marcasDeTesteGratis,
  registrosDeCobranca,
  usuarios,
} from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeAcoesAdministrativas } from '../admin/acoes'
import {
  contaTemMarcaDeTesteGratis,
  copiarRegistrosDeCobranca,
  expurgarRegistrosEMarcasVencidos,
  gravarMarcasDeTesteGratis,
  limparRastrosDaConta,
  repositorioDeExclusao,
  temMarcaDeTesteGratis,
} from './exclusao'
import { adicionalDeTeste, assinaturaDeTeste } from './testes/apoio'

const AGORA = Date.UTC(2026, 11, 8, 15)

async function estadoDeEnvio(d1: D1Database, contaId: IdConta, pausado = false) {
  await daConta(d1, contaId).inserir(estadosDeEnvioDosVendedores, {
    vendedorId: vendedorPrincipalDa(contaId),
    pausado,
    motivoDaPausa: pausado ? 'conexao_caiu' : null,
    atualizadoEm: AGORA,
  })
}

const envioDa = (d1: D1Database, contaId: IdConta) =>
  daConta(d1, contaId).primeiro(estadosDeEnvioDosVendedores)
const marcaDa = async (d1: D1Database, contaId: IdConta) =>
  (await daConta(d1, contaId).primeiro(contas))?.exclusaoPedidaEm ?? null

describe('situação da exclusão', () => {
  it('sem assinatura, pode excluir', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'sem-assinatura')
    expect(await repositorioDeExclusao(d1, conta).situacao()).toEqual({
      podeExcluir: true,
      fundador: false,
      pendencias: [],
      exclusaoPedidaEm: null,
    })
  })

  it('assinatura e adicional em cobrança travam, cada um com a sua pendência', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'travas')
    await assinaturaDeTeste(d1, conta, AGORA)
    await adicionalDeTeste(d1, conta, AGORA)
    expect(await repositorioDeExclusao(d1, conta).situacao()).toMatchObject({
      podeExcluir: false,
      pendencias: ['assinatura', 'vendedor_adicional'],
    })
  })

  it('cancelados no período pago, liberados pelo fundador, isenta ou aguardando o primeiro pagamento não travam', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'limite')
    // Cancelada, mas ainda no período pago: a renovação já não sai.
    await assinaturaDeTeste(d1, conta, AGORA, { canceladaEm: AGORA })
    await adicionalDeTeste(d1, conta, AGORA, { canceladoEm: AGORA })
    await adicionalDeTeste(d1, conta, AGORA, { origem: 'liberada', meio: null, provedor: null })
    expect((await repositorioDeExclusao(d1, conta).situacao())?.podeExcluir).toBe(true)

    const isenta = await criarContaDeTeste(d1, 'isenta')
    await assinaturaDeTeste(d1, isenta, AGORA, { meio: 'isenta', provedor: null }, [])
    const aguardando = await criarContaDeTeste(d1, 'aguardando')
    await assinaturaDeTeste(d1, aguardando, AGORA, { estado: 'pendente', iniciadaEm: null }, [])
    expect((await repositorioDeExclusao(d1, isenta).situacao())?.podeExcluir).toBe(true)
    expect((await repositorioDeExclusao(d1, aguardando).situacao())?.podeExcluir).toBe(true)
  })

  it('a conta do fundador nunca pode', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'fundador')
    await daConta(d1, conta).atualizar(contas, { papel: 'fundador' })
    const repo = repositorioDeExclusao(d1, conta)
    expect(await repo.situacao()).toMatchObject({ podeExcluir: false, fundador: true })
    expect(await repo.pedir('EXCLUIR', AGORA)).toEqual({ ok: false, motivo: 'fundador' })
    expect(await marcaDa(d1, conta)).toBeNull()
  })
})

describe('pedido de exclusão', () => {
  it('confirmação diferente de EXCLUIR não grava nada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'confirmacao')
    expect(await repositorioDeExclusao(d1, conta).pedir('excluir', AGORA)).toEqual({
      ok: false,
      motivo: 'confirmacao_invalida',
    })
    expect(await marcaDa(d1, conta)).toBeNull()
  })

  it('com assinatura em vigor, recusa com a pendência e não mexe nos envios', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'recusa')
    await assinaturaDeTeste(d1, conta, AGORA)
    await estadoDeEnvio(d1, conta)
    expect(await repositorioDeExclusao(d1, conta).pedir('EXCLUIR', AGORA)).toEqual({
      ok: false,
      motivo: 'pendencias',
      pendencias: ['assinatura'],
    })
    expect(await marcaDa(d1, conta)).toBeNull()
    expect(await envioDa(d1, conta)).toMatchObject({ pausado: false })
  })

  it('grava a marca e pausa os envios por cima de outra pausa; repetir não muda nada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'pedido')
    const outra = await criarContaDeTeste(d1, 'outra')
    await estadoDeEnvio(d1, conta, true)
    await estadoDeEnvio(d1, outra)
    const repo = repositorioDeExclusao(d1, conta)

    expect(await repo.pedir(' EXCLUIR ', AGORA)).toEqual({
      ok: true,
      exclusaoPedidaEm: AGORA,
      jaPedida: false,
    })
    expect(await marcaDa(d1, conta)).toBe(AGORA)
    expect(await envioDa(d1, conta)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'usuario',
      pausadoEm: AGORA,
    })
    expect(await repo.situacao()).toMatchObject({ podeExcluir: false, exclusaoPedidaEm: AGORA })

    expect(await repo.pedir('EXCLUIR', AGORA + 60_000)).toEqual({
      ok: true,
      exclusaoPedidaEm: AGORA,
      jaPedida: true,
    })
    expect(await marcaDa(d1, conta)).toBe(AGORA)
    // A outra conta não foi tocada.
    expect(await marcaDa(d1, outra)).toBeNull()
    expect(await envioDa(d1, outra)).toMatchObject({ pausado: false })
  })

  it('manter tira a marca, deixa os envios pausados e não toca na outra conta', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'mantida')
    const outra = await criarContaDeTeste(d1, 'outra-pedida')
    await estadoDeEnvio(d1, conta)
    await repositorioDeExclusao(d1, conta).pedir('EXCLUIR', AGORA)
    await repositorioDeExclusao(d1, outra).pedir('EXCLUIR', AGORA)

    expect(await repositorioDeExclusao(d1, conta).manter(AGORA + 60_000)).toBe(true)
    expect(await marcaDa(d1, conta)).toBeNull()
    expect(await envioDa(d1, conta)).toMatchObject({ pausado: true, motivoDaPausa: 'usuario' })
    expect(await marcaDa(d1, outra)).toBe(AGORA)
    // Sem marca, repetir não muda nada.
    expect(await repositorioDeExclusao(d1, conta).manter(AGORA + 120_000)).toBe(false)
  })
})

describe('registros de cobrança', () => {
  it('copia só os pagos e reembolsados dos três tipos, sem dono, por 5 anos, sem duplicar', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'registros')
    const assinatura = await assinaturaDeTeste(d1, conta, AGORA, {}, [
      'pago',
      'reembolsado',
      'falhou',
      'pendente',
    ])
    const adicional = await adicionalDeTeste(d1, conta, AGORA, {}, ['pago'])

    expect(await copiarRegistrosDeCobranca(d1, conta, AGORA)).toBe(3)
    expect(await copiarRegistrosDeCobranca(d1, conta, AGORA + 1)).toBe(0)

    const origens = [...assinatura.pagamentoIds.slice(0, 2), adicional.pagamentoIds[0]]
    const registros = await global(d1).selecionar(registrosDeCobranca)
    const daContaTeste = registros.filter((r) => origens.includes(r.origemId))
    expect(daContaTeste.map((r) => [r.tipo, r.estado]).sort()).toEqual([
      ['adicional', 'pago'],
      ['assinatura', 'pago'],
      ['assinatura', 'reembolsado'],
    ])
    const [primeiro] = daContaTeste.filter((r) => r.origemId === assinatura.pagamentoIds[0])
    expect(primeiro).toMatchObject({
      valorCentavos: 9_700,
      meio: 'cartao',
      provedor: 'abacatepay',
      idNoProvedor: `cobranca-${assinatura.pagamentoIds[0]}`,
      pagoEm: AGORA,
      expiraEm: AGORA + 1827 * DIA_MS,
    })
    expect(Object.keys(primeiro)).not.toContain('contaId')
  })
})

describe('marca contra novo teste grátis', () => {
  it('guarda só o hash, vale por 12 meses e a criação do trial no painel a consulta', async () => {
    const d1 = bancoDeTeste()
    const fundador = await criarContaDeTeste(d1, 'fundador')
    const nova = await criarContaDeTeste(d1, 'nova')
    const usuario = await global(d1).primeiro(usuarios, eq(usuarios.id, nova))
    await daConta(d1, nova).atualizar(contas, { whatsappPessoal: '5511912345678' })

    // A conta excluída tinha o mesmo WhatsApp e outro e-mail (em maiúsculas).
    expect(
      await gravarMarcasDeTesteGratis(
        d1,
        { email: '  Outra@Exemplo.com ', whatsapp: '+55 (11) 91234-5678' },
        AGORA,
      ),
    ).toBe(2)
    const marcas = await global(d1).selecionar(marcasDeTesteGratis)
    expect(JSON.stringify(marcas)).not.toContain('91234')
    expect(JSON.stringify(marcas)).not.toContain('exemplo')
    expect(
      await temMarcaDeTesteGratis(d1, { email: 'outra@exemplo.com', whatsapp: null }, AGORA),
    ).toBe(true)
    expect(await contaTemMarcaDeTesteGratis(d1, nova, AGORA)).toBe(true)
    expect(usuario?.email).not.toBe('outra@exemplo.com')

    const acoes = repositorioDeAcoesAdministrativas(d1, fundador)
    expect(
      await acoes.executar({ tipo: 'conceder_trial', contaAlvo: nova, dias: 7 }, AGORA + DIA_MS),
    ).toMatchObject({ ok: false, motivo: 'ja_teve_trial' })
    // O fundador confirma e dá mesmo assim.
    expect(
      (
        await acoes.executar(
          { tipo: 'conceder_trial', contaAlvo: nova, dias: 7, repetir: true },
          AGORA + DIA_MS,
        )
      ).ok,
    ).toBe(true)

    // No fim dos 12 meses, a marca não vale mais e sai no expurgo.
    const fim = AGORA + 365 * DIA_MS
    expect(await contaTemMarcaDeTesteGratis(d1, nova, fim)).toBe(false)
    expect(
      (await expurgarRegistrosEMarcasVencidos(d1, fim)).marcasDeTesteGratis,
    ).toBeGreaterThanOrEqual(2)
    expect(await global(d1).contar(marcasDeTesteGratis)).toBe(0)
  })
})

describe('rastros da conta nas tabelas globais', () => {
  it('anula a origem dos bloqueios e a conta-alvo das ações, apaga os avisos dela e não toca nos de outra', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'rastros')
    const outra = await criarContaDeTeste(d1, 'outra')
    // E-mail sem o id da conta (o das contas de teste o traz), para provar a regra do e-mail.
    const email = `fulano-${crypto.randomUUID().slice(0, 8)}@exemplo.com`
    await global(d1).atualizar(usuarios, { email }, eq(usuarios.id, conta))
    const emailDaOutra = (await global(d1).primeiro(usuarios, eq(usuarios.id, outra)))!.email
    const plataforma = global(d1)
    const numero = `5511${String(Date.now()).slice(-9)}`
    await plataforma.inserir(bloqueios, [
      { telefone: numero, motivo: 'recusa', origemConta: conta, criadoEm: AGORA },
      { telefone: `${numero}1`, motivo: 'recusa', origemConta: outra, criadoEm: AGORA },
    ])
    const acaoId = crypto.randomUUID()
    await plataforma.inserir(acoesAdministrativas, [
      { id: acaoId, tipo: 'marcar_teste', contaAlvo: conta, autor: 'f', criadoEm: AGORA },
      { id: `${acaoId}-b`, tipo: 'marcar_teste', contaAlvo: outra, autor: 'f', criadoEm: AGORA },
    ])
    await plataforma.inserir(avisosAoFundador, [
      { chave: `permanencia:${conta}`, texto: 'oferta', criadoEm: AGORA },
      {
        chave: `assinatura:${acaoId}`,
        texto: `💰 Nova\nFulano (${email})\nR$ 97`,
        criadoEm: AGORA,
      },
      { chave: `suporte:${acaoId}`, texto: `Caso\n${email}\nsem nome`, criadoEm: AGORA },
      {
        chave: `assinatura:${acaoId}-b`,
        texto: `💰 Nova\nBeltrano (${emailDaOutra})`,
        criadoEm: AGORA,
      },
      // E-mail que contém o da conta por dentro não é dela.
      { chave: `outro:${acaoId}`, texto: `Ciclano (x${email})`, criadoEm: AGORA },
    ])

    expect(await limparRastrosDaConta(d1, conta, email)).toEqual({
      bloqueios: 1,
      acoesAdministrativas: 1,
      avisosAoFundador: 3,
    })
    expect(await plataforma.primeiro(bloqueios, eq(bloqueios.telefone, numero))).toMatchObject({
      origemConta: null,
    })
    expect(
      await plataforma.primeiro(bloqueios, eq(bloqueios.telefone, `${numero}1`)),
    ).toMatchObject({ origemConta: outra })
    expect(
      await plataforma.primeiro(acoesAdministrativas, eq(acoesAdministrativas.id, acaoId)),
    ).toMatchObject({ contaAlvo: null, tipo: 'marcar_teste' })
    expect(
      await plataforma.primeiro(acoesAdministrativas, eq(acoesAdministrativas.id, `${acaoId}-b`)),
    ).toMatchObject({ contaAlvo: outra })
    const avisos = await plataforma.selecionar(avisosAoFundador)
    const chaves = avisos.map((a) => a.chave)
    expect(chaves).toContain(`assinatura:${acaoId}-b`)
    expect(chaves).toContain(`outro:${acaoId}`)
    expect(chaves).not.toContain(`permanencia:${conta}`)
    expect(chaves).not.toContain(`assinatura:${acaoId}`)
  })
})

testarIsolamento('exclusão da conta', {
  async semear(d1, contaA) {
    await assinaturaDeTeste(d1, contaA, AGORA)
    await estadoDeEnvio(d1, contaA)
    return { contaA }
  },
  tentativas: {
    'ler as pendências de A': async (d1, contaB) =>
      (await repositorioDeExclusao(d1, contaB).situacao())?.pendencias,
    'marcar a exclusão de A ou pausar os envios dela': async (d1, contaB, { contaA }) => {
      await repositorioDeExclusao(d1, contaB).pedir('EXCLUIR', AGORA)
      return marcaDa(d1, contaA)
    },
    'copiar os pagamentos de A': (d1, contaB) => copiarRegistrosDeCobranca(d1, contaB, AGORA),
  },
})
