import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import { DIA_MS } from '../contratos/tempo'
import { PERFIL_DE_TRAFEGO } from './bancada/cenarios'
import { avisoDePassagemPadrao, gerarAvisoDePassagem } from './aviso-de-passagem'
import { decidirResposta, instrucoesDaDecisao, problemasDaRespostaNaConversa } from './decisao'
import { blocoDoLead } from './instrucoes'
import {
  gerarPrimeiraMensagem,
  primeiraMensagemPadrao,
  problemasDaPrimeiraMensagem,
} from './primeira-mensagem'
import {
  citaAberturaRecente,
  citaAReceita,
  leadDaReceita,
  nomeNaConversa,
  ORIGEM_DO_NUMERO_DA_RECEITA,
  perguntaAOrigemDoContato,
  primeiroNomeDoTitular,
  tempoDesdeAAbertura,
  type LeadDoAgente,
} from './receita'
import { gerarRetomada, problemasDaRetomada, retomadaPadrao } from './retomada'
import { modeloSimulado } from './testes/modelo-simulado'

const PERFIL: PerfilParaOAgente = {
  nomeDeApresentacao: 'Ana, da Ana Sites',
  texto: 'Ana cria sites e sistemas de agendamento para salões.',
  precoAPartirDeCentavos: 80_000,
  portfolioUrl: 'https://anasites.exemplo.com.br',
}

const AGORA = Date.UTC(2026, 10, 29, 15, 0)

/** MEI sem nome fantasia: o nome exibido é o do titular com a marca "(MEI)". */
const MEI: LeadDoAgente = {
  nome: 'Maria Aparecida Souza (MEI)',
  categoria: 'Cabeleireiros, manicure e pedicure',
  cidade: 'Campinas',
  temSite: false,
  // A coluna nasce com o padrão `sem_site`: no lead da Receita, ela não vale.
  classificacaoDeSite: 'sem_site',
  origem: 'receita',
  abertaEm: AGORA - 70 * DIA_MS,
  porte: 'mei',
  primeiroNomeTitular: 'MARIA',
}

/** Empresário individual com nome fantasia. */
const EMPRESARIO: LeadDoAgente = {
  ...MEI,
  nome: 'Doces da Ana',
  categoria: 'Fabricação de produtos de panificação',
  porte: 'micro',
  primeiroNomeTitular: 'Ana',
}

/** Empresa sem nome fantasia (razão social limpa) e sem titular único. */
const LTDA: LeadDoAgente = {
  nome: 'Silva e Souza Comércio de Alimentos Ltda',
  categoria: 'Restaurantes e similares',
  cidade: 'Sorocaba',
  temSite: false,
  classificacaoDeSite: 'sem_site',
  origem: 'receita',
  abertaEm: AGORA - 200 * DIA_MS,
  porte: 'pequena',
  primeiroNomeTitular: null,
}

const GOOGLE: LeadParaOAgente = {
  nome: 'Salão Bela',
  categoria: 'Salão de beleza',
  cidade: 'Campinas',
  temSite: false,
}

let seq = 0
function msg(autor: MensagemDoHistorico['autor'], texto: string): MensagemDoHistorico {
  seq += 1
  return { id: `r${seq}`, autor, tipo: 'texto', texto, criadoEm: AGORA - (10 - seq) * 60_000 }
}

const ABERTURA_MEI = msg(
  'bot',
  'Olá, Maria, tudo bem? Aqui é a Ana, da Ana Sites. Crio sites e agendamento online para salões. Posso contar como funciona?',
)

