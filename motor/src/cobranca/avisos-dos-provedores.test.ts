// O evento `cobranca.aviso` no módulo de cobrança: avisos da Woovi ligados em
// `TRATADORES_DE_AVISO` e o reembolso manual do cartão marcado como na Woovi. Provedores simulados
// e D1 em memória; nenhuma API real é chamada.
import type { ExecutionContext } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { ConfiguracaoDoPlano } from '../../../shared/assinatura'
import type { IdConta } from '../../../shared/contratos/conta'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { repositorioDeAdicionais } from '../../../shared/db/repos/adicionais/adicionais'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { avisosPendentes } from '../../../shared/db/repos/fundador/avisos'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import {
  CAMPO_DA_CHAVE,
  assinarNoCartao,
  comprarAdicionalNoCartao,
} from '../../../shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '../../../shared/pagamento/abacatepay/testes/simulada'
import { iniciarPixAutomatico, type ClienteWoovi } from '../../../shared/pagamento/woovi'
import { lerAviso } from '../../../shared/pagamento/woovi/aviso'
import { WooviSimulada } from '../../../shared/pagamento/woovi/testes/woovi-simulada'
import type { Ambiente } from '../ambiente'
import { MOTIVO_DO_REEMBOLSO, processarAvisoDoCartao } from './avisos'
import { TRATADORES_DE_AVISO, criarModuloDeCobranca } from './index'

const FOLGADO: ConfiguracaoDoPlano = { conexoesContratadas: 1_000_000 }

function modulo(woovi: ClienteWoovi | null, api = new AbacatePaySimulada()) {
  return criarModuloDeCobranca({
    abacatepay: () => api,
    woovi: () => woovi,
    whatsapp: () => ({}) as ProvedorWhatsApp,
  })
}

function contexto(d1: ReturnType<typeof bancoDeTeste>, agora: number) {
  return {
    ambiente: { DB: d1 } as unknown as Ambiente,
    execucao: {} as ExecutionContext,
    agora,
  }
}

/** Grava o aviso como a rota `POST /api/pagamento/pix/aviso` grava (só o resumo do fato). */
async function avisoDaWoovi(d1: ReturnType<typeof bancoDeTeste>, corpo: unknown, agora: number) {
  const leitura = lerAviso(corpo)
  if (leitura.acao !== 'processar') throw new Error('aviso de teste inválido')
  const registrado = await repositorioDeAvisos(d1).registrar(
    {
      provedor: 'woovi',
      idNoProvedor: leitura.chave,
      instancia: null,
      tipo: leitura.resumo.evento,
      corpo: leitura.resumo,
    },
    agora,
  )
  return registrado.id
}

