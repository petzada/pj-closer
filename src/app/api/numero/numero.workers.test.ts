// Rotas de `/api/numero` contra os repositórios reais (D1 em memória), com o provedor simulado.
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import { DIA_MS, HORA_MS } from '@shared/contratos/tempo'
import { daConta } from '@shared/db/dono'
import { assinaturas, contas } from '@shared/db/esquema'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { acordarEnvio, repositorioDeEnvio } from '@shared/db/repos/campanhas/envio'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { repositorioDeSaude } from '@shared/db/repos/saude/saude'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  TIPO_DO_ACEITE_DE_RISCO,
  VERSAO_DO_AVISO_DE_RISCO,
} from '../onboarding/_lib/aviso-de-risco'
import {
  assinarContaDeTeste,
  corpoDe,
  dependenciasDeTeste,
  pedido,
  provedorSimulado,
  URL_DE_AVISOS_DE_TESTE,
} from '../onboarding/_lib/testes/apoio'
import { ehOMesmoCelular } from './_lib/numero-pessoal'
import {
  estadoDoNumeroNaCasca,
  estadoDoNumeroNaPilula,
  type SituacaoDoNumero,
} from './_lib/situacao'
import {
  instanciaDaVez,
  obterQr,
  obterSituacao,
  pausarOuRetomarEnvios,
  prepararConexao,
  SEM_CONEXAO_DISPONIVEL,
} from './_lib/tratadores'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'
import { conectarVendedor, criarAdicional } from '@shared/vendedores/testes/apoio'

const NUMERO = '5511988887777'

/**
 * Conta que já aceitou o aviso de risco e tem a assinatura paga (`assinante: false` deixa sem
 * assinatura), com um provedor simulado só dela.
 */
async function cenario({ assinante = true }: { assinante?: boolean } = {}) {
  const conta = await criarContaDeTeste()
  const whatsapp = provedorSimulado()
  const deps = dependenciasDeTeste(conta, { provedor: () => whatsapp.provedor })
  if (assinante) await assinarContaDeTeste(conta, deps.agora)
  await repositorioDeAceites(deps.d1, conta).registrar(
    TIPO_DO_ACEITE_DE_RISCO,
    VERSAO_DO_AVISO_DE_RISCO,
    deps.agora,
  )
  const instancia = `pj-closer-${conta}`
  return {
    conta,
    whatsapp,
    deps,
    instancia,
    conexoes: repositorioDeConexoes(deps.d1, conta, vendedorPrincipalDa(conta)),
  }
}

/** Conta com o número já conectado. */
async function cenarioConectado() {
  const c = await cenario()
  await prepararConexao(pedido({}), c.deps)
  c.whatsapp.conectar(c.instancia, NUMERO)
  await obterSituacao(pedido(), c.deps)
  return c
}

const situacaoDe = async (resposta: Response) => corpoDe<SituacaoDoNumero>(resposta)

describe('a conexão só existe para quem pagou (TS7)', () => {
  const RECUSA = {
    erro: 'Para conectar um número, você precisa de uma assinatura ativa.',
    destino: '/assinar',
  }

  it('sem assinatura: não cria conexão nem fala com o provedor, e aponta para /assinar', async () => {
    const { deps, whatsapp, conexoes } = await cenario({ assinante: false })

    const conexao = await prepararConexao(pedido({}), deps)
    expect(conexao.status).toBe(402)
    expect(await corpoDe(conexao)).toEqual(RECUSA)
    const qr = await obterQr(pedido(), deps)
    expect(qr.status).toBe(402)
    expect(await corpoDe(qr)).toEqual(RECUSA)

    expect(whatsapp.chamadas).toEqual([])
    expect(await conexoes.historico()).toHaveLength(0)
  })

  it('abriu o pagamento e não pagou, ou a assinatura venceu: também não conecta', async () => {
    const pendente = await cenario({ assinante: false })
    await repositorioDeAssinaturas(pendente.deps.d1, pendente.conta).reservarVaga({
      meio: 'pix_automatico',
      agora: pendente.deps.agora,
    })
    expect((await prepararConexao(pedido({}), pendente.deps)).status).toBe(402)

    const vencida = await cenario()
    await daConta(vencida.deps.d1, vencida.conta).atualizar(assinaturas, {
      estado: 'vencida_leitura',
      periodoAte: vencida.deps.agora - 2 * 86_400_000,
      vencidaEm: vencida.deps.agora - 86_400_000,
      proximaCobrancaEm: null,
    })
    expect((await prepararConexao(pedido({}), vencida.deps)).status).toBe(402)
    expect(vencida.whatsapp.chamadas).toEqual([])
  })

  it('conta isenta do fundador conecta sem assinatura', async () => {
    const { deps, conta, whatsapp, instancia } = await cenario({ assinante: false })
    await daConta(deps.d1, conta).atualizar(contas, { papel: 'fundador' })

    const resposta = await prepararConexao(pedido({}), deps)
    expect(resposta.status).toBe(200)
    expect(whatsapp.chamadas).toContain(`criar:${instancia}:${URL_DE_AVISOS_DE_TESTE}`)
    expect((await obterQr(pedido(), deps)).status).toBe(200)
  })
})

