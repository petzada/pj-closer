import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AssinaturaNaTela } from '@/app/api/assinatura/_lib/visao'
import type { VendedorNaTela } from '@/lib/vendedores'
import { medidorDoVendedor } from '@shared/agente/ensino'
import { SecoesDaConta, diasCurtos } from './secoes'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))

const AVISOS = {
  whatsappPessoal: '5511912345678',
  janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
}

const PRINCIPAL: VendedorNaTela = {
  id: 'conta-a',
  nome: 'Sites e sistemas',
  papel: 'principal',
  criando: false,
  numero: 'conectado',
  telefone: '5511988887777',
  motivoDaPausa: null,
  cobranca: null,
}

const ADICIONAL: VendedorNaTela = {
  id: 'v2',
  nome: 'Tráfego pago',
  papel: 'adicional',
  criando: false,
  numero: 'pausado',
  telefone: '5511977776666',
  motivoDaPausa: 'usuario',
  cobranca: {
    adicionalId: 'ad2',
    origem: 'paga',
    estado: 'ativo',
    meio: 'cartao',
    precoCentavos: 3_700,
    periodoAte: Date.UTC(2027, 0, 6, 15),
    proximaCobrancaEm: Date.UTC(2027, 0, 6, 15),
    novaTentativaEm: null,
    leituraAte: null,
    reativarAte: null,
    finalDoCartao: null,
    canceladoEm: null,
  },
}

const VENDEDORES = { lista: [PRINCIPAL], oferta: null, assinaturaParada: false }

/** Simula as rotas: cada caminho devolve a resposta combinada. */
function simularApi(rotas: Record<string, { corpo: unknown; status?: number }>) {
  const api = vi.fn(async (...[caminho]: [string, RequestInit?]) => {
    const rota = rotas[caminho]
    return Response.json(rota?.corpo ?? {}, { status: rota?.status ?? 200 })
  })
  vi.stubGlobal('fetch', api)
  return api
}

const corpoDoPedido = (api: ReturnType<typeof simularApi>, indice = 0) =>
  JSON.parse(String(api.mock.calls[indice]?.[1]?.body))

const ASSINATURA: AssinaturaNaTela = {
  situacao: 'ativa',
  rotulo: 'Ativa',
  tom: 'sucesso',
  explicacao: 'Sua assinatura está em dia e o PJ Closer está funcionando normalmente.',
  precoCentavos: 9_700,
  ciclo: 'mensal',
  parcelasDoUltimoPagamento: 1,
  meio: 'cartao',
  cancelada: false,
  proximoVencimentoEm: Date.UTC(2026, 11, 11, 15, 0, 0),
  acessoAte: null,
  novaTentativaEm: null,
  leituraAte: null,
  diasDeLeitura: null,
  desconexaoEm: null,
  reservaAte: null,
  garantiaAte: null,
  podeCancelar: true,
  podeAssinar: false,
}

const USUARIO = { nome: 'Ana Souza', email: 'ana@exemplo.com', imagem: null }

function Conta({
  assinatura = ASSINATURA,
  vendedores = VENDEDORES,
  ensino = null,
}: {
  ensino?: Parameters<typeof SecoesDaConta>[0]['ensino']
  assinatura?: AssinaturaNaTela
  vendedores?: Parameters<typeof SecoesDaConta>[0]['vendedores']
}) {
  return (
    <SecoesDaConta
      usuario={USUARIO}
      avisos={AVISOS}
      vendedores={vendedores}
      assinatura={assinatura}
      historico={[]}
      ensino={ensino}
    />
  )
}

/** Toca na linha da seção e devolve a folha que subiu. */
async function abrir(usuario: ReturnType<typeof userEvent.setup>, linha: RegExp) {
  await usuario.click(screen.getByRole('button', { name: linha }))
  return screen.findByRole('dialog')
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.location.hash = ''
})

