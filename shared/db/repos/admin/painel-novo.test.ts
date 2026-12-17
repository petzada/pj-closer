// Consultas do painel novo do fundador (#611): fila "Para fazer", "Para acompanhar", busca de
// contas e funil único. O banco é limpo por arquivo e os testes rodam em ordem: o primeiro confere
// tudo vazio, antes de qualquer semente.
import { describe, expect, it } from 'vitest'
import { CONEXOES_CONTRATADAS, INSTANCIAS_DE_OUTROS_PROJETOS } from '../../../assinatura'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../../../contratos/tempo'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta, global } from '../../dono'
import {
  assinaturas,
  avisosRecebidos,
  buscas,
  conexoes,
  contas,
  conversasDeSuporte,
  devolucoesDePix,
  estadosDeEnvioDosVendedores,
  eventosDeSaude,
  pagamentos,
  passosDoPagamento,
} from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, criarContasDeTeste } from '../../testes/isolamento'
import { gruposDosAlertas, repositorioAdmin } from './admin'
import { FOLGA_MINIMA_DO_WHATSMIAU, TIPOS_DA_FILA, filaParaFazer } from './fila'
import { analisarFunilUnico, funilUnico, periodoDoFunilUnico } from './funil'

// Quarta-feira, 11/11/2026, 12h em Brasília.
const AGORA = Date.UTC(2026, 10, 11, 15, 0)
const novoId = () => crypto.randomUUID()

async function conectar(
  contaId: IdConta,
  estado: 'conectada' | 'desconectada' | 'banida',
  conectadaEm: number | null = AGORA - DIA_MS,
) {
  await daConta(bancoDeTeste(), contaId).inserir(conexoes, {
    id: novoId(),
    vendedorId: vendedorPrincipalDa(contaId),
    instancia: `pj-closer-${contaId}`,
    estado,
    conectadaEm,
    desconectadaEm: estado === 'conectada' ? null : AGORA - HORA_MS,
    criadoEm: AGORA - DIA_MS,
    atualizadoEm: AGORA - HORA_MS,
  })
}

async function avisoParado(recebidoEm: number, tipo = 'mensagem_recebida') {
  const id = novoId()
  await global(bancoDeTeste()).inserir(avisosRecebidos, {
    id,
    provedor: 'whatsmiau',
    idNoProvedor: id,
    instancia: 'pj-closer-alguma',
    tipo,
    corpo: { texto: 'SEGREDO-DA-CONVERSA' },
    estado: 'recebido',
    recebidoEm,
  })
}

async function suporte(contaId: IdConta, estado: 'com_fundador' | 'com_atendente', desde: number) {
  await daConta(bancoDeTeste(), contaId).inserir(conversasDeSuporte, {
    id: novoId(),
    estado,
    esperandoFundadorDesde: estado === 'com_fundador' ? desde : null,
    ultimaMensagemEm: desde,
    criadoEm: desde,
    atualizadoEm: desde,
  })
}

describe('sem nada no banco', () => {
  it('a fila, o "Para acompanhar", a busca e o funil vêm vazios', async () => {
    const d1 = bancoDeTeste()
    const fila = await filaParaFazer(d1, AGORA)
    expect(fila.itens).toEqual([])
    expect(fila.conferidoEm).toBe(AGORA)
    expect(Object.values(fila.porTipo).every((n) => n === 0)).toBe(true)

    const repo = repositorioAdmin(d1)
    expect(await repo.paraAcompanhar(AGORA)).toEqual({
      total: 0,
      numeros: { total: 0, itens: [] },
      pausas: { total: 0, itens: [] },
      buscas: { total: 0, itens: [] },
    })
    expect((await repo.buscarContas('maria', {}, AGORA)).itens).toEqual([])

    const funil = await funilUnico(d1, 'tudo', AGORA)
    expect(funil.passos.map((p) => p.contas)).toEqual([0, 0, 0, 0, 0, 0])
    expect(funil.maiorQueda).toBeNull()
    expect(funil.deCada100).toBeNull()

    // Com o banco vazio, só as rotinas do motor que nunca rodaram estão em alerta.
    const alertas = await repo.alertas(AGORA)
    expect(alertas.total).toBe(alertas.rotinas.length)
  })
})