describe('conexão por código (quem está só com o celular do número)', () => {
  const comNumero = (numero: string) =>
    new Request(`https://pj-closer.teste/api/numero/qr?numero=${encodeURIComponent(numero)}`)

  it('com o número, a resposta traz o código e o provedor recebe o número com DDI', async () => {
    const { deps, whatsapp, instancia } = await cenario()
    await prepararConexao(pedido({}), deps)
    const resposta = await obterQr(comNumero('(11) 98888-7777'), deps)
    expect(resposta.status).toBe(200)
    expect(await corpoDe(resposta)).toMatchObject({ estado: 'aguardando_qr', codigo: 'ABCD-1234' })
    expect(whatsapp.chamadas).toContain(`qr:${instancia}:${NUMERO}`)
  })

  it('número incompleto é recusado antes de falar com o provedor', async () => {
    const { deps, whatsapp } = await cenario()
    await prepararConexao(pedido({}), deps)
    const antes = whatsapp.chamadas.length
    const resposta = await obterQr(comNumero('1198888'), deps)
    expect(resposta.status).toBe(400)
    expect(whatsapp.chamadas).toHaveLength(antes)
  })
})

describe('preparar a conexão', () => {
  it('sem assinatura não cria conexão (o aviso de risco não é mais exigido: fica nos Termos)', async () => {
    const conta = await criarContaDeTeste()
    const resposta = await prepararConexao(pedido({}), dependenciasDeTeste(conta))
    expect(resposta.status).not.toBe(200)
    expect(JSON.stringify(await corpoDe(resposta))).not.toMatch(/aviso de risco/)
    expect(
      await repositorioDeConexoes(bancoDeTeste(), conta, vendedorPrincipalDa(conta)).obterAtiva(),
    ).toBeNull()
  })

  it('cria a conexão da conta no provedor, apontando os avisos para o motor', async () => {
    const { deps, whatsapp, instancia, conexoes } = await cenario()

    const resposta = await prepararConexao(pedido({}), deps)
    expect(resposta.status).toBe(200)
    expect(await situacaoDe(resposta)).toMatchObject({ estado: 'aguardando_qr', numero: null })
    expect(whatsapp.chamadas).toContain(`criar:${instancia}:${URL_DE_AVISOS_DE_TESTE}`)
    expect(await conexoes.obterAtiva()).toMatchObject({ instancia, provedor: 'whatsmiau' })
    // O endereço dos avisos leva segredo: nunca volta para o navegador.
    expect(JSON.stringify(await situacaoDe(await obterSituacao(pedido(), deps)))).not.toContain(
      'segredo',
    )
  })

  it('pode ser repetida sem criar outra conexão', async () => {
    const { deps, conexoes } = await cenario()
    await prepararConexao(pedido({}), deps)
    await prepararConexao(pedido({ trocar: true }), deps)
    await prepararConexao(pedido({}), deps)
    expect(await conexoes.historico()).toHaveLength(1)
  })

  it('conexão não criada no provedor leva ao suporte, e a nova tentativa funciona', async () => {
    const { deps, whatsapp, conexoes } = await cenario()
    const silencio = vi.spyOn(console, 'error').mockImplementation(() => {})
    whatsapp.sairDoAr()

    // Falta de conexão livre no plano (ou outra recusa ao criar): nada de "tente de novo"; a tela
    // mostra o botão que abre o chat de suporte. O pagamento nunca trava por isso.
    const falhou = await prepararConexao(pedido({}), deps)
    expect(falhou.status).toBe(503)
    expect(await corpoDe(falhou)).toMatchObject({
      erro: SEM_CONEXAO_DISPONIVEL,
      contato: true,
    })

    whatsapp.sairDoAr(false)
    expect((await prepararConexao(pedido({}), deps)).status).toBe(200)
    expect(await conexoes.historico()).toHaveLength(1)
    silencio.mockRestore()
  })

  it('trocar de número encerra a conexão atual e cria outra, com outro nome', async () => {
    const { deps, whatsapp, instancia, conexoes } = await cenarioConectado()

    const resposta = await prepararConexao(pedido({ trocar: true }), deps)
    expect(await situacaoDe(resposta)).toMatchObject({ estado: 'aguardando_qr', numero: null })
    expect(whatsapp.chamadas).toContain(`remover:${instancia}`)

    const historico = await conexoes.historico()
    expect(historico).toHaveLength(2)
    expect(historico.find((c) => c.instancia === instancia)).toMatchObject({
      estado: 'removida',
      numero: NUMERO,
    })
    const nova = await conexoes.obterAtiva()
    expect(nova?.instancia).not.toBe(instancia)
    expect(whatsapp.existe(nova?.instancia ?? '')).toBe(true)
    expect(whatsapp.existe(instancia)).toBe(false)
  })

  it('número banido só volta com uma conexão nova', async () => {
    const { deps, whatsapp, instancia, conexoes } = await cenarioConectado()
    expect(await estadoDoNumeroNaPilula(deps.d1, deps.contaId)).toBe('conectado')
    await conexoes.marcarBanida('banido pelo WhatsApp', deps.agora)
    expect((await situacaoDe(await obterSituacao(pedido(), deps))).estado).toBe('banido')
    // A pílula do cabeçalho separa o bloqueio da queda; o resumo antigo junta os dois.
    expect(await estadoDoNumeroNaPilula(deps.d1, deps.contaId)).toBe('bloqueado')
    expect(await estadoDoNumeroNaCasca(deps.d1, deps.contaId)).toBe('desconectado')

    const resposta = await prepararConexao(pedido({}), deps)
    expect((await situacaoDe(resposta)).estado).toBe('aguardando_qr')
    // Falta ler o código: na pílula é "conectando"; no resumo antigo, ainda sem número.
    expect(await estadoDoNumeroNaPilula(deps.d1, deps.contaId, deps.agora)).toBe('conectando')
    // Quem largou o código pela metade não fica "conectando" para sempre: depois de dez minutos
    // a pílula volta a dizer que falta conectar.
    expect(await estadoDoNumeroNaPilula(deps.d1, deps.contaId, deps.agora + 11 * 60_000)).toBeNull()
    expect(await estadoDoNumeroNaCasca(deps.d1, deps.contaId)).toBeNull()
    expect(whatsapp.chamadas).toContain(`remover:${instancia}`)
    expect((await conexoes.obterAtiva())?.instancia).not.toBe(instancia)
  })

  it('o nome da conexão cabe no limite do provedor mesmo depois de várias trocas', () => {
    const conta = 'a'.repeat(32)
    expect(instanciaDaVez(conta, 0)).toBe(`pj-closer-${conta}`.slice(0, 40))
    const segunda = instanciaDaVez(conta, 1)
    expect(segunda).toBe(`pj-closer-${'a'.repeat(24)}-2`)
    expect(instanciaDaVez(conta, 11).length).toBeLessThanOrEqual(40)
    expect(instanciaDaVez(conta, 11)).not.toBe(segunda)
  })
})