async function pixReservado(d1: ReturnType<typeof bancoDeTeste>, woovi: WooviSimulada) {
  const contaId = await criarContaDeTeste(d1, 'motor-pix')
  const agora = Date.now()
  const inicio = await iniciarPixAutomatico(
    {
      d1,
      woovi,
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
  const repo = repositorioDeAssinaturas(d1, contaId)
  return { contaId, repo, agora, idRecorrencia: (await repo.obter())!.idNoProvedor! }
}

describe('avisos da Woovi no motor', () => {
  it('a Woovi tem tratador em TRATADORES_DE_AVISO', () => {
    expect(TRATADORES_DE_AVISO.woovi).toBeTypeOf('function')
    expect(TRATADORES_DE_AVISO.abacatepay).toBeTypeOf('function')
  })

  it('parcela paga pelo evento da fila ativa a assinatura; a entrega repetida não muda nada', async () => {
    const d1 = bancoDeTeste()
    const woovi = new WooviSimulada()
    const { repo, agora, idRecorrencia } = await pixReservado(d1, woovi)
    const avisoId = await avisoDaWoovi(d1, woovi.parcela(idRecorrencia, { pago: true }), agora)

    const cobranca = modulo(woovi)
    await cobranca.evento!({ tipo: 'cobranca.aviso', avisoId }, contexto(d1, agora + 1_000))
    expect((await repo.resumo(agora + 1_000)).situacao).toBe('ativa')
    expect((await repositorioDeAvisos(d1).obter(avisoId))!.estado).toBe('processado')

    await cobranca.evento!({ tipo: 'cobranca.aviso', avisoId }, contexto(d1, agora + 2_000))
    expect(await repo.historico()).toHaveLength(1)
  })

  it('sem WOOVI_APP_ID o aviso falha e volta para a fila, sem perder', async () => {
    const d1 = bancoDeTeste()
    const woovi = new WooviSimulada()
    const { repo, agora, idRecorrencia } = await pixReservado(d1, woovi)
    const avisoId = await avisoDaWoovi(d1, woovi.parcela(idRecorrencia, { pago: true }), agora)

    await expect(
      modulo(null).evento!({ tipo: 'cobranca.aviso', avisoId }, contexto(d1, agora + 1_000)),
    ).rejects.toThrow(/WOOVI_APP_ID/)
    expect((await repositorioDeAvisos(d1).obter(avisoId))!.estado).toBe('falhou')
    expect((await repo.resumo(agora + 1_000)).situacao).toBe('aguardando_pagamento')

    // Configurada depois, a nova entrega da fila aplica.
    await modulo(woovi).evento!({ tipo: 'cobranca.aviso', avisoId }, contexto(d1, agora + 2_000))
    expect((await repo.resumo(agora + 2_000)).situacao).toBe('ativa')
  })
})

describe('cobrança no cartão sem conta', () => {
  const semResultado = { removerConexao: async () => {} }

  async function avisoDaCobranca(
    d1: ReturnType<typeof bancoDeTeste>,
    cobrancaId: string,
    devMode: boolean,
    agora: number,
  ) {
    const avisos = repositorioDeAvisos(d1)
    const registrado = await avisos.registrar(
      {
        provedor: 'abacatepay',
        idNoProvedor: `log_${crypto.randomUUID()}`,
        instancia: null,
        tipo: 'transparent.completed',
        corpo: { evento: 'transparent.completed', cobrancaId, devMode, deOutroSistema: false },
      },
      agora,
    )
    return (await avisos.obter(registrado.id))!
  }

  const avisosDaCobranca = async (d1: ReturnType<typeof bancoDeTeste>, id: string, agora: number) =>
    (await avisosPendentes(d1, agora, 1_000)).filter((a) => a.chave.endsWith(`:${id}`))

  it('com a chave do PJ Closer: o fundador é avisado uma vez e o aviso fica ignorado', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = Date.now()
    const id = `card_${crypto.randomUUID()}`
    api.cobrancas.set(id, {
      id,
      amount: 14_700,
      status: 'PAID',
      devMode: false,
      metadata: { [CAMPO_DA_CHAVE]: `cartao:${crypto.randomUUID()}:adesao:x` },
    })
    const deps = { d1, api: () => api, whatsapp: () => semResultado }

    const aviso = await avisoDaCobranca(d1, id, false, agora)
    expect(await processarAvisoDoCartao(deps, aviso, agora)).toBe('ignorado')
    expect((await repositorioDeAvisos(d1).obter(aviso.id))!.estado).toBe('ignorado')
    const alertas = await avisosDaCobranca(d1, id, agora)
    expect(alertas).toHaveLength(1)
    expect(alertas[0]!.texto).toContain('sem conta no PJ Closer')
    expect(alertas[0]!.texto).toContain('R$ 147,00')

    // A conferência republica o mesmo fato: continua um aviso só.
    await processarAvisoDoCartao(deps, await avisoDaCobranca(d1, id, false, agora), agora)
    expect(await avisosDaCobranca(d1, id, agora)).toHaveLength(1)

    // Estorno depois (conta apagada, por exemplo): outro aviso, que não manda devolver de novo.
    api.cobrancas.set(id, { ...api.cobrancas.get(id)!, status: 'REFUNDED' })
    await processarAvisoDoCartao(deps, await avisoDaCobranca(d1, id, false, agora), agora)
    const depois = await avisosDaCobranca(d1, id, agora)
    expect(depois).toHaveLength(2)
    expect(depois.find((a) => a.texto.includes('Estorno'))!.texto).toContain('não devolva de novo')
  })

  it('cobrança recusada sem conta não avisa: nenhum dinheiro entrou', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = Date.now()
    const id = `card_${crypto.randomUUID()}`
    api.cobrancas.set(id, {
      id,
      amount: 14_700,
      status: 'FAILED',
      devMode: false,
      metadata: { [CAMPO_DA_CHAVE]: 'cartao:x:adesao:y' },
    })
    const deps = { d1, api: () => api, whatsapp: () => semResultado }
    expect(
      await processarAvisoDoCartao(deps, await avisoDaCobranca(d1, id, false, agora), agora),
    ).toBe('ignorado')
    expect(await avisosDaCobranca(d1, id, agora)).toHaveLength(0)
  })

  it('cobrança de teste (devMode) e cobrança sem a nossa chave não avisam', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = Date.now()
    const deTeste = `card_${crypto.randomUUID()}`
    const deOutro = `card_${crypto.randomUUID()}`
    api.cobrancas.set(deTeste, {
      id: deTeste,
      amount: 100,
      status: 'PAID',
      devMode: true,
      metadata: { [CAMPO_DA_CHAVE]: 'cartao:x:adesao:y' },
    })
    api.cobrancas.set(deOutro, {
      id: deOutro,
      amount: 100,
      status: 'PAID',
      devMode: false,
      metadata: { siteId: 's1' },
    })
    const deps = { d1, api: () => api, whatsapp: () => semResultado }
    expect(
      // O corpo diz que não é teste; vale o `devMode` da cobrança na API.
      await processarAvisoDoCartao(deps, await avisoDaCobranca(d1, deTeste, false, agora), agora),
    ).toBe('ignorado')
    expect(
      await processarAvisoDoCartao(deps, await avisoDaCobranca(d1, deOutro, false, agora), agora),
    ).toBe('ignorado')
    expect(await avisosDaCobranca(d1, deTeste, agora)).toHaveLength(0)
    expect(await avisosDaCobranca(d1, deOutro, agora)).toHaveLength(0)
  })
})

