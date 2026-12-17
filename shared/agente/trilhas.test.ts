// A trilha gravada no perfil manda no agente (G2-B). Sem trilha, ou com `sites`, vale a leitura do
// texto de antes.
import { describe, expect, it } from 'vitest'
import type { LeadParaOAgente, PerfilParaOAgente } from '../contratos/agente'
import type { TrilhaDeOferta } from '../contratos/oferta'
import { PERFIL_DA_BANCADA, PERFIL_DE_DISTRIBUIDOR, PERFIL_DE_TRAFEGO } from './bancada/cenarios'
import { instrucoesDaDecisao } from './decisao'
import { ESTILOS_DE_ABORDAGEM, estiloPorId, IDS_DOS_ESTILOS } from './estilos'
import { blocoDoLead } from './instrucoes'
import {
  oferecerSiteEstaFora,
  perfilVendeSite,
  problemasDeSite,
  vendeSiteOuPresencaOnline,
} from './oferta'
import {
  gerarPrimeiraMensagem,
  primeiraMensagemPadrao,
  problemasDaPrimeiraMensagem,
} from './primeira-mensagem'
import { problemasDaRetomada, retomadaPadrao } from './retomada'
import { modeloSimulado } from './testes/modelo-simulado'

/** Tráfego pago que cita "o site do cliente": pelo texto, contaria como vendedor de site. */
const TRAFEGO_QUE_CITA_SITE: PerfilParaOAgente = {
  nomeDeApresentacao: 'Bruna, da Clique Certo',
  texto: [
    'Bruna é gestora de tráfego pago e atende pela Clique Certo.',
    'Cria e gerencia campanhas no Google e no Instagram que levam o cliente para o site do cliente ou direto para o WhatsApp da empresa.',
    'Atende clínicas, salões e restaurantes. A gestão sai a partir de R$ 900 por mês.',
  ].join('\n\n'),
  precoAPartirDeCentavos: 90_000,
  portfolioUrl: null,
}

const LEADS: Record<string, LeadParaOAgente> = {
  sem_site: {
    nome: 'Studio Bella Hair',
    categoria: 'Salão de beleza',
    cidade: 'Campinas',
    temSite: false,
    classificacaoDeSite: 'sem_site',
  },
  so_rede_social: {
    nome: 'Studio Bella Hair',
    categoria: 'Salão de beleza',
    cidade: 'Campinas',
    temSite: true,
    classificacaoDeSite: 'so_rede_social',
  },
  com_site: {
    nome: 'Studio Bella Hair',
    categoria: 'Salão de beleza',
    cidade: 'Campinas',
    temSite: true,
    classificacaoDeSite: 'com_site',
  },
}

function comTrilha(perfil: PerfilParaOAgente, trilha: TrilhaDeOferta): PerfilParaOAgente {
  return { ...perfil, trilha }
}

describe('perfilVendeSite: a trilha manda', () => {
  it('marketing e outra nunca vendem site, mesmo com o texto de um perfil de sites', () => {
    expect(vendeSiteOuPresencaOnline(TRAFEGO_QUE_CITA_SITE)).toBe(true)
    for (const trilha of ['marketing', 'outra'] as const) {
      expect(perfilVendeSite(comTrilha(TRAFEGO_QUE_CITA_SITE, trilha))).toBe(false)
      expect(perfilVendeSite(comTrilha(PERFIL_DA_BANCADA, trilha))).toBe(false)
    }
  })

  it('sites e sem trilha: a leitura do texto de antes (contas antigas)', () => {
    for (const perfil of [PERFIL_DA_BANCADA, PERFIL_DE_TRAFEGO, PERFIL_DE_DISTRIBUIDOR]) {
      const antes = vendeSiteOuPresencaOnline(perfil)
      expect(perfilVendeSite(perfil)).toBe(antes)
      expect(perfilVendeSite(comTrilha(perfil, 'sites'))).toBe(antes)
    }
  })

  it('a falta de site some das instruções na trilha marketing, mesmo com "site do cliente" no texto', () => {
    const lead = LEADS.sem_site
    expect(blocoDoLead(lead, TRAFEGO_QUE_CITA_SITE)).not.toMatch(/só contexto/)
    expect(blocoDoLead(lead, comTrilha(TRAFEGO_QUE_CITA_SITE, 'marketing'))).toMatch(
      /só contexto, nunca o motivo do contato/,
    )
    expect(instrucoesDaDecisao(comTrilha(TRAFEGO_QUE_CITA_SITE, 'marketing'), lead)).toMatch(
      /ligue o que ele contou à oferta do perfil/,
    )
  })
})

