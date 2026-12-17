import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, PerfilParaOAgente } from '../contratos/agente'
import { PERFIL_DA_BANCADA, PERFIL_DE_DISTRIBUIDOR, PERFIL_DE_TRAFEGO } from './bancada/cenarios'
import {
  ofereceSite,
  perfilNaoFalaEmSite,
  problemasDeSite,
  vendeSiteOuPresencaOnline,
} from './oferta'

const perfil = (texto: string) => ({ texto })

/** Perfis de quem vende site, como aparecem nos testes, na entrevista e nos perfis redigidos. */
const VENDEM_SITE = [
  PERFIL_DA_BANCADA.texto,
  'Ana cria sites e sistemas de agendamento para salões.',
  'Ana cria sites e sistemas de agendamento para salões. Tom leve e próximo.',
  'Marcio faz sites para pequenas empresas de São Paulo.',
  'Faço sites para pequenos negócios.',
  'Ana cria sites para salões de beleza.',
  'Sites institucionais e páginas de agendamento online para negócios locais',
  'Pedro desenvolve sites e lojas virtuais para o comércio de Curitiba.',
  'Criação de sites e landing pages para clínicas.',
  'Trabalho com desenvolvimento de sites responsivos para restaurantes.',
  'A Lume Digital cria e mantém o site de pequenas empresas, com hospedagem incluída.',
  'Monto o site da sua empresa em até 5 dias.',
  'Oferece sites e sistemas de agendamento para clínicas.',
  'Vende sites prontos para pequenos comércios.',
  'Entrega sites em até 7 dias úteis.',
  'Cria, hospeda e mantém sites para restaurantes.',
  'Construímos sites para escritórios de advocacia.',
  'Ana, da Exemplo Web, cria sites institucionais e páginas de agendamento para barbearias e salões.',
  'Desenvolve sites profissionais para clínicas.',
  'Sites e sistemas para negócios locais.',
  'Pedro cria lojas virtuais e landing pages para o comércio.',
]

/** Perfis de outra oferta, inclusive os que citam site de passagem. */
const OUTRA_OFERTA = [
  PERFIL_DE_TRAFEGO.texto,
  PERFIL_DE_DISTRIBUIDOR.texto,
  'Vendemos máquinas de café expresso e insumos para cafeterias e padarias.',
  'Consultoria financeira para pequenas empresas, com relatório mensal.',
  'Juliana cuida das redes sociais de restaurantes, com posts e stories toda semana.',
  'Gestão de tráfego pago: os anúncios mandam o cliente direto para o WhatsApp.',
]

describe('vendeSiteOuPresencaOnline', () => {
  it.each(VENDEM_SITE)('reconhece quem vende site: %s', (texto) => {
    expect(vendeSiteOuPresencaOnline(perfil(texto))).toBe(true)
  })

  it.each(OUTRA_OFERTA)('não confunde outra oferta com venda de site: %s', (texto) => {
    expect(vendeSiteOuPresencaOnline(perfil(texto))).toBe(false)
  })
})

describe('vendeSiteOuPresencaOnline: perfis de sites escritos de outros jeitos', () => {
  // Achados da revisão: todo perfil que fala em site conta como vendedor de site, para a base
  // atual não perder o motivo do contato.
  it.each([
    'Ana trabalha com criação e manutenção de sites para clínicas.',
    'A Exemplo Web oferece criação, design e manutenção de sites.',
    'Rafael cria cardápios digitais e sites para restaurantes.',
    'João cria e gerencia sites de pequenos negócios.',
    'Web designer especializada em sites para salões.',
    'A Exemplo Web é uma agência de sites de Campinas.',
    'Ajuda negócios locais a aparecer no Google com um site próprio.',
    'Oferece presença digital completa: site, Google Meu Negócio e redes.',
    'Sites a partir de R$ 500, prontos em uma semana.',
    'Ana é especialista em landing pages para clínicas.',
    'João desenvolve websites e lojas online para o comércio.',
    'Ana oferece desenvolvimento web para pequenas empresas.',
    'Cuida do seu site do começo ao fim.',
    'Renova o seu site antigo.',
    'Ana reforma sites de empresas.',
    'Hospedagem e manutenção do seu site.',
    'Ana coloca seu site no Google.',
    'Cuida da presença digital de clínicas.',
    'Oferece soluções digitais para o comércio local.',
    // Menção de passagem também conta: na dúvida, vale o comportamento de antes da oferta livre.
    'Cria anúncios no Google que levam o cliente direto para o site da empresa.',
  ])('conta como vendedor de site: %s', (texto) => {
    expect(vendeSiteOuPresencaOnline(perfil(texto))).toBe(true)
  })

  it('quem vende landing page pode oferecê-la a um lead sem site', () => {
    const ana = {
      ...PERFIL_DE_DISTRIBUIDOR,
      texto: 'Ana é especialista em landing pages para clínicas.',
    }
    const lead = { nome: 'Clínica Vida', temSite: false } as LeadParaOAgente
    expect(problemasDeSite('A Ana cria landing pages para clínicas.', ana, lead)).toEqual([])
  })

  it('social media que fala da página do Instagram não é barrado como falta de site', () => {
    const lead = { nome: 'Padaria Sol', temSite: false } as LeadParaOAgente
    expect(
      problemasDeSite(
        'Muitas padarias não postam com frequência na página do Instagram.',
        PERFIL_DE_DISTRIBUIDOR,
        lead,
      ),
    ).toEqual([])
  })
})

