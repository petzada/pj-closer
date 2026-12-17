import { describe, expect, it } from 'vitest'
import {
  chaveDaAprovacao,
  codigoDaAprovacao,
  lerComandoDoGestor,
  origemDaAprovacao,
  textoDaConfirmacaoAoGestor,
  textoDoAvisoDeAprovacao,
} from './aprovacao'

describe('lerComandoDoGestor', () => {
  it('aprova, descarta, edita e libera, com ou sem código', () => {
    expect(lerComandoDoGestor('ok')).toEqual({ tipo: 'aprovar', codigo: null })
    expect(lerComandoDoGestor(' Ok k7q2! ')).toEqual({ tipo: 'aprovar', codigo: 'K7Q2' })
    expect(lerComandoDoGestor('Pode enviar')).toEqual({ tipo: 'aprovar', codigo: null })
    expect(lerComandoDoGestor('Não K7Q2')).toEqual({ tipo: 'descartar', codigo: 'K7Q2' })
    expect(lerComandoDoGestor('descartar')).toEqual({ tipo: 'descartar', codigo: null })
    expect(lerComandoDoGestor('editar K7Q2: Olá, João! Quinta às 10h?')).toEqual({
      tipo: 'editar',
      codigo: 'K7Q2',
      texto: 'Olá, João! Quinta às 10h?',
    })
    expect(lerComandoDoGestor('Editar: outro texto')).toMatchObject({ codigo: null })
    expect(lerComandoDoGestor('liberar o agente')).toEqual({ tipo: 'liberar' })
  })

  it('o que não é a mensagem inteira de um comando fica de fora', () => {
    for (const texto of ['ok, te ligo depois', 'sim, mas quanto custa?', 'não sei', 'editar', ''])
      expect(lerComandoDoGestor(texto)).toBeNull()
  })

  it('os textos que o próprio sistema manda (ecoados na conversa "Você") não viram comando', () => {
    const aviso = textoDoAvisoDeAprovacao({
      empresa: 'Padaria Exemplo',
      mensagemDoLead: 'oi',
      proposta: 'Oi!',
      codigo: 'K7Q2',
      numero: 2,
      aprovadas: 3,
      link: 'https://app.exemplo.test/agente/aprovacao',
      despedida: false,
    })
    const confirmacoes = [
      textoDaConfirmacaoAoGestor({ tipo: 'aprovada', empresa: 'Padaria' }),
      textoDaConfirmacaoAoGestor({ tipo: 'editada', empresa: 'Padaria' }),
      textoDaConfirmacaoAoGestor({ tipo: 'descartada', empresa: 'Padaria' }),
      textoDaConfirmacaoAoGestor({ tipo: 'liberado' }),
      textoDaConfirmacaoAoGestor({ tipo: 'sem_pendente' }),
      textoDaConfirmacaoAoGestor({ tipo: 'codigo_desconhecido', codigo: 'AAAA' }),
      textoDaConfirmacaoAoGestor({ tipo: 'varias', codigos: ['AAAA', 'BBBB'] }),
    ]
    for (const texto of [aviso, ...confirmacoes]) expect(lerComandoDoGestor(texto)).toBeNull()
  })
})

describe('chave e código', () => {
  it('a chave diz a mensagem do lead e o tipo; o código é estável e curto', () => {
    expect(origemDaAprovacao(chaveDaAprovacao('resposta', 'MSG:1'))).toEqual({
      tipo: 'resposta',
      mensagemDoLead: 'MSG:1',
    })
    expect(origemDaAprovacao(chaveDaAprovacao('despedida', 'm2'))).toMatchObject({
      tipo: 'despedida',
    })
    expect(origemDaAprovacao('uuid-qualquer')).toBeNull()
    const codigo = codigoDaAprovacao('aprovar:m1')
    expect(codigo).toMatch(/^[A-HJ-NP-Z2-9]{4}$/)
    expect(codigoDaAprovacao('aprovar:m1')).toBe(codigo)
    expect(codigoDaAprovacao('aprovar:m2')).not.toBe(codigo)
  })
})
