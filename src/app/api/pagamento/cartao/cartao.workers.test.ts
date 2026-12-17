// Rotas de `/api/pagamento/cartao` (T40) com o banco em memória e a AbacatePay simulada.
import { describe, expect, it } from 'vitest'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import { daConta } from '@shared/db/dono'
import { contas } from '@shared/db/esquema'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { mudarChaveDoPlanoAnual } from '@shared/db/repos/assinaturas/plano-anual'
import { repositorioDeAvisos } from '@shared/db/repos/avisos/avisos'
import { repositorioDeRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  AbacatePayNaoConfigurada,
  CHAVE_PUBLICA_DOS_AVISOS,
  hmacBase64,
} from '@shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '@shared/pagamento/abacatepay/testes/simulada'
import { iniciarPixAutomatico } from '@shared/pagamento/woovi'
import { WooviSimulada } from '@shared/pagamento/woovi/testes/woovi-simulada'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { EXIGENCIAS_DO_PAGAMENTO, garantirAceitesDoPagamento } from '../_lib/aceites'
import { assinar, preparar, receberAviso } from './tratadores'

const SEGREDO = 'segredo-do-aviso-de-teste-com-32-caracteres'

class FilaSimulada {
  enviados: EventoDoMotor[] = []
  async send(evento: EventoDoMotor) {
    this.enviados.push(evento)
  }
}

/** Conta de teste; por padrão com os aceites do pagamento já gravados (como no onboarding). */
async function contaComDeps(api = new AbacatePaySimulada(), comAceites = true) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'rota-cartao')
  if (comAceites) await garantirAceitesDoPagamento(d1, contaId, true, Date.now())
  return {
    api,
    deps: {
      d1,
      contaId,
      usuario: { nome: 'Pessoa', email: `${contaId}@teste.invalid` },
      agora: Date.now(),
      api: () => api,
    },
  }
}

const post = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/pagamento/cartao', {
    method: 'POST',
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  })

describe('aceites antes de pagar no cartão (#392)', () => {
  const pedido = {
    token: TOKEN_DE_TESTE,
    cpf: CPF_DE_TESTE,
    celular: CELULAR_DE_TESTE,
    consentimento: true,
  }

  it('sem os aceites e sem o campo, recusa sem cobrar; com o campo, grava uma vez e cobra', async () => {
    const { api, deps } = await contaComDeps(new AbacatePaySimulada(), false)
    const { valorCentavos } = (await (await preparar(post({}), deps)).json()) as {
      valorCentavos: number
    }

    const recusa = await assinar(post({ ...pedido, valorCentavos }), deps)
    expect(recusa.status).toBe(403)
    expect(await recusa.json()).toMatchObject({ resultado: 'aceites_pendentes' })
    expect(api.pedidosDeCobranca).toHaveLength(0)
    const aceites = repositorioDeAceites(deps.d1, deps.contaId)
    expect(await aceites.listar()).toHaveLength(0)

    const pago = await assinar(post({ ...pedido, valorCentavos, aceitouOsTermos: true }), deps)
    expect(pago.status).toBe(200)
    expect(await aceites.pendentes(EXIGENCIAS_DO_PAGAMENTO)).toEqual([])
    const gravados = await aceites.listar()
    expect(gravados.map((a) => a.tipo).sort()).toEqual([
      'privacidade',
      'risco_de_banimento',
      'termos',
    ])

    // Repetir (outra aba, nova tentativa) não duplica nem muda a data do primeiro aceite.
    expect(await garantirAceitesDoPagamento(deps.d1, deps.contaId, true, deps.agora + 60_000)).toBe(
      true,
    )
    expect(await aceites.listar()).toEqual(gravados)
  })

  it('quem já aceitou no onboarding paga sem o campo e não grava de novo', async () => {
    const { deps } = await contaComDeps()
    const antes = await repositorioDeAceites(deps.d1, deps.contaId).listar()
    const { valorCentavos } = (await (await preparar(post({}), deps)).json()) as {
      valorCentavos: number
    }
    expect((await assinar(post({ ...pedido, valorCentavos }), deps)).status).toBe(200)
    expect(await repositorioDeAceites(deps.d1, deps.contaId).listar()).toEqual(antes)
  })
})

