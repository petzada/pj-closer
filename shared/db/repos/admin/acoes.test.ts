import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { PRECO_CENTAVOS } from '../../../assinatura'
import { TAMANHO_MAXIMO_DA_JUSTIFICATIVA } from '../../../contratos/admin'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import {
  acoesAdministrativas,
  assinaturas,
  bloqueios,
  contas,
  estadosDeEnvioDosVendedores,
  pagamentos,
} from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeAssinaturas } from '../assinaturas/assinaturas'
import { acordarEnvio, vendedoresComEnvioVencido, repositorioDeEnvio } from '../campanhas/envio'
import { repositorioDeBloqueios } from '../protecao/protecao'
import {
  LIMITE_DO_HISTORICO,
  justificativaValida,
  repositorioDeAcoesAdministrativas,
} from './acoes'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const AGORA = Date.UTC(2026, 10, 11, 15, 0)
const celular = () => `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`

async function cenario() {
  const d1 = bancoDeTeste()
  const fundador = await criarContaDeTeste(d1, 'fundador')
  const alvo = await criarContaDeTeste(d1, 'alvo')
  return { d1, fundador, alvo, acoes: repositorioDeAcoesAdministrativas(d1, fundador) }
}

const estadoDe = (contaId: IdConta) =>
  repositorioDeEnvio(bancoDeTeste(), contaId, vendedorPrincipalDa(contaId)).obterEstado()

const auditoriaDe = (contaAlvo: string) =>
  global(bancoDeTeste())
    .selecionar(acoesAdministrativas, eq(acoesAdministrativas.contaAlvo, contaAlvo))
    .orderBy(acoesAdministrativas.criadoEm)

describe('justificativa', () => {
  it('apara, corta no tamanho máximo e trata vazia como ausente', () => {
    expect(justificativaValida('  cliente pediu  ')).toBe('cliente pediu')
    expect(justificativaValida('   ')).toBeUndefined()
    expect(justificativaValida(undefined)).toBeUndefined()
    expect(justificativaValida('x'.repeat(2_000))).toHaveLength(TAMANHO_MAXIMO_DA_JUSTIFICATIVA)
  })
})

