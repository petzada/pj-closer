// Assinar direto num plano (seção 20): o cartão e o Pix Automático aceitam `plano`; com a chave
// `configuracoes.planos` desligada, o Completo é recusado e tudo segue como antes.
import { describe, expect, it } from 'vitest'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { mudarChaveDoPlanoAnual } from '@shared/db/repos/assinaturas/plano-anual'
import { mudarChaveDosPlanos, planoDaConta } from '@shared/db/repos/assinaturas/planos'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '@shared/pagamento/abacatepay/testes/simulada'
import { WooviSimulada } from '@shared/pagamento/woovi/testes/woovi-simulada'
import { lerAssinatura } from '../../assinatura/_lib/tratadores'
import { garantirAceitesDoPagamento } from '../_lib/aceites'
import { iniciar } from '../pix/_lib/tratadores'
import { assinar, preparar } from './tratadores'

async function contaComDeps(chave: 'ligado' | 'desligado') {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'planos-rota')
  const agora = Date.now()
  await garantirAceitesDoPagamento(d1, contaId, true, agora)
  await mudarChaveDosPlanos(d1, chave, 'fundador-teste', agora - 1)
  const api = new AbacatePaySimulada()
  return {
    api,
    deps: {
      d1,
      contaId,
      usuario: { nome: 'Pessoa', email: `${contaId}@teste.invalid` },
      agora,
      api: () => api,
    },
  }
}

const post = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/pagamento/cartao', {
    method: 'POST',
    body: JSON.stringify(corpo),
  })

const CARTAO = {
  token: TOKEN_DE_TESTE,
  cpf: CPF_DE_TESTE,
  celular: CELULAR_DE_TESTE,
  consentimento: true,
}

describe('chave dos planos desligada', () => {
  it('sem plano no pedido, a resposta é a de antes; o Completo é recusado sem reservar nada', async () => {
    const { api, deps } = await contaComDeps('desligado')
    const recusa = await preparar(post({ plano: 'crescimento' }), deps)
    expect(recusa.status).toBe(409)
    expect(await recusa.json()).toMatchObject({ resultado: 'plano_indisponivel' })
    expect(await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()).toBeNull()

    const pagamento = await assinar(post({ ...CARTAO, plano: 'crescimento' }), deps)
    expect(pagamento.status).toBe(409)
    expect(api.pedidosDeCobranca).toHaveLength(0)

    // Plano fora da lista é ignorado, como antes da seção 20 (o campo não existia).
    expect((await preparar(post({ plano: 'equipe' }), deps)).status).toBe(200)

    // Sem plano: exatamente a resposta de antes da seção 20 (sem o campo `plano`).
    const mensal = await preparar(post({}), deps)
    expect(await mensal.json()).toEqual({
      resultado: 'reservada',
      valorCentavos: 9_700,
      ciclo: 'mensal',
      parcelas: 1,
    })
    // A tela da assinatura também não ganha o campo dos planos.
    expect(await lerAssinatura(deps)).not.toHaveProperty('planos')
  })

  it('o Pix Automático recusa o Completo antes de reservar ou falar com a Woovi', async () => {
    const { deps } = await contaComDeps('desligado')
    const woovi = new WooviSimulada()
    const resposta = await iniciar(
      new Request('https://pj-closer.teste/api/pagamento/pix/iniciar', {
        method: 'POST',
        body: JSON.stringify({
          plano: 'crescimento',
          cpf: '529.982.247-25',
          endereco: {
            cep: '01310-100',
            rua: 'Avenida Paulista',
            numero: '1000',
            bairro: 'Bela Vista',
            cidade: 'São Paulo',
            uf: 'SP',
          },
        }),
      }),
      { ...deps, woovi, plano: { conexoesContratadas: 1_000_000 } },
    )
    expect(resposta.status).toBe(409)
    expect(await resposta.json()).toMatchObject({ situacao: 'plano_indisponivel' })
    expect(woovi.recorrencias.size).toBe(0)
    expect(await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()).toBeNull()
  })
})

describe('chave dos planos ligada', () => {
  it('o Completo mensal sai por R$ 97, e o plano fica gravado no pagamento', async () => {
    const { api, deps } = await contaComDeps('ligado')

    const preparo = await preparar(post({ plano: 'crescimento' }), deps)
    expect(await preparo.json()).toEqual({
      resultado: 'reservada',
      valorCentavos: 9_700,
      ciclo: 'mensal',
      parcelas: 1,
      plano: 'crescimento',
    })
    const reserva = await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()
    expect(reserva).toMatchObject({ plano: 'crescimento', fundador: false })
    // Reservado e não pago, ainda busca como Essencial.
    expect(await planoDaConta(deps.d1, deps.contaId, deps.agora)).toBe('inicial')

    const pago = await assinar(
      post({ ...CARTAO, plano: 'crescimento', valorCentavos: 9_700 }),
      deps,
    )
    expect(pago.status).toBe(200)
    expect(api.pedidosDeCobranca.at(-1)?.valorCentavos).toBe(9_700)
    expect(await planoDaConta(deps.d1, deps.contaId, deps.agora)).toBe('crescimento')
    const [pagamento] = await repositorioDeAssinaturas(deps.d1, deps.contaId).historico(1)
    expect(pagamento).toMatchObject({ plano: 'crescimento', estado: 'pago', valorCentavos: 9_700 })

    // A tela da assinatura diz o plano; quem já é Completo não sobe.
    // Assinou o Completo direto: descendo, vai à tabela do Essencial.
    expect((await lerAssinatura(deps)).planos).toEqual({
      plano: 'crescimento',
      descidaEm: null,
      podeSubir: false,
      motivoParaNaoSubir: 'ja_completo',
      precoDepoisDeDescerCentavos: 4_790,
    })
  })

  it('trocar do Essencial para o Completo na reserva refaz o preço, e voltar ao Essencial também', async () => {
    const { deps } = await contaComDeps('ligado')
    const essencial = (await (await preparar(post({}), deps)).json()) as { valorCentavos: number }
    expect(essencial.valorCentavos).toBe(4_790)
    const completo = (await (await preparar(post({ plano: 'crescimento' }), deps)).json()) as {
      valorCentavos: number
    }
    expect(completo.valorCentavos).toBe(9_700)
    const deVolta = (await (await preparar(post({ plano: 'inicial' }), deps)).json()) as {
      valorCentavos: number
      plano: string
    }
    expect(deVolta).toMatchObject({ valorCentavos: 4_790, plano: 'inicial' })
  })

  it('o Completo anual sai por R$ 776 em até 3x; 4x ainda é recusado', async () => {
    const { deps } = await contaComDeps('ligado')
    await mudarChaveDoPlanoAnual(deps.d1, 'ligado', 'fundador-teste', deps.agora - 1)
    const avista = await preparar(post({ plano: 'crescimento', ciclo: 'anual', parcelas: 1 }), deps)
    expect(await avista.json()).toMatchObject({
      valorCentavos: 77_600,
      ciclo: 'anual',
      plano: 'crescimento',
    })
    const quatro = await preparar(post({ plano: 'crescimento', ciclo: 'anual', parcelas: 4 }), deps)
    expect(quatro.status).toBe(400)
    expect(await quatro.json()).toMatchObject({ resultado: 'parcelas_invalidas' })
    // Com a chave ligada, plano fora da lista é recusado em vez de cair no Essencial.
    const invalido = await preparar(post({ plano: 'equipe' }), deps)
    expect(invalido.status).toBe(400)
    expect(await invalido.json()).toMatchObject({ resultado: 'plano_invalido' })
  })
})
