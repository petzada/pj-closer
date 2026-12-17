// O checkout da fase A no módulo de cobrança: o aviso de um pagamento do checkout é tratado antes
// do herdado (e o fundador é avisado no Telegram); o que não é do checkout segue para o herdado; a
// rotina repassa os mandatos pendentes. Portas reais no D1 descartável; Woovi e AbacatePay
// simuladas.
import type { ExecutionContext } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { PedidoDeCheckout } from '../../../shared/contratos/checkout'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { avisosPendentes } from '../../../shared/db/repos/fundador/avisos'
import { registroDoCheckout } from '../../../shared/db/repos/checkout/checkout'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { AbacatePaySimulada } from '../../../shared/pagamento/abacatepay/testes/simulada'
import { criarCheckout } from '../../../shared/pagamento/checkout'
import { cobrancaNoPixDaWoovi } from '../../../shared/pagamento/checkout-woovi'
import { lerAviso } from '../../../shared/pagamento/woovi/aviso'
import { WooviSimulada } from '../../../shared/pagamento/woovi/testes/woovi-simulada'
import type { Ambiente } from '../ambiente'
import { DEPENDENCIAS_PADRAO, criarModuloDeCobranca } from './index'

const NO_PIX: PedidoDeCheckout = {
  plano: 'inicial',
  meio: 'pix',
  agentesAdicionais: 0,
  pacotesDeEmpresasExtras: 0,
}
const PAGADOR = {
  nome: 'Contábil Exemplo Ltda',
  email: 'financeiro@exemplo.invalid',
  documento: '11222333000181',
  endereco: {
    cep: '00000000',
    rua: 'Rua Exemplo',
    numero: '1',
    bairro: 'Centro',
    cidade: 'Cidade Exemplo',
    uf: 'SP',
  },
}

function contexto(d1: ReturnType<typeof bancoDeTeste>, agora: number) {
  return {
    ambiente: { DB: d1 } as unknown as Ambiente,
    execucao: {} as ExecutionContext,
    agora,
  }
}

async function montar() {
  const d1 = bancoDeTeste()
  const agora = Date.now()
  const woovi = new WooviSimulada()
  const contaId = await criarContaDeTeste(d1, 'checkout-motor')
  const registro = registroDoCheckout(d1, contaId)
  const checkout = criarCheckout({
    contaId,
    registro,
    pix: cobrancaNoPixDaWoovi({ woovi, agora: () => agora, pagadorDaConta: async () => PAGADOR }),
    agora: () => agora,
  })
  const modulo = criarModuloDeCobranca({
    abacatepay: () => new AbacatePaySimulada(),
    woovi: () => woovi,
    whatsapp: () => ({}) as ProvedorWhatsApp,
    // As portas reais no D1, como em produção.
    checkout: DEPENDENCIAS_PADRAO.checkout,
  })
  return { d1, agora, woovi, registro, checkout, modulo }
}

async function gravarAvisoDaWoovi(
  d1: ReturnType<typeof bancoDeTeste>,
  corpo: Record<string, unknown>,
  agora: number,
) {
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

describe('checkout da fase A no módulo de cobrança', () => {
  it('Pix do checkout pago pela fila: confirma, avisa o fundador e não passa pelo herdado', async () => {
    const m = await montar()
    const inicio = await m.checkout.iniciar(NO_PIX)
    if (inicio.tipo !== 'pix') throw new Error('esperava o Pix')
    const idRecorrencia = (await m.registro.listar())[0]!.pix!.idNoProvedor
    const avisoId = await gravarAvisoDaWoovi(
      m.d1,
      m.woovi.parcela(idRecorrencia, { pago: true }),
      m.agora,
    )

    await m.modulo.evento!({ tipo: 'cobranca.aviso', avisoId }, contexto(m.d1, m.agora + 1_000))
    expect(await m.checkout.situacao()).toBe('paga')
    expect((await repositorioDeAvisos(m.d1).obter(avisoId))!.estado).toBe('processado')
    const avisos = await avisosPendentes(m.d1, m.agora + 1_000)
    expect(avisos.map((a) => a.chave)).toEqual([`checkout-pago:${inicio.pagamentoId}`])

    // A entrega repetida não muda nada nem avisa de novo.
    await m.modulo.evento!({ tipo: 'cobranca.aviso', avisoId }, contexto(m.d1, m.agora + 2_000))
    expect(await avisosPendentes(m.d1, m.agora + 2_000)).toHaveLength(1)
  })

  it('aviso de recorrência que não é do checkout segue para o tratamento herdado', async () => {
    const m = await montar()
    const recorrencia = await m.woovi.criarRecorrencia({
      valorCentavos: 29_700,
      identificador: 'recorrencia-de-outro-sistema',
      comentario: 'Assinatura PJ Closer',
      diaDaCobranca: 17,
      pagador: PAGADOR,
    })
    const avisoId = await gravarAvisoDaWoovi(
      m.d1,
      m.woovi.parcela(recorrencia.id, { pago: true }),
      m.agora,
    )
    await m.modulo.evento!({ tipo: 'cobranca.aviso', avisoId }, contexto(m.d1, m.agora + 1_000))
    // O herdado não acha a conta e deixa o aviso para conferir à mão.
    const aviso = (await repositorioDeAvisos(m.d1).obter(avisoId))!
    expect(aviso.estado).toBe('ignorado')
    expect(aviso.erro).toMatch(/recorrência sem conta/)
    expect(await m.checkout.situacao()).toBe('sem_pedido')
  })

  it('a rotina cancela o mandato do Pix recusado que ficou para trás', async () => {
    const m = await montar()
    await m.checkout.iniciar(NO_PIX)
    const [primeiro] = await m.registro.listar()
    // O pagamento é recusado por fora (o cancelamento depois da recusa não chegou a rodar).
    await m.registro.trocarEstado(primeiro!.id, 'aguardando', 'recusada')
    expect(m.woovi.canceladas).toEqual([])

    await m.modulo.rotina!(contexto(m.d1, m.agora + 1_000))
    expect(m.woovi.canceladas).toEqual([primeiro!.pix!.idNoProvedor])
    const relido = (await m.registro.listar()).find((p) => p.id === primeiro!.id)
    expect(relido!.pix!.mandatoCanceladoEm).not.toBeNull()
  })
})
