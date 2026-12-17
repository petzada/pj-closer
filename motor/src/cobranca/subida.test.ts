// Subida para o Completo no cartão (decisões, seção 20) com a AbacatePay simulada e o D1 em memória:
// dinheiro, recusa, resposta perdida (conciliação), aviso repetido, dois cliques ao mesmo tempo,
// estorno, descida (inclusive a recusa no Pix) e a chave desligada, que controla só a venda (abrir a
// subida): confirmar uma subida já paga, descer e desfazer não dependem dela. Nenhuma API real é
// chamada.
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { somarUmMes, type ConfiguracaoDoPlano } from '../../../shared/assinatura'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import { daConta } from '../../../shared/db/dono'
import { assinaturas, pagamentos } from '../../../shared/db/esquema'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { mudarChaveDosPlanos } from '../../../shared/db/repos/assinaturas/planos'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { avisosPendentes } from '../../../shared/db/repos/fundador/avisos'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import {
  CAMPO_DA_CHAVE,
  aplicarCobranca,
  assinarNoCartao,
  cobrarRenovacao,
  ehChaveDaSubida,
  subidaEmAberto,
  subirParaOCompletoNoCartao,
} from '../../../shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '../../../shared/pagamento/abacatepay/testes/simulada'
import type { CobrancaNoCartao } from '../../../shared/pagamento/abacatepay/cliente'
import { processarAvisoDoCartao } from './avisos'
import { conciliarPendentes } from './conciliacao'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }
// Seção 21: quem assina com a chave ligada paga o Essencial de tabela (R$ 47,90); subindo, o
// recorrente vira a tabela do Completo (R$ 97) e a diferença é o que falta até ela.
const PRECO = 4_790
const ACRESCIMO_MENSAL = 4_910
/** Preço único de quem assinou com a chave desligada. */
const PRECO_UNICO = 9_700

const d1 = bancoDeTeste()

// O banco do arquivo é um só: a chave volta a ficar desligada no fim de cada teste.
afterEach(async () => {
  await mudarChaveDosPlanos(d1, 'desligado', 'fundador-teste', Date.now())
})

/**
 * Assinante do Essencial no cartão, pago em `agora`, e a chave como pedida: ligada, assina pelo
 * Essencial de tabela (R$ 47,90); desligada, pelo preço único (R$ 97).
 */
async function assinante(agora: number, chave: 'ligado' | 'desligado' = 'ligado') {
  const api = new AbacatePaySimulada()
  const contaId = await criarContaDeTeste(d1, 'subida')
  await mudarChaveDosPlanos(d1, chave, 'fundador-teste', agora - 1)
  expect(
    await assinarNoCartao(
      { d1, api, plano: FOLGADO },
      {
        contaId,
        usuario: { nome: 'Pessoa de Teste', email: `${contaId}@teste.invalid` },
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        agora,
      },
    ),
  ).toEqual({ resultado: 'pago' })
  await mudarChaveDosPlanos(d1, chave, 'fundador-teste', agora + 1)
  const repo = repositorioDeAssinaturas(d1, contaId)
  const assinatura = (await repo.obter())!
  expect(assinatura.precoCentavos).toBe(chave === 'ligado' ? PRECO : PRECO_UNICO)
  return { api, contaId, repo, assinatura }
}

const pedidosDaSubida = (api: AbacatePaySimulada) =>
  api.pedidosDeCobranca.filter((p) => ehChaveDaSubida(p.metadata[CAMPO_DA_CHAVE] ?? ''))

/** A cobrança no provedor pela nossa chave. */
function cobrancaDaChave(api: AbacatePaySimulada, chave: string): CobrancaNoCartao {
  const cobranca = [...api.cobrancas.values()].find((c) => c.metadata?.[CAMPO_DA_CHAVE] === chave)
  if (!cobranca) throw new Error(`cobrança ${chave} não existe`)
  return cobranca
}

