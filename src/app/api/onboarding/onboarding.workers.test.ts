// Rotas de `/api/onboarding` contra os repositórios reais (D1 em memória), com a IA simulada.
import { describe, expect, it, vi } from 'vitest'
import { idConta, type IdConta } from '@shared/contratos/conta'
import { daConta } from '@shared/db/dono'
import { assinaturas, contas, vendedores } from '@shared/db/esquema'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { REDACOES_POR_DIA, repositorioDeContas } from '@shared/db/repos/contas/contas'
import { repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  VERSAO_DA_POLITICA,
  VERSAO_DA_RESPONSABILIDADE,
  VERSAO_DOS_TERMOS,
} from '@/content/legal/versoes'
import { VERSAO_DO_AVISO_DE_RISCO } from './_lib/aviso-de-risco'
import { fazerPrevia } from './_lib/previa-servidor'
import { lerSituacaoDoOnboarding } from './_lib/situacao'
import {
  assinarContaDeTeste,
  corpoDe,
  dependenciasDeTeste,
  modeloSimulado,
  pedido,
  PLANO_FOLGADO,
  PLANO_LOTADO,
  provedorSimulado,
} from './_lib/testes/apoio'
import {
  aceitarRisco,
  aceitarTermos,
  concluirOnboarding,
  ofertaNoOnboarding,
  type AssinaturaNoOnboarding,
  redigirTextoDoPerfil,
  salvarContato,
  salvarEstilosEPreco,
  salvarOfertaDoComeco,
  salvarPerfil,
  salvarRespostas,
} from './_lib/tratadores'
import { PREVIA_DO_ONBOARDING } from './_lib/rascunho'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

const RESPOSTAS = {
  apresentacao: 'Ana, da Exemplo Web',
  oferta: 'Sites institucionais e páginas de agendamento',
  publico: 'Barbearias e salões de beleza',
  preco: 'a partir de R$ 800',
  prazo: '',
  portfolio: 'exemplo.com.br/portfolio',
  diferenciais: '',
}
const TEXTO =
  'Ana, da Exemplo Web, cria sites institucionais e páginas de agendamento para barbearias e salões. Os projetos saem a partir de R$ 800.'
const ACEITE = { aceito: true, versao: VERSAO_DO_AVISO_DE_RISCO }
const TERMOS = {
  aceito: true,
  versaoDosTermos: VERSAO_DOS_TERMOS,
  versaoDaPolitica: VERSAO_DA_POLITICA,
}
const RESPONSABILIDADE = { aceito: true, versao: VERSAO_DA_RESPONSABILIDADE }
/** Corpo do PUT do perfil no onboarding: o texto e o aceite da responsabilidade pela oferta. */
const corpoDoPerfil = (texto: string) => ({ texto, responsabilidade: RESPONSABILIDADE })
const CONTATO = {
  whatsappPessoal: '(11) 91234-5678',
  janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
}

/**
 * O mesmo instante fixo das rotas (`dependenciasDeTeste`): a situação lida com o relógio de verdade
 * via a assinatura de teste vencer (a de 11/11/2026 venceu em 14/12/2026 e quebrou estes testes).
 */
const AGORA_DO_TESTE = dependenciasDeTeste(idConta('relogio')).agora

const passoDe = async (conta: IdConta) =>
  (await lerSituacaoDoOnboarding(bancoDeTeste(), conta, AGORA_DO_TESTE)).passo

/**
 * Leva a conta até o ponto pedido, pelas próprias rotas, na ordem do novo onboarding (26/11/2026):
 * busca grátis (aqui pulada), aceite dos termos, oferta, perfil, estilo e "Montar minha campanha"
 * (conclui); depois, fora do onboarding, a assinatura, o contato e a conexão.
 */
async function avancarAte(
  conta: IdConta,
  ate: 'perguntas' | 'perfil' | 'estilos' | 'previa' | 'contato' | 'assinatura' | 'conexao',
) {
  const deps = dependenciasDeTeste(conta)
  await fazerPrevia(pedido({ acao: 'pular' }), deps)
  await aceitarTermos(pedido(TERMOS), deps)
  if (ate === 'perguntas') return
  await salvarRespostas(pedido({ respostas: RESPOSTAS, trilha: 'sites' }, 'PUT'), deps)
  if (ate === 'perfil') return
  await salvarPerfil(pedido(corpoDoPerfil(TEXTO), 'PUT'), deps)
  if (ate === 'estilos') return
  await salvarEstilosEPreco(pedido({ estilos: ['direto'], preco: 'R$ 800' }, 'PUT'), deps)
  if (ate === 'previa') return
  await concluirOnboarding(pedido(), deps)
  if (ate === 'assinatura') return
  await assinarContaDeTeste(conta, deps.agora)
  if (ate === 'contato') return
  await salvarContato(pedido(CONTATO, 'PUT'), deps)
}

