// Rotas de `/api/conta` contra os repositórios reais (D1 em memória), com a IA simulada.
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { criarContaDeTeste } from '@shared/db/testes/isolamento'
import { lerSituacaoDoOnboarding } from '../onboarding/_lib/situacao'
import {
  corpoDe,
  dependenciasDeTeste,
  modeloSimulado,
  pedido,
} from '../onboarding/_lib/testes/apoio'
import { salvarContato } from '../onboarding/_lib/tratadores'
import { redigirOferta, salvarEstilos, salvarOferta, type OfertaNaTela } from './_lib/tratadores'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

const RESPOSTAS = {
  apresentacao: 'Ana, da Exemplo Web',
  oferta: 'Sites institucionais e páginas de agendamento',
  publico: 'Barbearias e salões de beleza',
  preco: 'R$ 800',
  prazo: '',
  portfolio: 'exemplo.com.br/portfolio',
  diferenciais: '',
}
const TEXTO =
  'Ana, da Exemplo Web, cria sites institucionais e páginas de agendamento para barbearias e salões. Os projetos saem a partir de R$ 800.'
const CONTATO = {
  whatsappPessoal: '(11) 91234-5678',
  janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
}

/** Conta com o perfil de oferta já gravado, como sai do onboarding. */
async function contaComPerfil() {
  const conta = await criarContaDeTeste()
  const deps = dependenciasDeTeste(conta)
  await salvarOferta(pedido({ respostas: RESPOSTAS, texto: TEXTO }, 'PUT'), deps)
  return { conta, deps, perfil: repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)) }
}

describe('perfil de oferta na conta', () => {
  it('grava respostas e texto juntos, com nome, preço e portfólio tirados das respostas', async () => {
    const { deps, perfil } = await contaComPerfil()
    const novas = {
      ...RESPOSTAS,
      apresentacao: '  Marcio Tavares  ',
      preco: 'a partir de R$ 1.200',
      prazo: '10 dias úteis',
      portfolio: '',
    }
    const texto = TEXTO.replace('R$ 800', 'R$ 1.200')

    const resposta = await salvarOferta(pedido({ respostas: novas, texto }, 'PUT'), {
      ...deps,
      agora: deps.agora + 1_000,
    })
    expect(resposta.status).toBe(200)
    expect(await corpoDe<OfertaNaTela>(resposta)).toMatchObject({
      texto,
      precoAPartirDeCentavos: 120_000,
      portfolioUrl: null,
      revisarTexto: false,
      respostas: { apresentacao: 'Marcio Tavares', prazo: '10 dias úteis' },
    })
    expect(await perfil.obter()).toMatchObject({
      nomeDeApresentacao: 'Marcio Tavares',
      texto,
      precoAPartirDeCentavos: 120_000,
      portfolioUrl: null,
      revisadoEm: deps.agora + 1_000,
      respostas: { ...novas, apresentacao: 'Marcio Tavares' },
    })
    // O que o agente lê já é o perfil novo.
    expect(await perfil.paraOAgente()).toMatchObject({
      nomeDeApresentacao: 'Marcio Tavares',
      precoAPartirDeCentavos: 120_000,
    })
  })

  it('avisa quando o preço mudou ou ficou em branco e o texto ainda cita o valor antigo', async () => {
    const { deps } = await contaComPerfil()
    const resposta = await salvarOferta(
      pedido({ respostas: { ...RESPOSTAS, preco: 'R$ 1.200' }, texto: TEXTO }, 'PUT'),
      deps,
    )
    expect(await corpoDe<OfertaNaTela>(resposta)).toMatchObject({
      precoAPartirDeCentavos: 120_000,
      revisarTexto: true,
    })

    const semPreco = await salvarOferta(
      pedido({ respostas: { ...RESPOSTAS, preco: '' }, texto: TEXTO }, 'PUT'),
      deps,
    )
    expect(semPreco.status).toBe(200)
    expect(await corpoDe<OfertaNaTela>(semPreco)).toMatchObject({
      precoAPartirDeCentavos: null,
      revisarTexto: true,
    })
  })

  it('aponta a pergunta com problema e o texto inválido, sem gravar nada', async () => {
    const { deps, perfil } = await contaComPerfil()
    const antes = await perfil.obter()

    const semOferta = await salvarOferta(
      pedido({ respostas: { ...RESPOSTAS, oferta: ' ', preco: 'barato' }, texto: TEXTO }, 'PUT'),
      deps,
    )
    expect(semOferta.status).toBe(422)
    expect((await corpoDe<{ campos: Record<string, string> }>(semOferta)).campos).toEqual({
      'respostas.oferta': 'Responda esta pergunta para continuar.',
      'respostas.preco': 'Informe um valor em reais, por exemplo R$ 800.',
    })

    const comLink = await salvarOferta(
      pedido({ respostas: RESPOSTAS, texto: `${TEXTO} www.exemplo.com.br` }, 'PUT'),
      deps,
    )
    expect(comLink.status).toBe(422)
    expect((await corpoDe<{ campos: Record<string, string> }>(comLink)).campos).toHaveProperty(
      'texto',
    )

    // Faltou uma pergunta no pedido, ou veio uma que não existe: recusa.
    const incompletas = Object.fromEntries(
      Object.entries(RESPOSTAS).filter(([id]) => id !== 'prazo'),
    )
    for (const respostas of [incompletas, { ...RESPOSTAS, cpf: '123' }]) {
      const recusa = await salvarOferta(pedido({ respostas, texto: TEXTO }, 'PUT'), deps)
      expect(recusa.status).toBe(422)
    }
    expect(await perfil.obter()).toEqual(antes)
  })

  it('a IA redige com as respostas da tela, sem gravar nada', async () => {
    const { deps, perfil } = await contaComPerfil()
    const antes = await perfil.obter()
    const ia = modeloSimulado('Texto novo, escrito pela IA com as respostas da tela, sem links.')
    const comIa = { ...deps, modelo: () => ia.modelo }

    const resposta = await redigirOferta(
      pedido({ respostas: { ...RESPOSTAS, publico: 'Clínicas de estética' } }),
      comIa,
    )
    expect(resposta.status).toBe(200)
    expect((await corpoDe(resposta)).texto).toMatch(/^Texto novo/)
    expect(ia.pedidos[0].mensagens[0].texto).toContain('Clínicas de estética')
    expect(await perfil.obter()).toEqual(antes)

    // Respostas com problema nem chegam à IA.
    const invalida = await redigirOferta(
      pedido({ respostas: { ...RESPOSTAS, apresentacao: '' } }),
      comIa,
    )
    expect(invalida.status).toBe(422)
    expect(ia.pedidos).toHaveLength(1)
  })

  it('IA fora do ar vira mensagem com saída, sem detalhe técnico', async () => {
    const { deps } = await contaComPerfil()
    const silencio = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ia = modeloSimulado(TEXTO)
    ia.falhar()
    const resposta = await redigirOferta(pedido({ respostas: RESPOSTAS }), {
      ...deps,
      modelo: () => ia.modelo,
    })
    expect(resposta.status).toBe(503)
    expect((await corpoDe(resposta)).erro).toMatch(/escreva você mesmo/)
    silencio.mockRestore()
  })
})