function cobrancaDaSubida(api: AbacatePaySimulada): { cobranca: CobrancaNoCartao; chave: string } {
  const cobranca = [...api.cobrancas.values()].find((c) =>
    ehChaveDaSubida(c.metadata?.[CAMPO_DA_CHAVE] ?? ''),
  )!
  return { cobranca, chave: cobranca.metadata![CAMPO_DA_CHAVE]! }
}

/** Grava o aviso da AbacatePay como a rota grava (só o resumo do fato). */
async function avisoDoEvento(evento: string, cobrancaId: string, agora: number) {
  const avisos = repositorioDeAvisos(d1)
  const registrado = await avisos.registrar(
    {
      provedor: 'abacatepay',
      idNoProvedor: `log_${crypto.randomUUID()}`,
      instancia: null,
      tipo: evento,
      corpo: { evento, cobrancaId, devMode: true, deOutroSistema: false },
    },
    agora,
  )
  return (await avisos.obter(registrado.id))!
}

describe('subida para o Completo no cartão', () => {
  it('com a chave desligada, nada é lido, cobrado nem gravado', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora, 'desligado')
    const depois = agora + 10 * DIA_MS
    expect(await subidaEmAberto(d1, contaId, depois)).toEqual({
      pode: false,
      motivo: 'planos_desligados',
    })
    expect(await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: depois })).toEqual({
      resultado: 'negada',
      motivo: 'planos_desligados',
    })
    expect(pedidosDaSubida(api)).toHaveLength(0)
    expect(await repo.obter()).toEqual(assinatura)
    expect(await repo.historico()).toHaveLength(1)
    // Descer não depende da chave: aqui a conta é Essencial.
    expect(await repo.pedirDescidaParaOEssencial(depois)).toEqual({
      pode: false,
      motivo: 'nao_e_completo',
    })
  })

  it('cobra o proporcional dos dias que faltam e só então sobe; repetir não cobra nem soma', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora)
    const depois = agora + 10 * DIA_MS
    const dias = Math.ceil((assinatura.periodoAte! - depois) / DIA_MS)
    const valor = Math.round((ACRESCIMO_MENSAL * dias) / 30)

    const leitura = await subidaEmAberto(d1, contaId, depois)
    expect(leitura).toMatchObject({
      pode: true,
      precoDeHojeCentavos: PRECO,
      acrescimoCentavos: ACRESCIMO_MENSAL,
      precoDepoisCentavos: PRECO + ACRESCIMO_MENSAL,
      proximaCobrancaEm: assinatura.periodoAte,
      valorAgoraCentavos: valor,
      contados: { unidade: 'dias', quantidade: dias },
    })

    // O valor que a tela mostrou mudou (o dia virou): nada é cobrado.
    expect(
      await subirParaOCompletoNoCartao({ d1, api }, { contaId, valorMostrado: 1, agora: depois }),
    ).toMatchObject({ resultado: 'valor_mudou', valorCentavos: valor })
    expect(pedidosDaSubida(api)).toHaveLength(0)

    expect(
      await subirParaOCompletoNoCartao(
        { d1, api },
        { contaId, valorMostrado: valor, agora: depois },
      ),
    ).toEqual({ resultado: 'subiu' })
    expect(pedidosDaSubida(api)).toHaveLength(1)
    expect(pedidosDaSubida(api)[0]).toMatchObject({
      valorCentavos: valor,
      cardToken: assinatura.idNoProvedor,
    })
    // A data de cobrança e o período não mudam; o recorrente já é o do Completo.
    expect(await repo.obter()).toMatchObject({
      plano: 'crescimento',
      precoCentavos: PRECO + ACRESCIMO_MENSAL,
      precoAntesDoCompletoCentavos: PRECO,
      periodoAte: assinatura.periodoAte,
      proximaCobrancaEm: assinatura.proximaCobrancaEm,
      estado: 'ativa',
    })
    const [subida] = await repo.historico(1)
    expect(subida).toMatchObject({
      tipo: 'subida_de_plano',
      estado: 'pago',
      valorCentavos: valor,
      periodoDe: null,
    })

    // Segundo clique: já é Completo, nada é cobrado.
    expect(await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: depois + 1 })).toEqual({
      resultado: 'negada',
      motivo: 'ja_completo',
    })
    // O aviso da mesma cobrança chega depois: não soma o acréscimo de novo.
    const cobranca = [...api.cobrancas.values()].find((c) =>
      ehChaveDaSubida(c.metadata?.[CAMPO_DA_CHAVE] ?? ''),
    )!
    expect(
      await aplicarCobranca(d1, contaId, subida!.idNoProvedor!, cobranca, depois + MINUTO_MS),
    ).toBe('repetido')
    expect((await repo.obter())!.precoCentavos).toBe(PRECO + ACRESCIMO_MENSAL)
    expect(pedidosDaSubida(api)).toHaveLength(1)

    // A renovação seguinte sai pelo preço do Completo, como mensalidade.
    const vencimento = somarUmMes(agora)
    expect(
      await cobrarRenovacao({ d1, api }, { contaId, assinaturaId: assinatura.id }, vencimento),
    ).toBe('pago')
    expect((await repo.historico(1))[0]).toMatchObject({
      tipo: 'mensalidade',
      valorCentavos: PRECO + ACRESCIMO_MENSAL,
    })
  })

  it('quem já paga a tabela do Completo (Essencial a R$ 97) sobe sem cobrança e sem R$ 0,00', async () => {
    const agora = Date.now()
    // Assinou pelo preço único com a chave desligada e não entrou na cortesia.
    const { api, contaId, repo, assinatura } = await assinante(agora, 'desligado')
    await mudarChaveDosPlanos(d1, 'ligado', 'fundador-teste', agora + 2)
    const depois = agora + 10 * DIA_MS
    expect(await subidaEmAberto(d1, contaId, depois)).toMatchObject({
      pode: true,
      acrescimoCentavos: 0,
      precoDepoisCentavos: PRECO_UNICO,
      valorAgoraCentavos: 0,
    })
    expect(
      await subirParaOCompletoNoCartao({ d1, api }, { contaId, valorMostrado: 0, agora: depois }),
    ).toEqual({ resultado: 'subiu' })
    expect(pedidosDaSubida(api)).toHaveLength(0)
    expect(await repo.obter()).toMatchObject({
      plano: 'crescimento',
      precoCentavos: PRECO_UNICO,
      periodoAte: assinatura.periodoAte,
    })
    expect(await repo.historico()).toHaveLength(1)
  })

  it('cartão recusado não muda o plano nem a assinatura', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora)
    api.proximas.push({ tipo: 'recusar' })
    const r = await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: agora + DIA_MS })
    expect(r.resultado).toBe('recusado')
    expect(await repo.obter()).toMatchObject({
      plano: 'inicial',
      precoCentavos: PRECO,
      estado: 'ativa',
      novaTentativaEm: null,
      proximaCobrancaEm: assinatura.proximaCobrancaEm,
    })
    expect((await repo.historico(1))[0]).toMatchObject({
      tipo: 'subida_de_plano',
      estado: 'falhou',
    })
  })

  it('sem resposta fica pendente; a conciliação completa a subida sem cobrar de novo', async () => {
    const agora = Date.now()
    const { api, contaId, repo } = await assinante(agora)
    // Perto do relógio real: a listagem simulada data as cobranças com a hora de verdade.
    const t = agora + MINUTO_MS
    api.proximas.push({ tipo: 'perder_resposta' })
    expect(await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t })).toEqual({
      resultado: 'processando',
    })
    expect((await repo.obter())!.plano).toBe('inicial')
    // Outro clique logo depois: a cobrança anterior ainda espera resposta.
    expect(
      (await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t + MINUTO_MS })).resultado,
    ).toBe('em_andamento')
    await conciliarPendentes({ d1, api }, t + 11 * MINUTO_MS)
    expect((await repo.obter())!.plano).toBe('crescimento')
    // A conciliação repetida não muda nada.
    await conciliarPendentes({ d1, api }, t + 12 * MINUTO_MS)
    expect((await repo.obter())!.precoCentavos).toBe(PRECO + ACRESCIMO_MENSAL)
    expect(pedidosDaSubida(api)).toHaveLength(1)
  })

  it('dois cliques ao mesmo tempo cobram uma vez só', async () => {
    const agora = Date.now()
    const { api, contaId, repo } = await assinante(agora)
    const t = agora + 3 * DIA_MS
    const resultados = await Promise.all([
      subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t }),
      subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t }),
    ])
    expect(pedidosDaSubida(api)).toHaveLength(1)
    expect(resultados.map((r) => r.resultado).sort()).toContain('subiu')
    expect((await repo.obter())!.precoCentavos).toBe(PRECO + ACRESCIMO_MENSAL)
  })

  it('estorno da diferença não encerra a assinatura', async () => {
    const agora = Date.now()
    const { api, contaId, repo } = await assinante(agora)
    const t = agora + 2 * DIA_MS
    expect((await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t })).resultado).toBe(
      'subiu',
    )
    const cobranca = [...api.cobrancas.values()].find((c) =>
      ehChaveDaSubida(c.metadata?.[CAMPO_DA_CHAVE] ?? ''),
    )!
    const chave = cobranca.metadata![CAMPO_DA_CHAVE]!
    const estornada = { ...cobranca, status: 'REFUNDED' as const }
    expect(await aplicarCobranca(d1, contaId, chave, estornada, t + DIA_MS)).toBe('estornado')
    expect(await aplicarCobranca(d1, contaId, chave, estornada, t + DIA_MS + 1)).toBe('repetido')
    // O Completo segue até o fim do período pago e desce nele (a marca não muda na repetição).
    const depois = (await repo.obter())!
    expect(depois).toMatchObject({ estado: 'ativa', plano: 'crescimento' })
    expect(depois.descidaDoPlanoEm).toBe(depois.periodoAte)
    expect((await repo.historico(1))[0]).toMatchObject({
      tipo: 'subida_de_plano',
      estado: 'reembolsado',
    })
  })
})