describe('fila "Para fazer"', () => {
  it('junta um item de cada tipo, do mais antigo para o mais novo, com o que a linha precisa', async () => {
    const d1 = bancoDeTeste()

    // Devolução de Pix já caída (e uma que ainda espera a parcela, que não entra).
    const recebe = await criarContaDeTeste(d1, 'recebe')
    const devolucao = novoId()
    await daConta(d1, recebe).inserir(devolucoesDePix, [
      {
        id: devolucao,
        origem: 'desconto_de_permanencia',
        referencia: novoId(),
        valorCentavos: 3_399,
        estado: 'a_devolver',
        criadoEm: AGORA - 12 * DIA_MS,
        atualizadoEm: AGORA - 10 * DIA_MS,
      },
      {
        id: novoId(),
        origem: 'desconto_de_permanencia',
        referencia: novoId(),
        estado: 'aguardando_parcela',
        criadoEm: AGORA - 12 * DIA_MS,
        atualizadoEm: AGORA - 12 * DIA_MS,
      },
    ])

    // Pagamento para devolver à mão.
    const reembolso = novoId()
    await global(d1).inserir(avisosRecebidos, {
      id: reembolso,
      provedor: 'woovi',
      idNoProvedor: `aviso-${reembolso}`,
      tipo: 'PIX_AUTOMATIC_COBR_COMPLETED',
      corpo: { idParcela: 'parcela-1', valorCentavos: 6_799 },
      estado: 'ignorado',
      erro: 'reembolso manual: parcela paga de recorrência sem conta',
      recebidoEm: AGORA - 9 * DIA_MS,
    })

    // Pagante sem número conectado.
    const pagante = await criarContaDeTeste(d1, 'pagante')
    const assinatura = novoId()
    await daConta(d1, pagante).inserir(assinaturas, {
      id: assinatura,
      estado: 'ativa',
      meio: 'cartao',
      provedor: 'abacatepay',
      precoCentavos: 6_799,
      iniciadaEm: AGORA - 7 * DIA_MS,
      periodoAte: AGORA + 23 * DIA_MS,
      criadoEm: AGORA - 7 * DIA_MS,
      atualizadoEm: AGORA - 7 * DIA_MS,
    })
    await daConta(d1, pagante).inserir(pagamentos, {
      id: novoId(),
      assinaturaId: assinatura,
      provedor: 'abacatepay',
      meio: 'cartao',
      valorCentavos: 6_799,
      estado: 'pago',
      pagoEm: AGORA - 7 * DIA_MS,
      criadoEm: AGORA - 7 * DIA_MS,
      atualizadoEm: AGORA - 7 * DIA_MS,
    })

    // Dois avisos parados do mesmo provedor e tipo: uma linha só, com a quantidade.
    await avisoParado(AGORA - 6 * DIA_MS)
    await avisoParado(AGORA - 6 * DIA_MS + HORA_MS)
    // Acabou de chegar: ainda não está parado.
    await avisoParado(AGORA - MINUTO_MS)

    // Reserva do Pix Automático vencida há 2 dias sem a primeira parcela (e uma recente, que não
    // entra: a pessoa ainda está na tela).
    const doPix = await criarContaDeTeste(d1, 'pix')
    const reserva = novoId()
    await daConta(d1, doPix).inserir(assinaturas, {
      id: reserva,
      estado: 'pendente',
      meio: 'pix_automatico',
      provedor: 'woovi',
      precoCentavos: 6_799,
      idNoProvedor: 'rec-woovi-1',
      novaTentativaEm: AGORA - 2 * DIA_MS,
      criadoEm: AGORA - 3 * DIA_MS,
      atualizadoEm: AGORA - 3 * DIA_MS,
    })
    const recente = await criarContaDeTeste(d1, 'pix-recente')
    await daConta(d1, recente).inserir(assinaturas, {
      id: novoId(),
      estado: 'pendente',
      meio: 'pix_automatico',
      provedor: 'woovi',
      precoCentavos: 6_799,
      idNoProvedor: 'rec-woovi-2',
      novaTentativaEm: AGORA + DIA_MS - HORA_MS,
      criadoEm: AGORA - HORA_MS,
      atualizadoEm: AGORA - HORA_MS,
    })

    // Duas conversas esperando o fundador (uma linha só) e uma com o atendente (não entra).
    const cliente = await criarContaDeTeste(d1, 'suporte')
    const outroCliente = await criarContaDeTeste(d1, 'suporte')
    await suporte(cliente, 'com_fundador', AGORA - DIA_MS)
    await suporte(outroCliente, 'com_fundador', AGORA - HORA_MS)
    await suporte(pagante, 'com_atendente', AGORA - 20 * DIA_MS)

    // Folga do WhatsMiau abaixo de 5: conexões vivas até sobrarem 4 livres, a mais nova há 2 dias.
    const contratadas = CONEXOES_CONTRATADAS - INSTANCIAS_DE_OUTROS_PROJETOS
    const emUso = contratadas - (FOLGA_MINIMA_DO_WHATSMIAU - 1)
    const lote = await criarContasDeTeste(d1, 'lote', emUso)
    await d1.batch(
      lote.map((contaId, i) =>
        d1
          .prepare(
            `insert into conexoes (id, conta_id, vendedor_id, instancia, estado, criado_em, atualizado_em)
             values (?, ?, ?, ?, 'conectada', ?, ?)`,
          )
          .bind(novoId(), contaId, contaId, `lote-${contaId}`, AGORA - 3 * DIA_MS + i, AGORA),
      ),
    )
    await d1
      .prepare('update conexoes set criado_em = ? where instancia = ?')
      .bind(AGORA - 2 * DIA_MS, `lote-${lote.at(-1)}`)
      .run()

    const fila = await filaParaFazer(d1, AGORA)
    expect(fila.itens.map((i) => i.tipo)).toEqual([
      'devolucao_de_pix',
      'devolver_a_mao',
      'pagante_sem_envio',
      'aviso_do_provedor',
      'pix_nao_confirmado',
      'folga_do_whatsmiau',
      'suporte',
    ])
    expect(new Set(fila.itens.map((i) => i.tipo))).toEqual(new Set(TIPOS_DA_FILA))
    const desdes = fila.itens.map((i) => i.desde)
    expect(desdes).toEqual([...desdes].sort((a, b) => a - b))
    expect(Object.values(fila.porTipo).every((n) => n === 1)).toBe(true)

    const de = <T extends (typeof fila.itens)[number]['tipo']>(tipo: T) =>
      fila.itens.find((i) => i.tipo === tipo) as Extract<(typeof fila.itens)[number], { tipo: T }>
    expect(de('devolucao_de_pix')).toMatchObject({
      chave: `devolucao_de_pix:${devolucao}`,
      contaId: recebe,
      conta: `Conta ${recebe}`,
      desde: AGORA - 10 * DIA_MS,
      devolucao: { id: devolucao, valorCentavos: 3_399, origem: 'desconto_de_permanencia' },
    })
    expect(de('devolver_a_mao')).toMatchObject({
      desde: AGORA - 9 * DIA_MS,
      contaId: null,
      reembolso: { id: reembolso, valorCentavos: 6_799, idDaCobranca: 'parcela-1' },
    })
    expect(de('pagante_sem_envio')).toMatchObject({
      contaId: pagante,
      desde: AGORA - 7 * DIA_MS,
      pagante: { motivo: 'sem_numero' },
    })
    expect(de('aviso_do_provedor')).toMatchObject({
      contaId: null,
      desde: AGORA - 6 * DIA_MS,
      avisos: {
        provedor: 'whatsmiau',
        tipo: 'mensagem_recebida',
        problema: 'parado',
        quantidade: 2,
        ultimoEm: AGORA - 6 * DIA_MS + HORA_MS,
      },
    })
    expect(de('pix_nao_confirmado')).toMatchObject({
      contaId: doPix,
      desde: AGORA - 3 * DIA_MS,
      pix: {
        assinaturaId: reserva,
        idDaRecorrencia: 'rec-woovi-1',
        precoCentavos: 6_799,
        vencida: true,
      },
    })
    expect(de('folga_do_whatsmiau')).toMatchObject({
      desde: AGORA - 2 * DIA_MS,
      folga: { livres: FOLGA_MINIMA_DO_WHATSMIAU - 1, emUso, contratadas },
    })
    expect(de('suporte')).toMatchObject({
      desde: AGORA - DIA_MS,
      suporte: { esperando: 2, maisAntigaDesde: AGORA - DIA_MS },
    })
    // Nada do corpo dos avisos do WhatsApp sai na fila.
    expect(JSON.stringify(fila)).not.toContain('SEGREDO-DA-CONVERSA')

    // Ler de novo devolve o mesmo: a fila não muda nada no banco.
    expect(await filaParaFazer(d1, AGORA)).toEqual(fila)
  })

  it('reservas do Pix abertas há pouco não ocupam o teto no lugar das antigas', async () => {
    const d1 = bancoDeTeste()
    // Mais reservas recentes que o teto (a pessoa ainda na tela), mexidas antes da antiga.
    const recentes = await criarContasDeTeste(d1, 'pix-teto', 50)
    await Promise.all(
      recentes.map((contaId, i) =>
        daConta(d1, contaId).inserir(assinaturas, {
          id: novoId(),
          estado: 'pendente',
          meio: 'pix_automatico',
          provedor: 'woovi',
          precoCentavos: 6_799,
          idNoProvedor: `rec-teto-${i}`,
          novaTentativaEm: AGORA + DIA_MS - HORA_MS,
          criadoEm: AGORA - HORA_MS,
          atualizadoEm: AGORA - 10 * DIA_MS,
        }),
      ),
    )
    const antiga = await criarContaDeTeste(d1, 'pix-antiga')
    const reserva = novoId()
    await daConta(d1, antiga).inserir(assinaturas, {
      id: reserva,
      estado: 'pendente',
      meio: 'pix_automatico',
      provedor: 'woovi',
      precoCentavos: 6_799,
      idNoProvedor: 'rec-antiga',
      novaTentativaEm: AGORA - DIA_MS,
      criadoEm: AGORA - 2 * DIA_MS,
      atualizadoEm: AGORA,
    })

    const fila = await filaParaFazer(d1, AGORA)
    const doPix = fila.itens.flatMap((i) => (i.tipo === 'pix_nao_confirmado' ? [i] : []))
    expect(doPix.map((i) => i.pix.assinaturaId)).toContain(reserva)
    expect(doPix.some((i) => i.pix.idDaRecorrencia.startsWith('rec-teto-'))).toBe(false)
  })
})

