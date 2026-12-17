// O que a tela diz em cada situação da assinatura, a partir do resumo da T15.
import { describe, expect, it } from 'vitest'
import {
  PRECO_CENTAVOS,
  avancarNoTempo,
  garantia,
  permissoesDaAssinatura,
  removerConexaoEm,
  situacaoDaAssinatura,
  type DadosDaAssinatura,
} from '@shared/assinatura'
import { DIA_MS, HORA_MS } from '@shared/contratos/tempo'
import type { Pagamento, ResumoDaAssinatura } from '@shared/db/repos/assinaturas/assinaturas'
import {
  assinaturaNaTela,
  faixaDaAssinatura,
  formatarDia,
  pagamentoNaTela,
  ultimoPagamentoPago,
} from './visao'

// 11 de novembro de 2026, 12h em Brasília.
const AGORA = Date.UTC(2026, 10, 11, 15, 0, 0)

const PAGA: DadosDaAssinatura = {
  estado: 'ativa',
  meio: 'cartao',
  precoCentavos: PRECO_CENTAVOS,
  fundador: false,
  iniciadaEm: AGORA - 2 * DIA_MS,
  periodoAte: AGORA + 28 * DIA_MS,
  proximaCobrancaEm: AGORA + 28 * DIA_MS,
  novaTentativaEm: null,
  vencidaEm: null,
  canceladaEm: null,
  encerradaEm: null,
}

/** O mesmo cálculo de `repositorioDeAssinaturas(...).resumo`, sem banco. */
function resumo(dados: DadosDaAssinatura, agora = AGORA): ResumoDaAssinatura {
  const atual = avancarNoTempo(dados, agora).assinatura
  return {
    situacao: situacaoDaAssinatura(atual),
    permissoes: permissoesDaAssinatura(atual, agora),
    assinatura: { id: 'a1', ...atual },
    garantia: garantia(atual, agora),
    removerConexaoEm: removerConexaoEm(atual, agora),
  }
}

const tela = (dados: DadosDaAssinatura, agora = AGORA) =>
  assinaturaNaTela(resumo(dados, agora), agora)