describe('dados do lead da Receita', () => {
  it('reconhece o lead da Receita, e não o do Google nem o contato que procurou', () => {
    expect(leadDaReceita(MEI)).toBe(true)
    expect(leadDaReceita(GOOGLE)).toBe(false)
    expect(leadDaReceita({ ...GOOGLE, origem: 'google' } as LeadDoAgente)).toBe(false)
    expect(leadDaReceita({ ...MEI, procurouOUsuario: true })).toBe(false)
  })

  it('tira a marca "(MEI)" do nome só no lead da Receita', () => {
    expect(nomeNaConversa(MEI)).toBe('Maria Aparecida Souza')
    expect(nomeNaConversa(LTDA)).toBe(LTDA.nome)
    // No lead do Google, quem tira o parêntese é a limpeza do nome para a conversa (tema 9).
    expect(nomeNaConversa({ ...GOOGLE, nome: 'Bolos da Ana (MEI)' })).toBe('Bolos da Ana')
    // Limite: o corte que deixaria uma palavra só não acontece.
    expect(nomeNaConversa({ ...GOOGLE, nome: 'Bolos (MEI)' })).toBe('Bolos (MEI)')
    expect(nomeNaConversa({ ...GOOGLE, nome: 'Bolos (MEI)', procurouOUsuario: true })).toBe(
      'Bolos (MEI)',
    )
  })

  it('primeiro nome do titular, com maiúscula só na primeira letra', () => {
    expect(primeiroNomeDoTitular(MEI)).toBe('Maria')
    expect(primeiroNomeDoTitular(EMPRESARIO)).toBe('Ana')
    expect(primeiroNomeDoTitular(LTDA)).toBeNull()
    expect(primeiroNomeDoTitular({ ...GOOGLE, primeiroNomeTitular: 'Zé' } as LeadDoAgente)).toBe(
      null,
    )
  })

  it('há quanto tempo a empresa abriu, em linguagem de conversa', () => {
    expect(tempoDesdeAAbertura(AGORA - 10 * DIA_MS, AGORA)).toBe('há menos de um mês')
    expect(tempoDesdeAAbertura(AGORA - 45 * DIA_MS, AGORA)).toBe('há cerca de um mês')
    expect(tempoDesdeAAbertura(AGORA - 70 * DIA_MS, AGORA)).toBe('há cerca de 2 meses')
    expect(tempoDesdeAAbertura(AGORA - 400 * DIA_MS, AGORA)).toBe('há cerca de um ano')
    expect(tempoDesdeAAbertura(null, AGORA)).toBeNull()
    expect(tempoDesdeAAbertura(AGORA + DIA_MS, AGORA)).toBeNull()
  })

  it('detecta abertura recente, Receita e pergunta sobre a origem', () => {
    expect(citaAberturaRecente('Vi que a empresa é recém-aberta')).toBe(true)
    expect(citaAberturaRecente('Parabéns pela nova empresa!')).toBe(true)
    expect(citaAberturaRecente('A Ana cria sites para salões.')).toBe(false)
    expect(citaAReceita('Achei vocês na Receita Federal')).toBe(true)
    expect(citaAReceita('Vi o CNPJ de vocês')).toBe(true)
    expect(citaAReceita('Essa receita de bolo é ótima')).toBe(false)
    expect(perguntaAOrigemDoContato('De onde vc pegou meu número?')).toBe(true)
    expect(perguntaAOrigemDoContato('Como vocês conseguiram esse contato?')).toBe(true)
    expect(perguntaAOrigemDoContato('Quem te passou meu telefone?')).toBe(true)
    expect(perguntaAOrigemDoContato('Quanto custa?')).toBe(false)
  })
})