describe('oferta mudada na conta (#210)', () => {
  it('com ou sem trilha, grava a oferta nova sem chamar a IA', async () => {
    for (const trilha of [null, 'outra'] as const) {
      const { deps, perfil } = await contaComPerfil()
      if (trilha) await perfil.salvarTrilha(trilha, deps.agora)
      const ia = modeloSimulado(TEXTO)
      const resposta = await salvarOferta(
        pedido({ respostas: { ...RESPOSTAS, oferta: 'Suplementos' }, texto: TEXTO }, 'PUT'),
        { ...deps, modelo: () => ia.modelo },
      )
      expect(resposta.status, String(trilha)).toBe(200)
      expect(ia.pedidos, String(trilha)).toHaveLength(0)
      expect((await perfil.obter())?.respostas.oferta, String(trilha)).toBe('Suplementos')
      expect((await perfil.oferta()).trilhaEscolhida, String(trilha)).toBe(trilha)
    }
  })

  it('a criação do vendedor manda a trilha junto e ela é gravada com a oferta', async () => {
    const { deps, perfil } = await contaComPerfil()
    const resposta = await salvarOferta(
      pedido({ respostas: RESPOSTAS, texto: TEXTO, trilha: 'outra' }, 'PUT'),
      deps,
    )
    expect(resposta.status).toBe(200)
    expect((await perfil.oferta()).trilhaEscolhida).toBe('outra')

    const invalida = await salvarOferta(
      pedido({ respostas: RESPOSTAS, texto: TEXTO, trilha: 'inventada' }, 'PUT'),
      deps,
    )
    expect(invalida.status).toBe(422)
  })
})