describe('descida para o Essencial', () => {
  it('marca no fim do período, desfaz e recusa no Pix Automático', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora)
    const t = agora + 2 * DIA_MS
    expect((await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t })).resultado).toBe(
      'subiu',
    )
    expect(await repo.pedirDescidaParaOEssencial(t + 1)).toEqual({
      pode: true,
      descidaEm: assinatura.periodoAte,
    })
    expect((await repo.desfazerDescidaDoPlano(t + 2))!.descidaDoPlanoEm).toBeNull()

    // No Pix Automático a recorrência cobra sempre o mesmo valor: a descida é recusada.
    await daConta(d1, contaId).atualizar(assinaturas, { meio: 'pix_automatico' })
    expect(await repo.pedirDescidaParaOEssencial(t + 3)).toEqual({
      pode: false,
      motivo: 'pix_automatico',
    })
    expect((await repo.obter())!.descidaDoPlanoEm).toBeNull()
  })
})

describe('correções antes de ligar a chave (seção 20)', () => {
  it('renovação do Completo sem resposta: a descida é recusada e a confirmação depois vale como Completo pago', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora)
    expect(
      (await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: agora + 2 * DIA_MS }))
        .resultado,
    ).toBe('subiu')
    const vencimento = assinatura.periodoAte!
    api.proximas.push({ tipo: 'perder_resposta' })
    await cobrarRenovacao({ d1, api }, { contaId, assinaturaId: assinatura.id }, vencimento)
    const [renovacao] = await repo.historico(1)
    expect(renovacao).toMatchObject({
      tipo: 'mensalidade',
      estado: 'pendente',
      plano: 'crescimento',
    })
    // A renovação está em curso: descer agora faria a pessoa pagar R$ 148,91 por um período do
    // Essencial. Com a chave desligada a resposta é a mesma (descer não depende dela).
    await mudarChaveDosPlanos(d1, 'desligado', 'fundador-teste', vencimento)
    expect(await repo.pedirDescidaParaOEssencial(vencimento + MINUTO_MS)).toEqual({
      pode: false,
      motivo: 'periodo_vencido',
    })
    const chave = renovacao!.idNoProvedor!
    expect(
      await aplicarCobranca(d1, contaId, chave, cobrancaDaChave(api, chave), vencimento + HORA_MS),
    ).toBe('pago')
    const depois = (await repo.obter())!
    expect(depois).toMatchObject({
      plano: 'crescimento',
      precoCentavos: PRECO + ACRESCIMO_MENSAL,
      descidaDoPlanoEm: null,
    })
    expect(depois.periodoAte).toBeGreaterThan(vencimento)
  })

  it('descida do mesmo período já aplicada: a renovação do Completo paga depois vale e desce no fim dela', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora)
    expect(
      (await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: agora + 2 * DIA_MS }))
        .resultado,
    ).toBe('subiu')
    const vencimento = assinatura.periodoAte!
    api.proximas.push({ tipo: 'perder_resposta' })
    await cobrarRenovacao({ d1, api }, { contaId, assinaturaId: assinatura.id }, vencimento)
    const [renovacao] = await repo.historico(1)
    expect(renovacao!.periodoDe).toBe(vencimento)
    // Estado deixado por uma descida aplicada no mesmo período (código antigo ou corrida).
    await daConta(d1, contaId).atualizar(assinaturas, {
      plano: 'inicial',
      descidaDoPlanoEm: vencimento,
      precoCentavos: PRECO,
      precoAntesDoCompletoCentavos: null,
    })
    const chave = renovacao!.idNoProvedor!
    expect(
      await aplicarCobranca(d1, contaId, chave, cobrancaDaChave(api, chave), vencimento + HORA_MS),
    ).toBe('pago')
    const depois = (await repo.obter())!
    expect(depois).toMatchObject({
      plano: 'crescimento',
      precoCentavos: PRECO + ACRESCIMO_MENSAL,
      precoAntesDoCompletoCentavos: PRECO,
      estado: 'ativa',
    })
    expect(depois.periodoAte).toBeGreaterThan(vencimento)
    expect(depois.descidaDoPlanoEm).toBe(depois.periodoAte)
  })

  it('a confirmação da subida já paga não depende da chave', async () => {
    const agora = Date.now()
    const { api, contaId, repo } = await assinante(agora)
    const t = agora + MINUTO_MS
    api.proximas.push({ tipo: 'perder_resposta' })
    expect(await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t })).toEqual({
      resultado: 'processando',
    })
    await mudarChaveDosPlanos(d1, 'desligado', 'fundador-teste', t + 1)
    const { cobranca, chave } = cobrancaDaSubida(api)
    expect(await aplicarCobranca(d1, contaId, chave, cobranca, t + 2 * MINUTO_MS)).toBe('pago')
    expect(await repo.obter()).toMatchObject({
      plano: 'crescimento',
      precoCentavos: PRECO + ACRESCIMO_MENSAL,
    })
  })

  it('subida paga e recusada depois: resultado próprio (devolver) e aviso ao fundador', async () => {
    const agora = Date.now()
    const { api, contaId, repo } = await assinante(agora)
    const t = agora + MINUTO_MS
    api.proximas.push({ tipo: 'perder_resposta' })
    expect((await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t })).resultado).toBe(
      'processando',
    )
    // A pessoa cancela antes de a diferença ser confirmada.
    await daConta(d1, contaId).atualizar(assinaturas, { canceladaEm: t + 1 })
    const r = await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t + 3 * MINUTO_MS })
    expect(r).toMatchObject({ resultado: 'devolver' })
    expect((r as { erro: string }).erro).toContain('será devolvido')
    expect((await repo.obter())!.plano).toBe('inicial')
    const avisos = (await avisosPendentes(d1, t + 3 * MINUTO_MS, 10_000)).filter((a) =>
      a.chave.startsWith('subida-a-devolver:'),
    )
    expect(avisos).toHaveLength(1)
  })

  it('menos de 24 h de período: a entrada recusa; a confirmação na nova tentativa devolve', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora)
    const fim = assinatura.periodoAte!
    expect(await subidaEmAberto(d1, contaId, fim - 12 * HORA_MS)).toEqual({
      pode: false,
      motivo: 'menos_de_um_dia',
    })
    // A diferença aberta com tempo e sem resposta; a renovação é recusada antes da confirmação.
    const t = agora + MINUTO_MS
    api.proximas.push({ tipo: 'perder_resposta' })
    expect((await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t })).resultado).toBe(
      'processando',
    )
    await daConta(d1, contaId).atualizar(assinaturas, {
      estado: 'em_tentativa',
      novaTentativaEm: fim + DIA_MS,
    })
    // O período que a diferença cobria acabou: pelo lado seguro, não sobe e o valor é devolvido.
    const { cobranca, chave } = cobrancaDaSubida(api)
    expect(await aplicarCobranca(d1, contaId, chave, cobranca, fim + HORA_MS)).toBe(
      'subida_a_devolver',
    )
    expect(await repo.obter()).toMatchObject({ plano: 'inicial', periodoAte: fim })
    expect(
      (await avisosPendentes(d1, fim + HORA_MS, 10_000)).filter(
        (a) => a.chave === `subida-a-devolver:${chave}`,
      ),
    ).toHaveLength(1)
  })

  it('contestação perdida da subida: marca a descida e o aviso não diz assinatura encerrada', async () => {
    const agora = Date.now()
    const { api, contaId, repo } = await assinante(agora)
    const t = agora + 2 * DIA_MS
    expect((await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t })).resultado).toBe(
      'subiu',
    )
    const { cobranca } = cobrancaDaSubida(api)
    api.cobrancas.set(cobranca.id, { ...cobranca, status: 'REFUNDED' })
    const aviso = await avisoDoEvento('transparent.lost', cobranca.id, t + DIA_MS)
    await processarAvisoDoCartao(
      { d1, api: () => api, whatsapp: () => ({ removerConexao: async () => {} }) },
      aviso,
      t + DIA_MS,
    )
    const depois = (await repo.obter())!
    expect(depois).toMatchObject({ estado: 'ativa', plano: 'crescimento' })
    expect(depois.descidaDoPlanoEm).toBe(depois.periodoAte)
    const alertas = (await avisosPendentes(d1, t + DIA_MS, 10_000)).filter((a) =>
      a.chave.includes(cobranca.id),
    )
    expect(alertas.length).toBeGreaterThan(0)
    for (const a of alertas) expect(a.texto).not.toContain('a assinatura foi encerrada')
  })
})

