// Rotas do Pix Automático contra o repositório real (D1 em memória) e a Woovi simulada.
import { eq, like } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { global } from '@shared/db/dono'
import { avisosAoFundador, configuracoes } from '@shared/db/esquema'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import {
  CHAVE_DAS_FALHAS_DO_PIX,
  FALHAS_PARA_AVISAR,
} from '@shared/db/repos/fundador/falhas-do-pix'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { ErroDaWoovi } from '@shared/pagamento/woovi'
import { WooviSimulada } from '@shared/pagamento/woovi/testes/woovi-simulada'
import {
  PIX_FORA_DO_AR,
  PIX_RECUSOU_OS_DADOS,
  cancelar,
  cpfValido,
  iniciar,
  wooviRecusouOsDados,
} from './_lib/tratadores'
import { garantirAceitesDoPagamento } from '../_lib/aceites'

const FOLGADO = { conexoesContratadas: 1_000_000 }

const CORPO_VALIDO = {
  cpf: '529.982.247-25',
  telefone: '(11) 91234-5678',
  endereco: {
    cep: '01310-100',
    rua: 'Avenida Paulista',
    numero: '1000',
    bairro: 'Bela Vista',
    cidade: 'São Paulo',
    uf: 'sp',
  },
}

function pedido(corpo: unknown): Request {
  return new Request('https://pj-closer.teste/api/pagamento/pix/iniciar', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  })
}

async function dependencias(woovi: WooviSimulada | null = new WooviSimulada()) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'rota-pix')
  // Os aceites do pagamento já gravados, como no onboarding (#392).
  await garantirAceitesDoPagamento(d1, contaId, true, Date.now())
  return {
    d1,
    woovi,
    plano: FOLGADO,
    contaId,
    usuario: { nome: 'Ana', email: 'ana@teste.invalid' },
    agora: Date.now(),
  }
}

