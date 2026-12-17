import { describe, expect, it } from 'vitest'
import { avisoDasPrevias, desfechoDaResposta, problemaDoTexto } from './mensagem-na-fila'

const PERFIL = 'Termine e revise o perfil do vendedor antes: é dele que sai a mensagem.'
const previa = {
  itemId: 'item-1',
  texto: 'Boa tarde! Falo com o responsável?',
  editado: false,
  salvoEm: null,
  previasRestantesHoje: 12,
}

describe('o que a resposta da mensagem na fila vira na tela', () => {
  it('200 devolve a prévia; no apagar, volta ao automático', () => {
    expect(desfechoDaResposta('POST', 200, previa)).toEqual({ tipo: 'previa', previa })
    expect(
      desfechoDaResposta('DELETE', 200, { itemId: 'item-1', editado: false, salvoEm: null }),
    ).toEqual({ tipo: 'automatica' })
  })

  it('422 leva a mensagem do campo', () => {
    expect(
      desfechoDaResposta('PUT', 422, {
        erro: 'Confira os dados.',
        campos: { texto: 'A mensagem não pode ter link.' },
      }),
    ).toEqual({ tipo: 'campo', erro: 'A mensagem não pode ter link.' })
  })

  it('409 separa o perfil por revisar da empresa que já saiu pelo código, não pela frase', () => {
    expect(
      desfechoDaResposta('POST', 409, { erro: PERFIL, codigo: 'perfil_por_revisar' }).tipo,
    ).toBe('perfil')
    expect(desfechoDaResposta('POST', 409, { erro: PERFIL, codigo: 'item_indisponivel' })).toEqual({
      tipo: 'saiu',
      erro: PERFIL,
    })
    expect(desfechoDaResposta('PUT', 409, { erro: 'Já saiu.' }).tipo).toBe('saiu')
    expect(desfechoDaResposta('DELETE', 404, { erro: 'Não encontramos.' }).tipo).toBe('saiu')
  })

  it('429 é o teto do dia; o resto é falha que dá para tentar de novo', () => {
    expect(desfechoDaResposta('POST', 429, { erro: 'Acabaram.', restantesHoje: 0 }).tipo).toBe(
      'teto',
    )
    expect(desfechoDaResposta('POST', 503, { erro: 'A IA falhou.' })).toEqual({
      tipo: 'falha',
      erro: 'A IA falhou.',
    })
    expect(desfechoDaResposta('POST', 500, null).tipo).toBe('falha')
    // 200 sem o texto (resposta quebrada) não vira prévia vazia.
    expect(desfechoDaResposta('POST', 200, null).tipo).toBe('falha')
  })
})

describe('texto que o usuário quer salvar', () => {
  it('aceita texto com as variáveis conhecidas e recusa vazio, longo, link e variável estranha', () => {
    expect(problemaDoTexto('{saudacao}! Posso mostrar um site para a {empresa}?')).toBeNull()
    expect(problemaDoTexto('   ')).toBe('Escreva a mensagem.')
    expect(problemaDoTexto('a'.repeat(600))).toBeNull()
    expect(problemaDoTexto('a'.repeat(601))).toMatch(/600/)
    expect(problemaDoTexto('Veja em anasites.exemplo.com.br')).not.toBeNull()
    expect(problemaDoTexto('Oi, {dono}!')).toMatch(/\{dono\}/)
  })
})

describe('aviso de prévias acabando', () => {
  it('só fala quando restam poucas, e nunca no texto salvo', () => {
    expect(avisoDasPrevias(previa)).toBeNull()
    expect(avisoDasPrevias({ ...previa, previasRestantesHoje: 5 })).toMatch(/5 prévias/)
    expect(avisoDasPrevias({ ...previa, previasRestantesHoje: 1 })).toMatch(/1 prévia hoje/)
    expect(avisoDasPrevias({ ...previa, previasRestantesHoje: 0 })).toMatch(/última/)
    expect(avisoDasPrevias({ ...previa, editado: true, previasRestantesHoje: 0 })).toBeNull()
  })
})