describe('reembolso manual no cartão', () => {
  it('os motivos começam por "reembolso manual", como na Woovi', () => {
    for (const motivo of Object.values(MOTIVO_DO_REEMBOLSO)) {
      expect(motivo).toMatch(/^reembolso manual: /)
    }
    expect(Object.keys(MOTIVO_DO_REEMBOLSO).sort()).toEqual([
      'sem_vaga',
      'subida_a_devolver',
      'valor_divergente',
    ])
  })

  it('valor abaixo do preço: o aviso fica ignorado com o motivo para o painel listar', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const contaId: IdConta = await criarContaDeTeste(d1, 'motor-cartao')
    const agora = Date.now()
    api.proximas.push({ tipo: 'aprovar_com_valor', valorCentavos: 100 })
    const adesao = await assinarNoCartao(
      { d1, api, plano: FOLGADO },
      {
        contaId,
        usuario: { nome: 'Pessoa', email: `${contaId}@teste.invalid` },
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        agora,
      },
    )
    expect(adesao.resultado).toBe('processando')
    const [cobranca] = [...api.cobrancas.values()].filter((c) =>
      c.metadata?.[CAMPO_DA_CHAVE]?.startsWith('cartao:'),
    )
    const avisos = repositorioDeAvisos(d1)
    const registrado = await avisos.registrar(
      {
        provedor: 'abacatepay',
        idNoProvedor: `log_${crypto.randomUUID()}`,
        instancia: null,
        tipo: 'transparent.completed',
        corpo: { evento: 'transparent.completed', cobrancaId: cobranca!.id, devMode: true },
      },
      agora,
    )
    const aviso = (await avisos.obter(registrado.id))!

    expect(
      await processarAvisoDoCartao(
        { d1, api: () => api, whatsapp: () => ({ removerConexao: async () => {} }) },
        aviso,
        agora + 1_000,
      ),
    ).toBe('valor_divergente')
    const depois = (await avisos.obter(registrado.id))!
    expect(depois.estado).toBe('ignorado')
    expect(depois.erro).toBe(MOTIVO_DO_REEMBOLSO.valor_divergente)
    expect((await repositorioDeAssinaturas(d1, contaId).resumo(agora + 1_000)).situacao).toBe(
      'aguardando_pagamento',
    )
  })
})

describe('aviso do cartão com assinatura e vendedor adicional na mesma conta', () => {
  it('cada cobrança vai para o seu dono pela chave; a entrega repetida não muda nada', async () => {
    const d1 = bancoDeTeste()
    const api = new AbacatePaySimulada()
    const agora = Date.now()
    const contaId = await criarContaDeTeste(d1, 'motor-adc')
    const usuario = { nome: 'Ana', email: `${contaId}@teste.invalid` }
    await assinarNoCartao(
      { d1, api, plano: FOLGADO },
      {
        contaId,
        usuario,
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        agora,
      },
    )
    // A resposta da compra do adicional se perde: só o aviso aplica.
    api.proximas = [{ tipo: 'perder_resposta', status: 'PAID' }]
    const compra = await comprarAdicionalNoCartao(
      { d1, api },
      { contaId, usuario, cartao: 'salvo', consentimento: true, agora: agora + 1_000 },
    )
    expect(compra.resultado).toBe('processando')
    const adicionalId = (compra as { adicionalId: string }).adicionalId
    const doAdicional = [...api.cobrancas.values()].find((c) =>
      String(c.metadata?.[CAMPO_DA_CHAVE]).startsWith('adicional:'),
    )!
    const daAssinatura = [...api.cobrancas.values()].find((c) =>
      String(c.metadata?.[CAMPO_DA_CHAVE]).startsWith('cartao:'),
    )!

    const registrar = async (cobrancaId: string) => {
      const avisos = repositorioDeAvisos(d1)
      const r = await avisos.registrar(
        {
          provedor: 'abacatepay',
          idNoProvedor: `log_${crypto.randomUUID()}`,
          instancia: null,
          tipo: 'transparent.completed',
          corpo: {
            evento: 'transparent.completed',
            cobrancaId,
            devMode: false,
            deOutroSistema: false,
          },
        },
        agora,
      )
      return (await avisos.obter(r.id))!
    }
    const deps = { d1, api: () => api, whatsapp: () => ({ removerConexao: async () => {} }) }
    const assinaturas = repositorioDeAssinaturas(d1, contaId)
    const historico = (await assinaturas.historico()).length

    expect(await processarAvisoDoCartao(deps, await registrar(doAdicional.id), agora + 2_000)).toBe(
      'pago',
    )
    expect(await processarAvisoDoCartao(deps, await registrar(doAdicional.id), agora + 3_000)).toBe(
      'repetido',
    )
    expect(
      await processarAvisoDoCartao(deps, await registrar(daAssinatura.id), agora + 4_000),
    ).toBe('repetido')

    const adicionais = repositorioDeAdicionais(d1, contaId)
    expect((await adicionais.obter(adicionalId))!.estado).toBe('ativo')
    expect(await adicionais.pagamentos(adicionalId)).toHaveLength(1)
    expect(await assinaturas.historico()).toHaveLength(historico)
  })
})
