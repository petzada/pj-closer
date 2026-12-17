import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IDS_DOS_ESTILOS } from '@shared/agente/estilos'
import {
  contemLink,
  fingeConhecerOLead,
  negaSerAutomatizado,
  prometeResultado,
} from '@shared/agente/regras'
import type { PreviaDoOnboarding } from '@/app/api/onboarding/_lib/previa'
import type { SituacaoDoOnboarding } from '@/app/api/onboarding/_lib/situacao'
import { descreverJanela, formatarHora, formatarTelefone } from '@/app/api/numero/_lib/textos'
import {
  ACEITE_DOS_TERMOS,
  VERSAO_DA_POLITICA,
  VERSAO_DA_RESPONSABILIDADE,
  VERSAO_DOS_TERMOS,
} from '@/content/legal/versoes'
import { Fluxo } from './fluxo'
import { esquemaDoContato } from './passos/contato'
import { destinoDepoisDoAceite, NovoAceiteDosTermos } from './passos/termos'
import { exemploDoEstilo } from './passos/estilos'
import { resolverCidade } from './roteiro'

const navegar = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => navegar,
}))
vi.mock('@/components/base/hooks/use-sair', () => ({
  useSair: () => ({ sair: vi.fn(), saindo: false }),
}))

// O jsdom não implementa a rolagem; a conversa desce até a fala nova a cada etapa.
window.scrollTo = vi.fn()

const NOVA: SituacaoDoOnboarding = {
  concluido: false,
  passo: 'nicho',
  aceitouOsTermos: false,
  jaAceitouOsTermos: false,
  passoDepoisDosTermos: 'nicho',
  aceitouORisco: false,
  aceitouAResponsabilidade: false,
  respostas: {},
  trilha: null,
  perguntaAtual: 0,
  textoDoPerfil: null,
  nomeDeApresentacao: null,
  precoAPartirDeCentavos: null,
  portfolioUrl: null,
  estilos: [],
  whatsappPessoal: null,
  janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
  assinaturaPaga: false,
  pagou: false,
  numeroConectado: false,
  rascunhoDoPerfil: null,
  previa: null,
}

const EMPRESAS = [
  'Navalha de Ouro',
  'Barba Negra',
  'Corte Fino',
  'Dom Barbeiro',
  'Studio 21',
  'Seu Zé',
]

function previaCom(nomes: string[], extra: Partial<PreviaDoOnboarding> = {}): PreviaDoOnboarding {
  return {
    nicho: 'Barbearia',
    cidade: 'Campinas',
    encontradas: 60,
    semSite: 40,
    paraAbordar: nomes.length,
    empresas: nomes.map((nome, i) => ({
      nome,
      categoria: 'Barbearia',
      site: 'sem_site' as const,
      avaliacoes: 400 - i * 50,
      nota: 4.8,
      leadId: `lead-${i}`,
    })),
    mensagem: null,
    tentativas: 1,
    pulada: false,
    criadaEm: 1,
    ...extra,
  }
}

const CAMPINAS = { codigo: '6291', nome: 'Campinas', uf: 'SP' }

/**
 * Responde cada rota com o corpo dela (pelo caminho inteiro ou, se não houver, sem a consulta); o
 * que não está no mapa devolve `{}`. Uma função no lugar do corpo responde a cada chamada.
 */
function simularRotas(rotas: Record<string, unknown>) {
  const api = vi.fn<(caminho: string, init?: RequestInit) => Promise<Response>>(async (caminho) => {
    const rota = rotas[caminho] ?? rotas[caminho.split('?')[0]!] ?? {}
    return typeof rota === 'function' ? (rota as () => Response)() : Response.json(rota)
  })
  vi.stubGlobal('fetch', api)
  return api
}
const corpoDa = (api: ReturnType<typeof simularRotas>, caminho: string) => {
  const chamada = api.mock.calls.find(([c]) => c === caminho)
  return chamada ? JSON.parse(String((chamada[1] as RequestInit).body)) : undefined
}
const corposDa = (api: ReturnType<typeof simularRotas>, caminho: string) =>
  api.mock.calls
    .filter(([c]) => c === caminho)
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)))