describe('situação da assinatura na tela', () => {
  it('ativa: mostra vencimento, preço único, garantia e deixa cancelar', () => {
    const t = tela(PAGA)
    expect(t).toMatchObject({
      situacao: 'ativa',
      rotulo: 'Ativa',
      tom: 'sucesso',
      precoCentavos: PRECO_CENTAVOS,
      meio: 'cartao',
      proximoVencimentoEm: PAGA.periodoAte,
      garantiaAte: PAGA.iniciadaEm! + 7 * DIA_MS,
      podeCancelar: true,
      podeAssinar: false,
    })
    expect(faixaDaAssinatura(t)).toBeNull()
  })

  it('a garantia some depois de 7 dias', () => {
    expect(tela({ ...PAGA, iniciadaEm: AGORA - 8 * DIA_MS }).garantiaAte).toBeNull()
  })

  it('cancelada com período pago: diz até quando funciona e não oferece cancelar de novo', () => {
    const t = tela({
      ...PAGA,
      canceladaEm: AGORA - HORA_MS,
      proximaCobrancaEm: null,
      precoCentavos: PRECO_CENTAVOS,
    })
    expect(t).toMatchObject({
      situacao: 'ativa',
      rotulo: 'Cancelada',
      cancelada: true,
      acessoAte: PAGA.periodoAte,
      proximoVencimentoEm: null,
      podeCancelar: false,
    })
    expect(t.explicacao).toContain(formatarDia(PAGA.periodoAte!))
  })

  it('em nova tentativa: explica, dá a data e mostra a faixa de atenção', () => {
    const novaTentativaEm = AGORA + 20 * HORA_MS
    const t = tela({
      ...PAGA,
      estado: 'em_tentativa',
      periodoAte: AGORA - 4 * HORA_MS,
      novaTentativaEm,
    })
    expect(t).toMatchObject({
      situacao: 'em_tentativa',
      rotulo: 'Pagamento em nova tentativa',
      tom: 'atencao',
      novaTentativaEm,
      podeCancelar: true,
    })
    expect(t.explicacao).toContain('cartão')
    expect(faixaDaAssinatura(t)).toMatchObject({
      tom: 'atencao',
      acao: { href: '/conta#assinatura' },
    })
  })

  it('no Pix, a dica da nova tentativa fala do banco, não do cartão', () => {
    const t = tela({
      ...PAGA,
      meio: 'pix_automatico',
      estado: 'em_tentativa',
      periodoAte: AGORA - HORA_MS,
      novaTentativaEm: AGORA + 23 * HORA_MS,
    })
    expect(t.explicacao).toContain('Pix Automático')
    expect(t.explicacao).not.toContain('cartão')
  })

  it('vencida: conta os dias para ler e responder e a data da desconexão', () => {
    const vencidaEm = AGORA - DIA_MS - HORA_MS
    const t = tela({
      ...PAGA,
      estado: 'vencida_leitura',
      periodoAte: vencidaEm,
      vencidaEm,
      proximaCobrancaEm: null,
    })
    expect(t).toMatchObject({
      situacao: 'vencida_leitura',
      rotulo: 'Vencida',
      tom: 'perigo',
      diasDeLeitura: 2,
      leituraAte: vencidaEm + 3 * DIA_MS,
      desconexaoEm: vencidaEm + 7 * DIA_MS,
      podeAssinar: true,
      podeCancelar: false,
    })
    expect(t.explicacao).toContain('mais 2 dias')
    expect(t.explicacao).toContain(formatarDia(vencidaEm + 7 * DIA_MS))
    expect(faixaDaAssinatura(t)).toMatchObject({ tom: 'perigo', acao: { href: '/assinar' } })
  })

  it('vencida no último dia: "1 dia", no singular', () => {
    const vencidaEm = AGORA - 3 * DIA_MS + HORA_MS
    const t = tela({ ...PAGA, estado: 'vencida_leitura', periodoAte: vencidaEm, vencidaEm })
    expect(t.diasDeLeitura).toBe(1)
    expect(t.explicacao).toContain('mais 1 dia,')
  })

  it('encerrada com o número ainda conectado: diz quando desconecta e volta ao preço cheio', () => {
    const vencidaEm = AGORA - 4 * DIA_MS
    const t = tela({ ...PAGA, estado: 'vencida_leitura', periodoAte: vencidaEm, vencidaEm })
    expect(t).toMatchObject({
      situacao: 'encerrada',
      rotulo: 'Encerrada',
      precoCentavos: PRECO_CENTAVOS,
      desconexaoEm: vencidaEm + 7 * DIA_MS,
      podeAssinar: true,
      garantiaAte: null,
    })
    expect(faixaDaAssinatura(t)).toBeNull()
  })

  it('encerrada há mais de 7 dias: o número já foi desconectado', () => {
    const vencidaEm = AGORA - 10 * DIA_MS
    const t = tela({ ...PAGA, estado: 'vencida_leitura', periodoAte: vencidaEm, vencidaEm })
    expect(t.desconexaoEm).toBeNull()
    expect(t.explicacao).toContain('foi desconectado')
  })

  it('aguardando pagamento: a vaga está guardada até o fim da reserva', () => {
    const t = tela({
      ...PAGA,
      estado: 'em_tentativa',
      iniciadaEm: null,
      periodoAte: null,
      proximaCobrancaEm: null,
      novaTentativaEm: AGORA + 10 * HORA_MS,
    })
    expect(t).toMatchObject({
      situacao: 'aguardando_pagamento',
      reservaAte: AGORA + 10 * HORA_MS,
      podeAssinar: true,
      podeCancelar: false,
      garantiaAte: null,
    })
  })

  it('trial em curso sem assinatura paga mostra a faixa chamando para assinar', () => {
    const fim = AGORA + 3 * 24 * 60 * 60 * 1000
    const tela = assinaturaNaTela(
      {
        assinatura: null,
        garantia: null,
        removerConexaoEm: null,
        situacao: 'sem_assinatura',
        permissoes: permissoesDaAssinatura(null, AGORA, 'cliente', fim),
        trial: { ate: fim, vigente: true },
      },
      AGORA,
    )
    expect(tela.trialAte).toBe(fim)
    expect(faixaDaAssinatura(tela)).toMatchObject({
      tom: 'info',
      titulo: expect.stringMatching(/período de teste até/),
      acao: { href: '/assinar' },
    })
  })

  it('conta isenta e conta sem assinatura não mostram nada de cobrança', () => {
    const vazio = {
      assinatura: null,
      garantia: null,
      removerConexaoEm: null,
    }
    const isenta = assinaturaNaTela(
      { ...vazio, situacao: 'isenta', permissoes: permissoesDaAssinatura(null, AGORA, 'fundador') },
      AGORA,
    )
    expect(isenta).toMatchObject({
      situacao: 'isenta',
      rotulo: 'Conta isenta',
      precoCentavos: null,
      podeCancelar: false,
      podeAssinar: false,
    })
    const sem = assinaturaNaTela(
      { ...vazio, situacao: 'sem_assinatura', permissoes: permissoesDaAssinatura(null, AGORA) },
      AGORA,
    )
    expect(sem).toMatchObject({
      situacao: 'sem_assinatura',
      podeAssinar: true,
      precoCentavos: null,
    })
  })
})

