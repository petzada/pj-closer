import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  ESPERA_DA_RECUPERACAO_MS,
  ESPERA_DA_SEGUNDA_OFERTA_MS,
  LEMBRETE_ANTES_DO_FIM_MS,
  VALIDADE_DA_OFERTA_MS,
  percentualNoPreco,
  precoComDesconto,
  precoDaPrimeiraAssinatura,
} from '../../../assinatura'
import {
  ESPERAS_DO_LEMBRETE_DE_ONBOARDING_MS,
  IDADE_MAXIMA_PARA_OFERTA_MS,
} from '../../../assinatura/recuperacao'
import { HORA_MS as HORA, MINUTO_MS } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import {
  assinaturas,
  avisosAoFundador,
  contas,
  emails,
  ofertasDeRecuperacao,
  pagamentos,
} from '../../esquema'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarContasDeTeste,
  testarIsolamento,
} from '../../testes/isolamento'
import { repositorioDeAssinaturas } from '../assinaturas/assinaturas'
import { repositorioDeEmails } from '../emails/emails'
import { repositorioDePerfil } from '../perfil/perfil'
import {
  abrirOferta,
  campanhaLigada,
  contasParaLembreteDeOnboarding,
  contasParaPrimeiraOferta,
  contasParaSegundaOferta,
  enfileirarLembreteDeOnboarding,
  LIMITE_DA_LISTA_DA_RECUPERACAO,
  ligarCampanha,
  repositorioDeRecuperacao,
  resumoDaRecuperacao,
} from './recuperacao'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

/** Conta criada há uma hora, pelo relógio do teste, que já chegou à assinatura. */
async function contaAntiga(agora: number) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'recuperacao')
  await daConta(d1, contaId).atualizar(contas, {
    criadoEm: agora - 60 * MINUTO_MS,
    onboardingEtapa: 'conexao',
  })
  return { d1, contaId }
}

async function pagar(contaId: Awaited<ReturnType<typeof criarContaDeTeste>>, agora: number) {
  const repo = repositorioDeAssinaturas(bancoDeTeste(), contaId)
  await repo.reservarVaga({ meio: 'cartao', agora })
  const idNoProvedor = `rec-${crypto.randomUUID()}`
  const aberta = await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
  const pago = await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: aberta!.valorCentavos,
    pagoEm: agora,
    agora,
  })
  return { valorCentavos: aberta!.valorCentavos, pago, pagamentoId: aberta!.pagamento.id }
}

describe('regras da recuperação', () => {
  it('10% em cima do preço único (ou do Essencial, com os planos), em centavos inteiros', () => {
    expect(precoDaPrimeiraAssinatura(10)).toBe(8_730)
    expect(precoDaPrimeiraAssinatura(null)).toBe(9_700)
    // Com a chave `planos`: sobre R$ 47,90, arredondando ao centavo mais perto (4311).
    expect(precoDaPrimeiraAssinatura(10, true)).toBe(4_311)
    expect(precoDaPrimeiraAssinatura(null, true)).toBe(4_790)
    // As ofertas de antes, ainda abertas, seguem sobre os R$ 67,99 prometidos (o teto da tabela,
    // na cobrança, as leva a R$ 47,90).
    expect(precoDaPrimeiraAssinatura(20, true)).toBe(5_439)
    expect(precoDaPrimeiraAssinatura(25, true)).toBe(5_099)
    expect(precoComDesconto(9_700, 0)).toBe(9_700)
    expect(percentualNoPreco(8_730)).toBe(10)
    expect(percentualNoPreco(4_311)).toBe(10)
    expect(percentualNoPreco(7_760)).toBe(20)
    expect(percentualNoPreco(5_099)).toBe(25)
    expect(percentualNoPreco(9_700)).toBeNull()
    expect(percentualNoPreco(4_790)).toBeNull()
    // Reserva aberta antes do preço único, com o desconto sobre os R$ 147 antigos.
    expect(percentualNoPreco(11_760)).toBe(20)
    expect(percentualNoPreco(11_025)).toBe(25)
  })
})

