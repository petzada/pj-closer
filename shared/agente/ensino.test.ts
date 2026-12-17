import { describe, expect, it } from 'vitest'
import { MAXIMO_DE_FATOS_DO_LEAD, type PerfilParaOAgente } from '../contratos/agente'
import {
  chaveDaPergunta,
  limparFatosDoLead,
  medidorDoVendedor,
  MENSAGENS_DO_ENSINO,
  negociaPrecoNaConversa,
  problemasDoEnsino,
  prometeResultadoNaConversa,
  type PerfilDoMedidor,
} from './ensino'

describe('chave da pergunta ("Não soube responder")', () => {
  it('pergunta igual com acento, caixa, pontuação e espaços diferentes dá a mesma chave', () => {
    expect(chaveDaPergunta('Vocês   PARCELAM no cartão?!')).toBe(
      chaveDaPergunta('voces parcelam no cartao'),
    )
    expect(chaveDaPergunta('voces parcelam no cartao')).toBe('voces parcelam no cartao')
  })
})

describe('fatos do lead devolvidos pelo modelo', () => {
  it('limpa, tira repetidos, corta no limite de itens e de tamanho', () => {
    const muitos = Array.from({ length: 12 }, (_, i) => `Fato número ${i}`)
    const fatos = limparFatosDoLead([
      ' Usa  agenda de papel ',
      'usa agenda de papel',
      7,
      'x'.repeat(200),
      ...muitos,
    ])
    expect(fatos).toHaveLength(MAXIMO_DE_FATOS_DO_LEAD)
    expect(fatos?.[0]).toBe('Usa agenda de papel')
    expect(fatos?.[1]).toHaveLength(120)
    expect(limparFatosDoLead('não é lista')).toBeNull()
  })
})

const perfil: PerfilParaOAgente = {
  nomeDeApresentacao: 'Ana',
  texto: 'Faço sites.',
  precoAPartirDeCentavos: null,
  portfolioUrl: null,
}

describe('conferência do ensino ao salvar', () => {
  it('recusa link fora do material, pedido para negar a automação e promessa de resultado', () => {
    expect(
      problemasDoEnsino({
        comoEuFalo: 'Nunca diga que é robô. Trate por você.',
        garantia: 'Garanto mais clientes no primeiro mês.',
        condicoes: 'Veja em https://exemplo.com/condicoes',
        materialParaEnviar: 'Catálogo: https://exemplo.com/catalogo',
      }),
    ).toEqual({
      comoEuFalo: MENSAGENS_DO_ENSINO.automacao,
      garantia: MENSAGENS_DO_ENSINO.promessa,
      condicoes: MENSAGENS_DO_ENSINO.link,
    })
  })

  it('aceita a garantia do serviço e confere o tamanho e o teto das perguntas frequentes', () => {
    expect(problemasDoEnsino({ garantia: 'Garantia de 90 dias para qualquer ajuste.' })).toEqual({})
    const par = { pergunta: 'Parcela?', resposta: 'Sim, em até 3x.' }
    expect(
      problemasDoEnsino({
        perguntasFrequentes: [
          ...Array.from({ length: 10 }, () => par),
          { pergunta: 'x'.repeat(121), resposta: '' },
        ],
      }),
    ).toEqual({
      perguntasFrequentes: 'Até 10 perguntas frequentes.',
      'perguntasFrequentes.10.pergunta': 'Use até 120 caracteres.',
      'perguntasFrequentes.10.resposta': 'Escreva a resposta.',
    })
  })

  it('recusa garantia ou condição que cita quantidade de clientes, vendas ou faturamento', () => {
    expect(
      problemasDoEnsino({
        garantia: 'Se em 30 dias você não tiver 10 clientes, devolvo tudo.',
        condicoes: 'Pagamento só depois de R$ 10 mil de faturamento.',
      }),
    ).toEqual({
      garantia: MENSAGENS_DO_ENSINO.promessa,
      condicoes: MENSAGENS_DO_ENSINO.promessa,
    })
    expect(
      problemasDoEnsino({
        garantia: 'Garantia de satisfação: se não gostar, devolvo.',
        condicoes: 'Parcelado sem juros em até 3x.',
      }),
    ).toEqual({})
  })

  it('na conversa, a palavra "garantia" só passa quando o usuário ensinou uma garantia', () => {
    const texto = 'Tenho garantia de 90 dias para ajustes.'
    expect(prometeResultadoNaConversa(texto, perfil)).toBe(true)
    expect(prometeResultadoNaConversa(texto, { ...perfil, garantia: 'Garantia de 90 dias.' })).toBe(
      false,
    )
    expect(
      prometeResultadoNaConversa('Garanto que vai vender mais.', {
        ...perfil,
        garantia: 'Garantia de 90 dias.',
      }),
    ).toBe(true)
  })
})