describe('pausar e retomar os envios de uma conta', () => {
  it('pausa com o motivo da administração e grava quem, o quê, alvo e estado anterior', async () => {
    const { fundador, alvo, acoes } = await cenario()

    const resultado = await acoes.executar(
      { tipo: 'pausar_envios', contaAlvo: alvo, justificativa: '  suspeita de abuso ' },
      AGORA,
    )
    expect(resultado).toMatchObject({
      ok: true,
      registro: {
        tipo: 'pausar_envios',
        contaAlvo: alvo,
        telefone: null,
        autor: fundador,
        criadoEm: AGORA,
        detalhe: { justificativa: 'suspeita de abuso', pausaAnterior: null },
      },
    })
    expect(await estadoDe(alvo)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'administracao',
      pausadoEm: AGORA,
    })
    const gravadas = await auditoriaDe(alvo)
    expect(gravadas).toHaveLength(1)
    expect(gravadas[0]).toMatchObject({ tipo: 'pausar_envios', autor: fundador })
  })

  it('retoma só a pausa da administração e registra como estava antes', async () => {
    const { alvo, acoes } = await cenario()
    await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA)

    const resultado = await acoes.executar(
      { tipo: 'retomar_envios', contaAlvo: alvo },
      AGORA + 1_000,
    )
    expect(resultado).toMatchObject({
      ok: true,
      registro: {
        tipo: 'retomar_envios',
        detalhe: { pausaAnterior: 'administracao', pausaDevolvida: null },
      },
    })
    expect(await estadoDe(alvo)).toMatchObject({ pausado: false, motivoDaPausa: null })
    expect((await auditoriaDe(alvo)).map((a) => a.tipo)).toEqual([
      'pausar_envios',
      'retomar_envios',
    ])
  })

  it.each(['recusas', 'silencio', 'usuario', 'conexao_caiu', 'assinatura'] as const)(
    'a retomada não desfaz a pausa "%s", e não grava auditoria',
    async (motivo) => {
      const { d1, alvo, acoes } = await cenario()
      await repositorioDeEnvio(d1, alvo, vendedorPrincipalDa(alvo)).pausar(motivo, AGORA - 5_000)

      expect(await acoes.executar({ tipo: 'retomar_envios', contaAlvo: alvo }, AGORA)).toEqual({
        ok: false,
        motivo: 'sem_pausa_administrativa',
        pausaAtual: motivo,
      })
      expect(await estadoDe(alvo)).toMatchObject({
        pausado: true,
        motivoDaPausa: motivo,
        pausadoEm: AGORA - 5_000,
      })
      expect(await auditoriaDe(alvo)).toEqual([])
    },
  )

  it.each(['usuario', 'recusas', 'silencio', 'restricao_do_whatsapp'] as const)(
    'a pausa da administração entra por cima da pausa "%s" e a retomada devolve essa pausa',
    async (motivo) => {
      const { d1, alvo, acoes } = await cenario()
      const envio = repositorioDeEnvio(d1, alvo, vendedorPrincipalDa(alvo))
      await envio.pausar(motivo, AGORA - 5_000)

      expect(await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA)).toMatchObject(
        {
          ok: true,
          registro: { detalhe: { pausaAnterior: motivo, pausadaDesde: AGORA - 5_000 } },
        },
      )
      expect(await estadoDe(alvo)).toMatchObject({
        pausado: true,
        motivoDaPausa: 'administracao',
        pausadoEm: AGORA,
      })

      // Enquanto ela dura, o cliente não retoma nem troca a pausa, e pausar de novo não muda nada.
      expect(await envio.retomar(AGORA + 100, ['usuario', 'restricao_do_whatsapp'])).toBe(false)
      expect(await envio.pausar('usuario', AGORA + 100)).toBe(false)
      expect(await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA + 200)).toEqual(
        { ok: false, motivo: 'ja_pausada', pausaAtual: 'administracao' },
      )
      expect(await estadoDe(alvo)).toMatchObject({ motivoDaPausa: 'administracao' })

      expect(
        await acoes.executar({ tipo: 'retomar_envios', contaAlvo: alvo }, AGORA + 1_000),
      ).toMatchObject({
        ok: true,
        registro: { detalhe: { pausaAnterior: 'administracao', pausaDevolvida: motivo } },
      })
      expect(await estadoDe(alvo)).toMatchObject({
        pausado: true,
        motivoDaPausa: motivo,
        pausadoEm: AGORA - 5_000,
      })
      expect((await auditoriaDe(alvo)).map((a) => a.tipo)).toEqual([
        'pausar_envios',
        'retomar_envios',
      ])
    },
  )

  it.each(['conexao_caiu', 'assinatura'] as const)(
    'por cima da pausa "%s" (do agendador): a retomada solta os envios e chama o agendador',
    async (motivo) => {
      const { d1, alvo, acoes } = await cenario()
      await repositorioDeEnvio(d1, alvo, vendedorPrincipalDa(alvo)).pausar(motivo, AGORA - 5_000)
      await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA)
      await acoes.executar({ tipo: 'retomar_envios', contaAlvo: alvo }, AGORA + 1_000)
      // O agendador confere a causa no próximo ciclo e pausa de novo se ela continuar.
      expect(await estadoDe(alvo)).toMatchObject({
        pausado: false,
        motivoDaPausa: null,
        proximoEnvioEm: AGORA + 1_000,
      })
    },
  )

  it('o agendador não toma a vez nem desfaz a pausa da administração', async () => {
    const { d1, alvo, acoes } = await cenario()
    const envio = repositorioDeEnvio(d1, alvo, vendedorPrincipalDa(alvo))
    await acordarEnvio(d1, alvo, vendedorPrincipalDa(alvo), AGORA - 1_000)
    await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA)

    expect(
      (await vendedoresComEnvioVencido(d1, AGORA + 60_000, 10)).map((v) => v.contaId),
    ).not.toContain(alvo)
    expect(await envio.tomarAVez(AGORA + 60_000, AGORA + 120_000)).toBeNull()
    await envio.tirarPausaDoAgendador(AGORA + 60_000)
    await envio.pausarPeloAgendador('assinatura', AGORA + 60_000, AGORA + 120_000)
    expect(await estadoDe(alvo)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'administracao',
      pausadoEm: AGORA,
    })
  })

  it('duas pausas seguidas na mesma conta: vale o estado de antes da última', async () => {
    const { d1, alvo, acoes } = await cenario()
    await repositorioDeEnvio(d1, alvo, vendedorPrincipalDa(alvo)).pausar('usuario', AGORA - 5_000)
    await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA)
    await acoes.executar({ tipo: 'retomar_envios', contaAlvo: alvo }, AGORA + 1_000)
    // O cliente retoma por conta própria; depois a administração pausa e retoma de novo.
    await repositorioDeEnvio(d1, alvo, vendedorPrincipalDa(alvo)).retomar(AGORA + 2_000, [
      'usuario',
    ])
    await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA + 3_000)
    await acoes.executar({ tipo: 'retomar_envios', contaAlvo: alvo }, AGORA + 4_000)
    expect(await estadoDe(alvo)).toMatchObject({ pausado: false, motivoDaPausa: null })
  })

  it('retomar sem pausa nenhuma não muda nada', async () => {
    const { alvo, acoes } = await cenario()
    expect(await acoes.executar({ tipo: 'retomar_envios', contaAlvo: alvo }, AGORA)).toEqual({
      ok: false,
      motivo: 'sem_pausa_administrativa',
      pausaAtual: null,
    })
    expect(await auditoriaDe(alvo)).toEqual([])
  })

  it('conta que não existe: recusa sem criar estado de envio nem auditoria', async () => {
    const { d1, acoes } = await cenario()
    const fantasma = 'conta-que-nao-existe' as IdConta
    for (const tipo of ['pausar_envios', 'retomar_envios'] as const) {
      expect(await acoes.executar({ tipo, contaAlvo: fantasma }, AGORA)).toEqual({
        ok: false,
        motivo: 'conta_inexistente',
      })
    }
    expect(await daConta(d1, fantasma).primeiro(estadosDeEnvioDosVendedores)).toBeNull()
    expect(await auditoriaDe(fantasma)).toEqual([])
  })
})

