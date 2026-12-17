// O checkout da fase A no módulo de cobrança: o aviso de um pagamento do checkout é tratado antes
// do herdado (e o fundador é avisado no Telegram); o que não é do checkout segue para o herdado; a
// rotina repassa os mandatos pendentes. D1 descartável, Woovi e AbacatePay simuladas.
import type { ExecutionContext } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { PedidoDeCheckout } from '../../../shared/contratos/checkout'
import { idConta } from '../../../shared/contratos/conta'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { avisosPendentes } from '../../../shared/db/repos/fundador/avisos'
import { bancoDeTeste } from '../../../shared/db/testes/isolamento'
import { AbacatePaySimulada } from '../../../shared/pagamento/abacatepay/testes/simulada'
import { criarCheckout } from '../../../shared/pagamento/checkout'
import type { PortasDoCheckout } from '../../../shared/pagamento/checkout-avisos'
import { cobrancaNoPixDaWoovi } from '../../../shared/pagamento/checkout-woovi'
import { registroDoCheckoutEmMemoria } from '../../../shared/pagamento/testes/checkout-simulado'
import { lerAviso } from '../../../shared/pagamento/woovi/aviso'
import { WooviSimulada } from '../../../shared/pagamento/woovi/testes/woovi-simulada'
import type { Ambiente } from '../ambiente'
import { criarModuloDeCobranca } from './index'

const CONTA = idConta('conta-exemplo')
const NO_PIX: PedidoDeCheckout = {
  plano: 'inicial',
  meio: 'pix',
  agentesAdicionais: 0,
  pacotesDeEmpresasExtras: 0,
}
const PAGADOR = {
  nome: 'Contábil Exemplo Ltda',
  email: 'financeiro@exemplo.com.br',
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
  const registro = registroDoCheckoutEmMemoria()
  const portas: PortasDoCheckout = {
    contaDoPagamento: async (id) => (registro.pagamentos.some((p) => p.id === id) ? CONTA : null),
    registroDaConta: () => registro,
    mandatosPendentes: { contasComMandatoVivo: async () => [CONTA] },
  }
  const checkout = criarCheckout({
    contaId: CONTA,
    registro,
    pix: cobrancaNoPixDaWoovi({ woovi, agora: () => agora, pagadorDaConta: async () => PAGADOR }),
    agora: () => agora,
    novoId: () => 'pagamento-1',
  })
  const modulo = criarModuloDeCobranca({
    abacatepay: () => new AbacatePaySimulada(),
    woovi: () => woovi,
    whatsapp: () => ({}) as ProvedorWhatsApp,
    checkout: () => portas,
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
    await m.checkout.iniciar(NO_PIX)
    const idRecorrencia = m.registro.pagamentos[0]!.pix!.idNoProvedor
    const avisoId = await gravarAvisoDaWoovi(
      m.d1,
      m.woovi.parcela(idRecorrencia, { pago: true }),
      m.agora,
    )

    await m.modulo.evento!({ tipo: 'cobranca.aviso', avisoId }, contexto(m.d1, m.agora + 1_000))
    expect(await m.checkout.situacao()).toBe('paga')
    expect((await repositorioDeAvisos(m.d1).obter(avisoId))!.estado).toBe('processado')
    const avisos = await avisosPendentes(m.d1, m.agora + 1_000)
    expect(avisos.map((a) => a.chave)).toEqual(['checkout-pago:pagamento-1'])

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
})