describe('diferença da subida fora do período ou repetida (revisão final, seção 20)', () => {
  it('subida pendente, renovação aberta como Essencial: a subida é devolvida e a renovação paga vale', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora)
    const vencimento = assinatura.periodoAte!
    api.proximas.push({ tipo: 'perder_resposta' })
    expect(
      (await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: agora + MINUTO_MS }))
        .resultado,
    ).toBe('processando')
    api.proximas.push({ tipo: 'perder_resposta' })
    await cobrarRenovacao({ d1, api }, { contaId, assinaturaId: assinatura.id }, vencimento)
    const [renovacao] = await repo.historico(1)
    expect(renovacao).toMatchObject({ tipo: 'mensalidade', estado: 'pendente', plano: 'inicial' })

    const { cobranca, chave } = cobrancaDaSubida(api)
    expect(await aplicarCobranca(d1, contaId, chave, cobranca, vencimento + HORA_MS)).toBe(
      'subida_a_devolver',
    )
    expect((await repo.obter())!.plano).toBe('inicial')
    // A renovação aberta como Essencial é aceita (antes, recusada por plano diferente).
    const chaveDaRenovacao = renovacao!.idNoProvedor!
    expect(
      await aplicarCobranca(
        d1,
        contaId,
        chaveDaRenovacao,
        cobrancaDaChave(api, chaveDaRenovacao),
        vencimento + 2 * HORA_MS,
      ),
    ).toBe('pago')
    const depois = (await repo.obter())!
    expect(depois).toMatchObject({ estado: 'ativa', plano: 'inicial', precoCentavos: PRECO })
    expect(depois.periodoAte).toBeGreaterThan(vencimento)
  })

  it('período já renovado quando a diferença é confirmada: devolve, sem subir', async () => {
    const agora = Date.now()
    const { api, contaId, repo, assinatura } = await assinante(agora)
    const vencimento = assinatura.periodoAte!
    api.proximas.push({ tipo: 'perder_resposta' })
    expect(
      (await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: agora + MINUTO_MS }))
        .resultado,
    ).toBe('processando')
    await cobrarRenovacao({ d1, api }, { contaId, assinaturaId: assinatura.id }, vencimento)
    const renovada = (await repo.obter())!
    expect(renovada.periodoAte).toBeGreaterThan(vencimento)

    const { cobranca, chave } = cobrancaDaSubida(api)
    expect(await aplicarCobranca(d1, contaId, chave, cobranca, vencimento + HORA_MS)).toBe(
      'subida_a_devolver',
    )
    expect(await repo.obter()).toMatchObject({ plano: 'inicial', precoCentavos: PRECO })
  })

  it('tentativa dada como falha e paga depois de outra subir: devolve, e o estorno dela não marca a descida', async () => {
    const agora = Date.now()
    const { api, contaId, repo } = await assinante(agora)
    const t = agora + MINUTO_MS
    api.proximas.push({ tipo: 'perder_resposta' })
    expect((await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t })).resultado).toBe(
      'processando',
    )
    const chaveA = pedidosDaSubida(api)[0]!.metadata[CAMPO_DA_CHAVE]!
    // A tentativa A é dada como falha (sem resposta) e a pessoa tenta de novo: B passa.
    await daConta(d1, contaId).atualizar(
      pagamentos,
      { estado: 'falhou', falhouEm: t + 1 },
      eq(pagamentos.idNoProvedor, chaveA),
    )
    expect(
      (await subirParaOCompletoNoCartao({ d1, api }, { contaId, agora: t + MINUTO_MS })).resultado,
    ).toBe('subiu')
    expect(pedidosDaSubida(api)).toHaveLength(2)

    // O provedor paga A depois: não é uma segunda subida, é devolução.
    const cobrancaA = cobrancaDaChave(api, chaveA)
    expect(await aplicarCobranca(d1, contaId, chaveA, cobrancaA, t + 3 * MINUTO_MS)).toBe(
      'subida_a_devolver',
    )
    expect(await repo.obter()).toMatchObject({
      plano: 'crescimento',
      precoCentavos: PRECO + ACRESCIMO_MENSAL,
      descidaDoPlanoEm: null,
    })
    expect(
      (await avisosPendentes(d1, t + 3 * MINUTO_MS, 10_000)).filter(
        (a) => a.chave === `subida-a-devolver:${chaveA}`,
      ),
    ).toHaveLength(1)

    // O fundador devolve A: o Completo pago por B continua, sem descida marcada.
    const estornadaA = { ...cobrancaA, status: 'REFUNDED' as const }
    expect(await aplicarCobranca(d1, contaId, chaveA, estornadaA, t + DIA_MS)).toBe('estornado')
    expect(await repo.obter()).toMatchObject({ plano: 'crescimento', descidaDoPlanoEm: null })
  })
})