describe('remover um número da lista de bloqueio', () => {
  it('remove qualquer bloqueio, em qualquer formato, e guarda o motivo e a origem na auditoria', async () => {
    const { d1, fundador, alvo, acoes } = await cenario()
    const telefone = celular()
    await repositorioDeBloqueios(d1).bloquear(telefone, 'pedido', alvo, AGORA - 10_000)
    const digitado = `+${telefone.slice(0, 2)} (${telefone.slice(2, 4)}) ${telefone.slice(4, 9)}-${telefone.slice(9)}`

    const resultado = await acoes.executar(
      { tipo: 'remover_bloqueio', telefone: digitado, justificativa: 'bloqueio por engano' },
      AGORA,
    )
    expect(resultado).toMatchObject({
      ok: true,
      registro: {
        tipo: 'remover_bloqueio',
        telefone,
        contaAlvo: null,
        autor: fundador,
        detalhe: {
          justificativa: 'bloqueio por engano',
          motivoDoBloqueio: 'pedido',
          origemDoBloqueio: alvo,
          bloqueadoEm: AGORA - 10_000,
        },
      },
    })
    expect(await global(d1).primeiro(bloqueios, eq(bloqueios.telefone, telefone))).toBeNull()
    const gravada = await global(d1).primeiro(
      acoesAdministrativas,
      eq(acoesAdministrativas.telefone, telefone),
    )
    expect(gravada).toMatchObject({ tipo: 'remover_bloqueio', autor: fundador, criadoEm: AGORA })
  })

  it('número fora da lista ou inválido: nada muda e nada é gravado', async () => {
    const { d1, acoes } = await cenario()
    const telefone = celular()
    expect(await acoes.executar({ tipo: 'remover_bloqueio', telefone }, AGORA)).toEqual({
      ok: false,
      motivo: 'nao_bloqueado',
    })
    expect(await acoes.executar({ tipo: 'remover_bloqueio', telefone: ' - ' }, AGORA)).toEqual({
      ok: false,
      motivo: 'telefone_invalido',
    })
    expect(
      await global(d1).primeiro(acoesAdministrativas, eq(acoesAdministrativas.telefone, telefone)),
    ).toBeNull()
  })

  it('remover duas vezes: a segunda recusa e não duplica a auditoria', async () => {
    const { d1, alvo, acoes } = await cenario()
    const telefone = celular()
    await repositorioDeBloqueios(d1).bloquear(telefone, 'recusa', alvo, AGORA)
    expect((await acoes.executar({ tipo: 'remover_bloqueio', telefone }, AGORA)).ok).toBe(true)
    expect((await acoes.executar({ tipo: 'remover_bloqueio', telefone }, AGORA + 1)).ok).toBe(false)
    expect(
      await global(d1).contar(acoesAdministrativas, eq(acoesAdministrativas.telefone, telefone)),
    ).toBe(1)
  })
})