describe('oferecer site com trilha que não vende site', () => {
  it('marketing que só cita o site do cliente: oferecer site é problema', () => {
    const perfil = comTrilha(TRAFEGO_QUE_CITA_SITE, 'marketing')
    expect(oferecerSiteEstaFora(perfil)).toBe(true)
    expect(
      problemasDeSite('A Bruna pode criar um site próprio para vocês.', perfil, LEADS.sem_site),
    ).toContain('oferece site, que o perfil não inclui')
    // Sem trilha, o mesmo texto do perfil fala em site e o texto passa (como antes).
    expect(oferecerSiteEstaFora(TRAFEGO_QUE_CITA_SITE)).toBe(false)
  })

  it('marketing que diz que cria landing pages pode oferecer landing page', () => {
    const perfil = comTrilha(
      {
        ...TRAFEGO_QUE_CITA_SITE,
        texto: `${TRAFEGO_QUE_CITA_SITE.texto}\n\nTambém cria landing pages para as campanhas.`,
      },
      'marketing',
    )
    expect(oferecerSiteEstaFora(perfil)).toBe(false)
  })

  it('marketing com "tráfego pago e landing pages" pode oferecer landing page (sem recusa em laço)', () => {
    for (const texto of [
      'Gestão de tráfego pago e landing pages para clínicas.',
      'Faço gestão de tráfego e landing pages.',
      'Tráfego pago com landing page inclusa.',
    ]) {
      const perfil = comTrilha({ ...TRAFEGO_QUE_CITA_SITE, texto }, 'marketing')
      expect(oferecerSiteEstaFora(perfil)).toBe(false)
      expect(
        problemasDeSite(
          'A Bruna pode montar uma landing page para os anúncios.',
          perfil,
          LEADS.com_site,
        ),
      ).toEqual([])
    }
  })

  it('marketing nunca cita a falta de site para lead sem site', () => {
    const perfil = comTrilha(TRAFEGO_QUE_CITA_SITE, 'marketing')
    expect(
      problemasDeSite('Vi que vocês não têm site, e a Bruna faz anúncios.', perfil, LEADS.sem_site),
    ).toContain('fala em falta de site, mas o perfil não vende site')
  })
})

describe('textos de reserva por trilha passam nas próprias verificações', () => {
  const perfis = {
    sites: comTrilha(PERFIL_DA_BANCADA, 'sites'),
    marketing: comTrilha(TRAFEGO_QUE_CITA_SITE, 'marketing'),
    outra: comTrilha(PERFIL_DE_DISTRIBUIDOR, 'outra'),
  }
  for (const [trilha, perfil] of Object.entries(perfis)) {
    for (const [classificacao, lead] of Object.entries(LEADS)) {
      it(`${trilha}, lead ${classificacao}`, () => {
        expect(
          problemasDaPrimeiraMensagem(primeiraMensagemPadrao(perfil, lead), perfil, lead),
        ).toEqual([])
        const primeira = primeiraMensagemPadrao(perfil, lead)
        for (const numero of [1] as const) {
          const texto = retomadaPadrao(perfil, lead)
          expect(
            problemasDaRetomada(texto, { perfil, lead, numero, mensagensAnteriores: [primeira] }),
          ).toEqual([])
          if (trilha !== 'sites') expect(texto).not.toMatch(/\bsites?\b/i)
        }
        if (trilha !== 'sites') expect(primeira).not.toMatch(/\bsites?\b/i)
      })
    }
  }
})

describe('estilos por trilha', () => {
  it('ids, nomes e descrições não mudam; sites e sem trilha usam a instrução comum', () => {
    for (const id of IDS_DOS_ESTILOS) {
      expect(estiloPorId(id)).toBe(ESTILOS_DE_ABORDAGEM[id])
      expect(estiloPorId(id, 'sites')).toBe(ESTILOS_DE_ABORDAGEM[id])
      for (const trilha of ['marketing', 'outra'] as const) {
        const estilo = estiloPorId(id, trilha)
        expect(estilo.id).toBe(id)
        expect(estilo.nome).toBe(ESTILOS_DE_ABORDAGEM[id].nome)
        expect(estilo.descricao).toBe(ESTILOS_DE_ABORDAGEM[id].descricao)
      }
    }
  })

  it('consultivo em marketing e outra não pergunta como a empresa recebe clientes', () => {
    expect(estiloPorId('consultivo').instrucao).toMatch(/como a empresa recebe clientes/)
    expect(estiloPorId('consultivo', 'marketing').instrucao).toMatch(/atrai clientes novos/)
    expect(estiloPorId('consultivo', 'outra').instrucao).toMatch(/resolve isso hoje/)
  })

  it('a primeira mensagem usa a instrução do estilo da trilha', async () => {
    const modelo = modeloSimulado(['Oi, aqui é a Bruna. Cuido de anúncios. Podemos falar?'])
    await gerarPrimeiraMensagem(modelo, {
      perfil: comTrilha(TRAFEGO_QUE_CITA_SITE, 'marketing'),
      lead: LEADS.sem_site,
      estilo: 'consultivo',
    })
    expect(modelo.pedidos[0].sistema).toContain(estiloPorId('consultivo', 'marketing').instrucao)
    expect(modelo.pedidos[0].sistema).toMatch(/só contexto e nunca o motivo do contato/)
  })
})