describe('plano anual nas rotas do cartão (seção 17)', () => {
  it('preparar devolve o total, o ciclo e as parcelas; a recusa vem com o código', async () => {
    const { deps } = await contaComDeps()
    await mudarChaveDoPlanoAnual(deps.d1, 'desligado', 'fundador-rota', deps.agora)
    const desligada = await preparar(post({ ciclo: 'anual', parcelas: 1 }), deps)
    expect(desligada.status).toBe(409)
    expect(await desligada.json()).toMatchObject({ resultado: 'anual_indisponivel' })

    await mudarChaveDoPlanoAnual(deps.d1, 'ligado', 'fundador-rota', deps.agora)
    const invalida = await preparar(post({ ciclo: 'mensal', parcelas: 2 }), deps)
    expect(invalida.status).toBe(400)
    expect(await invalida.json()).toMatchObject({ resultado: 'parcelas_invalidas' })

    const anual = await preparar(post({ ciclo: 'anual', parcelas: 2 }), deps)
    expect(anual.status).toBe(200)
    expect(await anual.json()).toEqual({
      resultado: 'reservada',
      valorCentavos: 38_938,
      ciclo: 'anual',
      parcelas: 2,
    })
  })

  it('com a cobrança mensal ainda sem resposta, o anual não troca o ciclo e a resposta diz o real', async () => {
    const { deps } = await contaComDeps()
    await mudarChaveDoPlanoAnual(deps.d1, 'ligado', 'fundador-rota', deps.agora)
    await preparar(post({}), deps)
    await repositorioDeAssinaturas(deps.d1, deps.contaId).registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: 'cartao:teste-anual:adesao:1',
      agora: deps.agora,
    })
    const resposta = await preparar(post({ ciclo: 'anual', parcelas: 3 }), {
      ...deps,
      agora: deps.agora + 1000,
    })
    expect(await resposta.json()).toEqual({
      resultado: 'reservada',
      valorCentavos: 9_700,
      ciclo: 'mensal',
      parcelas: 1,
    })
  })
})