describe('estilos na conta', () => {
  it('troca os estilos sem repetir e recusa lista vazia ou estilo desconhecido', async () => {
    const { deps, perfil } = await contaComPerfil()

    const resposta = await salvarEstilos(
      pedido({ estilos: ['formal', 'direto', 'formal'] }, 'PUT'),
      deps,
    )
    expect(await corpoDe(resposta)).toEqual({ estilos: ['formal', 'direto'] })
    expect((await perfil.obter())?.estilos).toEqual(['formal', 'direto'])

    for (const estilos of [[], ['agressivo']]) {
      expect((await salvarEstilos(pedido({ estilos }, 'PUT'), deps)).status).toBe(422)
    }
    expect((await perfil.obter())?.estilos).toEqual(['formal', 'direto'])
    // O texto e o preço não são tocados.
    expect(await perfil.obter()).toMatchObject({ texto: TEXTO, precoAPartirDeCentavos: 80_000 })
  })
})

describe('contato na conta (depois do onboarding)', () => {
  async function contaPronta() {
    const c = await contaComPerfil()
    const contas = repositorioDeContas(c.deps.d1, c.conta)
    await salvarContato(pedido(CONTATO, 'PUT'), c.deps)
    await contas.avancarOnboarding('concluido', c.deps.agora)
    return { ...c, contas }
  }

  it('troca o WhatsApp pessoal e a janela sem mexer no onboarding concluído', async () => {
    const { deps, conta, contas } = await contaPronta()
    const resposta = await salvarContato(
      pedido(
        {
          whatsappPessoal: '21 99876-5432',
          janela: { dias: [6, 1], inicioMinutos: 480, fimMinutos: 720 },
        },
        'PUT',
      ),
      { ...deps, agora: deps.agora + 1_000 },
    )
    expect(resposta.status).toBe(200)
    expect(await contas.obter()).toMatchObject({
      whatsappPessoal: '5521998765432',
      onboardingEtapa: 'concluido',
      onboardingConcluidoEm: deps.agora,
    })
    expect(await repositorioDeVendedores(deps.d1, conta).principal()).toMatchObject({
      janelaDias: [1, 6],
      janelaInicioMinutos: 480,
      janelaFimMinutos: 720,
    })
  })

  it('aceita como pessoal o número conectado ao bot (número único) e apaga com vazio', async () => {
    const { deps, conta, contas } = await contaPronta()
    const conexoes = repositorioDeConexoes(deps.d1, conta, vendedorPrincipalDa(conta))
    await conexoes.registrar({ instancia: `pj-closer-${conta}` }, deps.agora)
    await conexoes.registrarEstado({ estado: 'conectada', numero: '5511988887777' }, deps.agora)

    const resposta = await salvarContato(
      pedido({ ...CONTATO, whatsappPessoal: '(11) 98888-7777' }, 'PUT'),
      deps,
    )
    expect(resposta.status).toBe(200)
    expect((await contas.obter())?.whatsappPessoal).toBe('5511988887777')

    expect(
      (await salvarContato(pedido({ ...CONTATO, whatsappPessoal: null }, 'PUT'), deps)).status,
    ).toBe(200)
    expect((await contas.obter())?.whatsappPessoal).toBeNull()
  })
})

describe('isolamento entre contas na conta', () => {
  it('o que a conta B grava não muda o perfil nem o contato da conta A', async () => {
    const a = await contaComPerfil()
    await salvarContato(pedido(CONTATO, 'PUT'), a.deps)
    const retratoDeA = async (conta: IdConta) => ({
      situacao: await lerSituacaoDoOnboarding(a.deps.d1, conta),
      perfil: await repositorioDePerfil(a.deps.d1, conta, vendedorPrincipalDa(conta)).obter(),
    })
    const antes = await retratoDeA(a.conta)

    const b = dependenciasDeTeste(await criarContaDeTeste())
    await salvarOferta(
      pedido(
        {
          respostas: { ...RESPOSTAS, apresentacao: 'Outra pessoa', preco: 'R$ 5.000' },
          texto: TEXTO.replace('Ana, da Exemplo Web', 'Outra pessoa'),
        },
        'PUT',
      ),
      b,
    )
    await salvarEstilos(pedido({ estilos: ['formal'] }, 'PUT'), b)
    await salvarContato(pedido({ ...CONTATO, whatsappPessoal: '(21) 99876-5432' }, 'PUT'), b)

    expect(await retratoDeA(a.conta)).toEqual(antes)
    expect((await retratoDeA(b.contaId)).situacao).toMatchObject({
      nomeDeApresentacao: 'Outra pessoa',
      estilos: ['formal'],
      whatsappPessoal: '5521998765432',
    })
  })
})