describe('QR code', () => {
  it('sem conexão iniciada, explica o que falta', async () => {
    const { deps } = await cenario()
    const resposta = await obterQr(pedido(), deps)
    expect(resposta.status).toBe(409)
  })

  it('devolve a imagem do QR e, depois da leitura, o número conectado', async () => {
    const { deps, whatsapp, instancia, conexoes } = await cenario()
    await prepararConexao(pedido({}), deps)

    const antes = await obterQr(pedido(), deps)
    expect(await corpoDe(antes)).toEqual({
      estado: 'aguardando_qr',
      imagem: `data:image/png;base64,QR-DE-${instancia}`,
    })
    expect((await conexoes.obterAtiva())?.estado).toBe('aguardando_qr')

    whatsapp.conectar(instancia, NUMERO)
    const depois = await obterQr(pedido(), deps)
    expect(await corpoDe(depois)).toEqual({ estado: 'conectado', numero: NUMERO })
    expect(await conexoes.obterAtiva()).toMatchObject({
      estado: 'conectada',
      numero: NUMERO,
      conectadaEm: deps.agora,
    })
  })

  it('recria no provedor a conexão que sumiu de lá', async () => {
    const { deps, whatsapp, instancia } = await cenario()
    await prepararConexao(pedido({}), deps)
    whatsapp.apagar(instancia)

    const resposta = await obterQr(pedido(), deps)
    expect((await corpoDe(resposta)).estado).toBe('aguardando_qr')
    expect(whatsapp.existe(instancia)).toBe(true)
  })

  it('QR ainda em preparo no provedor: a tela espera, sem erro', async () => {
    const { deps, whatsapp, conexoes } = await cenario()
    await prepararConexao(pedido({}), deps)
    const antes = await conexoes.obterAtiva()
    vi.spyOn(whatsapp.provedor, 'obterQr').mockResolvedValueOnce({ imagem: null })

    const resposta = await obterQr(pedido(), deps)
    expect(resposta.status).toBe(200)
    expect(await corpoDe(resposta)).toEqual({ estado: 'aguardando_qr', imagem: null })
    // Sem QR na tela, nada muda na conexão.
    expect(await conexoes.obterAtiva()).toEqual(antes)
  })

  it('provedor fora do ar vira mensagem pronta', async () => {
    const { deps, whatsapp } = await cenario()
    await prepararConexao(pedido({}), deps)
    const silencio = vi.spyOn(console, 'error').mockImplementation(() => {})
    whatsapp.sairDoAr()
    const resposta = await obterQr(pedido(), deps)
    expect(resposta.status).toBe(503)
    expect((await corpoDe(resposta)).erro).toMatch(/WhatsApp não respondeu/)
    silencio.mockRestore()
  })
})