describe('POST /api/pagamento/pix/iniciar', () => {
  it('devolve o copia e cola com o valor do servidor, ignorando valor e plano do navegador', async () => {
    const deps = await dependencias()
    const resposta = await iniciar(
      pedido({ ...CORPO_VALIDO, valorCentavos: 1, plano: 'anual', periodo: 'anual' }),
      deps,
    )
    expect(resposta.status).toBe(200)
    const corpo = (await resposta.json()) as Record<string, unknown>
    expect(corpo).toMatchObject({
      situacao: 'aguardando_autorizacao',
      valorCentavos: 9_700,
      plano: 'essencial',
    })
    const [recorrencia] = [...(deps.woovi as WooviSimulada).recorrencias.values()]
    expect(recorrencia.corpo).toMatchObject({
      value: 9_700,
      frequency: 'MONTHLY',
      customer: { taxID: '52998224725', phone: '5511912345678', address: { state: 'SP' } },
    })
  })

  it('formulário curto (#548): sem celular e com número "s/n", o pedido vai à Woovi sem `phone`', async () => {
    const deps = await dependencias()
    const resposta = await iniciar(
      pedido({
        cpf: CORPO_VALIDO.cpf,
        endereco: { ...CORPO_VALIDO.endereco, numero: 's/n' },
      }),
      deps,
    )
    expect(resposta.status).toBe(200)
    const [recorrencia] = [...(deps.woovi as WooviSimulada).recorrencias.values()]
    const cliente = (recorrencia.corpo as { customer: Record<string, unknown> }).customer
    expect(cliente).not.toHaveProperty('phone')
    expect(cliente.address).toMatchObject({ number: 's/n', zipcode: '01310100' })
  })

  it('anual no Pix: anual_indisponivel, sem reservar nem criar recorrência (seção 17)', async () => {
    const deps = await dependencias()
    const resposta = await iniciar(pedido({ ...CORPO_VALIDO, ciclo: 'anual' }), deps)
    expect(resposta.status).toBe(409)
    expect(await resposta.json()).toMatchObject({ situacao: 'anual_indisponivel' })
    expect((deps.woovi as WooviSimulada).recorrencias.size).toBe(0)
    expect(await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()).toBeNull()
  })

  it('recusa dados do pagador inválidos com a mensagem de cada campo', async () => {
    const deps = await dependencias()
    const resposta = await iniciar(
      pedido({
        cpf: '111.111.111-11',
        telefone: '12',
        endereco: { ...CORPO_VALIDO.endereco, cep: '1', uf: 'XX' },
      }),
      deps,
    )
    expect(resposta.status).toBe(422)
    const corpo = (await resposta.json()) as { campos: Record<string, string> }
    expect(Object.keys(corpo.campos).sort()).toEqual([
      'cpf',
      'endereco.cep',
      'endereco.uf',
      'telefone',
    ])
    expect(await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()).toBeNull()
  })

  it('sem os aceites e sem o campo, recusa sem reservar nem criar a recorrência (#392)', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'rota-pix-sem-aceite')
    const deps = { ...(await dependencias()), d1, contaId }
    const recusa = await iniciar(pedido(CORPO_VALIDO), deps)
    expect(recusa.status).toBe(403)
    expect(await recusa.json()).toMatchObject({ situacao: 'aceites_pendentes' })
    expect((deps.woovi as WooviSimulada).recorrencias.size).toBe(0)
    expect(await repositorioDeAssinaturas(d1, contaId).obter()).toBeNull()

    const aceito = await iniciar(pedido({ ...CORPO_VALIDO, aceitouOsTermos: true }), deps)
    expect(aceito.status).toBe(200)
  })

  it('corpo que não é JSON: 400', async () => {
    expect((await iniciar(pedido('cpf=1'), await dependencias())).status).toBe(400)
  })

  it('sem a Woovi configurada: 503 e nenhuma vaga reservada', async () => {
    const deps = await dependencias(null)
    const resposta = await iniciar(pedido(CORPO_VALIDO), deps)
    expect(resposta.status).toBe(503)
    expect(await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()).toBeNull()
  })

  it('Woovi fora do ar: 502 sem expor detalhe', async () => {
    const woovi = new WooviSimulada()
    woovi.falharProxima = true
    const resposta = await iniciar(pedido(CORPO_VALIDO), await dependencias(woovi))
    expect(resposta.status).toBe(502)
    const corpo = (await resposta.json()) as Record<string, unknown>
    expect(corpo).toEqual({ erro: PIX_FORA_DO_AR, motivo: 'fora_do_ar' })
    expect(JSON.stringify(corpo)).not.toContain('52998224725')
  })

  it('Woovi recusa os dados (400): 422 pedindo para conferir CPF e telefone, não "fora do ar"', async () => {
    const woovi = new WooviSimulada()
    woovi.recusarProxima = true
    const resposta = await iniciar(pedido(CORPO_VALIDO), await dependencias(woovi))
    expect(resposta.status).toBe(422)
    const corpo = (await resposta.json()) as Record<string, unknown>
    expect(corpo).toEqual({ erro: PIX_RECUSOU_OS_DADOS, motivo: 'dados_recusados' })
    expect(String(corpo.erro)).toMatch(/Confira o CPF e o telefone/)
  })

  it('400 que não é dos dados de quem paga: Pix fora do ar (502), sem pedir para conferir o CPF', async () => {
    const woovi = new WooviSimulada()
    woovi.errosDasProximas = [
      new ErroDaWoovi('criar recorrência', 400, false, 'comment deve ter menos de 30 caracteres'),
    ]
    const resposta = await iniciar(pedido(CORPO_VALIDO), await dependencias(woovi))
    expect(resposta.status).toBe(502)
    expect(await resposta.json()).toEqual({ erro: PIX_FORA_DO_AR, motivo: 'fora_do_ar' })
  })

  it('a recusa só é dos dados quando a Woovi cita um campo de quem paga', () => {
    const recusa = (motivo: string | null, status = 400) =>
      new ErroDaWoovi('criar recorrência', status, false, motivo)
    for (const motivo of [
      'taxID inválido',
      'Telefone inválido: ***',
      'customer.address.zipcode is required',
      'CPF inválido',
      'E-mail inválido',
    ]) {
      expect(wooviRecusouOsDados(recusa(motivo)), motivo).toBe(true)
    }
    expect(wooviRecusouOsDados(recusa('CEP não encontrado', 422))).toBe(true)
    for (const motivo of [
      'dayGenerateCharge deve ser 25 se a viagem for PAYMENT_ON_APPROVAL',
      'comment deve ter menos de 30 caracteres',
      'exception: not accepted',
      null,
    ]) {
      expect(wooviRecusouOsDados(recusa(motivo)), String(motivo)).toBe(false)
    }
    expect(wooviRecusouOsDados(recusa('taxID inválido', 403))).toBe(false)
  })

  it('desafio do Cloudflare da Woovi: 502 pedindo para a tela repetir, e conta para o aviso', async () => {
    const d1 = bancoDeTeste()
    await global(d1).apagar(configuracoes, eq(configuracoes.chave, CHAVE_DAS_FALHAS_DO_PIX))
    const woovi = new WooviSimulada()
    woovi.errosDasProximas = [
      new ErroDaWoovi('criar recorrência', 403, false, 'desafio do Cloudflare da Woovi', true),
    ]
    const deps = await dependencias(woovi)
    const resposta = await iniciar(pedido(CORPO_VALIDO), deps)
    expect(resposta.status).toBe(502)
    expect(await resposta.json()).toEqual({
      erro: PIX_FORA_DO_AR,
      motivo: 'fora_do_ar',
      repetir: true,
    })
    const [contador] = await global(d1).selecionar(
      configuracoes,
      eq(configuracoes.chave, CHAVE_DAS_FALHAS_DO_PIX),
    )
    expect(contador?.valor).toBe('1')
    // A vaga continua reservada e a repetição cria a recorrência normalmente.
    const depois = await iniciar(pedido(CORPO_VALIDO), deps)
    expect(depois.status).toBe(200)
    expect(woovi.criadas).toBe(1)
  })

  it('recusa dos dados (400) não conta para o aviso de Pix fora do ar', async () => {
    const d1 = bancoDeTeste()
    await global(d1).apagar(configuracoes, eq(configuracoes.chave, CHAVE_DAS_FALHAS_DO_PIX))
    await global(d1).apagar(avisosAoFundador, like(avisosAoFundador.chave, 'pix-%'))
    const inicio = Date.now()
    const woovi = new WooviSimulada()
    for (let i = 0; i < FALHAS_PARA_AVISAR + 1; i++) {
      woovi.recusarProxima = true
      const deps = { ...(await dependencias(woovi)), agora: inicio + i }
      expect((await iniciar(pedido(CORPO_VALIDO), deps)).status).toBe(422)
    }
    const avisos = await global(d1).selecionar(
      avisosAoFundador,
      like(avisosAoFundador.chave, 'pix-%'),
    )
    expect(avisos).toEqual([])
  })

  it('falhas seguidas da Woovi avisam o fundador, e o Pix que volta também', async () => {
    const d1 = bancoDeTeste()
    await global(d1).apagar(configuracoes, eq(configuracoes.chave, CHAVE_DAS_FALHAS_DO_PIX))
    await global(d1).apagar(avisosAoFundador, like(avisosAoFundador.chave, 'pix-%'))
    const inicio = Date.now()
    const woovi = new WooviSimulada()
    for (let i = 0; i < FALHAS_PARA_AVISAR; i++) {
      woovi.falharProxima = true
      const deps = { ...(await dependencias(woovi)), agora: inicio + i }
      expect((await iniciar(pedido(CORPO_VALIDO), deps)).status).toBe(502)
    }
    const voltou = { ...(await dependencias(woovi)), agora: inicio + 10 }
    expect((await iniciar(pedido(CORPO_VALIDO), voltou)).status).toBe(200)

    const avisos = (
      await global(d1).selecionar(avisosAoFundador, like(avisosAoFundador.chave, 'pix-%'))
    ).sort((a, b) => a.criadoEm - b.criadoEm)
    expect(avisos.map((a) => a.chave)).toEqual([
      `pix-fora:${inicio + FALHAS_PARA_AVISAR - 1}`,
      `pix-voltou:${inicio + 10}`,
    ])
    expect(avisos.map((a) => a.texto).join('\n')).not.toContain('52998224725')
  })
})

