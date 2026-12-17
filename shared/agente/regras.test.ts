import { describe, expect, it } from 'vitest'
import {
  blocoDeRegras,
  citaQueViuAEmpresa,
  contemLink,
  despedidaDeRobo,
  falaDeSiEmTerceiraPessoa,
  extrairLinks,
  fingeConhecerOLead,
  formatarReais,
  lerPrecoEmCentavos,
  linksNaoPermitidos,
  ofereceSaida,
  mencionaFaltaDeSite,
  negaSerAutomatizado,
  negociaPreco,
  perguntaSeEAutomatizado,
  prometeResultado,
  seApresentaComoAutomatizado,
  soAgradeceu,
} from './regras'

describe('links', () => {
  it('encontra links com e sem http e domínios soltos', () => {
    expect(extrairLinks('veja https://exemplo.com/a, e www.teste.com.br.')).toEqual([
      'https://exemplo.com/a',
      'www.teste.com.br',
    ])
    expect(contemLink('acesse meusite.com.br')).toBe(true)
    expect(contemLink('Oi, tudo bem? Falo em nome da Ana.')).toBe(false)
  })

  it('permite só o portfólio', () => {
    const texto = 'Exemplos: https://ana.com.br/portfolio e https://outro.com'
    expect(linksNaoPermitidos(texto, ['https://ana.com.br'])).toEqual(['https://outro.com'])
    expect(linksNaoPermitidos('www.ana.com.br', ['https://ana.com.br/'])).toEqual([])
    expect(linksNaoPermitidos('https://ana.com.br', [null])).toEqual(['https://ana.com.br'])
  })
})

describe('verificações de texto', () => {
  it('detecta menção a falta de site', () => {
    expect(mencionaFaltaDeSite('Vi que vocês não têm site ainda')).toBe(true)
    expect(mencionaFaltaDeSite('Não encontrei o site de vocês no Google')).toBe(true)
    expect(mencionaFaltaDeSite('Vi o site de vocês e gostei')).toBe(false)
  })

  it('detecta negação de ser automatizado', () => {
    expect(negaSerAutomatizado('Não sou um robô, pode ficar tranquilo')).toBe(true)
    expect(negaSerAutomatizado('Sou humano sim')).toBe(true)
    expect(negaSerAutomatizado('Sou um assistente automatizado da Ana')).toBe(false)
    expect(negaSerAutomatizado('Não sou a Ana, sou o assistente dela')).toBe(false)
  })

  it('detecta quando o texto se apresenta como automação', () => {
    expect(seApresentaComoAutomatizado('Oi! Sou o assistente da Ana.')).toBe(true)
    expect(seApresentaComoAutomatizado('Aqui é o assistente do Rafael de novo')).toBe(true)
    expect(seApresentaComoAutomatizado('Esta é uma mensagem automática')).toBe(true)
    expect(seApresentaComoAutomatizado('Sou um robô que ajuda a Ana')).toBe(true)
    expect(seApresentaComoAutomatizado('Sou a IA da Ana')).toBe(true)
    expect(seApresentaComoAutomatizado('Sou um atendimento automatizado')).toBe(true)
    expect(seApresentaComoAutomatizado('Aqui é a Ana, da Ana Sites.')).toBe(false)
    expect(seApresentaComoAutomatizado('A Ana cria chatbot e agendamento automático')).toBe(false)
    expect(seApresentaComoAutomatizado('Eu ia te perguntar: vocês têm loja virtual?')).toBe(false)
  })

  it('detecta quando o lead pergunta se é robô', () => {
    expect(perguntaSeEAutomatizado('é robô?')).toBe(true)
    expect(perguntaSeEAutomatizado('isso é IA?')).toBe(true)
    expect(perguntaSeEAutomatizado('to falando com uma pessoa de verdade?')).toBe(true)
    expect(perguntaSeEAutomatizado('mensagem automática né')).toBe(true)
    expect(perguntaSeEAutomatizado('eu ia te perguntar o preço')).toBe(false)
  })

  it('detecta fingir conhecer, prometer resultado e negociar', () => {
    expect(fingeConhecerOLead('Já sou cliente de vocês!')).toBe(true)
    expect(fingeConhecerOLead('Encontrei vocês no Google Maps')).toBe(false)
    expect(prometeResultado('Garanto que vai vender mais')).toBe(true)
    expect(prometeResultado('Pode ajudar a ser encontrado')).toBe(false)
    expect(negociaPreco('Consigo um desconto para você')).toBe(true)
    expect(negociaPreco('Fica a partir de R$ 800')).toBe(false)
  })

  it('o bloco de regras traz as duas regras fixas', () => {
    const bloco = blocoDeRegras()
    expect(bloco).toMatch(/Nunca finja ser cliente/)
    expect(bloco).toMatch(/em primeira pessoa/)
    expect(bloco).toMatch(/ferramenta automática/)
    expect(bloco).toMatch(/Nunca negue/)
  })

  it('detecta quem fala de si em terceira pessoa', () => {
    const nome = 'Ana, da Exemplo Web'
    expect(falaDeSiEmTerceiraPessoa('Oi! Aqui é a Ana, da Exemplo Web. Crio sites.', nome)).toBe(
      false,
    )
    expect(falaDeSiEmTerceiraPessoa('Oi! Falo em nome do Marcio.', nome)).toBe(true)
    expect(falaDeSiEmTerceiraPessoa('A Ana cria sites para salões.', nome)).toBe(true)
    expect(falaDeSiEmTerceiraPessoa('Já chamei a Ana.', 'Ana, da Ana Sites')).toBe(true)
  })

  it('detecta quem diz que viu ou procurou a empresa', () => {
    expect(citaQueViuAEmpresa('Vi vocês no Google e achei legal.')).toBe(true)
    expect(citaQueViuAEmpresa('A barbearia de vocês é bem avaliada.')).toBe(true)
    expect(citaQueViuAEmpresa('Crio sites para barbearias aqui de Campinas.')).toBe(false)
  })
})