describe('situação do número', () => {
  it('conta sem número começa na fase 1, com o limite da fase 1 por dia e nada enviado', async () => {
    const { deps } = await cenario()
    expect(await situacaoDe(await obterSituacao(pedido(), deps))).toEqual({
      estado: 'sem_numero',
      numero: null,
      envio: {
        fase: 1,
        limiteDeHoje: 30,
        limitePorSaude: 30,
        limiteSemRitmo: 30,
        ritmo: 'automatico',
        emRecuperacao: false,
        iniciadasHoje: 0,
        pausado: false,
        motivoDaPausa: null,
      },
      janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
    })
  })

  it('percebe a queda consultando o provedor, e mantém o número para a reconexão', async () => {
    const { deps, whatsapp, instancia, conexoes } = await cenarioConectado()
    expect(await estadoDoNumeroNaCasca(deps.d1, deps.contaId)).toBe('conectado')

    whatsapp.derrubar(instancia)
    const caiu = await situacaoDe(await obterSituacao(pedido(), deps))
    expect(caiu).toMatchObject({ estado: 'desconectado', numero: NUMERO })
    expect(await estadoDoNumeroNaCasca(deps.d1, deps.contaId)).toBe('desconectado')

    // Reconexão guiada: mesma conexão, novo QR, nada é recriado.
    await prepararConexao(pedido({}), deps)
    expect((await corpoDe(await obterQr(pedido(), deps))).estado).toBe('aguardando_qr')
    whatsapp.conectar(instancia, NUMERO)
    expect((await situacaoDe(await obterSituacao(pedido(), deps))).estado).toBe('conectado')
    expect(await conexoes.historico()).toHaveLength(1)
  })

  it('reconectou: a pausa "o número caiu" sai na hora, pelo QR e pela situação; as outras ficam', async () => {
    const { deps, whatsapp, instancia } = await cenarioConectado()
    const envio = repositorioDeEnvio(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
    await acordarEnvio(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId), deps.agora)
    whatsapp.derrubar(instancia)
    await obterSituacao(pedido(), deps)
    await envio.pausarPeloAgendador('conexao_caiu', deps.agora, deps.agora + HORA_MS)

    // Pelo pedido do QR (a tela de conexão confirma por ele).
    await prepararConexao(pedido({}), deps)
    whatsapp.conectar(instancia, NUMERO)
    expect((await corpoDe(await obterQr(pedido(), deps))).estado).toBe('conectado')
    expect(await envio.obterEstado()).toMatchObject({ pausado: false, motivoDaPausa: null })
    expect(await estadoDoNumeroNaPilula(deps.d1, deps.contaId, deps.agora)).toBe('conectado')

    // Pela situação conferida no provedor (a volta descoberta sem o QR).
    await envio.pausarPeloAgendador('conexao_caiu', deps.agora, deps.agora + HORA_MS)
    expect((await situacaoDe(await obterSituacao(pedido(), deps))).envio.pausado).toBe(false)

    // A pausa do usuário não é da queda: fica.
    await envio.pausar('usuario', deps.agora)
    expect((await situacaoDe(await obterSituacao(pedido(), deps))).envio).toMatchObject({
      pausado: true,
      motivoDaPausa: 'usuario',
    })
  })

  it('a agenda efetiva respeita o teto por saúde e mantém os sorteios do dia', async () => {
    const { deps, conexoes } = await cenarioConectado()
    const conexao = await conexoes.obterAtiva()
    if (!conexao) throw new Error('a conexão devia existir')
    const envioEm = async (agora: number) =>
      (await situacaoDe(await obterSituacao(pedido(), { ...deps, agora }))).envio

    // recém-conectada (carência), no 1º dia depois da primeira abordagem e no 2º: sempre a rampa
    const inicial = await envioEm(deps.agora)
    expect(inicial.limitePorSaude).toBe(30)
    expect(inicial.limiteDeHoje).toBeLessThanOrEqual(30)
    const primeira = deps.agora + 2 * HORA_MS
    await repositorioDeSaude(
      deps.d1,
      deps.contaId,
      vendedorPrincipalDa(deps.contaId),
    ).registrarEvento({
      id: `abordagem-${conexao.id}`,
      tipo: 'abordagem',
      conexaoId: conexao.id,
      criadoEm: primeira,
    })
    expect((await envioEm(primeira + HORA_MS)).limiteDeHoje).toBe(inicial.limiteDeHoje)
    expect((await envioEm(primeira + DIA_MS + HORA_MS)).limitePorSaude).toBe(30)
  })

  it('QR code novo numa conexão que já conectou marca o número a conferir; o primeiro não (#160)', async () => {
    const { deps, whatsapp, instancia, conexoes } = await cenario()
    await prepararConexao(pedido({}), deps)
    expect((await corpoDe(await obterQr(pedido(), deps))).estado).toBe('aguardando_qr')
    expect((await conexoes.obterAtiva())?.numeroAConferirDesde).toBeNull()

    whatsapp.conectar(instancia, NUMERO)
    await obterSituacao(pedido(), deps)
    whatsapp.derrubar(instancia)
    const depois = { ...deps, agora: deps.agora + 60_000 }
    expect((await corpoDe(await obterQr(pedido(), depois))).estado).toBe('aguardando_qr')
    expect((await conexoes.obterAtiva())?.numeroAConferirDesde).toBe(depois.agora)
  })

  it('com o provedor fora do ar, mostra o que está gravado', async () => {
    const { deps, whatsapp } = await cenarioConectado()
    whatsapp.sairDoAr()
    const resposta = await obterSituacao(pedido(), deps)
    expect(resposta.status).toBe(200)
    expect(await situacaoDe(resposta)).toMatchObject({ estado: 'conectado', numero: NUMERO })
  })
})