describe('quem recebe oferta', () => {
  it('a conta entra 30 minutos depois de criada, e só uma vez', async () => {
    const agora = Date.now()
    const d1 = bancoDeTeste()
    const nova = await criarContaDeTeste(d1, 'nova')
    await daConta(d1, nova).atualizar(contas, {
      criadoEm: agora - ESPERA_DA_RECUPERACAO_MS + MINUTO_MS,
      onboardingEtapa: 'conexao',
    })
    const { contaId } = await contaAntiga(agora)

    const elegiveis = await contasParaPrimeiraOferta(d1, agora, 10_000)
    expect(elegiveis).toContain(contaId)
    expect(elegiveis).not.toContain(nova)

    expect(await abrirOferta(d1, contaId, 1, agora)).toBe(true)
    expect(await abrirOferta(d1, contaId, 1, agora)).toBe(false)
    expect(await contasParaPrimeiraOferta(d1, agora, 10_000)).not.toContain(contaId)

    const fila = await repositorioDeEmails(d1, contaId).listar()
    expect(
      fila
        .map((e) => [e.tipo, e.enviarAPartirDe])
        .sort()
        .reverse(),
    ).toEqual([
      ['recuperacao_oferta', agora],
      ['recuperacao_lembrete', agora + VALIDADE_DA_OFERTA_MS - LEMBRETE_ANTES_DO_FIM_MS],
    ])
  })

  it('fica de fora quem pagou, o fundador, quem cancelou e quem recusou ofertas', async () => {
    const agora = Date.now()
    const d1 = bancoDeTeste()
    const pagante = (await contaAntiga(agora)).contaId
    await pagar(pagante, agora)
    const fundador = (await contaAntiga(agora)).contaId
    await daConta(d1, fundador).atualizar(contas, { papel: 'fundador' })
    const cancelada = (await contaAntiga(agora)).contaId
    await daConta(d1, cancelada).atualizar(contas, { canceladaEm: agora, apagarEm: agora })
    const recusou = (await contaAntiga(agora)).contaId
    await daConta(d1, recusou).atualizar(contas, { ofertasRecusadasEm: agora })
    // Reserva aberta sem pagamento não tira ninguém da campanha.
    const reservou = (await contaAntiga(agora)).contaId
    await repositorioDeAssinaturas(d1, reservou).reservarVaga({
      meio: 'cartao',
      agora,
    })

    const elegiveis = await contasParaPrimeiraOferta(d1, agora, 10_000)
    for (const fora of [pagante, fundador, cancelada, recusou])
      expect(elegiveis).not.toContain(fora)
    expect(elegiveis).toContain(reservou)
  })

  it('quem parou nas perguntas ou nos termos não recebe oferta: recebe o lembrete', async () => {
    const agora = Date.now()
    const { d1, contaId: nasPerguntas } = await contaAntiga(agora)
    await daConta(d1, nasPerguntas).atualizar(contas, { onboardingEtapa: 'entrevista' })
    const nosTermos = (await contaAntiga(agora)).contaId
    await daConta(d1, nosTermos).atualizar(contas, { onboardingEtapa: 'aceite' })

    const elegiveis = await contasParaPrimeiraOferta(d1, agora, 10_000)
    expect(elegiveis).not.toContain(nasPerguntas)
    expect(elegiveis).not.toContain(nosTermos)
  })

  // Seção 20: ao voltarem a abrir (a chave `planos` as segurou até o recálculo sobre o Essencial),
  // só as contas dentro da janela natural (a dos lembretes de onboarding) recebem, sem disparo em
  // massa das acumuladas.
  it('conta ou primeira oferta mais velha que a janela fica de fora; dentro dela, nada muda', async () => {
    const agora = Date.now()
    const { d1, contaId: dentro } = await contaAntiga(agora)
    await daConta(d1, dentro).atualizar(contas, {
      criadoEm: agora - IDADE_MAXIMA_PARA_OFERTA_MS + HORA,
    })
    const velha = (await contaAntiga(agora)).contaId
    await daConta(d1, velha).atualizar(contas, {
      criadoEm: agora - IDADE_MAXIMA_PARA_OFERTA_MS - HORA,
    })
    const elegiveis = await contasParaPrimeiraOferta(d1, agora, 10_000)
    expect(elegiveis).toContain(dentro)
    expect(elegiveis).not.toContain(velha)

    // A segunda: a primeira venceu há mais que a janela.
    const antes = agora - IDADE_MAXIMA_PARA_OFERTA_MS - VALIDADE_DA_OFERTA_MS - HORA
    const segundaVelha = (await contaAntiga(antes)).contaId
    await abrirOferta(d1, segundaVelha, 1, antes)
    expect(await contasParaSegundaOferta(d1, agora, 10_000)).not.toContain(segundaVelha)
  })

  it('a segunda oferta não abre mais (seção 21: uma oferta só, de 10%)', async () => {
    const agora = Date.now()
    const { d1, contaId } = await contaAntiga(agora)
    await abrirOferta(d1, contaId, 1, agora)
    const depois = agora + VALIDADE_DA_OFERTA_MS + ESPERA_DA_SEGUNDA_OFERTA_MS
    await expect(abrirOferta(d1, contaId, 2, depois)).rejects.toThrow(/desconhecida/)
    const repo = repositorioDeRecuperacao(d1, contaId)
    expect(await repo.vigente(depois)).toBeNull()
  })
})