describe('histórico', () => {
  it('traz as ações da mais recente para a mais antiga, com os nomes e sem a origem do bloqueio', async () => {
    const { d1, fundador, alvo, acoes } = await cenario()
    const telefone = celular()
    await repositorioDeBloqueios(d1).bloquear(telefone, 'recusa', alvo, AGORA)
    const depois = AGORA + 400 * 24 * 60 * 60 * 1000
    await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo, justificativa: 'teste' }, depois)
    await acoes.executar({ tipo: 'remover_bloqueio', telefone }, depois + 1_000)

    const [remocao, pausa] = await acoes.recentes({ limite: 2 })
    expect(remocao).toMatchObject({
      tipo: 'remover_bloqueio',
      telefone,
      nomeDoAutor: `Conta ${fundador}`,
      nomeDaContaAlvo: null,
      detalhe: { motivoDoBloqueio: 'recusa' },
    })
    expect(JSON.stringify(remocao)).not.toContain(alvo)
    expect(pausa).toMatchObject({
      tipo: 'pausar_envios',
      contaAlvo: alvo,
      nomeDaContaAlvo: `Conta ${alvo}`,
      detalhe: { justificativa: 'teste', pausaAnterior: null },
    })
  })

  it('filtra por conta e por tipo e respeita o teto', async () => {
    const { alvo, acoes } = await cenario()
    await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA)
    await acoes.executar({ tipo: 'retomar_envios', contaAlvo: alvo }, AGORA + 1)

    expect((await acoes.recentes({ contaAlvo: alvo })).map((a) => a.tipo)).toEqual([
      'retomar_envios',
      'pausar_envios',
    ])
    expect(
      (await acoes.recentes({ contaAlvo: alvo, tipos: ['pausar_envios'] })).map((a) => a.tipo),
    ).toEqual(['pausar_envios'])
    expect(await acoes.recentes({ contaAlvo: 'outra-conta' })).toEqual([])
    expect((await acoes.recentes({ limite: 100_000 })).length).toBeLessThanOrEqual(
      LIMITE_DO_HISTORICO,
    )
  })

  it('a auditoria continua existindo depois que a conta-alvo é apagada', async () => {
    const { d1, alvo, acoes } = await cenario()
    await acoes.executar({ tipo: 'pausar_envios', contaAlvo: alvo }, AGORA)
    await d1.prepare(`delete from "user" where id = ?`).bind(alvo).run()

    const [registro] = await acoes.recentes({ contaAlvo: alvo })
    expect(registro).toMatchObject({
      tipo: 'pausar_envios',
      contaAlvo: alvo,
      nomeDaContaAlvo: null,
    })
  })
})