describe('conta: seções em linhas que abrem folhas', () => {
  it('mostra quem é a pessoa e o estado atual de cada seção, na ordem aprovada', () => {
    render(<Conta />)

    expect(screen.getByText('Ana Souza')).toBeInTheDocument()
    expect(screen.getByText('ana@exemplo.com')).toBeInTheDocument()
    const linhas = screen.getAllByRole('button').map((linha) => linha.textContent)
    // Oferta, estilos e horário saíram da Conta: ficam na página de cada vendedor.
    expect(linhas).toEqual(['AssinaturaAtiva', 'Avisos(11) 91234-5678', 'Sair da conta'])
    expect(screen.getByRole('link', { name: /Sites e sistemas/ })).toHaveAttribute(
      'href',
      '/vendedores/conta-a',
    )
    expect(screen.getByText('Vem com a assinatura')).toBeInTheDocument()
    // Chave de lançamento desligada: nada oferece contratar.
    expect(screen.queryByText(/Contratar mais um vendedor/)).toBeNull()
  })

  it('os dias de envio cabem em poucas letras', () => {
    const janela = { inicioMinutos: 540, fimMinutos: 1080 }
    expect(diasCurtos({ ...janela, dias: [1, 2, 3, 4, 5] })).toBe('Seg a sex')
    expect(diasCurtos({ ...janela, dias: [1, 3, 5] })).toBe('Seg, qua e sex')
    expect(diasCurtos({ ...janela, dias: [1, 2, 4, 6] })).toBe('4 dias')
  })

  it('mostra onde chegam os avisos; o outro WhatsApp é opcional e pode ser apagado', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularApi({
      '/api/conta/contato': {
        status: 200,
        corpo: {
          whatsappPessoal: null,
          janela: { dias: [1, 2, 3, 4, 5, 6], inicioMinutos: 540, fimMinutos: 1080 },
        },
      },
    })
    render(<Conta />)

    const folha = await abrir(usuario, /^Avisos/)
    expect(within(folha).getByText('ana@exemplo.com')).toBeInTheDocument()
    expect(within(folha).getByText(/na conversa “Você”/)).toBeInTheDocument()

    const campo = within(folha).getByLabelText('Outro WhatsApp para avisos (opcional)')
    expect(campo).toHaveValue('(11) 91234-5678')
    await usuario.clear(campo)
    await usuario.click(within(folha).getByRole('button', { name: 'Salvar avisos' }))

    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    expect(api.mock.calls[0]?.[0]).toBe('/api/conta/contato')
    expect(corpoDoPedido(api)).toEqual({
      whatsappPessoal: null,
      janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: /^Avisos/ })).toHaveTextContent(/^Avisos$/)
  })

  it('vendedores e cobranças: remove o adicional pago com confirmação e oferta a contratação', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularApi({ '/api/adicionais/ad2/cancelar': { corpo: { ok: true } } })
    render(
      <Conta
        vendedores={{
          lista: [PRINCIPAL, ADICIONAL],
          oferta: { tipo: 'linha', vagasLivres: 1 },
          assinaturaParada: false,
        }}
      />,
    )

    // O estado vai em palavra, e a cobrança diz o preço, o meio e a próxima data.
    expect(screen.getByText('Pausado')).toBeInTheDocument()
    expect(screen.getByText('R$ 37 por mês · Cartão de crédito')).toBeInTheDocument()
    expect(screen.getByText('Próxima cobrança 06/01')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Contratar mais um vendedor/ })).toHaveAttribute(
      'href',
      '/vendedores/contratar',
    )

    await usuario.click(screen.getByRole('button', { name: 'Remover vendedor' }))
    const janela = await screen.findByRole('alertdialog')
    expect(within(janela).getByText(/Ele funciona até 06\/01/)).toBeInTheDocument()
    expect(api).not.toHaveBeenCalled()
    await usuario.click(within(janela).getByRole('button', { name: 'Sim, remover' }))
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    expect(api.mock.calls[0]?.[0]).toBe('/api/adicionais/ad2/cancelar')
  })

  it('removido no cartão oferece desfazer; a vaga liberada pela equipe não tem "Remover"', async () => {
    const usuario = userEvent.setup({ delay: null })
    const api = simularApi({ '/api/adicionais/ad2/desfazer-cancelamento': { corpo: { ok: true } } })
    const liberado: VendedorNaTela = {
      ...ADICIONAL,
      id: 'v3',
      nome: 'Embalagens',
      cobranca: { ...ADICIONAL.cobranca!, adicionalId: 'ad3', origem: 'liberada', meio: null },
    }
    const removido: VendedorNaTela = {
      ...ADICIONAL,
      cobranca: { ...ADICIONAL.cobranca!, canceladoEm: Date.UTC(2026, 11, 7) },
    }
    render(
      <Conta
        vendedores={{
          lista: [PRINCIPAL, removido, liberado],
          oferta: { tipo: 'teto' },
          assinaturaParada: false,
        }}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Remover vendedor' })).toBeNull()
    expect(screen.getByText('Removido · funciona até 06/01')).toBeInTheDocument()
    expect(screen.getByText('Sem cobrança')).toBeInTheDocument()
    expect(screen.getByText('Você tem os 3 vendedores que cabem em uma conta.')).toBeInTheDocument()

    await usuario.click(screen.getByRole('button', { name: 'Desfazer a remoção' }))
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    expect(api.mock.calls[0]?.[0]).toBe('/api/adicionais/ad2/desfazer-cancelamento')
  })

  it('"/conta#assinatura" abre a folha da assinatura', async () => {
    window.location.hash = '#assinatura'
    render(<Conta />)

    const folha = await screen.findByRole('dialog')
    expect(within(folha).getByRole('heading', { name: 'Assinatura' })).toBeInTheDocument()
    expect(within(folha).getByText('R$ 97 por mês')).toBeInTheDocument()
    expect(within(folha).getByRole('button', { name: 'Cancelar assinatura' })).toBeInTheDocument()
  })
})

