// Reembolso pelo painel, contra o repositório real (D1 em memória), a AbacatePay e a Woovi
// simuladas e um WhatsApp de mentira. Nenhuma API real é chamada.
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../assinatura'
import type { IdConta } from '../contratos/conta'
import type { ProvedorWhatsApp } from '../contratos/whatsapp'
import { DIA_MS, MINUTO_MS } from '../contratos/tempo'
import { daConta, global } from '../db/dono'
import { assinaturas, avisosAoFundador, pagamentos } from '../db/esquema'
import {
  cobrancasDevidas,
  conexoesDeContasEstornadas,
  repositorioDeAssinaturas,
} from '../db/repos/assinaturas/assinaturas'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { marcarDevolvida, repositorioDeDevolucoes } from '../db/repos/devolucoes/devolucoes'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { mudarChaveDosPlanos } from '../db/repos/assinaturas/planos'
import {
  CAMPO_DA_CHAVE,
  aplicarCobranca,
  assinarNoCartao,
  subirParaOCompletoNoCartao,
} from './abacatepay'
import { ErroDaAbacatePay } from './abacatepay/cliente'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from './abacatepay/testes/simulada'
import { reembolsarPeloPainel } from './reembolso'
import { iniciarPixAutomatico } from './woovi'
import { ErroDaWoovi } from './woovi/cliente'
import { WooviSimulada } from './woovi/testes/woovi-simulada'
import { vendedorPrincipalDa } from '../contratos/vendedor'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }

function whatsappDeMentira() {
  const removidas: string[] = []
  const provedor = {
    nome: 'whatsmiau',
    async removerConexao(instancia: string) {
      removidas.push(instancia)
    },
  } as unknown as ProvedorWhatsApp
  return { provedor, removidas }
}

function cenario() {
  return {
    d1: bancoDeTeste(),
    api: new AbacatePaySimulada(),
    woovi: new WooviSimulada(),
    whatsapp: whatsappDeMentira(),
  }
}
type Cenario = ReturnType<typeof cenario>

function deps(c: Cenario, contaId: IdConta, agora: number) {
  return {
    d1: c.d1,
    contaId,
    agora,
    abacatepay: () => c.api,
    woovi: () => c.woovi,
    whatsapp: () => c.whatsapp.provedor,
  }
}

async function conectar(c: Cenario, contaId: IdConta, agora: number) {
  const conexoes = repositorioDeConexoes(c.d1, contaId, vendedorPrincipalDa(contaId))
  const { instancia } = await conexoes.registrar({ instancia: `pj-closer-${contaId}` }, agora)
  await conexoes.registrarEstado({ estado: 'conectada', numero: '5511988887777' }, agora)
  return instancia
}

async function assinanteNoCartao(c: Cenario, agora: number) {
  const contaId = await criarContaDeTeste(c.d1, 'reembolso-cartao')
  const r = await assinarNoCartao(
    { d1: c.d1, api: c.api, plano: FOLGADO, woovi: c.woovi },
    {
      contaId,
      usuario: { nome: 'Ana', email: `${contaId}@teste.invalid` },
      token: TOKEN_DE_TESTE,
      cpf: CPF_DE_TESTE,
      celular: CELULAR_DE_TESTE,
      consentimento: true,
      agora,
    },
  )
  expect(r.resultado).toBe('pago')
  return contaId
}