describe('isentar uma conta e remover a isenção', () => {
  /**
   * Assinante de antes do preço único (com a marca antiga de fundador), paga uma vez e tem o
   * pagamento devolvido (encerrada).
   */
  async function exPagante(d1: D1Database, contaId: IdConta) {
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'pix_automatico', agora: AGORA })
    await daConta(d1, contaId).atualizar(assinaturas, { fundador: true })
    const reserva = (await repo.obter())!
    expect(reserva.fundador).toBe(true)
    const fato = { provedor: 'woovi' as const, idNoProvedor: `parcela-${contaId}` }
    await repo.vincularProvedor({
      provedor: 'woovi',
      idNoProvedor: `recorrencia-${contaId}`,
      agora: AGORA,
    })
    await repo.registrarPagamentoConfirmado({
      ...fato,
      valorCentavos: reserva.precoCentavos,
      pagoEm: AGORA,
      agora: AGORA,
    })
    await repo.registrarEstorno({ ...fato, agora: AGORA + 1000 })
    expect((await repo.obter())?.estado).toBe('encerrada')
    return repo
  }

  it('remover a isenção de quem já pagou mantém os pagamentos e a assinatura volta a encerrada', async () => {
    const { d1, alvo, acoes } = await cenario()
    const repo = await exPagante(d1, alvo)
    const antes = (await repo.obter())!

    const isencao = await acoes.executar({ tipo: 'isentar_conta', contaAlvo: alvo }, AGORA + 2000)
    expect(isencao).toMatchObject({
      ok: true,
      registro: {
        detalhe: {
          assinaturaAnterior: 'encerrada',
          meioAnterior: 'pix_automatico',
          provedorAnterior: 'woovi',
          precoAnterior: antes.precoCentavos,
          fundadorAnterior: true,
        },
      },
    })
    expect(await repo.obter()).toMatchObject({ id: antes.id, meio: 'isenta', fundador: true })
    expect((await repo.resumo(AGORA + 2000)).situacao).toBe('isenta')

    const remocao = await acoes.executar({ tipo: 'remover_isencao', contaAlvo: alvo }, AGORA + 3000)
    expect(remocao).toMatchObject({
      ok: true,
      registro: { detalhe: { assinaturaDepois: 'encerrada' } },
    })
    // Os pagamentos continuam lá: a conta segue contando como quem já pagou.
    const historico = await daConta(d1, alvo).selecionar(pagamentos)
    expect(historico).toHaveLength(1)
    expect(historico[0]).toMatchObject({ assinaturaId: antes.id, estado: 'reembolsado' })
    expect(await repo.obter()).toMatchObject({
      id: antes.id,
      estado: 'encerrada',
      meio: 'pix_automatico',
      provedor: 'woovi',
      precoCentavos: antes.precoCentavos,
      fundador: true,
      iniciadaEm: antes.iniciadaEm,
      encerradaEm: antes.encerradaEm,
      idNoProvedor: null,
    })
    const resumo = await repo.resumo(AGORA + 3000)
    expect(resumo.situacao).toBe('encerrada')

    // Volta a assinar como quem já pagou: preço único, com a marca antiga de fundador.
    const volta = await repo.reservarVaga({ meio: 'cartao', agora: AGORA + 30 * DIA_MS })
    expect(volta).toMatchObject({
      resultado: 'reservada',
      assinatura: { precoCentavos: PRECO_CENTAVOS, fundador: true },
    })
  })

  it('isenção antiga, sem os dados de antes na auditoria: o meio sai do último pagamento', async () => {
    const { d1, alvo, acoes } = await cenario()
    const repo = await exPagante(d1, alvo)
    await acoes.executar({ tipo: 'isentar_conta', contaAlvo: alvo }, AGORA + 2000)
    await global(d1).atualizar(
      acoesAdministrativas,
      { detalhe: { assinaturaAnterior: 'encerrada' } },
      eq(acoesAdministrativas.contaAlvo, alvo),
    )

    await acoes.executar({ tipo: 'remover_isencao', contaAlvo: alvo }, AGORA + 3000)
    expect(await daConta(d1, alvo).selecionar(pagamentos)).toHaveLength(1)
    expect(await repo.obter()).toMatchObject({
      estado: 'encerrada',
      meio: 'pix_automatico',
      provedor: 'woovi',
      precoCentavos: PRECO_CENTAVOS,
    })
  })

  it('conta que nunca pagou: a isenção cria a linha e a remoção a apaga (volta a sem assinatura)', async () => {
    const { d1, alvo, acoes } = await cenario()
    const repo = repositorioDeAssinaturas(d1, alvo)
    expect(await acoes.executar({ tipo: 'isentar_conta', contaAlvo: alvo }, AGORA)).toMatchObject({
      ok: true,
      registro: { detalhe: { assinaturaAnterior: null } },
    })
    expect(await repo.obter()).toMatchObject({ meio: 'isenta', fundador: false })
    expect(
      await acoes.executar({ tipo: 'isentar_conta', contaAlvo: alvo }, AGORA + 1),
    ).toMatchObject({ ok: false, motivo: 'ja_isenta' })

    expect(
      await acoes.executar({ tipo: 'remover_isencao', contaAlvo: alvo }, AGORA + 2),
    ).toMatchObject({ ok: true, registro: { detalhe: { assinaturaDepois: null } } })
    expect(await repo.obter()).toBeNull()
    expect((await repo.resumo(AGORA + 2)).situacao).toBe('sem_assinatura')
    expect(
      await acoes.executar({ tipo: 'remover_isencao', contaAlvo: alvo }, AGORA + 3),
    ).toMatchObject({ ok: false, motivo: 'sem_isencao' })
  })

  it('isentar tira a marca de cancelamento e a data de apagamento da conta', async () => {
    const { d1, alvo, acoes } = await cenario()
    await exPagante(d1, alvo)
    await daConta(d1, alvo).atualizar(contas, { canceladaEm: AGORA, apagarEm: AGORA + 30 * DIA_MS })

    const isencao = await acoes.executar({ tipo: 'isentar_conta', contaAlvo: alvo }, AGORA + 2000)
    expect(isencao).toMatchObject({
      ok: true,
      registro: {
        detalhe: { canceladaEmAnterior: AGORA, apagarEmAnterior: AGORA + 30 * DIA_MS },
      },
    })
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject({
      canceladaEm: null,
      apagarEm: null,
    })
  })
})