describe('"Para acompanhar"', () => {
  it('conta e lista números caídos, pausas de proteção e buscas com verificação ruim', async () => {
    const d1 = bancoDeTeste()
    const banida = await criarContaDeTeste(d1, 'banida')
    const caida = await criarContaDeTeste(d1, 'caida')
    await conectar(banida, 'banida')
    await conectar(caida, 'desconectada')
    const pausada = await criarContaDeTeste(d1, 'pausada')
    await daConta(d1, pausada).inserir(estadosDeEnvioDosVendedores, {
      vendedorId: vendedorPrincipalDa(pausada),
      pausado: true,
      motivoDaPausa: 'recusas',
      pausadoEm: AGORA - HORA_MS,
      atualizadoEm: AGORA - HORA_MS,
    })
    await daConta(d1, pausada).inserir(buscas, [
      {
        id: novoId(),
        nicho: 'Dentistas',
        cidade: 'Campinas',
        verificacao: 'anomalia',
        numerosVerificados: 20,
        resultadosAproveitaveis: 0,
        criadoEm: AGORA - HORA_MS,
      },
      // Fora: deu certo, ou é de antes da janela de 7 dias.
      { id: novoId(), nicho: 'Pet shops', cidade: 'Sorocaba', criadoEm: AGORA - HORA_MS },
      {
        id: novoId(),
        nicho: 'Contadores',
        cidade: 'Recife',
        verificacao: 'falhou',
        criadoEm: AGORA - 8 * DIA_MS,
      },
    ])

    const acompanhar = await repositorioAdmin(d1).paraAcompanhar(AGORA)
    expect(acompanhar.total).toBe(4)
    expect(acompanhar.numeros.total).toBe(2)
    expect(acompanhar.numeros.itens.map((n) => n.contaId).sort()).toEqual([banida, caida].sort())
    expect(acompanhar.pausas).toMatchObject({
      total: 1,
      itens: [{ contaId: pausada, motivo: 'recusas', fimPrevisto: AGORA - HORA_MS + DIA_MS }],
    })
    expect(acompanhar.buscas).toMatchObject({
      total: 1,
      itens: [
        {
          contaId: pausada,
          nicho: 'Dentistas',
          cidade: 'Campinas',
          numerosVerificados: 20,
          resultadosAproveitaveis: 0,
        },
      ],
    })
  })
})

