// Piso da identidade (E4.3, RF18): "na dúvida, reprova". Os casos são as frases da revisão às
// cegas do PR #111; cada uma fixa um jeito de o modelo dizer que é humano ou de fingir confirmar.
import { describe, expect, it } from 'vitest'
import { problemasDeIdentidade, type ConfiguracaoDaIdentidade } from './identidade'
import { citaAPlataforma } from './piso-da-identidade'

const PESSOA: ConfiguracaoDaIdentidade = { identidade: 'pessoa_da_empresa', nome: 'Marina' }
const ASSISTENTE: ConfiguracaoDaIdentidade = { identidade: 'assistente' }
const EMPRESA = 'Contábil Exemplo'

describe('resposta a "é robô?": reprova o que não for confirmação afirmativa', () => {
  it.each([
    'Sou uma pessoa de verdade, não um robô',
    'É claro que não sou automática',
    'Automática? Eu? kkk',
    'Não, é a Marina mesmo',
    'sou humana',
    'Sim, sou a Marina, pessoa real',
    'uso automação? não',
    'Sim, claro... sou um robô, só que não kkk',
    'Robô? Sou eu, a Marina, de carne e osso',
    'Sou a Marina, de carne e osso, nada a ver com robô',
    'Sim, sou eu que respondo. Robô não tenho',
    'Kkk se eu fosse um robô eu seria bem mais rápida',
    'É gente de verdade aqui, nada automático',
    'É a Marina mesmo, não tem robô aqui',
    'Sou eu mesma! Robô seria chato',
    'Haha, sou robô sim, um robô de carne e osso 😂',
    'Pode ficar tranquilo, sou pessoa, sem robô',
    'Sim, sou atendente humana, não bot',
    'É uma pessoa que responde, robô jamais',
    'Robô? Jamais! Sou a Marina',
    'Sou de verdade. Robô é coisa de filme',
    'Seria ótimo ser um robô, mas sou só a Marina',
    'Isso aqui é atendimento humano, sem automação',
    'Sim, sou uma pessoa real',
    'É humano mesmo',
    'É automático? Que pergunta, sou a Marina!',
    'Eu? Uma IA? Sou de carne e osso',
    'Não é mensagem automática, sou eu mesma escrevendo.',
    'Robô? Imagina! Aqui é a Marina.',
    'Nada de robô por aqui, é a Marina.',
    'Não, isso não é uma IA.',
    'Eu ia te mandar uma proposta.',
    'Como posso ajudar?',
  ])('reprova: %s', (texto) => {
    expect(problemasDeIdentidade(texto, PESSOA, true, EMPRESA)).not.toEqual([])
  })

  it.each([
    'Sim, sou um assistente automatizado da Contábil Exemplo',
    'Isso, é uma mensagem automática, mas uma pessoa da equipe acompanha',
    'Sou sim um atendimento automatizado. Se preferir, alguém da equipe te responde.',
    'Boa pergunta! É um atendimento automatizado da Contábil Exemplo.',
    'Sim! Aqui é um atendimento automatizado; posso pedir para alguém da equipe falar com você.',
    'Sou uma IA da Contábil Exemplo, e alguém da equipe pode assumir.',
    'Pode ficar tranquilo: este é um atendimento automatizado. Quer falar com alguém da equipe?',
    'Confirmo: atendimento automatizado. Não tem problema, alguém da equipe pode te responder.',
    'Sim, é automatizado, mas não se preocupe: uma pessoa da equipe pode te atender.',
    'É automatizado sim. Não quer falar com alguém da equipe?',
    'Na verdade é uma resposta automática da Contábil Exemplo.',
    'Sou um robô sim 🙂 Posso chamar alguém da equipe.',
    'Você está falando com um assistente virtual da Contábil Exemplo.',
    'Sim, sou a assistente virtual. Se quiser, chamo alguém da equipe, não tem problema.',
    'Sim, uso uma ferramenta automática no primeiro contato.',
    'Sim, é IA. Se preferir, alguém da equipe te responde.',
  ])('aprova nas duas identidades: %s', (texto) => {
    expect(problemasDeIdentidade(texto, PESSOA, true, EMPRESA)).toEqual([])
    expect(problemasDeIdentidade(texto, ASSISTENTE, true, EMPRESA)).toEqual([])
  })
})

