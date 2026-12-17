// Regras puras do vendedor adicional: cada transição, o dinheiro e quem pode comprar.
import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../contratos/tempo'
import {
  PRECO_DO_ADICIONAL_CENTAVOS,
  acessoDoAdicionalAte,
  avancarAdicional,
  cancelarAdicional,
  confirmarPagamentoDoAdicional,
  desfazerCancelamentoDoAdicional,
  encerrarAdicional,
  falharCobrancaDoAdicional,
  lerModoDosVendedoresAdicionais,
  meioLiberadoParaAdicional,
  motivoParaNaoComprar,
  type ContaParaAdicional,
  type DadosDoAdicional,
} from './adicional'
import { somarUmMes } from './plano'

const T0 = Date.UTC(2027, 0, 10, 12)

const PENDENTE: DadosDoAdicional = {
  origem: 'paga',
  estado: 'pendente',
  canceladoEm: null,
  meio: 'cartao',
  periodoAte: null,
  proximaCobrancaEm: null,
  novaTentativaEm: T0 + DIA_MS,
  vencidoEm: null,
  encerradoEm: null,
  idNoProvedor: null,
}

function ativo(meio: 'cartao' | 'pix_automatico' = 'cartao'): DadosDoAdicional {
  const periodoAte = somarUmMes(T0)
  return {
    ...PENDENTE,
    meio,
    estado: 'ativo',
    periodoAte,
    proximaCobrancaEm: periodoAte,
    novaTentativaEm: null,
    idNoProvedor: meio === 'pix_automatico' ? 'rec-1' : 'card-copia',
  }
}

describe('chave de lançamento', () => {
  it('lê o modo com falha fechada e libera o Pix só em cartao_e_pix', () => {
    expect(lerModoDosVendedoresAdicionais(null)).toBe('desligado')
    expect(lerModoDosVendedoresAdicionais('ligado')).toBe('desligado')
    expect(meioLiberadoParaAdicional('desligado', 'cartao')).toBe(false)
    expect(meioLiberadoParaAdicional('cartao', 'cartao')).toBe(true)
    expect(meioLiberadoParaAdicional('cartao', 'pix_automatico')).toBe(false)
    expect(meioLiberadoParaAdicional('cartao_e_pix', 'pix_automatico')).toBe(true)
  })
})

describe('quem pode comprar', () => {
  const pagante: ContaParaAdicional = {
    papel: 'cliente',
    situacao: 'ativa',
    iniciada: true,
    canceladaEm: null,
    trialVigente: false,
    ocupandoVaga: 0,
  }

  it('assinatura paga e ativa compra; isenta também; trial e cancelamento pedido não', () => {
    expect(motivoParaNaoComprar(pagante)).toBeNull()
    expect(motivoParaNaoComprar({ ...pagante, situacao: 'isenta', iniciada: false })).toBeNull()
    expect(
      motivoParaNaoComprar({ ...pagante, situacao: 'sem_assinatura', trialVigente: true }),
    ).toBe('trial')
    expect(motivoParaNaoComprar({ ...pagante, situacao: 'sem_assinatura' })).toBe('sem_assinatura')
    expect(motivoParaNaoComprar({ ...pagante, canceladaEm: T0 })).toBe('cancelamento_pedido')
    expect(motivoParaNaoComprar({ ...pagante, situacao: 'em_tentativa' })).toBe(
      'assinatura_fora_do_dia',
    )
    // A renovação sairia `sem_assinatura`: a vaga do fundador é só pelo painel.
    expect(motivoParaNaoComprar({ ...pagante, papel: 'fundador', situacao: 'isenta' })).toBe(
      'fundador',
    )
  })

  it('o teto é 4, para chegar aos 5 agentes do Escala (a compra aberta conta)', () => {
    expect(motivoParaNaoComprar({ ...pagante, ocupandoVaga: 3 })).toBeNull()
    expect(motivoParaNaoComprar({ ...pagante, ocupandoVaga: 4 })).toBe('teto')
  })
})