describe('conta: o que seu vendedor sabe', () => {
  const PERFIL = {
    texto: 'Eu faço sites.',
    revisadoEm: 1,
    precoAPartirDeCentavos: 90_000,
    portfolioUrl: 'https://exemplo.com.br',
    respostas: { diferenciais: 'Entrego rápido.' },
    comoEuFalo: null,
    garantia: null,
    condicoes: 'Metade na entrada.',
    materialParaEnviar: null,
    perguntasFrequentes: [{ pergunta: 'Parcela?', resposta: 'Sim.' }],
  }
  const ROTA = '/api/conta/ensino?vendedor=conta-a'

  it('o atalho do medidor abre a folha no campo que falta; salvar manda o texto limpo e sobe o medidor', async () => {
    const medidor = medidorDoVendedor(PERFIL)
    const lido = {
      comoEuFalo: null,
      garantia: null,
      condicoes: PERFIL.condicoes,
      materialParaEnviar: null,
      perguntasFrequentes: PERFIL.perguntasFrequentes,
      medidor,
    }
    const salvo = {
      ...lido,
      garantia: '30 dias para ajustes.',
      medidor: medidorDoVendedor({ ...PERFIL, garantia: '30 dias para ajustes.' }),
    }
    const api = vi.fn(async (...[, opcoes]: [string, RequestInit?]) =>
      Response.json(opcoes?.method === 'PUT' ? salvo : lido),
    )
    vi.stubGlobal('fetch', api)
    const usuario = userEvent.setup()
    render(
      <Conta
        ensino={{
          vendedor: { id: 'conta-a', nome: 'Sites e sistemas' },
          varios: false,
          medidor,
          perguntasAbertas: 2,
        }}
      />,
    )

    expect(screen.getByText('6 de 9')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Não soube responder/ })).toHaveTextContent('2')
    const folha = await abrir(usuario, /Ensinar a garantia/)
    const garantia = await within(folha).findByLabelText('Garantia')
    await waitFor(() => expect(garantia).toHaveFocus())

    // Link fora do material é recusado no campo, antes de ir à rota.
    await usuario.type(garantia, 'Veja em https://exemplo.com.br')
    await usuario.click(within(folha).getByRole('button', { name: 'Salvar o que ele sabe' }))
    expect(await within(folha).findByText(/Tire o link/)).toBeVisible()
    expect(api).toHaveBeenCalledTimes(1)

    await usuario.clear(garantia)
    await usuario.type(garantia, '  30 dias para ajustes.  ')
    await usuario.click(within(folha).getByRole('button', { name: 'Salvar o que ele sabe' }))

    await waitFor(() => expect(screen.getByText('7 de 9')).toBeInTheDocument())
    const [caminho, pedido] = api.mock.calls.at(-1) ?? []
    expect(caminho).toBe(ROTA)
    expect(JSON.parse(String(pedido?.body))).toEqual({
      comoEuFalo: null,
      garantia: '30 dias para ajustes.',
      condicoes: 'Metade na entrada.',
      materialParaEnviar: null,
      perguntasFrequentes: [{ pergunta: 'Parcela?', resposta: 'Sim.' }],
    })
  })
})