describe('o desconto no preço da assinatura', () => {
  it('a reserva nova já nasce com o desconto, em cima do preço de fundador', async () => {
    const agora = Date.now()
    const { d1, contaId } = await contaAntiga(agora)
    await abrirOferta(d1, contaId, 1, agora)

    const { valorCentavos, pago, pagamentoId } = await pagar(contaId, agora + 1)
    expect(valorCentavos).toBe(8_730)
    expect(pago.resultado).toBe('aplicado')

    const repo = repositorioDeAssinaturas(d1, contaId)
    const resumo = await repo.resumo(agora + 2)
    expect(resumo.assinatura?.precoCentavos).toBe(8_730)
    // A oferta fica marcada como usada e o fundador é avisado, uma vez.
    expect((await repositorioDeRecuperacao(d1, contaId).obter(1))?.pagaEm).toBe(agora + 1)
    const aviso = await global(d1).primeiro(
      avisosAoFundador,
      eq(avisosAoFundador.chave, `assinatura:${pagamentoId}`),
    )
    expect(aviso?.texto).toContain('Nova assinatura')
    expect(aviso?.texto).toContain('R$ 87,30')
    expect(aviso?.texto).toContain('oferta de recuperação (10%)')
  })

  it('a reserva aberta ganha o desconto quando a oferta abre e o perde quando ela vence', async () => {
    const agora = Date.now()
    const { d1, contaId } = await contaAntiga(agora)
    const repo = repositorioDeAssinaturas(d1, contaId)
    const preco = async (quando: number) => {
      const reserva = await repo.reservarVaga({ meio: 'pix_automatico', agora: quando })
      return reserva.resultado === 'reservada' ? reserva.assinatura.precoCentavos : null
    }

    expect(await preco(agora)).toBe(9_700)
    await abrirOferta(d1, contaId, 1, agora + 1)
    expect(await preco(agora + 2)).toBe(8_730)
    // A reserva vale 24 h e a oferta 48 h: a reserva nova, depois do fim da oferta, é pelo preço cheio.
    expect(await preco(agora + 1 + VALIDADE_DA_OFERTA_MS)).toBe(9_700)
  })

  it('conta sem oferta segue o preço de sempre', async () => {
    const agora = Date.now()
    const { contaId } = await contaAntiga(agora)
    expect((await pagar(contaId, agora)).valorCentavos).toBe(9_700)
  })
})