describe('o mesmo número em dois vendedores da conta (seção 16)', () => {
  it('a situação conferida no provedor desfaz a conexão mais nova; a antiga fica', async () => {
    const c = await cenarioConectado()
    const adicional = await criarAdicional(c.deps.d1, c.conta)
    const instanciaB = `${c.instancia}-b`
    await conectarVendedor(c.deps.d1, c.conta, adicional, {
      instancia: instanciaB,
      agora: c.deps.agora + 60_000,
    })
    c.whatsapp.conectar(instanciaB, NUMERO)
    const doAdicional = { ...c.deps, agora: c.deps.agora + 120_000, vendedorId: adicional }

    const situacao = await situacaoDe(await obterSituacao(pedido(), doAdicional))
    expect(situacao).toMatchObject({ estado: 'sem_numero', numeroDeOutroVendedor: true })
    expect(c.whatsapp.chamadas).toContain(`remover:${instanciaB}`)
    expect(await c.conexoes.obterAtiva()).toMatchObject({ estado: 'conectada', numero: NUMERO })
  })

  it('a reconexão da conexão antiga não a remove: sai a mais nova', async () => {
    const c = await cenarioConectado()
    const adicional = await criarAdicional(c.deps.d1, c.conta)
    const instanciaB = `${c.instancia}-b`
    // A nova ficou gravada com o número (a conferência dela se perdeu).
    await conectarVendedor(c.deps.d1, c.conta, adicional, {
      instancia: instanciaB,
      numero: NUMERO,
      agora: c.deps.agora + 60_000,
    })
    c.whatsapp.derrubar(c.instancia)
    await obterSituacao(pedido(), c.deps)
    c.whatsapp.conectar(c.instancia, NUMERO)
    const depois = { ...c.deps, agora: c.deps.agora + 120_000 }

    expect(await situacaoDe(await obterSituacao(pedido(), depois))).toMatchObject({
      estado: 'conectado',
      numero: NUMERO,
    })
    expect(c.whatsapp.chamadas).toContain(`remover:${instanciaB}`)
    expect(c.whatsapp.chamadas).not.toContain(`remover:${c.instancia}`)
    expect(await repositorioDeConexoes(c.deps.d1, c.conta, adicional).obterAtiva()).toBeNull()
  })
})