describe('POST /api/pagamento/pix/cancelar', () => {
  it('sem assinatura: 404', async () => {
    expect((await cancelar(await dependencias())).status).toBe(404)
  })

  it('cancela a recorrência pendente', async () => {
    const deps = await dependencias()
    await iniciar(pedido(CORPO_VALIDO), deps)
    const resposta = await cancelar(deps)
    expect(resposta.status).toBe(200)
    expect((deps.woovi as WooviSimulada).canceladas).toHaveLength(1)
  })

  it('429 da Woovi: nada mudou lá, 502 pedindo para a tela repetir, e a repetição cancela', async () => {
    const woovi = new WooviSimulada()
    const deps = await dependencias(woovi)
    await iniciar(pedido(CORPO_VALIDO), deps)
    woovi.errosDasProximas = [
      new ErroDaWoovi('cancelar recorrência', 429, false, 'não é JSON: error code: 1015'),
    ]
    const resposta = await cancelar(deps)
    expect(resposta.status).toBe(502)
    expect(await resposta.json()).toEqual({
      erro: PIX_FORA_DO_AR,
      motivo: 'fora_do_ar',
      repetir: true,
    })
    expect(woovi.canceladas).toHaveLength(0)
    expect((await cancelar(deps)).status).toBe(200)
    expect(woovi.canceladas).toHaveLength(1)
  })
})

describe('cpfValido', () => {
  it('confere os dígitos verificadores', () => {
    expect(cpfValido('52998224725')).toBe(true)
    expect(cpfValido('52998224724')).toBe(false)
    expect(cpfValido('00000000000')).toBe(false)
    expect(cpfValido('123')).toBe(false)
  })
})