describe('POST /api/pagamento/cartao/preparar e /api/pagamento/cartao', () => {
  it('com cobrança ainda sem resposta, o vencimento da oferta não muda o preço da reserva', async () => {
    const { deps: inicio } = await contaComDeps()
    const oferta = await repositorioDeRecuperacao(inicio.d1, inicio.contaId).criar(1, inicio.agora)
    // Um minuto antes de a oferta vencer: reserva com desconto e cobrança enviada, sem resposta.
    const deps = { ...inicio, agora: oferta!.validaAte - 60_000 }
    const comDesconto = (await (await preparar(post({}), deps)).json()) as { valorCentavos: number }
    // Com o desconto da oferta, abaixo do preço de fundador (R$ 97).
    expect(comDesconto.valorCentavos).toBeLessThan(9_700)
    await repositorioDeAssinaturas(deps.d1, deps.contaId).registrarCobrancaCriada({
      provedor: 'abacatepay',
      idNoProvedor: 'cartao:teste:adesao:1',
      agora: deps.agora,
    })
    // A oferta venceu, mas a cobrança com desconto ainda pode ser confirmada: o preço fica.
    const depois = { ...deps, agora: oferta!.validaAte + 60_000 }
    const preparoDepois = (await (await preparar(post({}), depois)).json()) as {
      valorCentavos: number
    }
    expect(preparoDepois.valorCentavos).toBe(comDesconto.valorCentavos)
  })

  it('oferta aberta depois do preparo: não cobra o token antigo e devolve o valor novo', async () => {
    const { api, deps } = await contaComDeps()
    const preparo = (await (await preparar(post({}), deps)).json()) as { valorCentavos: number }
    // A oferta de recuperação abre com o formulário do cartão ainda aberto (caso real de 18/11).
    await repositorioDeRecuperacao(deps.d1, deps.contaId).criar(1, deps.agora)
    const pedido = {
      token: TOKEN_DE_TESTE,
      cpf: CPF_DE_TESTE,
      celular: CELULAR_DE_TESTE,
      consentimento: true,
    }
    const resposta = await assinar(post({ ...pedido, valorCentavos: preparo.valorCentavos }), deps)
    expect(resposta.status).toBe(409)
    const corpo = (await resposta.json()) as { resultado: string; valorCentavos: number }
    expect(corpo.resultado).toBe('valor_mudou')
    expect(corpo.valorCentavos).toBeLessThan(preparo.valorCentavos)
    expect(api.pedidosDeCobranca).toHaveLength(0)

    // Com o token gerado no valor novo, cobra esse valor.
    const pago = await assinar(post({ ...pedido, valorCentavos: corpo.valorCentavos }), deps)
    expect(pago.status).toBe(200)
    expect(api.pedidosDeCobranca[0]!.valorCentavos).toBe(corpo.valorCentavos)
  })

  it('valor do navegador nunca decide a cobrança: diferente do preço, nada é cobrado', async () => {
    const { api, deps } = await contaComDeps()
    await preparar(post({}), deps)
    const resposta = await assinar(
      post({
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        valorCentavos: 1,
      }),
      deps,
    )
    expect(resposta.status).toBe(409)
    expect(api.pedidosDeCobranca).toHaveLength(0)
  })

  it('prepara com o valor da T15 e cobra esse valor, nunca o do navegador', async () => {
    const { api, deps } = await contaComDeps()
    const preparo = await preparar(post({}), deps)
    expect(preparo.status).toBe(200)
    const { resultado, valorCentavos } = (await preparo.json()) as {
      resultado: string
      valorCentavos: number
    }
    expect(resultado).toBe('reservada')
    expect([9_700, 14_700]).toContain(valorCentavos)

    const resposta = await assinar(
      post({
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        valorCentavos,
      }),
      deps,
    )
    expect(resposta.status).toBe(200)
    expect(await resposta.json()).toEqual({ resultado: 'pago' })
    expect(api.pedidosDeCobranca[0]!.valorCentavos).toBe(valorCentavos)
    const assinatura = await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()
    expect(assinatura!.estado).toBe('ativa')
  })

  it('recusa e validação respondem com o status certo', async () => {
    const api = new AbacatePaySimulada()
    api.proximas.push({ tipo: 'recusar' })
    const { deps } = await contaComDeps(api)
    const recusa = await assinar(
      post({
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
      }),
      deps,
    )
    expect(recusa.status).toBe(402)
    expect(((await recusa.json()) as { resultado: string }).resultado).toBe('recusado')

    expect((await assinar(post('não é json'), deps)).status).toBe(400)
    expect((await assinar(post({ token: TOKEN_DE_TESTE }), deps)).status).toBe(400)
  })

  it('depois de 5 tentativas em 24 horas responde 429 com a mensagem que a tela mostra', async () => {
    const api = new AbacatePaySimulada()
    api.padrao = { tipo: 'recusar' }
    const { deps } = await contaComDeps(api)
    const corpo = {
      token: TOKEN_DE_TESTE,
      cpf: CPF_DE_TESTE,
      celular: CELULAR_DE_TESTE,
      consentimento: true,
    }
    for (let i = 0; i < 5; i++) {
      expect((await assinar(post(corpo), { ...deps, agora: deps.agora + i * 1_000 })).status).toBe(
        402,
      )
    }

    const barrada = await assinar(post(corpo), { ...deps, agora: deps.agora + 60 * 60_000 })
    expect(barrada.status).toBe(429)
    // 23 horas até a tentativa mais antiga sair da janela.
    expect(barrada.headers.get('retry-after')).toBe(String(23 * 60 * 60))
    const lido = (await barrada.json()) as { resultado: string; erro: string }
    expect(lido.resultado).toBe('limite')
    expect(lido.erro).toBe(
      'Foram muitas tentativas de pagamento com cartão em pouco tempo. Por segurança, tente de novo em 23 horas ou assine com o Pix Automático.',
    )
    expect(api.pedidosDeCobranca).toHaveLength(5)
  })

  it('conta do fundador é isenta e não é cobrada', async () => {
    const { api, deps } = await contaComDeps()
    await daConta(deps.d1, deps.contaId).atualizar(contas, { papel: 'fundador' })
    const r = await preparar(post({}), deps)
    expect(await r.json()).toEqual({ resultado: 'isenta' })
    expect(api.pedidosDeCobranca).toHaveLength(0)
  })

  it('sem a chave da AbacatePay responde 503 sem reservar vaga', async () => {
    const { deps } = await contaComDeps()
    const semChave = {
      ...deps,
      api: () => {
        throw new AbacatePayNaoConfigurada('ABACATEPAY_API_KEY')
      },
    }
    expect((await preparar(post({}), semChave)).status).toBe(503)
    expect((await assinar(post({}), semChave)).status).toBe(503)
    expect(await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()).toBeNull()
  })
})