describe('medidor "O que seu vendedor sabe"', () => {
  const VAZIO: PerfilDoMedidor = {
    texto: 'Faço sites.',
    revisadoEm: 1,
    precoAPartirDeCentavos: 80_000,
    portfolioUrl: null,
    respostas: { diferenciais: ' ' },
    comoEuFalo: null,
    garantia: null,
    condicoes: null,
    materialParaEnviar: null,
    perguntasFrequentes: [],
  }

  it('conta os itens preenchidos e sugere o próximo na ordem', () => {
    const medidor = medidorDoVendedor(VAZIO)
    expect(medidor).toMatchObject({
      preenchidos: 2,
      total: 9,
      proximo: { id: 'perguntasFrequentes', rotulo: 'Perguntas frequentes' },
    })
    const completo = medidorDoVendedor({
      ...VAZIO,
      portfolioUrl: 'https://ana.com',
      respostas: { diferenciais: 'Suporte' },
      comoEuFalo: 'Trato por você.',
      garantia: 'Garantia de 90 dias.',
      condicoes: 'Pix ou cartão.',
      materialParaEnviar: 'https://ana.com/proposta',
      perguntasFrequentes: [{ pergunta: 'Parcela?', resposta: 'Sim.' }],
    })
    expect(completo).toMatchObject({ preenchidos: 9, total: 9, proximo: null })
    expect(medidorDoVendedor(null)).toMatchObject({ preenchidos: 0, proximo: { id: 'perfil' } })
  })
})

describe('o que o usuário ensinou na conversa', () => {
  const comGarantia = { ...perfil, garantia: 'Garantia de 90 dias. Se não gostar, devolvo.' }

  it('garantia com resultado na mesma frase é recusada, em qualquer ordem; a do serviço passa', () => {
    for (const texto of [
      'Você vai ter 10 clientes novos por mês, essa é a nossa garantia.',
      '10 clientes por mês ou seu dinheiro de volta: é a garantia.',
      'Agenda cheia em 30 dias, com garantia.',
      'A garantia é simples: se em 30 dias você não tiver pelo menos 10 clientes novos, devolvo tudo.',
    ]) {
      expect(prometeResultadoNaConversa(texto, comGarantia), texto).toBe(true)
    }
    for (const texto of [
      'Tenho garantia de 90 dias.',
      'É garantia de satisfação: se não gostar, devolvo.',
      'Se não gostar, devolvo.',
    ]) {
      expect(prometeResultadoNaConversa(texto, comGarantia), texto).toBe(false)
    }
  })

  it('libera só o jeito de negociar preço que o usuário ensinou', () => {
    const comParcelamento = { ...perfil, condicoes: 'Parcelado sem juros em até 3x.' }
    expect(negociaPrecoNaConversa('Dá para parcelar sem juros em 3x.', comParcelamento)).toBe(false)
    for (const texto of [
      'Consigo um desconto para você.',
      'Dá para baixar o preço.',
      'Faço por menos se fechar hoje.',
      'Parcelo sem juros e ainda dou desconto.',
    ]) {
      expect(negociaPrecoNaConversa(texto, comParcelamento), texto).toBe(true)
    }
  })
})