describe('aceite dos termos e da política', () => {
  it('é o primeiro passo: sem ele, o onboarding não anda nem conclui', async () => {
    const conta = await criarContaDeTeste()
    expect(await passoDe(conta)).toBe('nicho')
    const tentativa = await concluirOnboarding(pedido(), dependenciasDeTeste(conta))
    expect(await corpoDe(tentativa)).toEqual({
      erro: 'Falta dizer que empresas você quer abordar e em que cidade.',
      passo: 'nicho',
    })
  })

  it('exige a marcação explícita e as versões atuais dos dois textos', async () => {
    const conta = await criarContaDeTeste()
    const deps = dependenciasDeTeste(conta)

    const semMarcar = await aceitarTermos(pedido({ ...TERMOS, aceito: false }), deps)
    expect(semMarcar.status).toBe(422)
    expect((await corpoDe(semMarcar)).erro).toBe(
      'Marque que você leu e aceita os termos para continuar.',
    )
    for (const velho of [
      { ...TERMOS, versaoDosTermos: '2020-01-01' },
      { ...TERMOS, versaoDaPolitica: '2020-01-01' },
    ]) {
      const resposta = await aceitarTermos(pedido(velho), deps)
      expect(resposta.status).toBe(409)
      expect((await corpoDe(resposta)).erro).toMatch(/atualizados/)
    }
    expect(await repositorioDeAceites(deps.d1, conta).listar()).toEqual([])
    expect(await passoDe(conta)).toBe('nicho')
  })

  it('grava termos e política com versão e data (a busca grátis vem antes)', async () => {
    const conta = await criarContaDeTeste()
    const deps = dependenciasDeTeste(conta)

    const resposta = await aceitarTermos(pedido(TERMOS), deps)
    expect(resposta.status).toBe(200)
    await aceitarTermos(pedido(TERMOS), { ...deps, agora: deps.agora + 60_000 })

    const aceites = await repositorioDeAceites(deps.d1, conta).listar()
    expect(aceites.map(({ tipo, versao, aceitoEm }) => ({ tipo, versao, aceitoEm }))).toEqual(
      expect.arrayContaining([
        { tipo: 'termos', versao: VERSAO_DOS_TERMOS, aceitoEm: deps.agora },
        { tipo: 'privacidade', versao: VERSAO_DA_POLITICA, aceitoEm: deps.agora },
      ]),
    )
    // Só os termos e a política: o risco de banimento é aceito na tela Número, antes de conectar.
    expect(aceites).toHaveLength(2)
    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      passo: 'nicho',
      aceitouOsTermos: true,
      aceitouORisco: false,
    })
    expect((await repositorioDeContas(deps.d1, conta).obter())?.onboardingEtapa).toBe('entrevista')
  })

  it('termos de versão antiga não valem: quem concluiu volta a ter o aceite pendente', async () => {
    const conta = await criarContaDeTeste()
    const deps = dependenciasDeTeste(conta)
    // Conta que concluiu o onboarding quando os termos eram de uma versão antiga.
    const aceites = repositorioDeAceites(deps.d1, conta)
    await aceites.registrar('termos', '2020-01-01', deps.agora)
    await aceites.registrar('privacidade', VERSAO_DA_POLITICA, deps.agora)
    await repositorioDeContas(deps.d1, conta).avancarOnboarding('concluido', deps.agora)

    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      concluido: true,
      aceitouOsTermos: false,
    })

    await aceitarTermos(pedido(TERMOS), deps)
    expect((await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).aceitouOsTermos).toBe(
      true,
    )
  })
})

describe('aceite do aviso de risco', () => {
  it('exige a marcação explícita e a versão atual do texto', async () => {
    // A rota antiga continua de pé para quem tem a tela velha aberta; sem os termos aceitos.
    const conta = await criarContaDeTeste()
    const deps = dependenciasDeTeste(conta)

    const semMarcar = await aceitarRisco(pedido({ aceito: false, versao: 'x' }), deps)
    expect(semMarcar.status).toBe(422)
    expect((await corpoDe(semMarcar)).erro).toBe(
      'Marque que você leu e entendeu o aviso para continuar.',
    )

    const versaoVelha = await aceitarRisco(pedido({ aceito: true, versao: '2020-01-01' }), deps)
    expect(versaoVelha.status).toBe(409)
    expect((await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).aceitouORisco).toBe(
      false,
    )
  })

  it('grava o aceite com tipo, versão e data, e não muda a data se repetir', async () => {
    const conta = await criarContaDeTeste()
    const deps = dependenciasDeTeste(conta)
    await aceitarTermos(pedido(TERMOS), deps)

    const resposta = await aceitarRisco(pedido(ACEITE), deps)
    expect(resposta.status).toBe(200)
    await aceitarRisco(pedido(ACEITE), { ...deps, agora: deps.agora + 60_000 })

    const aceites = (await repositorioDeAceites(deps.d1, conta).listar()).filter(
      (a) => a.tipo === 'risco_de_banimento',
    )
    expect(aceites).toHaveLength(1)
    expect(aceites[0]).toMatchObject({
      tipo: 'risco_de_banimento',
      versao: VERSAO_DO_AVISO_DE_RISCO,
      aceitoEm: deps.agora,
    })
    expect((await repositorioDeContas(deps.d1, conta).obter())?.onboardingEtapa).toBe('entrevista')
    expect(await passoDe(conta)).toBe('nicho')
  })

  it('o aceite do aviso de 26/11 continua valendo depois da edição de 08/12 (teto 40)', async () => {
    const conta = await criarContaDeTeste()
    const { d1 } = dependenciasDeTeste(conta)
    await repositorioDeAceites(d1, conta).registrar('risco_de_banimento', '2026-11-26', 1)
    expect((await lerSituacaoDoOnboarding(d1, conta, AGORA_DO_TESTE)).aceitouORisco).toBe(true)
  })

  it('pedido sem JSON recebe mensagem pronta, sem erro técnico', async () => {
    const deps = dependenciasDeTeste(await criarContaDeTeste())
    const resposta = await aceitarRisco(
      new Request('https://pj-closer.teste/api', { method: 'POST', body: 'x' }),
      deps,
    )
    expect(resposta.status).toBe(400)
    expect((await corpoDe(resposta)).erro).toMatch(/Recarregue a página/)
  })
})

describe('respostas das perguntas fixas', () => {
  it('grava uma resposta por vez, juntando com as anteriores, e retoma da pergunta certa', async () => {
    const conta = await criarContaDeTeste()
    const deps = dependenciasDeTeste(conta)
    await avancarAte(conta, 'perguntas')

    await salvarRespostas(pedido({ respostas: { apresentacao: '  Marcio  ' } }, 'PUT'), deps)
    const segunda = await salvarRespostas(pedido({ respostas: { oferta: 'Sites' } }, 'PUT'), deps)
    expect(segunda.status).toBe(200)
    expect((await corpoDe(segunda)).respostas).toEqual({ apresentacao: 'Marcio', oferta: 'Sites' })

    const situacao = await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)
    expect(situacao).toMatchObject({ passo: 'oferta', perguntaAtual: 2 })
  })

  it('com as obrigatórias certas, segue para o perfil mesmo sem as opcionais', async () => {
    const conta = await criarContaDeTeste()
    const deps = dependenciasDeTeste(conta)
    await avancarAte(conta, 'perguntas')

    const resposta = await salvarRespostas(
      pedido(
        {
          respostas: { apresentacao: 'Marcio', oferta: 'Sites', preco: 'R$ 800' },
          trilha: 'sites',
        },
        'PUT',
      ),
      deps,
    )
    expect(resposta.status).toBe(200)
    expect(await passoDe(conta)).toBe('perfil')
  })

  it('devolve o erro no campo da pergunta: obrigatória vazia, preço sem valor, nome com link', async () => {
    const deps = dependenciasDeTeste(await criarContaDeTeste())

    const vazia = await salvarRespostas(pedido({ respostas: { oferta: '  ' } }, 'PUT'), deps)
    expect(vazia.status).toBe(422)
    expect((await corpoDe(vazia)).campos).toEqual({
      oferta: 'Responda esta pergunta para continuar.',
    })

    const preco = await salvarRespostas(pedido({ respostas: { preco: 'barato' } }, 'PUT'), deps)
    expect((await corpoDe(preco)).campos).toEqual({
      preco: 'Informe um valor em reais, por exemplo R$ 800.',
    })

    const nome = await salvarRespostas(
      pedido({ respostas: { apresentacao: 'Marcio www.exemplo.com.br' } }, 'PUT'),
      deps,
    )
    expect((await corpoDe(nome)).campos).toEqual({
      apresentacao: 'Use só o nome, sem link nem site.',
    })

    expect(
      (await repositorioDePerfil(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId)).obter())
        ?.respostas ?? {},
    ).toEqual({})
  })

  it('recusa pergunta que não existe e aceita pergunta opcional em branco', async () => {
    const deps = dependenciasDeTeste(await criarContaDeTeste())
    const estranha = await salvarRespostas(pedido({ respostas: { cpf: '123' } }, 'PUT'), deps)
    expect(estranha.status).toBe(422)

    const opcional = await salvarRespostas(pedido({ respostas: { prazo: '' } }, 'PUT'), deps)
    expect(opcional.status).toBe(200)
  })
})