describe('campanha e painel', () => {
  it('liga e desliga; o resumo conta ofertas e assinaturas com desconto', async () => {
    const agora = Date.now()
    const d1 = bancoDeTeste()
    expect(await campanhaLigada(d1)).toBe(true)
    await ligarCampanha(d1, false, agora)
    expect(await campanhaLigada(d1)).toBe(false)
    await ligarCampanha(d1, true, agora)
    expect(await campanhaLigada(d1)).toBe(true)

    const { contaId } = await contaAntiga(agora)
    await abrirOferta(d1, contaId, 1, agora)
    await pagar(contaId, agora + 1)
    const resumo = await resumoDaRecuperacao(d1, agora + 2)
    expect(resumo.ligada).toBe(true)
    expect(resumo.contasComOferta).toBeGreaterThan(0)
    expect(resumo.assinantes.find((a) => a.contaId === contaId)).toMatchObject({
      percentual: 10,
      precoCentavos: 8_730,
    })
  })

  it('separa quem pagou de quem segue ativo: reembolso e cancelamento não contam', async () => {
    const agora = Date.now()
    const d1 = bancoDeTeste()
    const antes = await resumoDaRecuperacao(d1, agora + 10)

    const ativa = (await contaAntiga(agora)).contaId
    const reembolsada = (await contaAntiga(agora)).contaId
    const encerrada = (await contaAntiga(agora)).contaId
    const emTentativa = (await contaAntiga(agora)).contaId
    for (const conta of [ativa, reembolsada, encerrada, emTentativa]) {
      await abrirOferta(d1, conta, 1, agora)
      await pagar(conta, agora + 1)
    }
    await daConta(d1, reembolsada).atualizar(pagamentos, {
      estado: 'reembolsado',
      reembolsadoEm: agora + 2,
    })
    await daConta(d1, encerrada).atualizar(assinaturas, { estado: 'encerrada' })
    // Cobrança da renovação falhou: já pagou antes, segue assinando enquanto tenta de novo.
    await daConta(d1, emTentativa).atualizar(assinaturas, { estado: 'em_tentativa' })

    const depois = await resumoDaRecuperacao(d1, agora + 10)
    expect(depois.pagas - antes.pagas).toBe(4)
    expect(depois.ativas - antes.ativas).toBe(2)
  })

  it('a conversão divide só pelas ofertas encerradas; as no prazo ficam em aberto', async () => {
    const agora = Date.now()
    const d1 = bancoDeTeste()
    const antes = await resumoDaRecuperacao(d1, agora)
    const antesDoFim = await resumoDaRecuperacao(d1, agora + VALIDADE_DA_OFERTA_MS)

    const noPrazo = (await contaAntiga(agora)).contaId
    await abrirOferta(d1, noPrazo, 1, agora - 1)
    const vencida = (await contaAntiga(agora)).contaId
    await abrirOferta(d1, vencida, 1, agora - VALIDADE_DA_OFERTA_MS - 1)
    const paga = (await contaAntiga(agora)).contaId
    await abrirOferta(d1, paga, 1, agora - 1)
    await pagar(paga, agora - 1)

    const depois = await resumoDaRecuperacao(d1, agora)
    expect(depois.contasComOferta - antes.contasComOferta).toBe(3)
    expect(depois.emAberto - antes.emAberto).toBe(1)
    expect(depois.decididas - antes.decididas).toBe(2)
    expect(depois.decididas).toBe(depois.contasComOferta - depois.emAberto)
    expect(depois.conversao).toBe(depois.pagas / depois.decididas)

    // Quando o prazo acaba, a oferta sai de "em aberto" e entra na conversão.
    const fim = await resumoDaRecuperacao(d1, agora + VALIDADE_DA_OFERTA_MS)
    expect(fim.emAberto - antesDoFim.emAberto).toBe(0)
    expect(fim.decididas - antesDoFim.decididas).toBe(3)
  })

  it('o preço é o que a pessoa pagou, mesmo depois de cancelar', async () => {
    const agora = Date.now()
    const { d1, contaId } = await contaAntiga(agora)
    await abrirOferta(d1, contaId, 1, agora)
    await pagar(contaId, agora + 1)
    // Ao cancelar, a assinatura volta ao preço cheio; o painel continua mostrando o valor pago.
    await daConta(d1, contaId).atualizar(assinaturas, { precoCentavos: 9_700 })

    const resumo = await resumoDaRecuperacao(d1, agora + 2)
    expect(resumo.assinantes.find((a) => a.contaId === contaId)?.precoCentavos).toBe(8_730)
  })

  it('os totais não param no limite da lista', async () => {
    const agora = Date.now()
    const d1 = bancoDeTeste()
    const antes = await resumoDaRecuperacao(d1, agora)
    const novas = LIMITE_DA_LISTA_DA_RECUPERACAO + 5
    // Mais de 200 contas: criadas numa ida só ao D1 e com as ofertas gravadas em outra (uma ida por
    // conta passava dos 3 s na VPS, #126).
    const lote = await criarContasDeTeste(d1, 'lote', novas)
    const [primeira, ...demais] = lote.map((conta) =>
      daConta(d1, conta).inserir(ofertasDeRecuperacao, {
        id: crypto.randomUUID(),
        numero: 1,
        percentual: 10,
        token: crypto.randomUUID(),
        validaAte: agora - 1,
        pagaEm: agora - 2,
        criadoEm: agora - 3,
        atualizadoEm: agora - 2,
      }),
    )
    await daConta(d1, lote[0]).lote([primeira, ...demais])

    const depois = await resumoDaRecuperacao(d1, agora)
    expect(depois.pagas - antes.pagas).toBe(novas)
    expect(depois.contasComOferta - antes.contasComOferta).toBe(novas)
    expect(depois.assinantes).toHaveLength(LIMITE_DA_LISTA_DA_RECUPERACAO)
  })

  it('a conta do fundador fica fora dos números', async () => {
    const agora = Date.now()
    const d1 = bancoDeTeste()
    const antes = await resumoDaRecuperacao(d1, agora + 10)

    const fundador = (await contaAntiga(agora)).contaId
    await abrirOferta(d1, fundador, 1, agora)
    await pagar(fundador, agora + 1)
    await daConta(d1, fundador).atualizar(emails, { estado: 'enviado' })
    await daConta(d1, fundador).atualizar(contas, { papel: 'fundador' })

    const depois = await resumoDaRecuperacao(d1, agora + 10)
    expect(depois.contasComOferta).toBe(antes.contasComOferta)
    expect(depois.emailsEnviados).toBe(antes.emailsEnviados)
    expect(depois.pagas).toBe(antes.pagas)
    expect(depois.ativas).toBe(antes.ativas)
    expect(depois.assinantes.some((a) => a.contaId === fundador)).toBe(false)
  })

  it('o pedido de não receber ofertas só vale com o token da própria conta', async () => {
    const agora = Date.now()
    const { d1, contaId } = await contaAntiga(agora)
    await abrirOferta(d1, contaId, 1, agora)
    const repo = repositorioDeRecuperacao(d1, contaId)
    const { token } = (await repo.obter(1))!

    expect(await repo.recusarOfertas('token-errado', agora)).toBe(false)
    expect(await repo.recusou()).toBe(false)
    expect(await repo.recusarOfertas(token, agora)).toBe(true)
    expect(await repo.recusou()).toBe(true)
  })
})

