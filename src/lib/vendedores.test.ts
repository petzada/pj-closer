import { describe, expect, it } from 'vitest'

import {
  faixaDoVendedor,
  linhaDaCobranca,
  podeRemover,
  seloDoVendedor,
  type CobrancaDoVendedor,
  type VendedorNaTela,
} from './vendedores'

const DIA_20 = Date.UTC(2026, 11, 20, 15)

const COBRANCA: CobrancaDoVendedor = {
  adicionalId: 'ad1',
  origem: 'paga',
  estado: 'ativo',
  meio: 'cartao',
  precoCentavos: 3_700,
  periodoAte: DIA_20,
  proximaCobrancaEm: DIA_20,
  novaTentativaEm: null,
  leituraAte: null,
  reativarAte: null,
  finalDoCartao: null,
  canceladoEm: null,
}

function adicional(
  mudancas: Partial<VendedorNaTela> = {},
  cobranca: Partial<CobrancaDoVendedor> = {},
): VendedorNaTela {
  return {
    id: 'v2',
    nome: 'Tráfego pago',
    papel: 'adicional',
    criando: false,
    numero: 'conectado',
    telefone: '5511977776666',
    motivoDaPausa: null,
    cobranca: { ...COBRANCA, ...cobranca },
    ...mudancas,
  }
}

describe('faixa do vendedor com problema (prancha 07)', () => {
  it('em dia não tem faixa; cada problema diz o estado em palavra', () => {
    expect(faixaDoVendedor(adicional())).toBeNull()

    const titulos = [
      adicional({ criando: true, numero: null }),
      adicional({}, { estado: 'vencido', leituraAte: DIA_20 }),
      adicional({}, { estado: 'em_tentativa', novaTentativaEm: DIA_20 }),
      adicional({ numero: 'pausado', motivoDaPausa: 'administracao' }),
      adicional({ numero: 'bloqueado' }),
      adicional({ numero: 'desconectado' }),
      adicional({}, { canceladoEm: 1 }),
      adicional({ numero: null }),
      adicional({ numero: 'pausado', motivoDaPausa: 'usuario' }),
    ].map((vendedor) => faixaDoVendedor(vendedor)?.titulo)

    expect(titulos).toEqual([
      'Terminando o cadastro.',
      'Vencido.',
      'Cobrança recusada.',
      'Envios pausados pela equipe do PJ Closer.',
      'Bloqueado.',
      'Desconectado.',
      'Removido.',
      'Falta conectar o número.',
      'Pausado.',
    ])
  })

  it('a mais grave vence: vencido e desconectado ao mesmo tempo mostra o vencido', () => {
    const faixa = faixaDoVendedor(
      adicional({ numero: 'desconectado' }, { estado: 'vencido', leituraAte: DIA_20 }),
    )
    expect(faixa?.problema).toBe('vencido')
    expect(faixa?.texto).toContain('até 20/12')
  })

  it('cobrança recusada segue enviando até a nova tentativa', () => {
    const faixa = faixaDoVendedor(
      adicional({}, { estado: 'em_tentativa', novaTentativaEm: DIA_20 }),
    )
    expect(faixa?.texto).toBe(
      'Ele segue enviando até a nova tentativa, em 20/12, no cartão de crédito.',
    )
    expect(faixa?.saida).toEqual({
      tipo: 'link',
      rotulo: 'Pagar agora',
      href: '/vendedores/v2/pagar',
    })
  })

  it('suspenso pela equipe não oferece retomar; pausado pela pessoa oferece', () => {
    expect(
      faixaDoVendedor(adicional({ numero: 'pausado', motivoDaPausa: 'administracao' }))?.saida
        ?.tipo,
    ).toBe('suporte')
    expect(
      faixaDoVendedor(adicional({ numero: 'pausado', motivoDaPausa: 'usuario' }))?.saida?.tipo,
    ).toBe('retomar')
    // A pausa da assinatura vencida é a faixa única da casca, não a do vendedor.
    expect(
      faixaDoVendedor(adicional({ numero: 'pausado', motivoDaPausa: 'assinatura' })),
    ).toBeNull()
  })

  it('removido só desfaz no cartão (o Pix Automático cancela a autorização no banco)', () => {
    expect(faixaDoVendedor(adicional({}, { canceladoEm: 1 }))?.saida?.tipo).toBe('desfazer_remocao')
    expect(
      faixaDoVendedor(adicional({}, { canceladoEm: 1, meio: 'pix_automatico' }))?.saida,
    ).toBeNull()
  })
})

describe('selo, cobrança e remoção do vendedor', () => {
  it('a palavra do estado: cadastro, assinatura parada e vencido passam na frente do número', () => {
    expect(seloDoVendedor(adicional()).palavra).toBe('Conectado')
    expect(seloDoVendedor(adicional({ numero: null })).palavra).toBe('Sem número')
    expect(seloDoVendedor(adicional({ criando: true })).palavra).toBe('Terminando o cadastro')
    expect(seloDoVendedor(adicional(), true).palavra).toBe('Pausado · assinatura vencida')
    expect(seloDoVendedor(adicional({}, { estado: 'vencido' }))).toEqual({
      ponto: 'vermelho',
      palavra: 'Vencido',
    })
  })

  it('"Remover vendedor" só no adicional pago e ainda não removido', () => {
    expect(podeRemover(adicional())).toBe(true)
    expect(podeRemover(adicional({}, { estado: 'em_tentativa' }))).toBe(true)
    expect(podeRemover(adicional({}, { origem: 'liberada' }))).toBe(false)
    expect(podeRemover(adicional({}, { canceladoEm: 1 }))).toBe(false)
    expect(podeRemover(adicional({}, { estado: 'vencido' }))).toBe(false)
    expect(podeRemover(adicional({ papel: 'principal', cobranca: null }))).toBe(false)
  })

  it('a linha da cobrança: principal, vaga liberada e cobrança recusada', () => {
    expect(linhaDaCobranca(adicional({ papel: 'principal', cobranca: null })).texto).toBe(
      'Vem com a assinatura',
    )
    expect(linhaDaCobranca(adicional({}, { origem: 'liberada' })).texto).toBe('Sem cobrança')
    expect(
      linhaDaCobranca(adicional({}, { estado: 'em_tentativa', novaTentativaEm: DIA_20 })),
    ).toEqual({
      texto: 'Cobrança recusada · nova tentativa em 20/12',
      alerta: 'atencao',
    })
  })
})