describe('reembolso pelo painel', () => {
  it('cartão: devolve na AbacatePay, para a cobrança, encerra e libera o WhatsApp', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    const instancia = await conectar(c, contaId, agora)

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
      motivo: 'Pediu reembolso na garantia',
    })
    expect(r).toMatchObject({ ok: true, provedor: 'abacatepay', valorCentavos: 9_700 })
    expect(c.api.reembolsos).toHaveLength(1)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    expect((await repo.resumo(agora + 1000)).situacao).toBe('encerrada')
    expect((await repo.obter())?.idNoProvedor).toBeNull()
    const [pagamento] = await daConta(c.d1, contaId).selecionar(pagamentos)
    expect(pagamento.estado).toBe('reembolsado')
    expect(c.whatsapp.removidas).toEqual([instancia])
    expect(
      await repositorioDeConexoes(c.d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).toBeNull()
    // Nada a cobrar no mês seguinte.
    const devidas = await cobrancasDevidas(c.d1, agora + 40 * DIA_MS)
    expect(devidas.map((d) => d.contaId)).not.toContain(contaId)

    // Repetir não devolve de novo: o último pagamento já foi reembolsado.
    const deNovo = await reembolsarPeloPainel(deps(c, contaId, agora + 2000), {
      devolverNoProvedor: true,
    })
    expect(deNovo).toMatchObject({ ok: false, motivo: 'ja_reembolsado' })
    expect(c.api.reembolsos).toHaveLength(1)
  })

  it('cartão com subida ao Completo no período: devolve a mensalidade e lista a subida ao fundador', async () => {
    const c = cenario()
    const agora = Date.now()
    // Assina com a chave ligada (Essencial de tabela, R$ 47,90): quem paga a tabela do Completo
    // não tem diferença a subir (seção 21).
    await mudarChaveDosPlanos(c.d1, 'ligado', 'fundador-teste', agora - 1)
    try {
      const contaId = await assinanteNoCartao(c, agora)
      // Uma tentativa A sem resposta, dada como falha e paga depois de B subir: é devolvida com
      // aviso próprio e fica fora da lista do reembolso (o fundador não devolve duas vezes).
      c.api.proximas.push({ tipo: 'perder_resposta' })
      expect(
        (
          await subirParaOCompletoNoCartao(
            { d1: c.d1, api: c.api },
            { contaId, agora: agora + 2 * DIA_MS - MINUTO_MS },
          )
        ).resultado,
      ).toBe('processando')
      const chaveA = c.api.pedidosDeCobranca.at(-1)!.metadata[CAMPO_DA_CHAVE]!
      await daConta(c.d1, contaId).atualizar(
        pagamentos,
        { estado: 'falhou' },
        eq(pagamentos.idNoProvedor, chaveA),
      )
      expect(
        (
          await subirParaOCompletoNoCartao(
            { d1: c.d1, api: c.api },
            { contaId, agora: agora + 2 * DIA_MS },
          )
        ).resultado,
      ).toBe('subiu')
      const cobrancaA = [...c.api.cobrancas.values()].find(
        (x) => x.metadata?.[CAMPO_DA_CHAVE] === chaveA,
      )!
      expect(
        await aplicarCobranca(c.d1, contaId, chaveA, cobrancaA, agora + 2 * DIA_MS + MINUTO_MS),
      ).toBe('subida_a_devolver')
      const r = await reembolsarPeloPainel(deps(c, contaId, agora + 3 * DIA_MS), {
        devolverNoProvedor: true,
      })
      expect(r).toMatchObject({ ok: true, valorCentavos: 4_790 })
      if (!r.ok) throw new Error('reembolso falhou')
      expect(r.subidasParaDevolver).toHaveLength(1)
      expect(r.subidasParaDevolver[0]!.valorCentavos).toBeGreaterThan(0)
      // Só a mensalidade é devolvida no provedor; a subida fica para o fundador, com o valor.
      expect(c.api.reembolsos).toHaveLength(1)
      const alertas = await global(c.d1).selecionar(avisosAoFundador)
      expect(alertas.filter((a) => a.chave.startsWith('reembolso-subidas:'))).toHaveLength(1)
    } finally {
      await mudarChaveDosPlanos(c.d1, 'desligado', 'fundador-teste', Date.now())
    }
  })

  it('cartão: acha a cobrança depois das 100 primeiras da conta compartilhada', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    c.api.criarCobrancasDeOutrosSistemas(150)

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: true, provedor: 'abacatepay' })
    expect(c.api.reembolsos).toHaveLength(1)
    expect(c.api.listagens.length).toBeGreaterThanOrEqual(2)
  })

  it('cartão: listagem incompleta (rate limit) não reembolsa e diz que não conseguiu conferir', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    c.api.criarCobrancasDeOutrosSistemas(150)
    c.api.falharListagemNaPagina = c.api.listagens.length + 1

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'falhou_no_provedor' })
    expect(r.ok ? '' : r.erro).toMatch(/Não foi possível conferir/)
    expect(c.api.reembolsos).toHaveLength(0)
  })

  it('cartão: venda já liquidada é recusa do provedor, não falha, e orienta o Pix pelo painel', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    c.api.recusaDeReembolso =
      'Não é possível reembolsar pelo cartão porque essa venda já foi liquidada. Faça um Pix para o comprador final.'

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'recusado_pelo_provedor' })
    expect(r.ok ? '' : r.erro).toMatch(/já liquidada.*Pix pelo painel da AbacatePay.*Só registrar/)
    // Nada mudou no PJ Closer: o pagamento segue pago e a assinatura, ativa.
    const [pagamento] = await daConta(c.d1, contaId).selecionar(pagamentos)
    expect(pagamento.estado).toBe('pago')
    expect((await repositorioDeAssinaturas(c.d1, contaId).obter())?.idNoProvedor).not.toBeNull()

    // Depois do Pix pelo painel, "Só registrar" acerta o PJ Closer.
    const registro = await reembolsarPeloPainel(deps(c, contaId, agora + 2000), {
      devolverNoProvedor: false,
    })
    expect(registro).toMatchObject({ ok: true, devolvidoNoProvedor: false })
  })

  it('cartão: outra regra do provedor (saldo) também é recusa, com o texto dele', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    c.api.recusaDeReembolso = 'Saldo insuficiente para realizar o reembolso.'

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'recusado_pelo_provedor' })
    expect(r.ok ? '' : r.erro).toContain('Saldo insuficiente para realizar o reembolso.')
  })

  it('cartão: falha interna do provedor continua como falha (502)', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    c.api.recusaDeReembolso = 'Falha ao processar o reembolso.'

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'falhou_no_provedor' })
  })

  it('cartão: 400 na listagem das cobranças é falha (defeito nosso), não recusa da devolução', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    c.api.listarCobrancas = async () => {
      throw new ErroDaAbacatePay('Invalid startDate', 400)
    }

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'falhou_no_provedor' })
    expect(c.api.reembolsos).toHaveLength(0)
  })

  it('conta sem nenhum pagamento: recusa com "sem pagamento"', async () => {
    const c = cenario()
    const contaId = await criarContaDeTeste(c.d1, 'reembolso-sem-pagamento')
    const r = await reembolsarPeloPainel(deps(c, contaId, Date.now()), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'sem_pagamento' })
  })

  it('segundo pedido de reembolso não devolve o pagamento do mês anterior', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    // Segundo mês pago: a conta tem dois pagamentos recebidos.
    const mes2 = agora + 31 * DIA_MS
    await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor: `mes-2-${contaId}`,
      valorCentavos: 9_700,
      pagoEm: mes2,
      agora: mes2,
    })
    const pagos = () =>
      daConta(c.d1, contaId)
        .selecionar(pagamentos)
        .then((linhas) => linhas.map((p) => p.estado).sort())
    expect(await pagos()).toEqual(['pago', 'pago'])

    // "Só registrar": o dinheiro do segundo mês já foi devolvido no painel do provedor.
    const primeiro = await reembolsarPeloPainel(deps(c, contaId, mes2 + 1000), {
      devolverNoProvedor: false,
    })
    expect(primeiro).toMatchObject({ ok: true })
    expect(await pagos()).toEqual(['pago', 'reembolsado'])

    // Repetir (dois cliques, ou "Fazer reembolso" depois de "Só registrar") é recusado: o
    // pagamento do primeiro mês continua pago e nada vai ao provedor.
    for (const devolverNoProvedor of [true, false]) {
      const segundo = await reembolsarPeloPainel(deps(c, contaId, mes2 + 2000), {
        devolverNoProvedor,
      })
      expect(segundo).toMatchObject({ ok: false, motivo: 'ja_reembolsado' })
    }
    expect(await pagos()).toEqual(['pago', 'reembolsado'])
    expect(c.api.reembolsos).toHaveLength(0)

    // Cobrança recusada mais nova não esconde que o último pagamento recebido já foi devolvido.
    await repo.registrarFalhaDeCobranca({
      provedor: 'abacatepay',
      idNoProvedor: `recusada-${contaId}`,
      agora: mes2 + 3000,
    })
    const terceiro = await reembolsarPeloPainel(deps(c, contaId, mes2 + 4000), {
      devolverNoProvedor: true,
    })
    expect(terceiro).toMatchObject({ ok: false, motivo: 'ja_reembolsado' })
    expect(await pagos()).toEqual(['falhou', 'pago', 'reembolsado'])
    expect(c.api.reembolsos).toHaveLength(0)
  })

  it('conta que cancelou sozinha na garantia (já encerrada) ainda pode ser reembolsada', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    // A assinatura está encerrada antes do reembolso, com o pagamento ainda pago.
    await daConta(c.d1, contaId).atualizar(assinaturas, {
      estado: 'encerrada',
      canceladaEm: agora + 500,
      encerradaEm: agora + 500,
      vencidaEm: agora + 500,
    })
    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: true, valorCentavos: 9_700 })
    expect(c.api.reembolsos).toHaveLength(1)
  })

  it('falha no meio (devolvido no provedor, estorno não gravado): repetir termina sem devolver de novo', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    // Primeira tentativa: o provedor devolve e o PJ Closer para antes de gravar o estorno.
    const quebrado = deps(c, contaId, agora + 1000)
    await expect(
      reembolsarPeloPainel(
        {
          ...quebrado,
          d1: new Proxy(c.d1, {
            get(alvo, campo, receptor) {
              // Depois da devolução, o banco some.
              if (c.api.reembolsos.length > 0) throw new Error('D1 fora')
              const valor = Reflect.get(alvo, campo, receptor)
              return typeof valor === 'function' ? valor.bind(alvo) : valor
            },
          }),
        },
        { devolverNoProvedor: true },
      ),
    ).rejects.toThrow('D1 fora')
    expect(c.api.reembolsos).toHaveLength(1)
    const [pagamento] = await daConta(c.d1, contaId).selecionar(pagamentos)
    expect(pagamento.estado).toBe('pago')

    const deNovo = await reembolsarPeloPainel(deps(c, contaId, agora + 2000), {
      devolverNoProvedor: true,
    })
    expect(deNovo).toMatchObject({ ok: true })
    // A cobrança já estava devolvida na AbacatePay: não há segunda devolução.
    expect(c.api.reembolsos).toHaveLength(1)
    expect((await daConta(c.d1, contaId).selecionar(pagamentos))[0].estado).toBe('reembolsado')
  })

  it('"só registrar" não chama a devolução no provedor, mas acerta todo o resto', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: false,
    })
    expect(r).toMatchObject({ ok: true, devolvidoNoProvedor: false })
    expect(c.api.reembolsos).toHaveLength(0)
    expect((await repositorioDeAssinaturas(c.d1, contaId).resumo(agora + 1000)).situacao).toBe(
      'encerrada',
    )
  })

  it('"só registrar" no cartão também remove a instância do WhatsMiau na hora', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    await conectar(c, contaId, agora)
    const instancia = (await repositorioDeConexoes(
      c.d1,
      contaId,
      vendedorPrincipalDa(contaId),
    ).obterAtiva())!.instancia

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: false,
    })
    expect(r).toMatchObject({ ok: true, devolvidoNoProvedor: false, conexaoRemovida: true })
    expect(c.whatsapp.removidas).toEqual([instancia])
    expect(
      await repositorioDeConexoes(c.d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).toBeNull()
  })

  it('WhatsMiau fora na remoção: a conexão continua viva para a rotina tentar de novo', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    await conectar(c, contaId, agora)
    const fora = {
      async removerConexao() {
        throw new Error('WhatsMiau fora')
      },
    } as unknown as ProvedorWhatsApp

    const r = await reembolsarPeloPainel(
      { ...deps(c, contaId, agora + 1000), whatsapp: () => fora },
      { devolverNoProvedor: true },
    )
    expect(r).toMatchObject({ ok: true, conexaoRemovida: false })
    expect((await repositorioDeAssinaturas(c.d1, contaId).resumo(agora + 1000)).situacao).toBe(
      'encerrada',
    )
    expect(
      await repositorioDeConexoes(c.d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
    ).not.toBeNull()
    expect(await conexoesDeContasEstornadas(c.d1)).toContain(contaId)
  })

  it('se o provedor recusa a devolução, nada muda no PJ Closer', async () => {
    const c = cenario()
    const agora = Date.now()
    const contaId = await assinanteNoCartao(c, agora)
    c.api.reembolsarCobranca = async () => {
      throw new Error('Saldo insuficiente')
    }
    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: false, motivo: 'falhou_no_provedor' })
    expect((await repositorioDeAssinaturas(c.d1, contaId).resumo(agora + 1000)).situacao).toBe(
      'ativa',
    )
  })

  /** Assinante do Pix Automático com a primeira parcela paga. */
  async function assinanteNoPix(c: Cenario, agora: number) {
    const contaId = await criarContaDeTeste(c.d1, 'reembolso-pix')
    const inicio = await iniciarPixAutomatico(
      {
        d1: c.d1,
        woovi: c.woovi,
        plano: FOLGADO,
        contaId,
        usuario: { nome: 'Ana', email: `${contaId}@teste.invalid` },
        agora,
      },
      {
        cpf: '52998224725',
        telefone: '5511912345678',
        endereco: {
          cep: '01310100',
          rua: 'Avenida Paulista',
          numero: '1000',
          bairro: 'Bela Vista',
          cidade: 'São Paulo',
          uf: 'SP',
        },
      },
    )
    expect(inicio.situacao).toBe('aguardando_autorizacao')
    const repo = repositorioDeAssinaturas(c.d1, contaId)
    const idDaRecorrencia = (await repo.obter())!.idNoProvedor!
    c.woovi.parcela(idDaRecorrencia, { pago: true })
    const [idDaParcela] = [...c.woovi.parcelas.keys()].slice(-1)
    await repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: idDaParcela,
      valorCentavos: (await repo.obter())!.precoCentavos,
      pagoEm: agora,
      agora,
    })
    return { contaId, repo, idDaRecorrencia, idDaParcela }
  }

  const avisoDaRecorrencia = (c: Cenario, idDaRecorrencia: string) =>
    global(c.d1).primeiro(
      avisosAoFundador,
      eq(avisosAoFundador.chave, `recorrencia:${idDaRecorrencia}`),
    )

  it('Pix Automático: devolve o Pix da parcela e cancela a recorrência na Woovi', async () => {
    const c = cenario()
    const agora = Date.now()
    const { contaId, repo, idDaRecorrencia, idDaParcela } = await assinanteNoPix(c, agora)

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: true, provedor: 'woovi', recorrenciaCancelada: true })
    expect(c.woovi.devolucoes).toEqual([
      expect.objectContaining({ endToEndId: `E2E${idDaParcela}`, valorCentavos: 9_700 }),
    ])
    expect(c.woovi.canceladas).toContain(idDaRecorrencia)
    expect((await repo.resumo(agora + 1000)).situacao).toBe('encerrada')
    expect(await avisoDaRecorrencia(c, idDaRecorrencia)).toBeNull()
  })

  it('Pix com o desconto de permanência já devolvido: o reembolso devolve só o resto', async () => {
    const c = cenario()
    const agora = Date.now()
    const { contaId, idDaParcela } = await assinanteNoPix(c, agora)
    const [pagamento] = await daConta(c.d1, contaId).selecionar(
      pagamentos,
      eq(pagamentos.idNoProvedor, idDaParcela),
    )
    const devolucoes = repositorioDeDevolucoes(c.d1, contaId)
    await devolucoes.registrar({
      origem: 'desconto_de_permanencia',
      referencia: 'permanencia-1',
      estado: 'a_devolver',
      valorCentavos: 4_850,
      pagamentoId: pagamento.id,
      agora,
    })
    const [linha] = await devolucoes.listar()
    const fundador = await criarContaDeTeste(c.d1, 'fundador')
    await marcarDevolvida(c.d1, { id: linha.id, autor: fundador, agora })

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: true, valorCentavos: 4_850 })
    expect(c.woovi.devolucoes).toEqual([expect.objectContaining({ valorCentavos: 4_850 })])
  })

  it('Pix com o desconto ainda pendente: o reembolso devolve tudo e cancela a pendência', async () => {
    const c = cenario()
    const agora = Date.now()
    const { contaId, idDaParcela } = await assinanteNoPix(c, agora)
    const [pagamento] = await daConta(c.d1, contaId).selecionar(
      pagamentos,
      eq(pagamentos.idNoProvedor, idDaParcela),
    )
    const devolucoes = repositorioDeDevolucoes(c.d1, contaId)
    await devolucoes.registrar({
      origem: 'desconto_de_permanencia',
      referencia: 'permanencia-2',
      estado: 'a_devolver',
      valorCentavos: 4_850,
      pagamentoId: pagamento.id,
      agora,
    })
    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: true, valorCentavos: 9_700 })
    expect((await devolucoes.listar())[0].estado).toBe('cancelada')
  })

  it('Woovi fora no cancelamento e na consulta: a recorrência não conta como cancelada e o fundador é avisado', async () => {
    const c = cenario()
    const agora = Date.now()
    const { contaId, repo, idDaRecorrencia } = await assinanteNoPix(c, agora)
    c.woovi.cancelarRecorrencia = async () => {
      throw new ErroDaWoovi('cancelar recorrência', 503, true)
    }
    c.woovi.obterRecorrencia = async () => {
      throw new ErroDaWoovi('consultar recorrência', 503, true)
    }

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    // O dinheiro voltou e o acesso acabou, mas ninguém confirmou que a cobrança parou.
    expect(r).toMatchObject({ ok: true, provedor: 'woovi', recorrenciaCancelada: false })
    expect(c.woovi.devolucoes).toHaveLength(1)
    expect((await repo.resumo(agora + 1000)).situacao).toBe('encerrada')
    const aviso = await avisoDaRecorrencia(c, idDaRecorrencia)
    expect(aviso?.texto).toContain(idDaRecorrencia)
    expect(aviso?.enviadoEm ?? null).toBeNull()
  })

  it('cancelamento recusado com a recorrência ainda ativa na Woovi: não cancelada, com aviso', async () => {
    const c = cenario()
    const agora = Date.now()
    const { contaId, idDaRecorrencia } = await assinanteNoPix(c, agora)
    c.woovi.cancelarRecorrencia = async () => {
      throw new ErroDaWoovi('cancelar recorrência', 500, true)
    }

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: true, recorrenciaCancelada: false })
    expect(await avisoDaRecorrencia(c, idDaRecorrencia)).not.toBeNull()
  })

  it('cancelamento recusado porque a recorrência já não está ativa: conta como cancelada, sem aviso', async () => {
    const c = cenario()
    const agora = Date.now()
    const { contaId, idDaRecorrencia } = await assinanteNoPix(c, agora)
    c.woovi.recorrencias.get(idDaRecorrencia)!.status = 'INACTIVE'
    c.woovi.cancelarRecorrencia = async () => {
      throw new ErroDaWoovi('cancelar recorrência', 400, false)
    }

    const r = await reembolsarPeloPainel(deps(c, contaId, agora + 1000), {
      devolverNoProvedor: true,
    })
    expect(r).toMatchObject({ ok: true, recorrenciaCancelada: true })
    expect(await avisoDaRecorrencia(c, idDaRecorrencia)).toBeNull()
  })
})