describe('o WhatsApp pessoal pode ser o número do bot (número único, 17/11/2026)', () => {
  const PESSOAL = '5511912345678'

  /** Conta com o WhatsApp pessoal cadastrado e a conexão esperando o QR code. */
  async function cenarioComPessoal() {
    const c = await cenario()
    await repositorioDeContas(c.deps.d1, c.conta).atualizar(
      { whatsappPessoal: PESSOAL },
      c.deps.agora,
    )
    await prepararConexao(pedido({}), c.deps)
    return c
  }

  it('compara no formato normalizado, com ou sem DDI, pontuação e nono dígito', () => {
    expect(ehOMesmoCelular('5511912345678', '(11) 91234-5678')).toBe(true)
    expect(ehOMesmoCelular('5511912345678', '011 91234 5678')).toBe(true)
    // Conta antiga do WhatsApp, que o provedor devolve sem o nono dígito.
    expect(ehOMesmoCelular('551112345678', '5511912345678')).toBe(true)
    expect(ehOMesmoCelular('5511912345678', '5511912345679')).toBe(false)
    expect(ehOMesmoCelular('5511912345678', '5521912345678')).toBe(false)
    expect(ehOMesmoCelular(null, '5511912345678')).toBe(false)
    expect(ehOMesmoCelular('5511912345678', null)).toBe(false)
  })

  it('leu o QR com o número pessoal: conecta normalmente', async () => {
    const { deps, whatsapp, instancia, conexoes } = await cenarioComPessoal()
    whatsapp.conectar(instancia, PESSOAL)

    expect(await situacaoDe(await obterSituacao(pedido(), deps))).toMatchObject({
      estado: 'conectado',
      numero: PESSOAL,
    })
    expect(whatsapp.chamadas).not.toContain(`remover:${instancia}`)
    expect(await conexoes.obterAtiva()).toMatchObject({ estado: 'conectada', numero: PESSOAL })
  })

  it('o pedido do QR code responde "conectado" com o número pessoal', async () => {
    const { deps, whatsapp, instancia } = await cenarioComPessoal()
    whatsapp.conectar(instancia, PESSOAL)

    expect(await corpoDe(await obterQr(pedido(), deps))).toMatchObject({ estado: 'conectado' })
    expect(whatsapp.existe(instancia)).toBe(true)
  })
})