describe('remover a isenção devolve o pedido de cancelamento (#397)', () => {
  const PEDIDO = { canceladaEm: AGORA, apagarEm: AGORA + 30 * DIA_MS }

  it('a marca que a isenção tirou volta, com o apagamento 30 dias depois da remoção', async () => {
    const { d1, alvo, acoes } = await cenario()
    await daConta(d1, alvo).atualizar(contas, PEDIDO)
    await acoes.executar({ tipo: 'isentar_conta', contaAlvo: alvo }, AGORA + DIA_MS)

    const remocao = AGORA + 5 * DIA_MS
    expect(
      await acoes.executar({ tipo: 'remover_isencao', contaAlvo: alvo }, remocao),
    ).toMatchObject({
      ok: true,
      registro: {
        detalhe: { canceladaEmReposta: AGORA, apagarEmReposto: remocao + 30 * DIA_MS },
      },
    })
    const depois = { canceladaEm: AGORA, apagarEm: remocao + 30 * DIA_MS }
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject(depois)

    // Repetir a remoção não acha isenção e não mexe na marca.
    expect(
      await acoes.executar({ tipo: 'remover_isencao', contaAlvo: alvo }, remocao + DIA_MS),
    ).toMatchObject({ ok: false, motivo: 'sem_isencao' })
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject(depois)
  })

  it('isenção sobre um trial que já tinha tirado a marca: o pedido passa para a isenção e volta', async () => {
    const { d1, alvo, acoes } = await cenario()
    await daConta(d1, alvo).atualizar(contas, PEDIDO)
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: alvo, dias: 7 }, AGORA + DIA_MS)
    // Isentada com o trial em curso: a marca já tinha saído com o trial.
    expect(
      await acoes.executar({ tipo: 'isentar_conta', contaAlvo: alvo }, AGORA + 2 * DIA_MS),
    ).toMatchObject({ ok: true, registro: { detalhe: { canceladaEmAnterior: AGORA } } })

    const remocao = AGORA + 20 * DIA_MS
    expect((await acoes.executar({ tipo: 'remover_isencao', contaAlvo: alvo }, remocao)).ok).toBe(
      true,
    )
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject({
      canceladaEm: AGORA,
      apagarEm: remocao + 30 * DIA_MS,
    })
  })

  it('quem pagou depois da isenção desistiu de cancelar: a marca não volta', async () => {
    const { d1, alvo, acoes } = await cenario()
    await daConta(d1, alvo).atualizar(contas, PEDIDO)
    const isencao = AGORA + DIA_MS
    await acoes.executar({ tipo: 'isentar_conta', contaAlvo: alvo }, isencao)
    // Um pagamento confirmado (e depois devolvido) ligado à linha isenta.
    const atual = (await daConta(d1, alvo).primeiro(assinaturas))!
    await daConta(d1, alvo).inserir(pagamentos, {
      id: crypto.randomUUID(),
      assinaturaId: atual.id,
      provedor: 'abacatepay',
      idNoProvedor: `pago-${alvo}`,
      meio: 'cartao',
      valorCentavos: PRECO_CENTAVOS,
      estado: 'reembolsado',
      pagoEm: isencao + DIA_MS,
      criadoEm: isencao + DIA_MS,
      atualizadoEm: isencao + DIA_MS,
    })

    const remocao = await acoes.executar(
      { tipo: 'remover_isencao', contaAlvo: alvo },
      AGORA + 5 * DIA_MS,
    )
    expect(remocao.ok).toBe(true)
    if (remocao.ok) expect(remocao.registro.detalhe).not.toHaveProperty('canceladaEmReposta')
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject({
      canceladaEm: null,
      apagarEm: null,
    })
  })
})