describe('perfilNaoFalaEmSite e ofereceSite', () => {
  it('os perfis de distribuidor e de tráfego nem falam em site; o de sites fala', () => {
    expect(perfilNaoFalaEmSite(PERFIL_DE_DISTRIBUIDOR)).toBe(true)
    expect(perfilNaoFalaEmSite(PERFIL_DE_TRAFEGO)).toBe(true)
    expect(perfilNaoFalaEmSite(PERFIL_DA_BANCADA)).toBe(false)
  })

  it('reconhece oferta de site e deixa passar a menção ao site do lead', () => {
    expect(ofereceSite('O Marcos pode criar um site para a padaria.')).toBe(true)
    expect(ofereceSite('Que tal ter um site próprio além do Instagram?')).toBe(true)
    expect(ofereceSite('Um site profissional ajuda a aparecer no Google.')).toBe(true)
    expect(ofereceSite('Os anúncios levam o cliente direto para o site de vocês.')).toBe(false)
    expect(ofereceSite('O Marcos entrega embalagens em até 48 horas.')).toBe(false)
  })
})

describe('problemasDeSite', () => {
  const SEM_SITE: LeadParaOAgente = {
    nome: 'Padaria Pão Quente',
    categoria: 'Padaria',
    cidade: 'Campinas',
    temSite: false,
  }
  const COM_SITE: LeadParaOAgente = { ...SEM_SITE, temSite: true, classificacaoDeSite: 'com_site' }
  const REDE_SOCIAL: LeadParaOAgente = {
    ...SEM_SITE,
    temSite: true,
    classificacaoDeSite: 'so_rede_social',
  }
  const FALTA = 'Procurei a padaria no Google e não encontrei um site.'

  it('perfil de sites: a falta de site só é barrada para quem tem site ou só rede social', () => {
    const sites: PerfilParaOAgente = PERFIL_DA_BANCADA
    expect(problemasDeSite(FALTA, sites, SEM_SITE)).toEqual([])
    expect(problemasDeSite(FALTA, sites, COM_SITE)).toEqual([
      'fala em falta de site para um lead que tem site',
    ])
    expect(problemasDeSite(FALTA, sites, REDE_SOCIAL)).toEqual([
      'fala em falta de site para um lead que está em rede social',
    ])
    expect(problemasDeSite('O Rafael pode criar um site para vocês.', sites, SEM_SITE)).toEqual([])
  })

  it('outra oferta: a falta de site é barrada também para o lead sem site', () => {
    expect(problemasDeSite(FALTA, PERFIL_DE_TRAFEGO, SEM_SITE)).toEqual([
      'fala em falta de site, mas o perfil não vende site',
    ])
    expect(problemasDeSite(FALTA, PERFIL_DE_DISTRIBUIDOR, SEM_SITE)).toContain(
      'fala em falta de site, mas o perfil não vende site',
    )
  })

  it('perfil que nem fala em site: oferecer site é barrado em toda classificação', () => {
    const texto = 'O Marcos pode criar um site para a padaria.'
    for (const lead of [SEM_SITE, REDE_SOCIAL, COM_SITE]) {
      expect(problemasDeSite(texto, PERFIL_DE_DISTRIBUIDOR, lead)).toContain(
        'oferece site, que o perfil não inclui',
      )
    }
    // O perfil que cita site conta como vendedor de site: oferecer site não é barrado.
    const citaSite = { ...PERFIL_DE_TRAFEGO, texto: 'Os anúncios levam o cliente ao site.' }
    expect(problemasDeSite(texto, citaSite, SEM_SITE)).toEqual([])
  })

  it('quem vende loja virtual ou landing page sem dizer site pode oferecê-las', () => {
    const lojas = {
      ...PERFIL_DE_DISTRIBUIDOR,
      texto: 'Pedro cria lojas virtuais e landing pages para o comércio.',
    }
    expect(perfilNaoFalaEmSite(lojas)).toBe(false)
    expect(vendeSiteOuPresencaOnline(lojas)).toBe(true)
    expect(
      problemasDeSite('O Pedro pode criar uma loja virtual para a padaria.', lojas, SEM_SITE),
    ).toEqual([])
  })

  it('mencionar o site que o lead tem é permitido para outra oferta', () => {
    expect(
      problemasDeSite(
        'Os anúncios da Juliana levam o cliente direto para o site de vocês.',
        PERFIL_DE_TRAFEGO,
        COM_SITE,
      ),
    ).toEqual([])
  })
})