describe('alertas', () => {
  it('o total é a soma dos grupos, com as devoluções de Pix num grupo próprio', async () => {
    const alertas = await repositorioAdmin(bancoDeTeste()).alertas(AGORA)
    const grupos = gruposDosAlertas(alertas)
    expect(alertas.devolucoesDePix.length).toBeGreaterThan(0)
    expect(grupos.find((g) => g.grupo === 'devolucoes_de_pix')?.total).toBe(
      alertas.devolucoesDePix.length,
    )
    expect(alertas.total).toBe(grupos.reduce((soma, g) => soma + g.total, 0))
  })
})

describe('busca de contas', () => {
  it('acha por parte do nome ou do e-mail, em todas as contas, paginada', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const primeira = await criarContaDeTeste(d1, 'Marcenaria')
    const segunda = await criarContaDeTeste(d1, 'Marcenaria')
    // Cancelada e de teste também aparecem: a busca não esconde a conta atrás de um filtro.
    await daConta(d1, primeira).atualizar(contas, { canceladaEm: AGORA, teste: true })

    // Nome sem diferença de maiúsculas, da mais nova para a mais antiga.
    const peloNome = await repo.buscarContas('  marcenaria ', {}, AGORA)
    expect(peloNome.total).toBe(2)
    expect(peloNome.itens.map((c) => c.contaId)).toEqual([segunda, primeira])

    // E-mail.
    const peloEmail = await repo.buscarContas(`${segunda}@teste`, {}, AGORA)
    expect(peloEmail.itens.map((c) => c.contaId)).toEqual([segunda])

    // Paginada.
    const paginada = await repo.buscarContas('marcenaria', { limite: 1, pagina: 2 }, AGORA)
    expect(paginada).toMatchObject({ total: 2, paginas: 2, pagina: 2 })
    expect(paginada.itens.map((c) => c.contaId)).toEqual([primeira])

    // Curingas do LIKE são texto comum; termo vazio não busca.
    expect((await repo.buscarContas('%', {}, AGORA)).total).toBe(0)
    expect((await repo.buscarContas('_', {}, AGORA)).total).toBe(0)
    expect((await repo.buscarContas('   ', {}, AGORA)).total).toBe(0)
    expect((await repo.buscarContas('ninguem-com-esse-nome', {}, AGORA)).itens).toEqual([])
  })
})