describe('troca do Pix Automático para o cartão', () => {
  async function comPixReservado() {
    const { api, deps } = await contaComDeps()
    const woovi = new WooviSimulada()
    await iniciarPixAutomatico(
      { ...deps, woovi },
      {
        cpf: '52998224725',
        telefone: '5511912345678',
        endereco: { cep: '01310100', rua: 'R', numero: '1', bairro: 'B', cidade: 'C', uf: 'SP' },
      },
    )
    const idRecorrencia = (await repositorioDeAssinaturas(deps.d1, deps.contaId).obter())!
      .idNoProvedor!
    return { api, deps: { ...deps, woovi }, woovi, idRecorrencia }
  }

  it('Pix ainda sem autorização: cancela a recorrência e segue no cartão', async () => {
    const { deps, woovi, idRecorrencia } = await comPixReservado()
    const r = await preparar(post({}), deps)
    expect(r.status).toBe(200)
    expect(woovi.canceladas).toEqual([idRecorrencia])
    expect(await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()).toMatchObject({
      meio: 'cartao',
      idNoProvedor: null,
    })
  })

  it('Pix já autorizado: não troca e avisa que a confirmação está chegando', async () => {
    const { deps, woovi, idRecorrencia } = await comPixReservado()
    woovi.recorrencias.get(idRecorrencia)!.autorizacao = 'APPROVED'
    const r = await preparar(post({}), deps)
    expect(r.status).toBe(409)
    expect(await r.json()).toMatchObject({ resultado: 'pix_em_andamento' })
    expect(woovi.canceladas).toEqual([])
  })

  it('sem a Woovi configurada: não troca e diz que nada foi cobrado', async () => {
    const { api, deps } = await comPixReservado()
    const r = await preparar(post({}), { ...deps, woovi: null })
    expect(r.status).toBe(503)
    expect(((await r.json()) as { erro: string }).erro).toMatch(/Nada foi cobrado/)
    expect(api.pedidosDeCobranca).toHaveLength(0)
  })
})