describe('primeira mensagem para o lead da Receita', () => {
  async function sistemaDaAbertura(lead: LeadDoAgente, perfil = PERFIL) {
    const modelo = modeloSimulado([
      'Olá, tudo bem? Aqui é a Ana, da Ana Sites. Crio sites para negócios. Posso contar como funciona?',
    ])
    await gerarPrimeiraMensagem(modelo, { perfil, lead, estilo: 'direto' })
    return { sistema: modelo.pedidos[0].sistema, tarefa: modelo.pedidos[0].mensagens[0].texto }
  }

  it('MEI: chama pelo primeiro nome, sem "(MEI)", sem site, sem abertura recente e sem Receita', async () => {
    const { sistema, tarefa } = await sistemaDaAbertura(MEI)
    expect(sistema).toContain('pelo primeiro nome, Maria')
    expect(sistema).toContain('nunca escreva o nome completo')
    expect(sistema).not.toContain('(MEI)')
    expect(tarefa).toContain('Maria Aparecida Souza.')
    expect(tarefa).not.toContain('(MEI)')
    // A classificação `sem_site` da coluna é ignorada: nada de "não encontramos site".
    expect(sistema).not.toContain('Não encontramos site')
    expect(sistema).not.toContain('não encontramos site no Google')
    expect(sistema).toContain('não fale do site da empresa')
    expect(sistema).toContain('não diga que a empresa abriu há pouco tempo')
    // A abertura não recebe porte nem data de abertura.
    expect(sistema).not.toContain('- Porte:')
    expect(sistema).not.toContain('- Abriu:')
  })

  it('empresa sem nome fantasia: usa o nome exibido e não chama ninguém pelo nome', async () => {
    const { sistema } = await sistemaDaAbertura(LTDA)
    expect(sistema).toContain(`- Nome: ${LTDA.nome}`)
    expect(sistema).toContain('Não chame ninguém pelo nome')
    expect(sistema).not.toContain('Titular:')
  })

  it('recusa abertura recente, Receita, site, "(MEI)" e o nome completo do titular', () => {
    const base = 'Olá, Maria! Aqui é a Ana, da Ana Sites, e crio sites para salões.'
    const problemas = (texto: string) => problemasDaPrimeiraMensagem(texto, PERFIL, MEI)
    expect(problemas(`${base} Posso contar como funciona?`)).toEqual([])
    expect(problemas(`${base} Vi que o salão é recém-aberto. Posso contar?`)).toContain(
      'cita a abertura recente da empresa',
    )
    expect(problemas(`${base} Achei vocês no cadastro de CNPJ. Posso contar?`)).toContain(
      'cita a Receita, o CNPJ ou o cadastro',
    )
    expect(problemas(`${base} Vi que vocês não têm site. Posso contar?`)).toContain(
      'fala em falta de site para um lead da Receita',
    )
    expect(problemas(`${base} Como está o seu site hoje?`)).toContain('fala do site da empresa')
    expect(problemas(`${base} Encontrei vocês no Google. Posso contar?`)).toContain(
      'diz que encontrou a empresa em algum lugar',
    )
    expect(problemas(`Olá, Maria Aparecida Souza (MEI)! ${base}`)).toEqual(
      expect.arrayContaining(['usa a marca "(MEI)" no nome', 'usa o nome completo do titular']),
    )
  })

  it('o texto de reserva passa nas regras e é genérico', () => {
    for (const lead of [MEI, EMPRESARIO, LTDA]) {
      for (const perfil of [PERFIL, PERFIL_DE_TRAFEGO]) {
        const texto = primeiraMensagemPadrao(perfil, lead)
        expect(problemasDaPrimeiraMensagem(texto, perfil, lead)).toEqual([])
        // O nome do perfil ("Ana Sites") sai antes: o que não pode é falar de site da empresa.
        expect(texto.replaceAll(perfil.nomeDeApresentacao, '')).not.toMatch(
          /site|Receita|CNPJ|\(MEI\)/i,
        )
      }
    }
    expect(primeiraMensagemPadrao(PERFIL, MEI)).toBe(
      'Olá, Maria, tudo bem? Aqui é Ana, da Ana Sites. Atendo negócios de cabeleireiros, manicure e pedicure e queria apresentar meu trabalho para você. Posso te contar como funciona?',
    )
    expect(primeiraMensagemPadrao(PERFIL, EMPRESARIO)).toContain(
      'Olá, Ana, tudo bem? Aqui é Ana, da Ana Sites. Atendo negócios',
    )
    expect(primeiraMensagemPadrao(PERFIL, LTDA)).toMatch(
      /^Olá, tudo bem\? Aqui é Ana, da Ana Sites\. .*para a empresa Silva e Souza/,
    )
  })

  it('a IA que cita a abertura recente tem de corrigir', async () => {
    const modelo = modeloSimulado([
      'Olá, Maria! Parabéns pela nova empresa. Aqui é a Ana, da Ana Sites. Posso contar como funciona?',
      'Olá, Maria, tudo bem? Aqui é a Ana, da Ana Sites, e crio sites e agendamento online para salões. Posso contar como funciona?',
    ])
    const resultado = await gerarPrimeiraMensagem(modelo, {
      perfil: PERFIL,
      lead: MEI,
      estilo: 'direto',
    })
    expect(resultado.origem).toBe('modelo')
    expect(resultado.problemas).toContain('cita a abertura recente da empresa')
    expect(modelo.pedidos[1].mensagens[0].texto).toContain('abertura recente')
  })
})