describe('funil único', () => {
  async function ate(contaId: IdConta, criadaEm: number, passos: number) {
    const d1 = bancoDeTeste()
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(contas, { criadoEm: criadaEm })
    if (passos < 2) return
    await escopo.atualizar(contas, { onboardingEtapa: 'concluido' })
    if (passos < 3) return
    await escopo.inserir(passosDoPagamento, {
      id: novoId(),
      passo: 'pagina_servida',
      primeiraEm: criadaEm,
      ultimaEm: criadaEm,
    })
    if (passos < 4) return
    await assinarNoCartao(contaId, criadaEm)
    if (passos < 5) return
    await conectar(contaId, 'desconectada', criadaEm)
    if (passos < 6) return
    await escopo.inserir(eventosDeSaude, {
      id: novoId(),
      vendedorId: vendedorPrincipalDa(contaId),
      tipo: 'resposta',
      criadoEm: criadaEm,
    })
  }

  function assinarNoCartao(contaId: IdConta, em: number) {
    return daConta(bancoDeTeste(), contaId).inserir(assinaturas, {
      id: novoId(),
      estado: 'ativa',
      meio: 'cartao',
      provedor: 'abacatepay',
      precoCentavos: 6_799,
      iniciadaEm: em,
      periodoAte: em + 30 * DIA_MS,
      criadoEm: em,
      atualizadoEm: em,
    })
  }

  it('conta cada passo por período de cadastro, só com os anteriores feitos', async () => {
    const d1 = bancoDeTeste()
    // As contas dos outros testes deste arquivo foram criadas com o relógio (depois de AGORA) e
    // entram em todos os períodos: o teste compara o antes e o depois.
    const periodos = ['7', 'mes', '30', 'tudo'] as const
    const contagens = async () =>
      Promise.all(
        periodos.map(async (periodo) =>
          (await funilUnico(d1, periodo, AGORA)).passos.map((p) => p.contas),
        ),
      )
    const antes = await contagens()

    const [a, b, c, d, e, f] = await Promise.all(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((apelido) => criarContaDeTeste(d1, `funil-${apelido}`)),
    )
    // Novembro em Brasília começa 10 dias e meio antes de AGORA.
    await ate(a!, AGORA - 2 * DIA_MS, 6) // chegou à 1ª resposta
    await ate(b!, AGORA - 2 * DIA_MS, 2) // só concluiu o cadastro
    await ate(c!, AGORA - 9 * DIA_MS, 4) // pagou, neste mês e fora dos 7 dias
    await ate(d!, AGORA - 25 * DIA_MS, 5) // conectou, em outubro: nos 30 dias, fora do mês
    await ate(e!, AGORA - 40 * DIA_MS, 1) // só o cadastro, fora dos 30 dias
    // Pagou sem concluir o cadastro: não entra em "Pagaram" (cada passo pede os anteriores).
    await ate(f!, AGORA - 2 * DIA_MS, 1)
    await assinarNoCartao(f!, AGORA - 2 * DIA_MS)

    const depois = await contagens()
    const delta = depois.map((passos, i) => passos.map((n, j) => n - antes[i]![j]!))
    expect(Object.fromEntries(periodos.map((p, i) => [p, delta[i]]))).toEqual({
      '7': [3, 2, 1, 1, 1, 1],
      mes: [4, 3, 2, 2, 1, 1],
      '30': [5, 4, 3, 3, 2, 1],
      tudo: [6, 4, 3, 3, 2, 1],
    })
  })

  it('aponta a maior queda e quantos de cada 100 cadastros chegam à 1ª resposta', () => {
    const funil = analisarFunilUnico('30', {
      cadastro: 5,
      concluiu: 4,
      abriu_pagamento: 3,
      pagou: 3,
      conectou: 2,
      primeira_resposta: 1,
    })
    // Quedas: 20%, 25%, 0%, 33% e 50%.
    expect(funil.maiorQueda).toBe('primeira_resposta')
    expect(funil.deCada100).toBe(20)
    expect(funil.passos[1]).toMatchObject({
      nome: 'Concluíram o cadastro',
      perdidas: 1,
      queda: 0.2,
    })
    expect(funil.passos[3]).toMatchObject({ perdidas: 0, queda: 0 })
  })

  it('período desconhecido na URL vira o padrão', () => {
    expect(periodoDoFunilUnico('mes')).toBe('mes')
    expect(periodoDoFunilUnico(['7'])).toBe('7')
    expect(periodoDoFunilUnico('90')).toBe('30')
    expect(periodoDoFunilUnico(undefined)).toBe('30')
  })
})