const OBRIGATORIAS = { apresentacao: 'Marcio', preco: 'R$ 900' }

describe('trilha da oferta (#210)', () => {
  it('grava a trilha sem chamar a IA para avaliar a oferta, e o onboarding segue', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perguntas')
    const ia = modeloSimulado(TEXTO)
    const deps = dependenciasDeTeste(conta, { modelo: () => ia.modelo })

    const corpo = { respostas: { ...OBRIGATORIAS, oferta: 'Tráfego pago' }, trilha: 'marketing' }
    const resposta = await salvarRespostas(pedido(corpo, 'PUT'), deps)
    expect(resposta.status).toBe(200)
    expect(await corpoDe(resposta)).toEqual({ respostas: corpo.respostas, trilha: 'marketing' })
    expect(await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).oferta()).toEqual({
      trilha: 'marketing',
      trilhaEscolhida: 'marketing',
    })
    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      passo: 'perfil',
      trilha: 'marketing',
    })

    // Trocar a oferta ou a trilha também não chama a IA.
    await salvarRespostas(
      pedido({ respostas: { oferta: 'Suplementos' }, trilha: 'outra' }, 'PUT'),
      deps,
    )
    expect(ia.pedidos).toHaveLength(0)
    expect(await passoDe(conta)).toBe('perfil')
  })

  it('a redação do perfil usa a trilha gravada', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perguntas')
    await salvarRespostas(
      pedido({ respostas: { ...OBRIGATORIAS, oferta: 'Embalagens' }, trilha: 'outra' }, 'PUT'),
      dependenciasDeTeste(conta),
    )
    const ia = modeloSimulado(TEXTO)
    await redigirTextoDoPerfil(pedido(), dependenciasDeTeste(conta, { modelo: () => ia.modelo }))
    expect(ia.pedidos[0].mensagens[0].texto).toContain(
      'Tem catálogo, site ou exemplos do que você vende?',
    )
  })

  it('sem trilha escolhida, a conta não passa das perguntas', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perguntas')
    const deps = dependenciasDeTeste(conta)

    const resposta = await salvarRespostas(
      pedido({ respostas: { ...OBRIGATORIAS, oferta: 'Sites' } }, 'PUT'),
      deps,
    )
    expect(await corpoDe(resposta)).toMatchObject({ trilha: null })
    expect(await passoDe(conta)).toBe('oferta')
    const invalida = await salvarRespostas(
      pedido({ respostas: {}, trilha: 'agencia' }, 'PUT'),
      deps,
    )
    expect(invalida.status).toBe(422)
  })

  it('o contaId vem só das dependências (sessão): o do corpo é ignorado', async () => {
    const conta = await criarContaDeTeste()
    const outra = await criarContaDeTeste()
    await avancarAte(conta, 'perguntas')
    await salvarRespostas(
      pedido(
        { respostas: { ...OBRIGATORIAS, oferta: 'Sites' }, trilha: 'sites', contaId: outra },
        'PUT',
      ),
      dependenciasDeTeste(conta),
    )
    expect(
      (await repositorioDePerfil(bancoDeTeste(), conta, vendedorPrincipalDa(conta)).oferta())
        .trilhaEscolhida,
    ).toBe('sites')
    expect(
      await repositorioDePerfil(bancoDeTeste(), outra, vendedorPrincipalDa(outra)).obter(),
    ).toBeNull()
  })
})