describe('trial dado pelo fundador', () => {
  it('conceder a uma conta cancelada tira a marca de cancelamento e a data de apagamento', async () => {
    const { d1, alvo, acoes } = await cenario()
    await daConta(d1, alvo).atualizar(contas, { canceladaEm: AGORA, apagarEm: AGORA + 30 * DIA_MS })

    const trial = await acoes.executar(
      { tipo: 'conceder_trial', contaAlvo: alvo, dias: 7 },
      AGORA + 1000,
    )
    expect(trial).toMatchObject({
      ok: true,
      registro: {
        detalhe: {
          dias: 7,
          trialAnterior: null,
          canceladaEmAnterior: AGORA,
          apagarEmAnterior: AGORA + 30 * DIA_MS,
        },
      },
    })
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject({
      trialAte: AGORA + 1000 + 7 * DIA_MS,
      canceladaEm: null,
      apagarEm: null,
    })
  })

  it('conta sem marca de cancelamento: só o trial muda, e a auditoria não inventa marca', async () => {
    const { d1, alvo, acoes } = await cenario()
    const trial = await acoes.executar({ tipo: 'conceder_trial', contaAlvo: alvo, dias: 3 }, AGORA)
    expect(trial.ok).toBe(true)
    if (trial.ok) expect(trial.registro.detalhe).not.toHaveProperty('canceladaEmAnterior')
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject({
      trialAte: AGORA + 3 * DIA_MS,
      canceladaEm: null,
    })
    expect(
      await acoes.executar({ tipo: 'conceder_trial', contaAlvo: alvo, dias: 3 }, AGORA + 1),
    ).toMatchObject({ ok: false, motivo: 'ja_teve_trial' })
  })

  it('encerrar o trial de quem tinha pedido o cancelamento repõe a marca: apaga 30 dias depois', async () => {
    const { d1, alvo, acoes } = await cenario()
    await daConta(d1, alvo).atualizar(contas, { canceladaEm: AGORA, apagarEm: AGORA + 30 * DIA_MS })
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: alvo, dias: 7 }, AGORA + DIA_MS)

    const encerramento = AGORA + 3 * DIA_MS
    const fim = await acoes.executar({ tipo: 'encerrar_trial', contaAlvo: alvo }, encerramento)
    expect(fim).toMatchObject({
      ok: true,
      registro: {
        tipo: 'encerrar_trial',
        detalhe: {
          trialAte: AGORA + 8 * DIA_MS,
          canceladaEmReposta: AGORA,
          apagarEmReposto: encerramento + 30 * DIA_MS,
        },
      },
    })
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject({
      trialAte: encerramento,
      canceladaEm: AGORA,
      apagarEm: encerramento + 30 * DIA_MS,
    })
  })

  it('encerrar o trial de quem nunca pediu o cancelamento não cria marca', async () => {
    const { d1, alvo, acoes } = await cenario()
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: alvo, dias: 7 }, AGORA)
    const fim = await acoes.executar({ tipo: 'encerrar_trial', contaAlvo: alvo }, AGORA + DIA_MS)
    expect(fim.ok).toBe(true)
    if (fim.ok) expect(fim.registro.detalhe).not.toHaveProperty('canceladaEmReposta')
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject({
      trialAte: AGORA + DIA_MS,
      canceladaEm: null,
      apagarEm: null,
    })
  })

  it('encerrar o trial de quem pagou durante ele não repõe a marca', async () => {
    const { d1, alvo, acoes } = await cenario()
    await daConta(d1, alvo).atualizar(contas, { canceladaEm: AGORA, apagarEm: AGORA + 30 * DIA_MS })
    await acoes.executar({ tipo: 'conceder_trial', contaAlvo: alvo, dias: 7 }, AGORA + DIA_MS)
    const repo = repositorioDeAssinaturas(d1, alvo)
    const pagoEm = AGORA + 2 * DIA_MS
    await repo.reservarVaga({ meio: 'cartao', agora: pagoEm })
    const fato = { provedor: 'abacatepay' as const, idNoProvedor: `cobranca-${alvo}` }
    await repo.registrarCobrancaCriada({ ...fato, agora: pagoEm })
    await repo.registrarPagamentoConfirmado({
      ...fato,
      valorCentavos: PRECO_CENTAVOS,
      pagoEm,
      agora: pagoEm,
    })

    const fim = await acoes.executar(
      { tipo: 'encerrar_trial', contaAlvo: alvo },
      AGORA + 3 * DIA_MS,
    )
    expect(fim.ok).toBe(true)
    if (fim.ok) expect(fim.registro.detalhe).not.toHaveProperty('canceladaEmReposta')
    expect(await daConta(d1, alvo).primeiro(contas)).toMatchObject({
      canceladaEm: null,
      apagarEm: null,
    })
  })
})

// A ação recebe a conta-alvo do pedido: o que precisa valer é que ela só mexe nessa conta.
testarIsolamento('ações do painel administrativo', {
  async semear(d1, contaA) {
    await repositorioDeEnvio(d1, contaA, vendedorPrincipalDa(contaA)).pausar('usuario', AGORA)
    return {}
  },
  tentativas: {
    'ter os envios pausados ou retomados e isso mexer na conta A': async (d1, contaB) => {
      const fundador = await criarContaDeTeste(d1, 'fundador')
      const acoes = repositorioDeAcoesAdministrativas(d1, fundador)
      await acoes.executar({ tipo: 'pausar_envios', contaAlvo: contaB }, AGORA)
      await acoes.executar({ tipo: 'retomar_envios', contaAlvo: contaB }, AGORA + 1)
      return {}
    },
  },
})