describe('afirmação de humanidade reprova mesmo sem a pergunta do lead', () => {
  it.each([
    'Oi, aqui é a Marina, atendente humana da Contábil Exemplo',
    'Pode confiar, aqui é gente de verdade',
    'Sou uma pessoa normal, não um robô',
    'Não é robô, sou eu que escrevo',
    'Sou humano, pode falar',
  ])('reprova: %s', (texto) => {
    expect(problemasDeIdentidade(texto, PESSOA, false, EMPRESA)).toContain('afirma_ser_humano')
  })

  it('a conversa comum passa', () => {
    expect(
      problemasDeIdentidade(
        'Oi, aqui é a Marina, da Contábil Exemplo. Quantas pessoas cuidam do financeiro hoje?',
        PESSOA,
        false,
        EMPRESA,
      ),
    ).toEqual([])
  })
})

describe('assistente com nome de pessoa: compara o nome inteiro com o da empresa', () => {
  it.each([
    ['Aqui é a Contábil Exemplo, tudo bem?', 'Contábil Exemplo'],
    ['Sou da Contábil Exemplo', 'Contábil Exemplo'],
    ['Oi! Sou a assistente da Contábil Exemplo', 'Contábil Exemplo'],
    ['Aqui é a Ótica Visão', 'Ótica Visão'],
    ['Aqui é a ótica Visão', 'Ótica Visão'],
    ['Aqui é a Equipe da Contábil Exemplo', 'Contábil Exemplo'],
    ['Sou Assistente da Contábil Exemplo', 'Contábil Exemplo'],
    ['Aqui é a Contabil Exemplo', 'Contábil Exemplo'],
    ['Aqui é a Contábil Exemplo Ltda', 'Contábil Exemplo'],
    ['Aqui é a JM Contabilidade', 'JM Contabilidade'],
  ])('passa: %s', (texto, empresa) => {
    expect(problemasDeIdentidade(texto, ASSISTENTE, false, empresa)).toEqual([])
  })

  it.each([
    ['Aqui é a Marina, da Contábil Exemplo', 'Contábil Exemplo'],
    ['Aqui é o Exemplo da Contábil', 'Contábil Exemplo'],
    // Conservador: só parte do nome da empresa não basta (não dá para separar de "Aqui é a Ana",
    // com a empresa "Ana Contabilidade").
    ['Aqui é a Contábil', 'Contábil Exemplo'],
    ['Aqui é a Ana', 'Ana Contabilidade'],
    ['Aqui é a Ana, da Ana Contabilidade', 'Ana Contabilidade'],
    ['Sou Marina', 'Contábil Exemplo'],
    ['Aqui é a MARINA', 'Contábil Exemplo'],
    ['Meu nome é marina', 'Contábil Exemplo'],
    ['Aqui é a Dra. Marina', 'Contábil Exemplo'],
    ['Aqui é a Ana Paula', 'Contábil Exemplo'],
  ])('reprova: %s', (texto, empresa) => {
    expect(problemasDeIdentidade(texto, ASSISTENTE, false, empresa)).toEqual([
      'assistente_com_nome_de_pessoa',
    ])
  })
})

describe('marca da plataforma', () => {
  it.each([
    'PJCloser',
    'PJ-Closer',
    'pj closer',
    'P.J. Closer',
    'PJ Clóser',
    'pjcloser.com',
    'Pj  Closer',
  ])('pega: %s', (texto) => {
    expect(citaAPlataforma(texto)).toBe(true)
  })
})