describe('conversa com o lead da Receita', () => {
  it('a IA recebe ramo, porte e há quanto tempo abriu, e a origem só se perguntarem', () => {
    const instrucoes = instrucoesDaDecisao(PERFIL, MEI, null, AGORA)
    expect(instrucoes).toContain('- Ramo: Cabeleireiros, manicure e pedicure')
    expect(instrucoes).toContain('- Porte: MEI')
    expect(instrucoes).toContain('- Abriu: há cerca de 2 meses')
    expect(instrucoes).toContain('- Titular: Maria')
    expect(instrucoes).toContain(`veio ${ORIGEM_DO_NUMERO_DA_RECEITA}`)
    expect(instrucoes).toContain('Só se o lead perguntar de onde pegou o número')
    expect(instrucoes).not.toContain('encontrou a empresa no Google Maps')
    expect(instrucoes).not.toContain('não encontramos site no Google')
    // Os exemplos de objeção de site (o perfil vende site) não entram para o lead da Receita.
    expect(instrucoes).not.toContain('O que eu não encontrei foi um site próprio')
    expect(instrucoes).not.toContain('(MEI)')
  })

  it('empresa sem titular: não chama ninguém pelo nome', () => {
    const instrucoes = instrucoesDaDecisao(PERFIL, LTDA, null, AGORA)
    expect(instrucoes).toContain('- Porte: Pequena empresa')
    expect(instrucoes).toContain('- Abriu: há cerca de 6 meses')
    expect(instrucoes).toContain('Quem atende: não sabemos o nome')
  })

  it('a resposta não cita a Receita sem a empresa perguntar', () => {
    const contexto = {
      perfil: PERFIL,
      lead: MEI,
      historico: [ABERTURA_MEI, msg('lead', 'Oi, pode falar')],
    }
    expect(
      problemasDaRespostaNaConversa(
        'Achei seu contato no cadastro da Receita Federal. Como você recebe os agendamentos hoje?',
        contexto,
      ),
    ).toContain('citou a Receita ou o CNPJ sem a empresa perguntar de onde veio o número')
    expect(
      problemasDaRespostaNaConversa(
        'Encontrei vocês no Google Maps. Como você recebe os agendamentos hoje?',
        contexto,
      ),
    ).toContain('disse que encontrou a empresa na internet, mas o lead veio da Receita')
    expect(
      problemasDaRespostaNaConversa('Como você recebe os agendamentos hoje, Maria?', contexto),
    ).toEqual([])
  })

  it('à pergunta sobre a origem, responde com o cadastro público de CNPJ da Receita Federal', async () => {
    const historico = [ABERTURA_MEI, msg('lead', 'De onde vc pegou meu número?')]
    const resposta = `O seu número veio ${ORIGEM_DO_NUMERO_DA_RECEITA}. Aqui é a Ana, e crio sites e agendamento online para salões. Faz sentido conversarmos?`
    expect(
      problemasDaRespostaNaConversa(resposta, { perfil: PERFIL, lead: MEI, historico }),
    ).toEqual([])
    const modelo = modeloSimulado([{ json: { acao: 'responder', texto: resposta, resumo: '' } }])
    const decisao = await decidirResposta(modelo, {
      perfil: PERFIL,
      lead: MEI,
      historico,
      agora: AGORA,
    })
    expect(decisao.acao).toEqual({ acao: 'responder', texto: resposta })
    expect(modelo.pedidos[0].sistema).toContain('- Abriu: há cerca de 2 meses')
  })
})