describe('perfil de oferta', () => {
  it('só redige com as perguntas obrigatórias respondidas', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perguntas')
    const resposta = await redigirTextoDoPerfil(pedido(), dependenciasDeTeste(conta))
    expect(resposta.status).toBe(409)
  })

  it('a IA redige a partir das respostas, sem gravar nada antes da revisão', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perfil')
    const ia = modeloSimulado(`${TEXTO} Veja em https://exemplo.com.br/portfolio`)
    const deps = dependenciasDeTeste(conta, { modelo: () => ia.modelo })

    const resposta = await redigirTextoDoPerfil(pedido(), deps)
    expect(resposta.status).toBe(200)
    // O link sai do texto: o portfólio é guardado à parte.
    expect((await corpoDe(resposta)).texto).toBe(`${TEXTO} Veja em`)
    expect(ia.pedidos[0].mensagens[0].texto).toContain('Barbearias e salões de beleza')
    expect(ia.pedidos[0].mensagens[0].texto).toContain('a partir de R$ 800')

    expect(
      (await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).obter())?.texto,
    ).toBeNull()
    expect(await passoDe(conta)).toBe('perfil')
  })

  it('para de acionar a IA depois do teto de redações do dia e volta no dia seguinte', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perfil')
    const ia = modeloSimulado(TEXTO)
    const agora = Date.UTC(2026, 10, 12, 15)
    const deps = dependenciasDeTeste(conta, { modelo: () => ia.modelo, agora })

    for (let i = 0; i < REDACOES_POR_DIA; i += 1) {
      expect((await redigirTextoDoPerfil(pedido(), deps)).status).toBe(200)
    }
    const recusada = await redigirTextoDoPerfil(pedido(), deps)
    expect(recusada.status).toBe(429)
    expect(ia.pedidos).toHaveLength(REDACOES_POR_DIA)

    const amanha = { ...deps, agora: agora + 24 * 60 * 60 * 1000 }
    expect((await redigirTextoDoPerfil(pedido(), amanha)).status).toBe(200)
  })

  it('guarda o último texto redigido como rascunho, até o usuário confirmar ou mudar uma resposta', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perfil')
    const ia = modeloSimulado(TEXTO)
    const deps = dependenciasDeTeste(conta, { modelo: () => ia.modelo })
    const situacao = () => lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)

    expect((await situacao()).rascunhoDoPerfil).toBeNull()
    await redigirTextoDoPerfil(pedido(), deps)

    // Recarregar a página traz o mesmo texto, sem outra chamada à IA, e as respostas saem limpas.
    const recarregada = await situacao()
    expect(recarregada).toMatchObject({
      passo: 'perfil',
      rascunhoDoPerfil: TEXTO,
      textoDoPerfil: null,
      respostas: RESPOSTAS,
    })
    expect(Object.keys(recarregada.respostas).sort()).toEqual(Object.keys(RESPOSTAS).sort())
    expect(ia.pedidos).toHaveLength(1)

    // Regravar a mesma resposta mantém o rascunho; a redação seguinte não leva o rascunho à IA.
    const igual = await salvarRespostas(pedido({ respostas: { prazo: '' } }, 'PUT'), deps)
    expect((await corpoDe<{ respostas: object }>(igual)).respostas).toEqual(RESPOSTAS)
    expect((await situacao()).rascunhoDoPerfil).toBe(TEXTO)
    await redigirTextoDoPerfil(pedido(), deps)
    expect(ia.pedidos[1].mensagens[0].texto).not.toContain(TEXTO)

    // Resposta diferente: o texto antigo não serve mais.
    await salvarRespostas(pedido({ respostas: { prazo: '10 dias' } }, 'PUT'), deps)
    expect((await situacao()).rascunhoDoPerfil).toBeNull()

    // Confirmar o perfil tira o rascunho do banco.
    await redigirTextoDoPerfil(pedido(), deps)
    expect((await situacao()).rascunhoDoPerfil).toBe(TEXTO)
    await salvarPerfil(pedido(corpoDoPerfil(TEXTO), 'PUT'), deps)
    const perfil = await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).obter()
    expect(perfil?.respostas).toMatchObject({ ...RESPOSTAS, prazo: '10 dias' })
    expect(await situacao()).toMatchObject({ rascunhoDoPerfil: null, textoDoPerfil: TEXTO })
  })

  it('IA fora do ar ou sem chave vira mensagem com saída, sem detalhe técnico', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perfil')
    const silencio = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ia = modeloSimulado(TEXTO)
    ia.falhar()

    const foraDoAr = await redigirTextoDoPerfil(
      pedido(),
      dependenciasDeTeste(conta, { modelo: () => ia.modelo }),
    )
    const semChave = await redigirTextoDoPerfil(
      pedido(),
      dependenciasDeTeste(conta, {
        modelo: () => {
          throw new Error('ANTHROPIC_API_KEY não configurada.')
        },
      }),
    )
    for (const resposta of [foraDoAr, semChave]) {
      expect(resposta.status).toBe(503)
      const { erro } = await corpoDe<{ erro: string }>(resposta)
      expect(erro).toMatch(/escreva você mesmo/)
      expect(erro).not.toMatch(/API|KEY|fora do ar/)
    }
    silencio.mockRestore()
  })

  it('recusa texto curto demais ou com link', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perfil')
    const deps = dependenciasDeTeste(conta)

    const curto = await salvarPerfil(pedido({ texto: 'Faço sites.' }, 'PUT'), deps)
    expect(curto.status).toBe(422)
    expect((await corpoDe(curto)).campos).toHaveProperty('texto')

    const comLink = await salvarPerfil(
      pedido({ texto: `${TEXTO} www.exemplo.com.br` }, 'PUT'),
      deps,
    )
    expect(comLink.status).toBe(422)
    expect((await corpoDe(comLink)).erro).toMatch(/Tire os links/)
    expect(await passoDe(conta)).toBe('perfil')
  })

  it('exige o aceite da responsabilidade pela oferta, na versão em vigor, junto com o perfil', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perfil')
    const deps = dependenciasDeTeste(conta)

    const semAceite = await salvarPerfil(pedido({ texto: TEXTO }, 'PUT'), deps)
    expect(semAceite.status).toBe(422)
    expect((await corpoDe(semAceite)).campos).toEqual({
      responsabilidade: 'Marque que você responde pelo que oferece para continuar.',
    })
    const desmarcado = await salvarPerfil(
      pedido({ texto: TEXTO, responsabilidade: { aceito: false, versao: 'x' } }, 'PUT'),
      deps,
    )
    expect(desmarcado.status).toBe(422)
    const velho = await salvarPerfil(
      pedido({ texto: TEXTO, responsabilidade: { aceito: true, versao: '2020-01-01' } }, 'PUT'),
      deps,
    )
    expect(velho.status).toBe(409)
    expect(
      (await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).obter())?.revisadoEm,
    ).toBeNull()
    expect(await passoDe(conta)).toBe('perfil')

    expect((await salvarPerfil(pedido(corpoDoPerfil(TEXTO), 'PUT'), deps)).status).toBe(200)
    expect(
      await repositorioDeAceites(deps.d1, conta).obter(
        'responsabilidade_pela_oferta',
        VERSAO_DA_RESPONSABILIDADE,
      ),
    ).toMatchObject({ aceitoEm: deps.agora })
    expect(await passoDe(conta)).toBe('estilo')

    // Já aceita: rever o perfil depois (preço mudou, por exemplo) não pede de novo.
    const revisto = await salvarPerfil(pedido({ texto: `${TEXTO} Atendo o ABC.` }, 'PUT'), deps)
    expect(revisto.status).toBe(200)
  })

  it('perfil já revisado sem o aceite da responsabilidade continua no passo do perfil', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perfil')
    const deps = dependenciasDeTeste(conta)
    await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).salvarRevisado(
      {
        nomeDeApresentacao: 'Marcio',
        texto: TEXTO,
        precoAPartirDeCentavos: 80_000,
        portfolioUrl: null,
      },
      deps.agora,
    )
    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      passo: 'perfil',
      aceitouAResponsabilidade: false,
    })
  })

  it('grava o texto revisado com nome, preço e portfólio tirados das respostas', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'perfil')
    const deps = dependenciasDeTeste(conta)

    const resposta = await salvarPerfil(pedido(corpoDoPerfil(`  ${TEXTO}  `), 'PUT'), deps)
    expect(resposta.status).toBe(200)
    expect(
      await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).obter(),
    ).toMatchObject({
      nomeDeApresentacao: 'Ana, da Exemplo Web',
      texto: TEXTO,
      precoAPartirDeCentavos: 80_000,
      portfolioUrl: 'https://exemplo.com.br/portfolio',
      revisadoEm: deps.agora,
    })
    expect(await passoDe(conta)).toBe('estilo')
  })
})