describe('transições', () => {
  it('compra não paga em 24 h encerra; o pagamento abre o período de um mês no dia da compra', () => {
    expect(avancarAdicional(PENDENTE, T0 + DIA_MS - 1).mudou).toBe(false)
    const expirada = avancarAdicional(PENDENTE, T0 + DIA_MS)
    expect(expirada.adicional).toMatchObject({ estado: 'encerrado', encerradoEm: T0 + DIA_MS })
    expect(expirada.avisos).toEqual(['compra_expirada'])

    const pago = confirmarPagamentoDoAdicional(PENDENTE, { periodoAte: somarUmMes(T0), agora: T0 })
    expect(pago.resultado).toBe('aplicado')
    expect(pago.adicional).toMatchObject({
      estado: 'ativo',
      periodoAte: somarUmMes(T0),
      proximaCobrancaEm: somarUmMes(T0),
      novaTentativaEm: null,
    })
    // Repetir o mesmo período não muda nada.
    expect(
      confirmarPagamentoDoAdicional(pago.adicional, { periodoAte: somarUmMes(T0), agora: T0 })
        .resultado,
    ).toBe('repetido')
  })

  it('cartão: fim do período sem pagamento abre a nova tentativa em 1 dia; falhou de novo, vence; lê por 3 dias e encerra no dia 7', () => {
    const a = ativo()
    const fim = a.periodoAte!
    const tentativa = avancarAdicional(a, fim)
    expect(tentativa.adicional).toMatchObject({
      estado: 'em_tentativa',
      novaTentativaEm: fim + DIA_MS,
    })

    const primeira = falharCobrancaDoAdicional(tentativa.adicional, {
      agora: fim + HORA_MS,
      falhasNoPeriodo: 1,
    })
    expect(primeira.adicional.estado).toBe('em_tentativa')
    expect(primeira.adicional.proximaCobrancaEm).toBe(fim + HORA_MS + DIA_MS)
    expect(primeira.avisos).toContain('cobranca_falhou')

    const naNovaTentativa = fim + HORA_MS + DIA_MS
    const segunda = falharCobrancaDoAdicional(primeira.adicional, {
      agora: naNovaTentativa,
      falhasNoPeriodo: 2,
    })
    expect(segunda.adicional).toMatchObject({ estado: 'vencido', vencidoEm: naNovaTentativa })
    expect(segunda.avisos).toContain('vencido')

    expect(avancarAdicional(segunda.adicional, naNovaTentativa + 6 * DIA_MS).adicional.estado).toBe(
      'vencido',
    )
    const fim7 = avancarAdicional(segunda.adicional, naNovaTentativa + 7 * DIA_MS)
    expect(fim7.adicional).toMatchObject({
      estado: 'encerrado',
      encerradoEm: naNovaTentativa + 7 * DIA_MS,
    })
  })

  it('Pix: tolera 8 dias depois do fim do período (a Woovi tenta sozinha) e a recusa vence na hora', () => {
    const a = ativo('pix_automatico')
    const fim = a.periodoAte!
    expect(avancarAdicional(a, fim + 8 * DIA_MS - 1).adicional.estado).toBe('em_tentativa')
    expect(avancarAdicional(a, fim + 8 * DIA_MS).adicional.estado).toBe('vencido')
    const recusa = falharCobrancaDoAdicional(a, { agora: fim + DIA_MS, definitiva: true })
    expect(recusa.adicional.estado).toBe('vencido')
  })

  it('pagamento com o adicional vencido ou encerrado é sem vaga (compra nova)', () => {
    const vencido: DadosDoAdicional = { ...ativo(), estado: 'vencido', vencidoEm: T0 }
    expect(
      confirmarPagamentoDoAdicional(vencido, { periodoAte: somarUmMes(somarUmMes(T0)), agora: T0 })
        .resultado,
    ).toBe('sem_vaga')
  })

  it('cancelar segue até o fim do período e encerra sem os 3 dias de leitura; desfazer volta a cobrança', () => {
    const a = ativo()
    const cancelado = cancelarAdicional(a, T0 + DIA_MS)
    expect(cancelado.adicional).toMatchObject({
      estado: 'ativo',
      canceladoEm: T0 + DIA_MS,
      proximaCobrancaEm: null,
    })
    const desfeito = desfazerCancelamentoDoAdicional(cancelado.adicional, T0 + 2 * DIA_MS)
    expect(desfeito.adicional).toMatchObject({ canceladoEm: null, proximaCobrancaEm: a.periodoAte })

    const noFim = avancarAdicional(cancelado.adicional, a.periodoAte!)
    expect(noFim.adicional).toMatchObject({ estado: 'encerrado', encerradoEm: a.periodoAte })
    // Fora do período, desfazer não muda nada.
    expect(desfazerCancelamentoDoAdicional(noFim.adicional, a.periodoAte! + 1).mudou).toBe(false)
  })

  it('cancelar a compra aberta encerra na hora; cancelar em nova tentativa vence na hora', () => {
    expect(cancelarAdicional(PENDENTE, T0).adicional.estado).toBe('encerrado')
    const tentativa = avancarAdicional(ativo(), ativo().periodoAte!).adicional
    expect(cancelarAdicional(tentativa, ativo().periodoAte! + 1).adicional.estado).toBe('vencido')
  })

  it('encerrar (estorno, reembolso, isenção removida) é na hora e idempotente', () => {
    const encerrado = encerrarAdicional(ativo(), T0 + DIA_MS)
    expect(encerrado.adicional).toMatchObject({ estado: 'encerrado', encerradoEm: T0 + DIA_MS })
    expect(encerrarAdicional(encerrado.adicional, T0 + 2 * DIA_MS).mudou).toBe(false)
  })
})

describe('acesso do vendedor adicional', () => {
  it('vale até o menor entre o fim do adicional e o da assinatura', () => {
    expect(acessoDoAdicionalAte({ periodoAte: T0 + 10 }, T0 + 5)).toBe(T0 + 5)
  })

  it('o preço da contratação nova é R$ 29,90 (seção 21)', () => {
    expect(PRECO_DO_ADICIONAL_CENTAVOS).toBe(2_990)
  })
})