beforeEach(() => {
  navegar.push.mockClear()
  navegar.replace.mockClear()
  navegar.refresh.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

const toque = (nome: string | RegExp) => screen.findByRole('button', { name: nome })
async function escrever(
  usuario: ReturnType<typeof userEvent.setup>,
  rotulo: string,
  texto: string,
) {
  await usuario.type(await screen.findByRole('textbox', { name: rotulo }), texto)
  await usuario.click(screen.getByRole('button', { name: 'Enviar' }))
}

describe('a conversa antes de pagar', () => {
  it('vai do tipo de empresa à mensagem pronta e leva à campanha, gravando cada resposta', async () => {
    const usuario = userEvent.setup({ delay: null })
    const achou = previaCom(EMPRESAS, { paraAbordar: 38 })
    const api = simularRotas({
      '/api/cidades': { cidades: [CAMPINAS] },
      '/api/onboarding/previa': (() => {
        let chamadas = 0
        return () =>
          Response.json({
            previa:
              chamadas++ === 0
                ? achou
                : {
                    ...achou,
                    mensagem: {
                      empresa: 'Navalha de Ouro',
                      texto: 'Oi! Vi que a barbearia…',
                      estilo: 'direto',
                    },
                  },
          })
      })(),
      '/api/onboarding/oferta': {
        trilha: 'sites',
        oferta: 'Criação de sites para empresas',
        nomeDeApresentacao: 'Marcio',
        textoDoPerfil: 'Sou Marcio.',
        precoAPartirDeCentavos: null,
        estilos: ['direto'],
      },
      '/api/onboarding/concluir': { destino: '/campanhas' },
    })
    render(<Fluxo inicial={NOVA} />)

    expect(
      screen.getByText(
        'Oi! Eu sou a assistente do PJ Closer. Que tipo de empresa você quer como cliente?',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '10')
    await usuario.click(await toque('Barbearia'))

    expect(await screen.findByText('Em que cidade?')).toBeInTheDocument()
    await escrever(usuario, 'Cidade ou CEP', 'campinas')
    // A cidade escrita vira a da lista; o Google recebe a cidade escolhida.
    expect(await screen.findByText('Achei')).toBeInTheDocument()
    expect(screen.getByText('38')).toBeInTheDocument()
    expect(screen.getByText('barbearias em Campinas, todas com telefone')).toBeInTheDocument()
    expect(corpoDa(api, '/api/onboarding/previa')).toEqual({
      acao: 'buscar',
      fonte: 'google',
      nicho: 'Barbearia',
      cidade: CAMPINAS,
    })

    // O aceite dos termos é um balão com os links e o toque "Aceito"; o primeiro é o cadastro.
    expect(screen.getByRole('link', { name: 'Termos de uso' })).toHaveAttribute('href', '/termos')
    expect(screen.getByRole('link', { name: 'Política de privacidade' })).toHaveAttribute(
      'href',
      '/privacidade',
    )
    await usuario.click(await toque('Aceito'))
    expect(await screen.findByText('O que você vende para elas?')).toBeInTheDocument()
    expect(corpoDa(api, '/api/onboarding/termos')).toEqual({
      aceito: true,
      versaoDosTermos: VERSAO_DOS_TERMOS,
      versaoDaPolitica: VERSAO_DA_POLITICA,
    })

    // A resposta vale como aceite da responsabilidade pela oferta (a linha no balão).
    expect(
      screen.getByText(/Respondendo, você confirma que responde pelo que oferece/),
    ).toBeInTheDocument()
    await usuario.click(await toque('Sites'))
    expect(await screen.findByText('Pronto. É assim que vou abordar as 38:')).toBeInTheDocument()
    expect(corpoDa(api, '/api/onboarding/oferta')).toEqual({
      trilha: 'sites',
      responsabilidade: { aceito: true, versao: VERSAO_DA_RESPONSABILIDADE },
    })
    expect(await screen.findByText('Oi! Vi que a barbearia…')).toBeInTheDocument()
    expect(corposDa(api, '/api/onboarding/previa').at(-1)).toEqual({
      acao: 'mensagem',
      estilo: 'direto',
    })

    await usuario.click(screen.getByRole('button', { name: 'Ver minha campanha' }))
    await waitFor(() => expect(navegar.push).toHaveBeenCalledWith('/campanhas'))
    expect(api.mock.calls.some(([caminho]) => caminho === '/api/onboarding/concluir')).toBe(true)
  })

  it('quem já tinha aceitado uma versão antiga aceita a nova sem contar outro cadastro', async () => {
    const usuario = userEvent.setup({ delay: null })
    simularRotas({})
    render(
      <Fluxo
        inicial={{
          ...NOVA,
          passo: 'empresas',
          jaAceitouOsTermos: true,
          previa: previaCom(EMPRESAS),
        }}
      />,
    )
    await usuario.click(await toque('Aceito'))
    expect(await screen.findByText('O que você vende para elas?')).toBeInTheDocument()
  })

  it('a busca que falha mostra o balão vermelho e "Tentar de novo" repete a mesma busca', async () => {
    const usuario = userEvent.setup({ delay: null })
    let tentativas = 0
    const api = simularRotas({
      '/api/cidades': { cidades: [CAMPINAS] },
      '/api/onboarding/previa': () =>
        tentativas++ === 0
          ? Response.json({ erro: 'fora' }, { status: 502 })
          : Response.json({ previa: previaCom(EMPRESAS) }),
    })
    render(<Fluxo inicial={NOVA} />)
    await usuario.click(await toque('Barbearia'))
    await escrever(usuario, 'Cidade ou CEP', 'Campinas')

    expect(
      await screen.findByText('Não consegui buscar agora. Vamos tentar de novo?'),
    ).toBeInTheDocument()
    // A cidade respondida continua na conversa (quadro 07).
    expect(screen.getByText('Campinas')).toBeInTheDocument()
    await usuario.click(await toque('Tentar de novo'))
    expect(await screen.findByText('Achei')).toBeInTheDocument()
    expect(corposDa(api, '/api/onboarding/previa')).toHaveLength(2)
    expect(corposDa(api, '/api/onboarding/previa')[1]).toEqual(
      corposDa(api, '/api/onboarding/previa')[0],
    )
  })

  it('poucas: sugere outra cidade e "Seguir com 4" fica com as que vieram', async () => {
    const usuario = userEvent.setup({ delay: null })
    simularRotas({})
    render(
      <Fluxo
        inicial={{
          ...NOVA,
          passo: 'empresas',
          previa: previaCom(EMPRESAS.slice(0, 4), { cidade: 'Vinhedo' }),
        }}
      />,
    )
    expect(
      screen.getByText('Achei só 4 por lá. Quer tentar uma cidade maior por perto?'),
    ).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Cidade ou CEP' })).toBeInTheDocument()
    await usuario.click(await toque('Seguir com 4'))
    expect(await screen.findByText('Achei')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aceito' })).toBeInTheDocument()
  })

  it('a cidade com o mesmo nome em mais de um estado: a assistente pergunta qual', async () => {
    const usuario = userEvent.setup({ delay: null })
    const SAO_JOSE_SC = { codigo: '8327', nome: 'São José', uf: 'SC' }
    const SAO_JOSE_RN = { codigo: '1879', nome: 'São José', uf: 'RN' }
    const api = simularRotas({
      '/api/cidades': { cidades: [SAO_JOSE_SC, SAO_JOSE_RN] },
      '/api/onboarding/previa': { previa: previaCom(EMPRESAS, { cidade: 'São José' }) },
    })
    render(<Fluxo inicial={NOVA} />)
    await usuario.click(await toque('Barbearia'))
    await escrever(usuario, 'Cidade ou CEP', 'São José')
    expect(await screen.findByText('Achei mais de uma. Qual delas?')).toBeInTheDocument()
    await usuario.click(await toque('São José, SC'))
    expect(await screen.findByText('Achei')).toBeInTheDocument()
    expect(corpoDa(api, '/api/onboarding/previa')).toMatchObject({ cidade: SAO_JOSE_SC })
  })

  it('o que a pessoa escreve vira a oferta; sem nome no login, a assistente pergunta como se apresenta', async () => {
    const usuario = userEvent.setup({ delay: null })
    let pedidos = 0
    const api = simularRotas({
      '/api/onboarding/oferta': () =>
        pedidos++ === 0
          ? Response.json(
              {
                erro: 'Diga como você se apresenta.',
                campos: { apresentacao: 'Diga como você se apresenta.' },
              },
              { status: 422 },
            )
          : Response.json({
              trilha: 'outra',
              oferta: 'Fotos de pratos',
              nomeDeApresentacao: 'Ana',
              textoDoPerfil: 'Sou Ana.',
              precoAPartirDeCentavos: null,
              estilos: ['direto'],
            }),
    })
    render(
      <Fluxo
        inicial={{
          ...NOVA,
          passo: 'oferta',
          aceitouOsTermos: true,
          jaAceitouOsTermos: true,
          previa: previaCom(EMPRESAS),
        }}
      />,
    )
    await escrever(usuario, 'O que você vende', 'Fotos de pratos')
    expect(
      await screen.findByText('E como você se apresenta para as empresas? Só o seu nome.'),
    ).toBeInTheDocument()
    await escrever(usuario, 'Seu nome', 'Ana')
    expect(await screen.findByText(/É assim que vou abordar/)).toBeInTheDocument()
    expect(corposDa(api, '/api/onboarding/oferta')).toEqual([
      {
        oferta: 'Fotos de pratos',
        responsabilidade: { aceito: true, versao: VERSAO_DA_RESPONSABILIDADE },
      },
      {
        oferta: 'Fotos de pratos',
        apresentacao: 'Ana',
        responsabilidade: { aceito: true, versao: VERSAO_DA_RESPONSABILIDADE },
      },
    ])
  })
})

describe('o "Mudar" da mensagem pronta', () => {
  it('outro tom grava o estilo e a assistente escreve de novo nele', async () => {
    const usuario = userEvent.setup({ delay: null })
    const comMensagem = previaCom(EMPRESAS, {
      mensagem: { empresa: 'Navalha de Ouro', texto: 'Oi! Mensagem direta.', estilo: 'direto' },
    })
    const api = simularRotas({
      '/api/onboarding/estilos': { estilos: ['consultivo'], precoAPartirDeCentavos: null },
      '/api/onboarding/previa': {
        previa: {
          ...comMensagem,
          mensagem: {
            empresa: 'Navalha de Ouro',
            texto: 'Oi! Mensagem consultiva.',
            estilo: 'consultivo',
          },
        },
      },
    })
    render(
      <Fluxo
        inicial={{
          ...NOVA,
          passo: 'estilo',
          aceitouOsTermos: true,
          jaAceitouOsTermos: true,
          aceitouAResponsabilidade: true,
          trilha: 'sites',
          respostas: { oferta: 'Sites' },
          estilos: ['direto'],
          previa: comMensagem,
        }}
      />,
    )
    expect(screen.getByText('Oi! Mensagem direta.')).toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: /Mudar/ }))
    expect(await toque('Tom consultivo')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tom direto' })).not.toBeInTheDocument()
    await usuario.click(await toque('Tom consultivo'))

    expect(await screen.findByText('Oi! Mensagem consultiva.')).toBeInTheDocument()
    expect(corpoDa(api, '/api/onboarding/estilos')).toEqual({ estilos: ['consultivo'] })
    expect(corposDa(api, '/api/onboarding/previa').at(-1)).toEqual({
      acao: 'mensagem',
      estilo: 'consultivo',
    })
  })
})

describe('a conversa depois de pagar', () => {
  const PAGA: SituacaoDoOnboarding = {
    ...NOVA,
    concluido: true,
    passo: 'contato',
    assinaturaPaga: true,
    aceitouOsTermos: true,
    emailDoLogin: 'ana@exemplo.com',
  }

  it('pagou: conectar o número primeiro, em /numero', async () => {
    const usuario = userEvent.setup({ delay: null })
    simularRotas({})
    render(<Fluxo inicial={{ ...PAGA, pagou: true }} />)
    expect(
      screen.getByText('Pagamento confirmado! Falta só conectar o seu WhatsApp.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Onde te aviso/)).not.toBeInTheDocument()
    await usuario.click(screen.getByRole('button', { name: 'Conectar agora' }))
    expect(navegar.push).toHaveBeenCalledWith('/numero')
  })

  it('a conta isenta não ouve "Pagamento confirmado!"', () => {
    render(<Fluxo inicial={PAGA} />)
    expect(
      screen.getByText('Tudo certo por aqui! Falta só conectar o seu WhatsApp.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Pagamento confirmado/)).not.toBeInTheDocument()
  })

  it('com o número conectado: onde avisar e os dias e o horário, gravados juntos, e o Início', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularRotas({})
    render(<Fluxo inicial={{ ...PAGA, numeroConectado: true }} />)
    expect(
      screen.getByText(/Número conectado! Onde te aviso quando uma empresa se interessar\?/),
    ).toBeInTheDocument()
    expect(screen.getByText(/Também aviso no e-mail ana@exemplo.com/)).toBeInTheDocument()

    await escrever(usuario, 'Seu WhatsApp com DDD', '1234')
    expect(await screen.findByText(/não parece um celular/)).toBeInTheDocument()
    await escrever(usuario, 'Seu WhatsApp com DDD', '11 91234-5678')
    expect(await screen.findByText('(11) 91234-5678')).toBeInTheDocument()

    await usuario.click(await toque('De segunda a sexta, das 9h às 18h'))
    expect(await screen.findByText(/Pronto. Agora é comigo/)).toBeInTheDocument()
    expect(corpoDa(api, '/api/onboarding/contato')).toEqual({
      whatsappPessoal: '11 91234-5678',
      janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
    })
    await usuario.click(screen.getByRole('button', { name: 'Ir para o Início' }))
    expect(navegar.push).toHaveBeenCalledWith('/inicio')
  })

  it('só no e-mail e outros dias: grava sem WhatsApp, com a janela escolhida', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularRotas({})
    render(<Fluxo inicial={{ ...PAGA, numeroConectado: true }} />)
    await usuario.click(await toque('Só no e-mail'))
    await usuario.click(await toque('Escolher outros'))
    await usuario.click(await toque('Sáb'))
    await usuario.selectOptions(screen.getByLabelText('Termina às'), '1200')
    await usuario.click(screen.getByRole('button', { name: 'Pronto' }))
    expect(await screen.findByText(/Pronto. Agora é comigo/)).toBeInTheDocument()
    expect(corpoDa(api, '/api/onboarding/contato')).toEqual({
      whatsappPessoal: null,
      janela: { dias: [1, 2, 3, 4, 5, 6], inicioMinutos: 540, fimMinutos: 1200 },
    })
  })

  it('com tudo feito (conexão), vai para o número', async () => {
    render(<Fluxo inicial={{ ...PAGA, passo: 'conexao' }} />)
    await waitFor(() => expect(navegar.replace).toHaveBeenCalledWith('/numero'))
  })

  it('página velha restaurada pelo roteador: pede a atual ao servidor', () => {
    const primeira = render(<Fluxo inicial={NOVA} versao="v1" />)
    expect(navegar.refresh).not.toHaveBeenCalled()
    primeira.unmount()
    render(<Fluxo inicial={NOVA} versao="v1" />)
    expect(navegar.refresh).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole('status', { name: 'Carregando de onde você parou…' }),
    ).toBeInTheDocument()
  })
})

describe('a cidade escrita', () => {
  const SANTO_ANDRE_SP = { codigo: '7075', nome: 'Santo André', uf: 'SP' }
  const SANTO_ANDRE_PB = { codigo: '2187', nome: 'Santo André', uf: 'PB' }
  const SANTO_ANTONIO = { codigo: '1234', nome: 'Santo Antônio', uf: 'RN' }

  it('o nome que bate com uma só serve, sem acento nem caixa; o estado escrito desempata', () => {
    expect(resolverCidade('santo andre', [SANTO_ANDRE_SP, SANTO_ANTONIO])).toEqual({
      tipo: 'cidade',
      cidade: SANTO_ANDRE_SP,
    })
    expect(resolverCidade('Santo André, PB', [SANTO_ANDRE_SP, SANTO_ANDRE_PB])).toEqual({
      tipo: 'cidade',
      cidade: SANTO_ANDRE_PB,
    })
  })

  it('o mesmo nome em mais de um estado pede a escolha; nada na lista busca pelo nome escrito', () => {
    expect(resolverCidade('Santo André', [SANTO_ANDRE_SP, SANTO_ANDRE_PB])).toEqual({
      tipo: 'escolher',
      opcoes: [SANTO_ANDRE_SP, SANTO_ANDRE_PB],
    })
    expect(resolverCidade(' Vila Nova ', [])).toEqual({ tipo: 'texto', texto: 'Vila Nova' })
  })
})

describe('novo aceite dos termos', () => {
  it('mostra o essencial dos termos, sem reembolso nem contato pessoal', () => {
    render(<NovoAceiteDosTermos />)
    expect(
      screen.getByText('Assinatura mensal sem fidelidade, ou anual por 12 meses.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: ACEITE_DOS_TERMOS })).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/dinheiro de volta|reembolso/i)
  })

  it('termos novos para quem já usa: aceita e volta ao início', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularRotas({ '/api/onboarding/termos': { aceites: [] } })
    render(<NovoAceiteDosTermos />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Os termos do PJ Closer mudaram',
    )
    await usuario.click(screen.getByRole('checkbox', { name: ACEITE_DOS_TERMOS }))
    await usuario.click(screen.getByRole('button', { name: 'Aceito e quero continuar' }))
    await waitFor(() => expect(navegar.replace).toHaveBeenCalledWith('/inicio'))
    expect(corpoDa(api, '/api/onboarding/termos')).toMatchObject({ aceito: true })
  })

  it('depois do aceite volta ao caminho que abriu, só se for deste site', () => {
    expect(destinoDepoisDoAceite('/conversas?c=abc')).toBe('/conversas?c=abc')
    for (const voltar of [
      null,
      '//evil.com',
      '/\\evil.com',
      '/\t/evil.com',
      '/\n/evil.com',
      '/\t\\evil.com',
      '/x\\evil.com',
      'https://evil.com/x',
      '/comecar',
      '/comecar?voltar=/x',
    ]) {
      expect(destinoDepoisDoAceite(voltar), String(voltar)).toBe('/inicio')
    }
  })

  it('aceita e vai ao destino do link', async () => {
    const usuario = userEvent.setup({ delay: null })
    simularRotas({ '/api/onboarding/termos': { aceites: [] } })
    render(<NovoAceiteDosTermos voltar="/conversas?c=abc" />)
    await usuario.click(screen.getByRole('checkbox', { name: ACEITE_DOS_TERMOS }))
    await usuario.click(screen.getByRole('button', { name: 'Aceito e quero continuar' }))
    await waitFor(() => expect(navegar.replace).toHaveBeenCalledWith('/conversas?c=abc'))
  })

  it('não oferece cancelar a assinatura', () => {
    simularRotas({})
    render(<NovoAceiteDosTermos />)
    expect(screen.queryByRole('button', { name: /cancelar/i })).not.toBeInTheDocument()
  })
})

describe('WhatsApp pessoal e janela (validação da tela)', () => {
  const base = {
    whatsappPessoal: '(11) 91234-5678',
    dias: [1, 2, 3, 4, 5],
    inicio: '540',
    fim: '1080',
  }
  const erros = (valores: typeof base) => {
    const lido = esquemaDoContato.safeParse(valores)
    return lido.success
      ? {}
      : Object.fromEntries(lido.error.issues.map((i) => [i.path[0], i.message]))
  }

  it('aceita o padrão de segunda a sexta, das 9h às 18h', () => {
    expect(erros(base)).toEqual({})
  })

  it('o WhatsApp para avisos é opcional, mas, se informado, precisa ser um celular válido', () => {
    expect(erros({ ...base, whatsappPessoal: '' })).toEqual({})
    for (const numero of ['(11) 3333-4444', '91234-5678', '(20) 91234-5678']) {
      expect(erros({ ...base, whatsappPessoal: numero }), numero).toHaveProperty('whatsappPessoal')
    }
  })

  it('recusa nenhum dia, fim antes do início e janela com menos de uma hora', () => {
    expect(erros({ ...base, dias: [] })).toEqual({ dias: 'Escolha pelo menos um dia.' })
    expect(erros({ ...base, inicio: '1080', fim: '540' })).toHaveProperty('fim')
    expect(erros({ ...base, inicio: '600', fim: '600' })).toEqual({
      fim: 'A janela precisa ter pelo menos 1 hora.',
    })
  })
})

describe('exemplos de mensagem por estilo', () => {
  it('seguem as regras fixas do agente: primeira pessoa, só nicho e cidade', () => {
    for (const estilo of IDS_DOS_ESTILOS) {
      const exemplo = exemploDoEstilo(estilo, 'Ana, da Exemplo Web')
      expect(exemplo, estilo).toMatch(/(Aqui é|Meu nome é) Ana, da Exemplo Web\./)
      expect(exemplo, estilo).not.toMatch(/google|avalia/i)
      expect(contemLink(exemplo), estilo).toBe(false)
      expect(negaSerAutomatizado(exemplo), estilo).toBe(false)
      expect(fingeConhecerOLead(exemplo), estilo).toBe(false)
      expect(prometeResultado(exemplo), estilo).toBe(false)
    }
    expect(new Set(IDS_DOS_ESTILOS.map((estilo) => exemploDoEstilo(estilo, 'Ana'))).size).toBe(4)
  })

  it('sem trilha, os exemplos são os de sites', () => {
    for (const estilo of IDS_DOS_ESTILOS) {
      expect(exemploDoEstilo(estilo, 'Ana', null)).toBe(exemploDoEstilo(estilo, 'Ana', 'sites'))
      expect(exemploDoEstilo(estilo, 'Ana')).toBe(exemploDoEstilo(estilo, 'Ana', 'sites'))
    }
  })

  it('fora da trilha de sites, a falta de site nunca é o motivo do contato', () => {
    for (const trilha of ['marketing', 'outra'] as const) {
      const exemplos = IDS_DOS_ESTILOS.map((estilo) => exemploDoEstilo(estilo, 'Ana', trilha))
      expect(new Set(exemplos).size, trilha).toBe(4)
      for (const exemplo of exemplos) {
        expect(exemplo, trilha).toMatch(/(Aqui é|Meu nome é) Ana\./)
        expect(exemplo, trilha).not.toMatch(/\bsites?\b/i)
        expect(contemLink(exemplo), trilha).toBe(false)
        expect(negaSerAutomatizado(exemplo), trilha).toBe(false)
        expect(fingeConhecerOLead(exemplo), trilha).toBe(false)
        expect(prometeResultado(exemplo), trilha).toBe(false)
      }
    }
  })
})

describe('textos do número', () => {
  it('formata telefone, hora e janela como gente fala', () => {
    expect(formatarTelefone('5511912345678')).toBe('(11) 91234-5678')
    expect(formatarTelefone('551133334444')).toBe('(11) 3333-4444')
    expect(formatarTelefone(null)).toBe('')
    expect(formatarHora(540)).toBe('9h')
    expect(formatarHora(570)).toBe('9h30')
    expect(descreverJanela({ dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 })).toBe(
      'de segunda a sexta, das 9h às 18h',
    )
    expect(descreverJanela({ dias: [6, 1, 3], inicioMinutos: 480, fimMinutos: 720 })).toBe(
      'seg, qua e sáb, das 8h às 12h',
    )
    expect(descreverJanela({ dias: [2], inicioMinutos: 480, fimMinutos: 720 })).toBe(
      'terça, das 8h às 12h',
    )
    expect(descreverJanela({ dias: [5, 6], inicioMinutos: 480, fimMinutos: 720 })).toBe(
      'sex e sáb, das 8h às 12h',
    )
  })
})
