import { describe, expect, it } from 'vitest'
import type { MensagemDoHistorico } from '../contratos/agente'
import {
  leadNaoQuerMaisContato,
  leadRecusouExplicitamente,
  leadSeIrritou,
  pedeParaParar,
} from './recusa'

describe('recusa explícita do lead', () => {
  it.each([
    'não tenho interesse',
    'Não temos interesse, obrigado',
    'sem interesse',
    'não quero',
    'para de mandar mensagem',
    'PARE',
    'sair',
    'não me mande mais nada',
    'me tira da sua lista',
    'remove meu número',
    'isso é spam',
    'vou denunciar',
    'vou te bloquear',
    'eu falei pra parar de me encher',
    'nao me incomode',
    'não, obrigado',
    'Não obrigada',
    'não estou interessado',
    'não to interessada',
    'não estamos interessados',
    'não me interessa',
    'agora não',
    'dispenso',
    'não precisa, obrigado',
    'pare por favor',
    'para com isso',
    'não entre mais em contato',
    'me exclui',
    'vou te denunciar',
    'eu bloqueio esse número',
    'não quero receber mensagem',
    'não quero, obrigado',
  ])('recusa: %s', (texto) => {
    expect(pedeParaParar(texto)).toBe(true)
  })

  it.each([
    'oi',
    'quanto custa?',
    'pode mandar o portfólio',
    'tenho interesse sim',
    'bom dia, quem é?',
    'manda mais detalhes',
    'não liga pra isso, me manda o preço',
    'não manda áudio, manda texto',
    'não quero site caro, quanto custa?',
    'meu cartão foi bloqueado',
    'agora não posso, me chama amanhã',
    'para mim serve',
    '',
  ])('não é recusa: %s', (texto) => {
    expect(pedeParaParar(texto)).toBe(false)
  })

  it('só conta o que o lead escreveu (texto ou áudio transcrito)', () => {
    const mensagem = (autor: MensagemDoHistorico['autor'], texto: string | null) =>
      ({ id: crypto.randomUUID(), autor, tipo: 'texto', texto, criadoEm: 0 }) as MensagemDoHistorico
    expect(leadRecusouExplicitamente([mensagem('lead', 'oi'), mensagem('bot', 'não quero')])).toBe(
      false,
    )
    expect(
      leadRecusouExplicitamente([
        mensagem('usuario_plataforma', 'não tenho interesse'),
        mensagem('lead', 'oi'),
      ]),
    ).toBe(false)
    expect(leadRecusouExplicitamente([mensagem('lead', null), mensagem('lead', 'pare')])).toBe(true)
  })
})

describe('irritação do lead (conta para a pausa, não para a lista global)', () => {
  const doLead = (texto: string): MensagemDoHistorico[] => [
    { id: 'l', autor: 'lead', tipo: 'texto', texto, criadoEm: 1 },
  ]
  it.each([
    'Isso é golpe?',
    'quem te passou meu número?',
    'Onde você conseguiu meu contato?',
    'me deixa em paz',
    'que saco, para de encher o saco',
    'vou no procon',
    'porra, de novo isso',
    'vai se ferrar',
  ])('irritado: %s', (texto) => {
    expect(leadSeIrritou(doLead(texto))).toBe(true)
  })
  it.each(['quanto custa?', 'já temos site, obrigado', 'bom dia, quem fala?', 'pode mandar'])(
    'calmo: %s',
    (texto) => {
      expect(leadSeIrritou(doLead(texto))).toBe(false)
    },
  )
  it('só conta mensagem do lead', () => {
    expect(
      leadSeIrritou([{ id: 'b', autor: 'bot', tipo: 'texto', texto: 'não é golpe', criadoEm: 1 }]),
    ).toBe(false)
  })
})

describe('lead que não quer mais contato (sem despedida)', () => {
  const doLead = (texto: string): MensagemDoHistorico[] => [
    { id: '1', autor: 'lead', tipo: 'texto', texto, criadoEm: 0 },
  ]

  it.each([
    'para de mandar mensagem',
    'PARE',
    'me tira da sua lista',
    'não me mande mais nada',
    'isso é spam',
    'vou denunciar',
    'é golpe?',
    'não tenho interesse, para de me mandar mensagem',
  ])('"%s": sem despedida', (texto) => {
    expect(leadNaoQuerMaisContato(doLead(texto))).toBe(true)
  })

  it.each(['não tenho interesse', 'já temos site, obrigado', 'agora não', 'não preciso'])(
    '"%s": recusa educada, pode agradecer',
    (texto) => {
      expect(leadNaoQuerMaisContato(doLead(texto))).toBe(false)
    },
  )
})