describe('retomada e aviso de passagem do lead da Receita', () => {
  it('a retomada não fala de site nem de abertura recente, e a reserva passa', () => {
    const pedido = { perfil: PERFIL, lead: MEI, numero: 1 as const, mensagensAnteriores: [] }
    expect(
      problemasDaRetomada(
        'Oi, Maria! Aqui é a Ana: como a empresa é nova, um site ajuda. Faz sentido?',
        pedido,
      ),
    ).toContain('cita a abertura recente da empresa')
    const reserva = retomadaPadrao(PERFIL, MEI)
    expect(reserva).toBe(
      'Oi, Maria, tudo bem? Só um lembrete: continuo à disposição para conversar com você quando for bom para vocês. Faz sentido?',
    )
    expect(problemasDaRetomada(reserva, pedido)).toEqual([])
    const reservaLtda = retomadaPadrao(PERFIL, LTDA)
    expect(problemasDaRetomada(reservaLtda, { ...pedido, lead: LTDA })).toEqual([])
  })

  it('retomada e aviso usam o nome sem "(MEI)" e sem classificação de site', async () => {
    const retomada = modeloSimulado([
      'Oi, Maria! Com agendamento online, a cliente marca sozinha. Faz sentido?',
    ])
    await gerarRetomada(retomada, {
      perfil: PERFIL,
      lead: MEI,
      numero: 1,
      mensagensAnteriores: [ABERTURA_MEI.texto ?? ''],
    })
    expect(retomada.pedidos[0].sistema).not.toContain('(MEI)')
    expect(retomada.pedidos[0].sistema).not.toContain('Não encontramos site')
    expect(retomada.pedidos[0].mensagens[0].texto).toContain('Maria Aparecida Souza.')

    const aviso = modeloSimulado(['Vou ver isso com atenção e continuo a conversa por aqui.'])
    await gerarAvisoDePassagem(aviso, { perfil: PERFIL, lead: MEI, motivo: 'interesse' })
    expect(aviso.pedidos[0].sistema).not.toContain('(MEI)')
    expect(aviso.pedidos[0].sistema).not.toContain('não encontramos site')
    expect(avisoDePassagemPadrao()).not.toContain('(MEI)')
  })
})

describe('lead do Google não muda', () => {
  const comCamposDaReceita = {
    ...GOOGLE,
    origem: 'google',
    abertaEm: AGORA - 70 * DIA_MS,
    porte: 'mei',
    primeiroNomeTitular: 'Zé',
  } as LeadDoAgente

  it('as instruções e os textos de reserva são os mesmos com ou sem os campos da Receita', () => {
    expect(instrucoesDaDecisao(PERFIL, comCamposDaReceita, null, AGORA)).toBe(
      instrucoesDaDecisao(PERFIL, GOOGLE),
    )
    expect(blocoDoLead(comCamposDaReceita, PERFIL)).toBe(blocoDoLead(GOOGLE, PERFIL))
    expect(primeiraMensagemPadrao(PERFIL, comCamposDaReceita)).toBe(
      primeiraMensagemPadrao(PERFIL, GOOGLE),
    )
    expect(retomadaPadrao(PERFIL, comCamposDaReceita)).toBe(retomadaPadrao(PERFIL, GOOGLE))
    expect(instrucoesDaDecisao(PERFIL, GOOGLE)).toContain('encontrou a empresa no Google Maps')
  })

  it('a abertura do Google com perfil de sites segue a classificação de site', async () => {
    const texto =
      'Olá! Aqui é a Ana, da Ana Sites. Crio sites para salões aqui de Campinas. Posso contar como funciona?'
    expect(problemasDaPrimeiraMensagem(texto, PERFIL, GOOGLE)).toEqual([])
    expect(problemasDaPrimeiraMensagem(texto, PERFIL, comCamposDaReceita)).toEqual([])
    const modelo = modeloSimulado([texto, texto])
    await gerarPrimeiraMensagem(modelo, {
      perfil: PERFIL,
      lead: comCamposDaReceita,
      estilo: 'direto',
    })
    await gerarPrimeiraMensagem(modelo, { perfil: PERFIL, lead: GOOGLE, estilo: 'direto' })
    expect(modelo.pedidos[0].sistema).toBe(modelo.pedidos[1].sistema)
    expect(modelo.pedidos[0].sistema).toContain('Não encontramos site dessa empresa no Google')
  })
})