describe('preço e estilos', () => {
  it('exige o perfil revisado, um estilo conhecido e, se houver preço, um valor em reais', async () => {
    const semPerfil = await criarContaDeTeste()
    await avancarAte(semPerfil, 'perfil')
    const cedo = await salvarEstilosEPreco(
      pedido({ estilos: ['direto'], preco: 'R$ 800' }, 'PUT'),
      dependenciasDeTeste(semPerfil),
    )
    expect(cedo.status).toBe(409)

    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'estilos')
    const deps = dependenciasDeTeste(conta)
    const casos = [
      { estilos: [], preco: 'R$ 800' },
      { estilos: ['agressivo'], preco: 'R$ 800' },
      { estilos: ['direto'], preco: 'a combinar' },
    ]
    for (const caso of casos) {
      expect(
        (await salvarEstilosEPreco(pedido(caso, 'PUT'), deps)).status,
        JSON.stringify(caso),
      ).toBe(422)
    }
    expect(await passoDe(conta)).toBe('estilo')
  })

  it('grava os estilos sem repetir e mantém o preço confirmado', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'estilos')
    const deps = dependenciasDeTeste(conta)

    const resposta = await salvarEstilosEPreco(
      pedido({ estilos: ['proximo', 'direto', 'proximo'], preco: '800' }, 'PUT'),
      deps,
    )
    expect(await corpoDe(resposta)).toEqual({
      estilos: ['proximo', 'direto'],
      precoAPartirDeCentavos: 80_000,
      revisarTexto: false,
    })
    expect(await passoDe(conta)).toBe('estilo')
  })

  it('sem o campo, o preço gravado fica; em branco, sai do perfil e da resposta', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'estilos')
    const deps = dependenciasDeTeste(conta)

    const semCampo = await salvarEstilosEPreco(pedido({ estilos: ['direto'] }, 'PUT'), deps)
    expect(await corpoDe(semCampo)).toMatchObject({ precoAPartirDeCentavos: 80_000 })

    const resposta = await salvarEstilosEPreco(
      pedido({ estilos: ['direto'], preco: '' }, 'PUT'),
      deps,
    )
    expect(resposta.status).toBe(200)
    expect(await corpoDe(resposta)).toMatchObject({ precoAPartirDeCentavos: null })
    const perfil = await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).obter()
    expect(perfil?.precoAPartirDeCentavos).toBeNull()
    expect(perfil?.respostas.preco).toBe('')
  })

  it('preço novo vai para o perfil e para a resposta, e pede para conferir o texto', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'estilos')
    const deps = dependenciasDeTeste(conta)

    const resposta = await salvarEstilosEPreco(
      pedido({ estilos: ['formal'], preco: '1.200' }, 'PUT'),
      deps,
    )
    expect(await corpoDe(resposta)).toMatchObject({
      precoAPartirDeCentavos: 120_000,
      revisarTexto: true,
    })
    const perfil = await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).obter()
    expect(perfil).toMatchObject({ precoAPartirDeCentavos: 120_000, texto: TEXTO })
    expect(perfil?.respostas.preco).toBe('R$ 1.200')
  })
})

describe('WhatsApp pessoal e janela de envio', () => {
  it('recusa telefone fixo e janela fora dos limites, apontando o campo', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'contato')
    const deps = dependenciasDeTeste(conta)

    const fixo = await salvarContato(
      pedido({ ...CONTATO, whatsappPessoal: '(11) 3333-4444' }, 'PUT'),
      deps,
    )
    expect(fixo.status).toBe(422)
    expect((await corpoDe(fixo)).campos).toEqual({
      whatsappPessoal: 'Informe um celular com DDD, por exemplo (11) 91234-5678.',
    })

    const domingo = await salvarContato(
      pedido({ ...CONTATO, janela: { dias: [0, 1], inicioMinutos: 420, fimMinutos: 1080 } }, 'PUT'),
      deps,
    )
    expect(domingo.status).toBe(422)
    expect((await corpoDe(domingo)).campos).toEqual({
      janela: 'Só é possível enviar de segunda a sábado. O início não pode ser antes das 8h.',
    })

    const semJanela = await salvarContato(pedido({ whatsappPessoal: '11912345678' }, 'PUT'), deps)
    expect(semJanela.status).toBe(422)
    expect(await passoDe(conta)).toBe('contato')
  })

  it('grava o celular normalizado e a janela, marca o contato e leva à conexão', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'contato')
    const deps = dependenciasDeTeste(conta)

    const resposta = await salvarContato(
      pedido(
        {
          whatsappPessoal: '+55 (11) 91234-5678',
          janela: { dias: [6, 1], inicioMinutos: 480, fimMinutos: 1200 },
        },
        'PUT',
      ),
      deps,
    )
    expect(await corpoDe(resposta)).toEqual({
      whatsappPessoal: '5511912345678',
      janela: { dias: [1, 6], inicioMinutos: 480, fimMinutos: 1200 },
    })
    expect(await repositorioDeContas(deps.d1, conta).obter()).toMatchObject({
      onboardingEtapa: 'concluido',
    })
    expect((await repositorioDeVendedores(deps.d1, conta).principal())?.contatoConfirmadoEm).toBe(
      deps.agora,
    )
    // O contato vem depois do pagamento (25/11/2026): feito, o passo seguinte é a conexão.
    expect(await passoDe(conta)).toBe('conexao')

    // Salvar de novo (aqui ou na Conta) não muda a data da primeira confirmação.
    await salvarContato(pedido(CONTATO, 'PUT'), { ...deps, agora: deps.agora + 60_000 })
    expect((await repositorioDeVendedores(deps.d1, conta).principal())?.contatoConfirmadoEm).toBe(
      deps.agora,
    )
  })
})