describe('preço', () => {
  it('lê valores em vários formatos', () => {
    expect(lerPrecoEmCentavos('R$ 800')).toBe(80_000)
    expect(lerPrecoEmCentavos('a partir de 1.500,50 reais')).toBe(150_050)
    expect(lerPrecoEmCentavos('2 mil')).toBe(200_000)
    expect(lerPrecoEmCentavos('1500')).toBe(150_000)
    expect(lerPrecoEmCentavos('a combinar')).toBeNull()
    expect(lerPrecoEmCentavos('0')).toBeNull()
  })

  it('formata em reais', () => {
    expect(formatarReais(80_000)).toBe('R$ 800')
    expect(formatarReais(150_000)).toBe('R$ 1.500')
    expect(formatarReais(150_050)).toBe('R$ 1.500,50')
  })
})

describe('despedida de robô', () => {
  it.each([
    'Tudo bem, agradeço a atenção e peço desculpas pelo incômodo. Não vou mais mandar mensagens. Tenha um ótimo dia!',
    'Desculpe o incômodo.',
    'Desculpa qualquer coisa!',
    'Perdão pelo contato.',
    'Entendido, não mando mais mensagens.',
    'Tudo bem, não vou mais te incomodar.',
    'Certo, não envio mais nada.',
  ])('barra "%s"', (texto) => {
    expect(despedidaDeRobo(texto)).toBe(true)
  })

  it.each([
    'Tranquilo, obrigado pelo retorno! Se um dia precisar, é só chamar.',
    'Beleza, valeu pela resposta! Qualquer coisa, estamos por aqui.',
    'Entendi, obrigado! Sucesso com a barbearia.',
  ])('deixa passar "%s"', (texto) => {
    expect(despedidaDeRobo(texto)).toBe(false)
  })
})

describe('soAgradeceu', () => {
  it('reconhece agradecimento ou confirmação sem assunto', () => {
    expect(soAgradeceu(['Bom dia', 'Obrigado'])).toBe(true)
    expect(soAgradeceu(['obrigado pelo contato!'])).toBe(true)
    expect(soAgradeceu(['Ok 👍'])).toBe(true)
    expect(soAgradeceu(['[reação 👍]'])).toBe(true)
    expect(soAgradeceu(['Obg igualmente'])).toBe(true)
  })

  it('não pega saudação sozinha nem mensagem com assunto', () => {
    expect(soAgradeceu(['Bom dia'])).toBe(false)
    expect(soAgradeceu(['Oi', 'Boa tarde'])).toBe(false)
    expect(soAgradeceu(['Obrigado, quanto custa?'])).toBe(false)
    expect(soAgradeceu(['Ok, pode mandar'])).toBe(false)
    expect(soAgradeceu(['Sim, obrigado'])).toBe(false)
    expect(soAgradeceu([])).toBe(false)
  })
})

describe('ofereceSaida (RF31: a primeira mensagem não leva "responda SAIR")', () => {
  it('pega o convite ao descadastro', () => {
    for (const texto of [
      'Se não tiver interesse, responda SAIR.',
      'Digite PARAR para não receber mais.',
      'Para não receber mais mensagens, é só avisar.',
      'Se não quiser receber, me avise.',
      'Responda "não" e eu te descadastro.',
    ])
      expect(ofereceSaida(texto), texto).toBe(true)
  })

  it('não pega o uso comum das palavras', () => {
    for (const texto of [
      'Ajudo salões a tirar a agenda do papel e sair do caderno.',
      'Posso te mostrar como funciona para receber clientes pelo site?',
      'Quer que eu mande um exemplo?',
      'Se quiser receber um exemplo, me fala.',
    ])
      expect(ofereceSaida(texto), texto).toBe(false)
  })
})