describe('pausar e retomar os envios', () => {
  it('pausa manual e a volta dela', async () => {
    const { deps } = await cenarioConectado()

    const pausado = await situacaoDe(await pausarOuRetomarEnvios(pedido({ acao: 'pausar' }), deps))
    expect(pausado.envio).toMatchObject({ pausado: true, motivoDaPausa: 'usuario' })
    expect(await estadoDoNumeroNaCasca(deps.d1, deps.contaId)).toBe('pausado')
    expect(await estadoDoNumeroNaPilula(deps.d1, deps.contaId)).toBe('pausado')

    const retomado = await situacaoDe(
      await pausarOuRetomarEnvios(pedido({ acao: 'retomar' }), deps),
    )
    expect(retomado.envio).toMatchObject({ pausado: false, motivoDaPausa: null })
    expect(await estadoDoNumeroNaCasca(deps.d1, deps.contaId)).toBe('conectado')
  })

  it('pausa de proteção não sai pelo botão, e a resposta explica o motivo', async () => {
    const { deps } = await cenarioConectado()
    const envio = repositorioDeEnvio(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
    await envio.pausar('recusas', deps.agora)

    // Pausar de novo não troca o motivo.
    await pausarOuRetomarEnvios(pedido({ acao: 'pausar' }), deps)
    const resposta = await pausarOuRetomarEnvios(pedido({ acao: 'retomar' }), deps)
    expect(resposta.status).toBe(409)
    expect((await corpoDe(resposta)).erro).toMatch(/muitas empresas recusaram/)
    expect(await envio.obterEstado()).toMatchObject({ pausado: true, motivoDaPausa: 'recusas' })
  })

  it('restrição do WhatsApp (erro 463): o usuário pode retomar antes do prazo; administração não', async () => {
    const { deps } = await cenarioConectado()
    const envio = repositorioDeEnvio(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
    await envio.pausar('restricao_do_whatsapp', deps.agora)
    const retomado = await situacaoDe(
      await pausarOuRetomarEnvios(pedido({ acao: 'retomar' }), deps),
    )
    expect(retomado.envio).toMatchObject({ pausado: false, motivoDaPausa: null })

    const outra = await cenarioConectado()
    await repositorioDeEnvio(
      outra.deps.d1,
      outra.deps.contaId,
      vendedorPrincipalDa(outra.deps.contaId),
    ).pausar('administracao', outra.deps.agora)
    const resposta = await pausarOuRetomarEnvios(pedido({ acao: 'retomar' }), outra.deps)
    expect(resposta.status).toBe(409)
    expect((await corpoDe(resposta)).erro).toMatch(/equipe do PJ Closer/)
  })

  it('retomar sem estar pausado não é erro; ação desconhecida é recusada', async () => {
    const { deps } = await cenarioConectado()
    expect((await pausarOuRetomarEnvios(pedido({ acao: 'retomar' }), deps)).status).toBe(200)
    expect((await pausarOuRetomarEnvios(pedido({ acao: 'apagar' }), deps)).status).toBe(422)
  })
})

describe('isolamento entre contas no número', () => {
  it('a conta B não vê nem mexe no número e nos envios da conta A', async () => {
    const a = await cenarioConectado()
    await pausarOuRetomarEnvios(pedido({ acao: 'pausar' }), a.deps)
    const b = await cenario()

    expect(await situacaoDe(await obterSituacao(pedido(), b.deps))).toMatchObject({
      estado: 'sem_numero',
      numero: null,
      envio: { pausado: false },
    })
    expect((await obterQr(pedido(), b.deps)).status).toBe(409)
    await pausarOuRetomarEnvios(pedido({ acao: 'retomar' }), b.deps)
    await prepararConexao(pedido({ trocar: true }), b.deps)

    expect(await a.conexoes.obterAtiva()).toMatchObject({ estado: 'conectada', numero: NUMERO })
    expect(
      await repositorioDeEnvio(
        a.deps.d1,
        a.conta as IdConta,
        vendedorPrincipalDa(a.conta as IdConta),
      ).obterEstado(),
    ).toMatchObject({
      pausado: true,
      motivoDaPausa: 'usuario',
    })
    expect((await b.conexoes.obterAtiva())?.instancia).toBe(b.instancia)
  })
})