describe('assinatura no caminho do onboarding (TS7)', () => {
  const situacaoDe = (conta: IdConta, agora?: number) =>
    lerSituacaoDoOnboarding(bancoDeTeste(), conta, agora)

  it('fica entre a prévia e o contato: sem pagar para na assinatura; pagou, segue para o contato', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'assinatura')
    const { agora } = dependenciasDeTeste(conta)
    expect(await situacaoDe(conta, agora)).toMatchObject({
      passo: 'conexao',
      assinaturaPaga: false,
    })

    // Abriu o pagamento e ainda não pagou: continua na assinatura.
    await repositorioDeAssinaturas(bancoDeTeste(), conta).reservarVaga({
      meio: 'cartao',
      agora,
    })
    expect((await situacaoDe(conta, agora)).passo).toBe('conexao')

    // Pagou (a página de assinatura devolve a pessoa a /comecar): o passo certo é o contato e,
    // depois dele, a conexão.
    const outra = await criarContaDeTeste()
    await avancarAte(outra, 'contato')
    expect(await situacaoDe(outra, agora)).toMatchObject({ passo: 'contato', assinaturaPaga: true })
    await salvarContato(pedido(CONTATO, 'PUT'), dependenciasDeTeste(outra))
    expect(await situacaoDe(outra, agora)).toMatchObject({ passo: 'conexao', assinaturaPaga: true })
  })

  it('assinatura vencida ou encerrada no meio do onboarding volta ao passo de assinatura', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'conexao')
    const { d1, agora } = dependenciasDeTeste(conta)
    await daConta(d1, conta).atualizar(assinaturas, {
      estado: 'vencida_leitura',
      periodoAte: agora - 2 * 86_400_000,
      vencidaEm: agora - 86_400_000,
      proximaCobrancaEm: null,
    })
    expect((await situacaoDe(conta, agora)).passo).toBe('conexao')
  })

  it('conta isenta do fundador pula o passo, sem ter assinatura', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'assinatura')
    await daConta(bancoDeTeste(), conta).atualizar(contas, { papel: 'fundador' })
    expect(await situacaoDe(conta)).toMatchObject({ passo: 'contato', assinaturaPaga: true })
    expect(await repositorioDeAssinaturas(bancoDeTeste(), conta).obter()).toBeNull()
  })

  it('a rota devolve a oferta resumida, com o preço do servidor', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'assinatura')
    const resposta = await ofertaNoOnboarding({
      ...dependenciasDeTeste(conta),
      plano: PLANO_FOLGADO,
    })
    expect(resposta.status).toBe(200)
    const oferta = await corpoDe<AssinaturaNoOnboarding>(resposta)
    expect(oferta).toMatchObject({
      paga: false,
      vagaGarantida: false,
      precoCentavos: 9_700,
    })
    expect(oferta).not.toHaveProperty('haVaga')
  })

  it('nunca trava por capacidade: com as conexões contadas cheias, a oferta é a mesma', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'assinatura')
    const resposta = await ofertaNoOnboarding({
      ...dependenciasDeTeste(conta),
      plano: PLANO_LOTADO,
    })
    expect(resposta.status).toBe(200)
    expect(await corpoDe<AssinaturaNoOnboarding>(resposta)).toMatchObject({
      paga: false,
      precoCentavos: 9_700,
    })
    expect(await passoDe(conta)).toBe('conexao')
  })

  it('quem não chegou ao passo recebe 409 com o passo atual', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'estilos')
    const resposta = await ofertaNoOnboarding(dependenciasDeTeste(conta))
    expect(resposta.status).toBe(409)
    expect(await corpoDe(resposta)).toMatchObject({ passo: 'estilo' })
  })

  it('quem já pagou recebe `paga`', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'conexao')
    const resposta = await ofertaNoOnboarding(dependenciasDeTeste(conta))
    expect(await corpoDe<AssinaturaNoOnboarding>(resposta)).toMatchObject({ paga: true })
  })

  it('conclui sem assinatura e manda para /campanhas, sem número conectado', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'assinatura')
    const deps = dependenciasDeTeste(conta)
    const whatsapp = provedorSimulado()

    const resposta = await concluirOnboarding(pedido(), {
      ...deps,
      provedor: () => whatsapp.provedor,
    })
    expect(resposta.status).toBe(200)
    expect(await corpoDe(resposta)).toEqual({ destino: '/campanhas' })
    expect((await repositorioDeContas(deps.d1, conta).obter())?.onboardingEtapa).toBe('concluido')
    // Nenhuma conexão foi criada no provedor: ela só existe depois do pagamento.
    expect(whatsapp.chamadas).toEqual([])
    expect(
      await repositorioDeConexoes(deps.d1, conta, vendedorPrincipalDa(conta)).obterAtiva(),
    ).toBeNull()
  })

  it('conta isenta do fundador também conclui', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'assinatura')
    const deps = dependenciasDeTeste(conta)
    await daConta(deps.d1, conta).atualizar(contas, { papel: 'fundador' })

    // Isenta, segue para o contato em /comecar antes de conectar.
    expect(await corpoDe(await concluirOnboarding(pedido(), deps))).toEqual({ destino: '/comecar' })
    await salvarContato(pedido(CONTATO, 'PUT'), deps)
    expect(await corpoDe(await concluirOnboarding(pedido(), deps))).toEqual({ destino: '/numero' })
  })
})