testarIsolamento('recuperação', {
  async semear(d1, contaA) {
    await abrirOferta(d1, contaA, 1, 1_000)
    return { token: (await repositorioDeRecuperacao(d1, contaA).obter(1))!.token }
  },
  tentativas: {
    'listar as ofertas': (d1, contaB) => repositorioDeRecuperacao(d1, contaB).listar(),
    'ler a oferta vigente': (d1, contaB) => repositorioDeRecuperacao(d1, contaB).vigente(2_000),
    'marcar a oferta como paga': (d1, contaB) =>
      repositorioDeRecuperacao(d1, contaB).marcarPaga(20, 2_000),
    'recusar ofertas com o token alheio': (d1, contaB, { token }) =>
      repositorioDeRecuperacao(d1, contaB).recusarOfertas(token, 2_000),
  },
})

describe('lembrete de onboarding', () => {
  /** Conta parada nas perguntas desde `paradaHa` atrás. */
  async function parada(agora: number, paradaHa: number) {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'lembrete')
    await daConta(d1, contaId).atualizar(contas, {
      criadoEm: agora - paradaHa,
      atualizadoEm: agora - paradaHa,
      onboardingEtapa: 'entrevista',
    })
    return { d1, contaId }
  }

  it('o primeiro sai depois de 1 hora parado, uma vez só', async () => {
    const agora = Date.now()
    const { d1, contaId } = await parada(agora, ESPERAS_DO_LEMBRETE_DE_ONBOARDING_MS[0])
    const recente = (await parada(agora, ESPERAS_DO_LEMBRETE_DE_ONBOARDING_MS[0] - MINUTO_MS))
      .contaId

    const elegiveis = await contasParaLembreteDeOnboarding(d1, agora, 1, 10_000)
    expect(elegiveis).toContain(contaId)
    expect(elegiveis).not.toContain(recente)

    expect(await enfileirarLembreteDeOnboarding(d1, contaId, 1, agora)).toBe(true)
    expect(await enfileirarLembreteDeOnboarding(d1, contaId, 1, agora)).toBe(false)
    expect(await contasParaLembreteDeOnboarding(d1, agora, 1, 10_000)).not.toContain(contaId)
    const fila = await repositorioDeEmails(d1, contaId).listar()
    expect(fila.map((e) => [e.tipo, e.dados])).toEqual([
      ['onboarding_lembrete', { lembreteNumero: 1 }],
    ])
  })

  it('o segundo só sai 24 horas parado e pelo menos 20 horas depois do primeiro', async () => {
    const agora = Date.now()
    const { d1, contaId } = await parada(agora, 30 * HORA)
    // Parada há 30 horas, sem o primeiro: o segundo não sai antes dele.
    expect(await contasParaLembreteDeOnboarding(d1, agora, 2, 10_000)).not.toContain(contaId)

    await enfileirarLembreteDeOnboarding(d1, contaId, 1, agora - 2 * HORA)
    expect(await contasParaLembreteDeOnboarding(d1, agora, 2, 10_000)).not.toContain(contaId)
    expect(await contasParaLembreteDeOnboarding(d1, agora + 18 * HORA, 2, 10_000)).toContain(
      contaId,
    )
  })

  it('fica de fora quem seguiu adiante, quem mexeu no perfil há pouco e conta velha', async () => {
    const agora = Date.now()
    const { d1, contaId: adiante } = await parada(agora, 2 * HORA)
    await daConta(d1, adiante).atualizar(contas, { onboardingEtapa: 'conexao' })
    const mexendo = (await parada(agora, 2 * HORA)).contaId
    await repositorioDePerfil(d1, mexendo, vendedorPrincipalDa(mexendo)).salvarRespostas(
      { apresentacao: 'Marcio' },
      agora,
    )
    const velha = (await parada(agora, 15 * 24 * HORA)).contaId
    const recusou = (await parada(agora, 2 * HORA)).contaId
    await daConta(d1, recusou).atualizar(contas, { ofertasRecusadasEm: agora })

    const elegiveis = await contasParaLembreteDeOnboarding(d1, agora, 1, 10_000)
    for (const fora of [adiante, mexendo, velha, recusou]) expect(elegiveis).not.toContain(fora)
  })
})