describe('POST /api/pagamento/cartao/aviso', () => {
  async function aviso(corpo: string, cabecalhos: Record<string, string>, segredo?: string) {
    const fila = new FilaSimulada()
    const resposta = await receberAviso(
      new Request('https://pj-closer.teste/api/pagamento/cartao/aviso', {
        method: 'POST',
        headers: cabecalhos,
        body: corpo,
      }),
      { d1: bancoDeTeste(), fila, segredo, agora: Date.now() },
    )
    return { resposta, fila }
  }

  function corpoDoAviso(id = `log_${crypto.randomUUID()}`, evento = 'transparent.completed') {
    return JSON.stringify({
      id,
      event: evento,
      devMode: true,
      data: {
        transparent: { id: 'card_abc', status: 'APPROVED', amount: 14_700 },
        customer: { email: 'maria@exemplo.com', taxId: '529.***.247-**' },
      },
    })
  }

  async function assinado(corpo: string) {
    return {
      'x-webhook-secret': SEGREDO,
      'x-webhook-signature': await hmacBase64(CHAVE_PUBLICA_DOS_AVISOS, corpo),
    }
  }

  it('aviso autêntico é gravado sem dado do pagador e publicado uma vez', async () => {
    const id = `log_${crypto.randomUUID()}`
    const corpo = corpoDoAviso(id)
    const primeiro = await aviso(corpo, await assinado(corpo), SEGREDO)
    expect(primeiro.resposta.status).toBe(200)
    expect(primeiro.fila.enviados).toEqual([
      { tipo: 'cobranca.aviso', avisoId: expect.any(String) },
    ])
    const gravado = await repositorioDeAvisos(bancoDeTeste()).obter(
      (primeiro.fila.enviados[0] as { avisoId: string }).avisoId,
    )
    expect(gravado!.provedor).toBe('abacatepay')
    expect(JSON.stringify(gravado!.corpo)).not.toContain('maria')

    // Reentrega do mesmo aviso: aceita, mas não publica de novo.
    const repetido = await aviso(corpo, await assinado(corpo), SEGREDO)
    expect(repetido.resposta.status).toBe(200)
    expect(repetido.fila.enviados).toHaveLength(0)
  })

  it('a publicação na fila falhou: responde 500 e o reenvio em segundos publica o aviso gravado', async () => {
    const corpo = corpoDoAviso()
    const cabecalhos = await assinado(corpo)
    const pedido = () =>
      new Request('https://pj-closer.teste/api/pagamento/cartao/aviso', {
        method: 'POST',
        headers: cabecalhos,
        body: corpo,
      })
    const agora = Date.now()
    const filaFora = {
      async send(): Promise<never> {
        throw new Error('fila indisponível')
      },
    }
    const d1 = bancoDeTeste()
    const falhou = await receberAviso(pedido(), { d1, fila: filaFora, segredo: SEGREDO, agora })
    expect(falhou.status).toBe(500)

    // A AbacatePay reenvia em 5 a 10 s. Antes, esse reenvio recebia 200 sem publicar.
    const fila = new FilaSimulada()
    const reenvio = await receberAviso(pedido(), {
      d1,
      fila,
      segredo: SEGREDO,
      agora: agora + 5_000,
    })
    expect(reenvio.status).toBe(200)
    expect(await reenvio.json()).toEqual({ ok: true, novo: false })
    expect(fila.enviados).toEqual([{ tipo: 'cobranca.aviso', avisoId: expect.any(String) }])
  })

  it('segredo pela URL também vale', async () => {
    const corpo = corpoDoAviso()
    const fila = new FilaSimulada()
    const resposta = await receberAviso(
      new Request(`https://pj-closer.teste/api/pagamento/cartao/aviso?webhookSecret=${SEGREDO}`, {
        method: 'POST',
        headers: { 'x-webhook-signature': await hmacBase64(CHAVE_PUBLICA_DOS_AVISOS, corpo) },
        body: corpo,
      }),
      { d1: bancoDeTeste(), fila, segredo: SEGREDO, agora: Date.now() },
    )
    expect(resposta.status).toBe(200)
    expect(fila.enviados).toHaveLength(1)
  })

  it('aviso falso é recusado e nada é gravado nem publicado', async () => {
    const corpo = corpoDoAviso()
    const semAssinatura = await aviso(corpo, { 'x-webhook-secret': SEGREDO }, SEGREDO)
    expect(semAssinatura.resposta.status).toBe(401)
    const segredoErrado = await aviso(
      corpo,
      { ...(await assinado(corpo)), 'x-webhook-secret': 'chute' },
      SEGREDO,
    )
    expect(segredoErrado.resposta.status).toBe(401)
    const assinaturaDeOutroCorpo = await aviso(
      corpo,
      await assinado(corpoDoAviso('log_outro')),
      SEGREDO,
    )
    expect(assinaturaDeOutroCorpo.resposta.status).toBe(401)
    for (const r of [semAssinatura, segredoErrado, assinaturaDeOutroCorpo]) {
      expect(r.fila.enviados).toHaveLength(0)
    }
  })

  it('corpo grande demais é recusado antes de qualquer conferência (413)', async () => {
    const corpo = JSON.stringify({ id: 'log_grande', enchimento: 'x'.repeat(70_000) })
    const r = await aviso(corpo, await assinado(corpo), SEGREDO)
    expect(r.resposta.status).toBe(413)
    expect(r.fila.enviados).toHaveLength(0)
  })

  it('sem o segredo configurado, falha fechado (503)', async () => {
    const corpo = corpoDoAviso()
    const r = await aviso(corpo, await assinado(corpo), undefined)
    expect(r.resposta.status).toBe(503)
    expect(r.fila.enviados).toHaveLength(0)
  })

  it('recusa com credencial vai ao Sentry sem URL, segredo, assinatura nem corpo; sem credencial, não', async () => {
    const corpo = corpoDoAviso()
    const relatos: { erro: unknown; contexto: unknown }[] = []
    const relatar = async (erro: unknown, contexto: unknown) => {
      relatos.push({ erro, contexto })
    }
    const recusar = async (url: string, cabecalhos: Record<string, string>) =>
      receberAviso(new Request(url, { method: 'POST', headers: cabecalhos, body: corpo }), {
        d1: bancoDeTeste(),
        fila: new FilaSimulada(),
        segredo: SEGREDO,
        agora: Date.now(),
        relatar,
      })

    const comSegredoAntigo = await recusar(
      'https://pj-closer.teste/api/pagamento/cartao/aviso?webhookSecret=segredo-antigo',
      { 'x-webhook-signature': await hmacBase64(CHAVE_PUBLICA_DOS_AVISOS, corpo) },
    )
    expect(comSegredoAntigo.status).toBe(401)
    expect(relatos).toHaveLength(1)
    const enviado = JSON.stringify({
      erro: { ...(relatos[0]!.erro as Error), mensagem: (relatos[0]!.erro as Error).message },
      contexto: relatos[0]!.contexto,
    })
    expect(enviado).toContain('aviso_recusado')
    for (const vazamento of ['segredo-antigo', 'webhookSecret', 'maria', 'card_abc']) {
      expect(enviado).not.toContain(vazamento)
    }

    const semCredencial = await recusar('https://pj-closer.teste/api/pagamento/cartao/aviso', {})
    expect(semCredencial.status).toBe(401)
    expect(relatos).toHaveLength(1)
  })

  it('cobrança de outro sistema da mesma conta é aceita e descartada sem gravar nem publicar', async () => {
    const d1 = bancoDeTeste()
    const id = `log_${crypto.randomUUID()}`
    const corpo = JSON.stringify({
      id,
      event: 'transparent.completed',
      devMode: false,
      data: {
        transparent: {
          id: 'card_de_outro_sistema',
          status: 'PAID',
          amount: 5_000,
          metadata: { siteId: 'site_1', paymentId: 'pay_1' },
        },
      },
    })
    const fila = new FilaSimulada()
    const r = await receberAviso(
      new Request('https://pj-closer.teste/api/pagamento/cartao/aviso', {
        method: 'POST',
        headers: await assinado(corpo),
        body: corpo,
      }),
      { d1, fila, segredo: SEGREDO, agora: Date.now() },
    )
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, ignorado: true })
    expect(fila.enviados).toHaveLength(0)
    // Nada foi gravado: o mesmo aviso ainda entra como novo.
    const depois = await repositorioDeAvisos(d1).registrar(
      { provedor: 'abacatepay', idNoProvedor: id, instancia: null, tipo: null, corpo: {} },
      Date.now(),
    )
    expect(depois.novo).toBe(true)

    // Contestação nunca é descartada na rota: o motor confere a cobrança na API.
    const contestacao = corpo
      .replace('transparent.completed', 'transparent.disputed')
      .replace(id, `log_${crypto.randomUUID()}`)
    const r2 = await aviso(contestacao, await assinado(contestacao), SEGREDO)
    expect(r2.resposta.status).toBe(200)
    expect(r2.fila.enviados).toHaveLength(1)
  })

  it('cobrança com a chave do PJ Closer segue para o motor', async () => {
    const corpo = JSON.stringify({
      id: `log_${crypto.randomUUID()}`,
      event: 'transparent.completed',
      devMode: false,
      data: {
        transparent: {
          id: 'card_do_pj_closer',
          status: 'PAID',
          amount: 14_700,
          metadata: { pj_closer_cobranca: 'cartao:assinatura:adesao:x' },
        },
      },
    })
    const r = await aviso(corpo, await assinado(corpo), SEGREDO)
    expect(r.resposta.status).toBe(200)
    expect(r.fila.enviados).toEqual([{ tipo: 'cobranca.aviso', avisoId: expect.any(String) }])
  })

  it('evento que não pede ação é aceito e descartado', async () => {
    const corpo = corpoDoAviso(undefined, 'transfer.completed')
    const r = await aviso(corpo, await assinado(corpo), SEGREDO)
    expect(r.resposta.status).toBe(200)
    expect(r.fila.enviados).toHaveLength(0)
  })
})