describe('número único: o WhatsApp pessoal é opcional e pode ser o número do bot', () => {
  const NUMERO_DO_BOT = '5511988887777'

  async function conectar(conta: IdConta, numero: string) {
    const deps = dependenciasDeTeste(conta)
    const conexoes = repositorioDeConexoes(deps.d1, conta, vendedorPrincipalDa(conta))
    const { instancia } = await conexoes.registrar({ instancia: `pj-closer-${conta}` }, deps.agora)
    await conexoes.registrarEstado({ estado: 'conectada', numero }, deps.agora)
    return { conexoes, instancia }
  }

  it('o contato do onboarding grava só a janela, sem pedir o WhatsApp pessoal', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'contato')
    const deps = dependenciasDeTeste(conta)
    const semPessoal = { janela: CONTATO.janela }
    const resposta = await salvarContato(pedido(semPessoal, 'PUT'), deps)
    expect(resposta.status).toBe(200)
    expect(await repositorioDeContas(deps.d1, conta).obter()).toMatchObject({
      whatsappPessoal: null,
      onboardingEtapa: 'concluido',
    }) // Sem o pessoal, o contato conta como informado: o onboarding sai do passo e conclui.
    expect(await passoDe(conta)).not.toBe('contato')
    expect((await concluirOnboarding(pedido(), deps)).status).toBe(200)
    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      concluido: true,
    })
  })

  it('sem o campo, mantém o pessoal gravado; vazio apaga', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'conexao')
    const deps = dependenciasDeTeste(conta)
    const contas = repositorioDeContas(deps.d1, conta)
    const semPessoal = { janela: CONTATO.janela }

    expect((await salvarContato(pedido(semPessoal, 'PUT'), deps)).status).toBe(200)
    expect((await contas.obter())?.whatsappPessoal).toBe('5511912345678')

    expect(
      (await salvarContato(pedido({ ...CONTATO, whatsappPessoal: '' }, 'PUT'), deps)).status,
    ).toBe(200)
    expect((await contas.obter())?.whatsappPessoal).toBeNull()
  })

  it('aceita como pessoal o número que está conectado ao bot', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'contato')
    await conectar(conta, NUMERO_DO_BOT)
    const deps = dependenciasDeTeste(conta)
    const resposta = await salvarContato(
      pedido({ ...CONTATO, whatsappPessoal: '(11) 98888-7777' }, 'PUT'),
      deps,
    )
    expect(resposta.status).toBe(200)
    expect((await repositorioDeContas(deps.d1, conta).obter())?.whatsappPessoal).toBe(NUMERO_DO_BOT)
  })

  it('ao concluir com o número pessoal conectado, a conexão continua', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'conexao')
    const { conexoes } = await conectar(conta, '5511912345678')
    const whatsapp = provedorSimulado()
    const deps = dependenciasDeTeste(conta, { provedor: () => whatsapp.provedor })

    const resposta = await concluirOnboarding(pedido(), deps)
    expect(resposta.status).toBe(200)
    expect(whatsapp.chamadas).toEqual([])
    expect(await conexoes.obterAtiva()).toMatchObject({ estado: 'conectada' })
    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      concluido: true,
      numeroConectado: true,
    })
  })
})

describe('conclusão', () => {
  it('não conclui com passo para trás e diz qual falta', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'estilos')
    const cedo = await concluirOnboarding(pedido(), dependenciasDeTeste(conta))
    expect(cedo.status).toBe(409)
    expect(await corpoDe(cedo)).toEqual({
      erro: 'Falta escolher o estilo da primeira mensagem.',
      passo: 'estilo',
    })

    // Sem a busca grátis, a primeira etapa é que falta.
    const semBusca = await criarContaDeTeste()
    const resposta = await concluirOnboarding(pedido(), dependenciasDeTeste(semBusca))
    expect(resposta.status).toBe(409)
    expect((await corpoDe(resposta)).passo).toBe('nicho')
  })

  it('com a prévia vista, conclui antes do contato: sem pagar vai a /campanhas, janela no padrão', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'assinatura')
    const deps = dependenciasDeTeste(conta)
    const resposta = await concluirOnboarding(pedido(), deps)
    expect(resposta.status).toBe(200)
    expect(await corpoDe(resposta)).toEqual({ destino: '/campanhas' })
    const gravada = await repositorioDeContas(deps.d1, conta).obter()
    expect(gravada?.onboardingEtapa).toBe('concluido')
    expect(await repositorioDeVendedores(deps.d1, conta).principal()).toMatchObject({
      janelaDias: [1, 2, 3, 4, 5],
      janelaInicioMinutos: 540,
      janelaFimMinutos: 1080,
      contatoConfirmadoEm: null,
    })
  })

  it('concluiu sem pagar e pagou depois: volta a /comecar no contato e só então vai ao número', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'assinatura')
    const deps = dependenciasDeTeste(conta)
    expect(await corpoDe(await concluirOnboarding(pedido(), deps))).toEqual({
      destino: '/campanhas',
    })

    await assinarContaDeTeste(conta, deps.agora)
    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      concluido: true,
      passo: 'contato',
      assinaturaPaga: true,
    })
    expect(await corpoDe(await concluirOnboarding(pedido(), deps))).toEqual({ destino: '/comecar' })

    expect((await salvarContato(pedido({ janela: CONTATO.janela }, 'PUT'), deps)).status).toBe(200)
    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      concluido: true,
      passo: 'conexao',
    })
    expect(await corpoDe(await concluirOnboarding(pedido(), deps))).toEqual({ destino: '/numero' })
  })

  it('quem já passou do contato no fluxo antigo não volta a ele', async () => {
    for (const antigo of ['whatsappPessoal', 'contatoConfirmadoEm'] as const) {
      const conta = await criarContaDeTeste()
      await avancarAte(conta, 'assinatura')
      const deps = dependenciasDeTeste(conta)
      if (antigo === 'whatsappPessoal') {
        await daConta(deps.d1, conta).atualizar(contas, { whatsappPessoal: '5511912345678' })
      } else {
        await daConta(deps.d1, conta).atualizar(vendedores, { contatoConfirmadoEm: 1 })
      }
      await assinarContaDeTeste(conta, deps.agora)
      expect(await passoDe(conta)).toBe('conexao')
    }
  })

  it('com o número conectado, marca o onboarding como concluído e manda para o número', async () => {
    const conta = await criarContaDeTeste()
    await avancarAte(conta, 'conexao')
    const deps = dependenciasDeTeste(conta)
    const conexoes = repositorioDeConexoes(deps.d1, conta, vendedorPrincipalDa(conta))
    await conexoes.registrar({ instancia: `pj-closer-${conta}` }, deps.agora)
    await conexoes.registrarEstado({ estado: 'conectada', numero: '5511988887777' }, deps.agora)

    const resposta = await concluirOnboarding(pedido(), deps)
    expect(await corpoDe(resposta)).toEqual({ destino: '/numero' })
    expect(await repositorioDeContas(deps.d1, conta).obter()).toMatchObject({
      onboardingEtapa: 'concluido',
      onboardingConcluidoEm: deps.agora,
    })

    // Repetir (toque duplo, aba antiga) não muda a data nem falha.
    const deNovo = await concluirOnboarding(pedido(), { ...deps, agora: deps.agora + 5_000 })
    expect(deNovo.status).toBe(200)
    expect((await repositorioDeContas(deps.d1, conta).obter())?.onboardingConcluidoEm).toBe(
      deps.agora,
    )
    expect((await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).concluido).toBe(true)
  })
})