describe('histórico de pagamentos na tela', () => {
  const base = {
    id: 'p1',
    contaId: 'c1',
    assinaturaId: 'a1',
    provedor: 'abacatepay',
    meio: 'cartao',
    idNoProvedor: 'cobranca-secreta',
    valorCentavos: 9_700,
    tentativa: 1,
    periodoDe: null,
    periodoAte: null,
    pagoEm: null,
    falhouEm: null,
    reembolsadoEm: null,
    erro: null,
    criadoEm: AGORA,
    atualizadoEm: AGORA,
  } as unknown as Pagamento

  it('traduz o estado e não leva identificador do provedor nem erro técnico', () => {
    const pago = pagamentoNaTela({ ...base, estado: 'pago', pagoEm: AGORA + 1 })
    expect(pago).toEqual({
      id: 'p1',
      em: AGORA + 1,
      valorCentavos: 9_700,
      estado: 'pago',
      rotulo: 'Pago',
      tom: 'sucesso',
      meio: 'cartao',
    })
    expect(
      pagamentoNaTela({ ...base, estado: 'falhou', falhouEm: AGORA + 2, erro: 'card_declined' }),
    ).toMatchObject({ rotulo: 'Não aprovado', em: AGORA + 2 })
    expect(
      pagamentoNaTela({ ...base, estado: 'reembolsado', pagoEm: AGORA, reembolsadoEm: AGORA + 3 }),
    ).toMatchObject({ rotulo: 'Devolvido', em: AGORA + 3 })
  })

  it('as parcelas do último pago vêm da mensalidade, não da diferença da subida', () => {
    const anual = pagamentoNaTela({
      ...base,
      id: 'anual',
      estado: 'pago',
      pagoEm: AGORA,
      ciclo: 'anual',
      parcelas: 3,
      tipo: 'mensalidade',
    })
    const subida = pagamentoNaTela({
      ...base,
      id: 'subida',
      estado: 'pago',
      pagoEm: AGORA + DIA_MS,
      ciclo: 'anual',
      parcelas: 1,
      tipo: 'subida_de_plano',
    })
    // O histórico vem do mais recente ao mais antigo.
    expect(ultimoPagamentoPago([subida, anual])?.id).toBe('anual')
  })
})