describe('começo em conversa: o que você vende com os padrões (#593)', () => {
  const comLogin = (conta: IdConta, nomeDoLogin?: string) =>
    dependenciasDeTeste(conta, { nomeDoLogin })
  const vende = (corpo: Record<string, unknown>) =>
    pedido({ responsabilidade: RESPONSABILIDADE, ...corpo }, 'PUT')

  it('só com a busca, os termos e o toque em "Sites", a conta fica pronta e conclui sem preço', async () => {
    const conta = await criarContaDeTeste()
    const deps = comLogin(conta, 'Dr. Bruno Fictício')
    await fazerPrevia(pedido({ acao: 'pular' }), deps)
    await aceitarTermos(pedido(TERMOS), deps)

    const resposta = await salvarOfertaDoComeco(vende({ trilha: 'sites' }), deps)
    expect(resposta.status).toBe(200)
    const texto =
      'Sou Bruno. O que eu ofereço: Criação de sites para empresas. Valores, prazos e condições eu combino direto com cada empresa.'
    expect(await corpoDe(resposta)).toEqual({
      trilha: 'sites',
      oferta: 'Criação de sites para empresas',
      nomeDeApresentacao: 'Bruno',
      textoDoPerfil: texto,
      precoAPartirDeCentavos: null,
      estilos: ['direto'],
    })
    expect(await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)).toMatchObject({
      passo: 'estilo',
      aceitouAResponsabilidade: true,
      trilha: 'sites',
      textoDoPerfil: texto,
    })
    // O agente já lê o perfil (sem preço: não fala em valores).
    const perfil = repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta))
    expect(await perfil.paraOAgente()).toMatchObject({
      nomeDeApresentacao: 'Bruno',
      precoAPartirDeCentavos: null,
    })

    const fim = await concluirOnboarding(pedido(), deps)
    expect(fim.status).toBe(200)
    expect((await repositorioDeContas(deps.d1, conta).obter())?.onboardingEtapa).toBe('concluido')
    // Depois de concluído, a oferta muda na Conta, não aqui.
    expect((await salvarOfertaDoComeco(vende({ trilha: 'marketing' }), deps)).status).toBe(409)
  })

  it('recusa antes dos termos, "Outra coisa" sem texto, login sem nome e falta do aceite', async () => {
    const conta = await criarContaDeTeste()
    const deps = comLogin(conta, '')
    await fazerPrevia(pedido({ acao: 'pular' }), deps)
    const cedo = await salvarOfertaDoComeco(vende({ trilha: 'sites' }), deps)
    expect(cedo.status).toBe(409)
    expect((await corpoDe(cedo)).passo).toBe('empresas')

    await aceitarTermos(pedido(TERMOS), deps)
    const semTexto = await salvarOfertaDoComeco(vende({ trilha: 'outra' }), deps)
    expect(semTexto.status).toBe(422)
    expect((await corpoDe(semTexto)).campos).toEqual({ oferta: 'Diga o que você vende.' })

    const semNome = await salvarOfertaDoComeco(vende({ oferta: 'Embalagens' }), deps)
    expect(semNome.status).toBe(422)
    expect((await corpoDe(semNome)).campos).toHaveProperty('apresentacao')

    const semAceite = await salvarOfertaDoComeco(
      pedido({ oferta: 'Embalagens', apresentacao: 'Ana' }, 'PUT'),
      deps,
    )
    expect(semAceite.status).toBe(422)
    expect(await passoDe(conta)).toBe('oferta')

    // Texto sem toque vira a trilha genérica, com o nome que a pessoa deu.
    const escrita = await salvarOfertaDoComeco(
      vende({ oferta: 'Embalagens para restaurantes.', apresentacao: 'Ana' }),
      deps,
    )
    expect(await corpoDe(escrita)).toMatchObject({ trilha: 'outra', nomeDeApresentacao: 'Ana' })
    expect(await passoDe(conta)).toBe('estilo')
  })

  it('"Mudar" troca o texto padrão e tira a mensagem da prévia; o texto escrito pela pessoa fica', async () => {
    const conta = await criarContaDeTeste()
    const deps = comLogin(conta, 'Marcio')
    await fazerPrevia(pedido({ acao: 'pular' }), deps)
    await aceitarTermos(pedido(TERMOS), deps)
    await salvarOfertaDoComeco(vende({ trilha: 'sites' }), deps)

    // A prévia com a mensagem já escrita para a oferta de sites.
    const perfil = repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta))
    const lida = (await perfil.obter())!.respostas[PREVIA_DO_ONBOARDING]!
    const comMensagem = {
      ...JSON.parse(lida),
      mensagem: { empresa: 'Barbearia X', texto: 'Oi!', estilo: 'direto' },
      mensagensGeradas: 1,
    }
    await perfil.trocarResposta(PREVIA_DO_ONBOARDING, lida, JSON.stringify(comMensagem), deps.agora)

    const mudou = await salvarOfertaDoComeco(vende({ trilha: 'marketing' }), deps)
    expect(await corpoDe(mudou)).toMatchObject({
      trilha: 'marketing',
      textoDoPerfil: expect.stringContaining('Gestão de tráfego pago para empresas'),
    })
    const situacao = await lerSituacaoDoOnboarding(deps.d1, conta, AGORA_DO_TESTE)
    expect(situacao.previa).toMatchObject({ mensagem: null, mensagensGeradas: 1 })

    // Texto escrito pela pessoa (Conta ou fluxo de telas): trocar a oferta não o apaga.
    await perfil.salvarRevisado(
      {
        nomeDeApresentacao: 'Marcio',
        texto: TEXTO,
        precoAPartirDeCentavos: null,
        portfolioUrl: null,
      },
      deps.agora,
    )
    await salvarOfertaDoComeco(vende({ oferta: 'Sites com agendamento online' }), deps)
    expect((await perfil.obter())?.texto).toBe(TEXTO)
  })
})

describe('isolamento entre contas no onboarding', () => {
  it('o que a conta A preencheu não aparece nem avança a conta B', async () => {
    const contaA = await criarContaDeTeste(bancoDeTeste(), 'a')
    const contaB = await criarContaDeTeste(bancoDeTeste(), 'b')
    await avancarAte(contaA, 'conexao')

    const deB = await lerSituacaoDoOnboarding(bancoDeTeste(), contaB, AGORA_DO_TESTE)
    expect(deB).toMatchObject({
      passo: 'nicho',
      aceitouOsTermos: false,
      aceitouORisco: false,
      aceitouAResponsabilidade: false,
      respostas: {},
      textoDoPerfil: null,
      estilos: [],
      whatsappPessoal: null,
    })
    const tentativa = await concluirOnboarding(pedido(), dependenciasDeTeste(contaB))
    expect(tentativa.status).toBe(409)
    expect(await passoDe(contaA)).toBe('conexao')
  })
})
