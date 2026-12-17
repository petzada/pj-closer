import { MODULOS_DO_MOTOR } from '../../../contratos/eventos'
import { describe, expect, it } from 'vitest'
import { ROTINAS } from '../../../../motor/src/registro'
import { CONEXOES_CONTRATADAS, INSTANCIAS_DE_OUTROS_PROJETOS } from '../../../assinatura'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../../../contratos/tempo'
import {
  PASSOS_DO_FUNIL_DO_ONBOARDING,
  analisarFunil,
  periodoDoFunil,
  type PassoDoFunilDoOnboarding,
} from '../../../contratos/funil-do-onboarding'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta, global } from '../../dono'
import {
  aceites,
  assinaturas,
  avisosRecebidos,
  buscas,
  campanhas,
  conexoes,
  contas,
  conversas,
  estadosDeEnvioDosVendedores,
  eventosDeSaude,
  mensagens,
  pagamentos,
  passosDoPagamento,
  perfisDosVendedores,
  rotinas,
  vendedores,
} from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { criarAdicional } from '../adicionais/testes/apoio'
import { repositorioDeBloqueios } from '../protecao/protecao'
import {
  AVISO_PARADO_NO_PAINEL_MS,
  INTERVALO_DAS_ROTINAS_MIN,
  JANELA_DOS_REEMBOLSOS_MS,
  LIMITE_MAXIMO,
  atrasoToleradoMs,
  paginaValida,
  repositorioAdmin,
  situacaoDaRotina,
} from './admin'

// Quarta-feira, 11/11/2026, 12h em Brasília.
const AGORA = Date.UTC(2026, 10, 11, 15, 0)
const novoId = () => crypto.randomUUID()
const celular = () => `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`

async function conectar(contaId: IdConta, estado: 'conectada' | 'desconectada' | 'banida') {
  await daConta(bancoDeTeste(), contaId).inserir(conexoes, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: novoId(),
    instancia: `pj-closer-${contaId}`,
    estado,
    numero: celular(),
    conectadaEm: AGORA - DIA_MS,
    desconectadaEm: estado === 'conectada' ? null : AGORA - HORA_MS,
    motivoDaQueda: estado === 'conectada' ? null : 'sessão encerrada',
    criadoEm: AGORA - DIA_MS,
    atualizadoEm: AGORA - HORA_MS,
  })
}

async function evento(contaId: IdConta, tipo: 'abordagem' | 'resposta' | 'recusa', em: number) {
  await daConta(bancoDeTeste(), contaId).inserir(eventosDeSaude, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: novoId(),
    tipo,
    criadoEm: em,
  })
}

async function conversa(contaId: IdConta, estagio: 'abordado' | 'respondeu' | null) {
  const id = novoId()
  const escopo = daConta(bancoDeTeste(), contaId)
  await escopo.inserir(conversas, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id,
    telefone: celular(),
    origem: estagio ? 'bot' : 'externa',
    estagio,
    ultimaMensagemEm: AGORA - 10 * MINUTO_MS,
    ultimaMensagemPrevia: 'SEGREDO-DA-CONVERSA',
    anotacoes: 'SEGREDO-DA-CONVERSA',
    criadoEm: AGORA - HORA_MS,
    atualizadoEm: AGORA - HORA_MS,
  })
  await escopo.inserir(mensagens, {
    id: novoId(),
    conversaId: id,
    autor: 'lead',
    estado: 'recebida',
    texto: 'SEGREDO-DA-CONVERSA',
    criadoEm: AGORA - 10 * MINUTO_MS,
  })
  return id
}

async function aviso(
  estado: 'recebido' | 'falhou' | 'ignorado' | 'processado',
  recebidoEm: number,
  erro: string | null = null,
) {
  const id = novoId()
  await global(bancoDeTeste()).inserir(avisosRecebidos, {
    id,
    provedor: 'whatsmiau',
    idNoProvedor: id,
    instancia: 'pj-closer-alguma',
    tipo: 'mensagem_recebida',
    corpo: { texto: 'SEGREDO-DA-CONVERSA' },
    estado,
    erro,
    recebidoEm,
  })
  return id
}

async function assinar(contaId: IdConta, idNoProvedor: string | null = null) {
  const id = novoId()
  await daConta(bancoDeTeste(), contaId).inserir(assinaturas, {
    id,
    estado: 'ativa',
    meio: 'pix_automatico',
    provedor: 'woovi',
    precoCentavos: 9_700,
    idNoProvedor,
    iniciadaEm: AGORA - DIA_MS,
    periodoAte: AGORA + 29 * DIA_MS,
    criadoEm: AGORA - DIA_MS,
    atualizadoEm: AGORA - DIA_MS,
  })
  return id
}

async function avisoDePagamento(
  provedor: 'woovi' | 'abacatepay' | 'whatsmiau',
  erro: string,
  corpo: Record<string, unknown>,
  recebidoEm = AGORA - HORA_MS,
  estado: 'ignorado' | 'processado' = 'ignorado',
) {
  const id = novoId()
  await global(bancoDeTeste()).inserir(avisosRecebidos, {
    id,
    provedor,
    idNoProvedor: `aviso-${id}`,
    tipo: 'PIX_AUTOMATIC_COBR_COMPLETED',
    corpo,
    estado,
    erro,
    recebidoEm,
  })
  return id
}

describe('paginação', () => {
  it('mantém página e limite dentro dos tetos, venha o que vier', () => {
    expect(paginaValida()).toEqual({ pagina: 1, limite: 25 })
    expect(paginaValida({ pagina: '3', limite: '10' })).toEqual({ pagina: 3, limite: 10 })
    expect(paginaValida({ pagina: '-2', limite: '100000' })).toEqual({
      pagina: 1,
      limite: LIMITE_MAXIMO,
    })
    expect(paginaValida({ pagina: 'abc', limite: null })).toEqual({ pagina: 1, limite: 25 })
  })
})

describe('visão geral', () => {
  it('conta clientes, funil, pagantes, MRR, conexões e o movimento de hoje e de 7 dias', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const antes = await repo.visaoGeral(AGORA)

    const a = await criarContaDeTeste(d1, 'geral')
    const b = await criarContaDeTeste(d1, 'geral')
    await criarContaDeTeste(d1, 'geral')
    await daConta(d1, a).atualizar(contas, { onboardingEtapa: 'concluido' })
    await daConta(d1, b).atualizar(contas, { onboardingEtapa: 'concluido' })
    await conectar(a, 'conectada')
    await conectar(b, 'desconectada')
    await evento(a, 'abordagem', AGORA - HORA_MS)
    await evento(b, 'abordagem', AGORA - 2 * DIA_MS)
    await evento(a, 'resposta', AGORA - 2 * DIA_MS)
    await evento(b, 'recusa', AGORA - 30 * MINUTO_MS)
    await evento(a, 'abordagem', AGORA - 9 * DIA_MS) // fora dos 7 dias
    await assinar(a)
    // `b` abriu o pagamento e não pagou: aparece no funil, não nos pagantes.
    await daConta(d1, b).inserir(assinaturas, {
      id: novoId(),
      estado: 'pendente',
      meio: 'cartao',
      fundador: true,
      precoCentavos: 9_700,
      novaTentativaEm: AGORA + HORA_MS,
      criadoEm: AGORA - HORA_MS,
      atualizadoEm: AGORA - HORA_MS,
    })

    const depois = await repo.visaoGeral(AGORA)
    const mais = (f: (v: typeof depois) => number) => f(depois) - f(antes)
    expect(mais((v) => v.contas.total)).toBe(3)
    expect(mais((v) => v.contas.concluiramCadastro)).toBe(2)
    expect(mais((v) => v.contas.comNumeroConectado)).toBe(1)
    expect(mais((v) => v.funil.abriramAssinatura)).toBe(2)
    expect(mais((v) => v.funil.pagaram)).toBe(1)
    expect(mais((v) => v.pagantes.quantidade)).toBe(1)
    expect(mais((v) => v.pagantes.mrrCentavos)).toBe(9_700)
    expect(mais((v) => v.conexoes.noProvedor)).toBe(2)
    expect(depois.conexoes.contratadas).toBe(CONEXOES_CONTRATADAS - INSTANCIAS_DE_OUTROS_PROJETOS)
    expect(mais((v) => v.hoje.abordagens)).toBe(1)
    expect(mais((v) => v.hoje.recusas)).toBe(1)
    expect(mais((v) => v.hoje.respostas)).toBe(0)
    expect(mais((v) => v.seteDias.abordagens)).toBe(2)
    expect(mais((v) => v.seteDias.respostas)).toBe(1)
    expect(mais((v) => v.seteDias.recusas)).toBe(1)
  })

  it('a conta do fundador e as contas de teste ficam fora dos números', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const antes = await repo.visaoGeral(AGORA)
    const dono = await criarContaDeTeste(d1, 'dono-geral')
    await daConta(d1, dono).atualizar(contas, { papel: 'fundador', onboardingEtapa: 'concluido' })
    const teste = await criarContaDeTeste(d1, 'teste-geral')
    await daConta(d1, teste).atualizar(contas, { teste: true, onboardingEtapa: 'concluido' })
    await assinar(teste)
    await evento(teste, 'abordagem', AGORA - HORA_MS)

    const depois = await repo.visaoGeral(AGORA)
    expect(depois.contas).toEqual(antes.contas)
    expect(depois.funil).toEqual(antes.funil)
    expect(depois.pagantes).toEqual(antes.pagantes)
    expect(depois.churn).toEqual(antes.churn)
    expect(depois.hoje).toEqual(antes.hoje)
  })

  it('churn do mês: quem cancelou sai dos pagantes e entra nas saídas pelo valor que pagava', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const antes = await repo.visaoGeral(AGORA)
    const fica = await criarContaDeTeste(d1, 'churn-fica')
    await assinar(fica)
    const sai = await criarContaDeTeste(d1, 'churn-sai')
    const assinaturaId = await assinar(sai)
    await daConta(d1, sai).inserir(pagamentos, {
      id: novoId(),
      assinaturaId,
      provedor: 'woovi',
      meio: 'pix_automatico',
      idNoProvedor: novoId(),
      valorCentavos: 7_760,
      estado: 'pago',
      pagoEm: AGORA - DIA_MS,
      criadoEm: AGORA - DIA_MS,
      atualizadoEm: AGORA - DIA_MS,
    })
    // O cancelamento grava o preço cheio; a receita perdida usa o que ela pagava.
    await daConta(d1, sai).atualizar(assinaturas, {
      canceladaEm: AGORA - HORA_MS,
      precoCentavos: 14_700,
    })

    const depois = await repo.visaoGeral(AGORA)
    expect(depois.pagantes.quantidade - antes.pagantes.quantidade).toBe(1)
    expect(depois.pagantes.mrrCentavos - antes.pagantes.mrrCentavos).toBe(9_700)
    expect(depois.churn.saidas - antes.churn.saidas).toBe(1)
    expect(depois.churn.base - antes.churn.base).toBe(2)
    expect(depois.churn.perdidoCentavos - antes.churn.perdidoCentavos).toBe(7_760)
    expect(depois.churn.taxa).toBe(depois.churn.saidas / depois.churn.base)
  })

  it('plano anual: o MRR leva o ano por 12 e a receita do mês o valor pago, com o acréscimo', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const antes = await repo.visaoGeral(AGORA)
    const mensal = await criarContaDeTeste(d1, 'mrr-mensal')
    await assinar(mensal)
    const anual = await criarContaDeTeste(d1, 'mrr-anual')
    const assinaturaId = novoId()
    await daConta(d1, anual).inserir(assinaturas, {
      id: assinaturaId,
      estado: 'ativa',
      meio: 'cartao',
      provedor: 'abacatepay',
      ciclo: 'anual',
      precoCentavos: 34_200,
      iniciadaEm: AGORA - DIA_MS,
      periodoAte: AGORA + 364 * DIA_MS,
      criadoEm: AGORA - DIA_MS,
      atualizadoEm: AGORA - DIA_MS,
    })
    // Em 3x: R$ 351,25 no cartão, com o acréscimo do parcelado.
    await daConta(d1, anual).inserir(pagamentos, {
      id: novoId(),
      assinaturaId,
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: novoId(),
      valorCentavos: 35_125,
      ciclo: 'anual',
      parcelas: 3,
      estado: 'pago',
      pagoEm: AGORA - DIA_MS,
      criadoEm: AGORA - DIA_MS,
      atualizadoEm: AGORA - DIA_MS,
    })

    const depois = await repo.visaoGeral(AGORA)
    expect(depois.pagantes.quantidade - antes.pagantes.quantidade).toBe(2)
    // R$ 97 do mensal + R$ 342 / 12 = R$ 28,50 do anual (não R$ 97 pelo teto do mensal).
    expect(depois.pagantes.mrrCentavos - antes.pagantes.mrrCentavos).toBe(9_700 + 2_850)
    expect(depois.receitaDoMesCentavos - antes.receitaDoMesCentavos).toBe(35_125)

    // A ficha e a lista mostram o ciclo e as parcelas.
    const ficha = await repo.detalheDaConta(anual, AGORA)
    const plano = { ciclo: 'anual', precoCentavos: 34_200, parcelas: 3 }
    expect(ficha?.cobranca.plano).toEqual(plano)
    expect(ficha?.conta.plano).toEqual(plano)
    expect(ficha?.cobranca.pagamentos[0]).toMatchObject({ ciclo: 'anual', parcelas: 3 })
    expect((await repo.detalheDaConta(mensal, AGORA))?.conta.plano).toEqual({
      ciclo: 'mensal',
      precoCentavos: 9_700,
      parcelas: 1,
    })
  })
})

describe('funil do onboarding', () => {
  /** Leva a conta até `ate` gravando o rastro que cada passo deixa de verdade. */
  async function ate(contaId: IdConta, passo: PassoDoFunilDoOnboarding, criadaEm = AGORA - DIA_MS) {
    const d1 = bancoDeTeste()
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(contas, { criadoEm: criadaEm })
    const ordem: PassoDoFunilDoOnboarding[] = [
      'termos',
      'perguntas',
      'perfil',
      'estilos',
      'previa',
      'pagamento',
      'pagou',
      'conexao',
      'contato',
    ]
    const chegou = (p: PassoDoFunilDoOnboarding) => ordem.indexOf(p) <= ordem.indexOf(passo)
    if (passo === 'cadastro') return
    await escopo.inserir(aceites, { id: novoId(), tipo: 'termos', versao: 'v', aceitoEm: AGORA })
    if (!chegou('perguntas')) return
    const respostas: Record<string, string> = {
      apresentacao: 'SEGREDO-DA-OFERTA',
      oferta: 'SEGREDO-DA-OFERTA',
      preco: 'R$ 800',
    }
    if (chegou('previa')) {
      // Quem foi além da prévia viu empresas e a mensagem; os outros seguiram sem a prévia.
      respostas._previa = JSON.stringify(
        chegou('pagamento')
          ? {
              empresas: [{ nome: 'SEGREDO-DA-PREVIA' }],
              mensagem: { empresa: 'SEGREDO-DA-PREVIA', texto: 'SEGREDO-DA-PREVIA' },
              pulada: false,
              tentativas: 1,
            }
          : { empresas: [], mensagem: null, pulada: true, tentativas: 1 },
      )
    }
    // O funil lê o perfil do vendedor principal (`perfis_dos_vendedores`).
    await escopo.inserir(perfisDosVendedores, {
      vendedorId: vendedorPrincipalDa(contaId),
      respostas,
      revisadoEm: chegou('perfil') ? AGORA : null,
      texto: chegou('perfil') ? 'SEGREDO-DA-OFERTA' : null,
      estilos: chegou('estilos') ? ['direto'] : [],
      // Sem preço: ele é opcional (#613) e o começo em conversa não pergunta.
      precoAPartirDeCentavos: null,
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    })
    if (!chegou('pagamento')) return
    await escopo.inserir(passosDoPagamento, {
      id: novoId(),
      passo: 'pagina_servida',
      primeiraEm: AGORA,
      ultimaEm: AGORA,
    })
    if (!chegou('pagou')) return
    await assinar(contaId)
    if (!chegou('conexao')) return
    await conectar(contaId, 'desconectada')
    if (!chegou('contato')) return
    // Sem marcar a etapa `concluido`: a prévia dela conta pelo resultado gravado.
    await escopo.atualizar(vendedores, { contatoConfirmadoEm: AGORA })
  }

  it('conta quem chegou a cada passo, só com os anteriores feitos, e aponta a maior queda', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const antes = await repo.funilDoOnboarding('30', AGORA)
    const antesTudo = await repo.funilDoOnboarding('tudo', AGORA)

    for (const passo of ['cadastro', 'termos', 'perfil', 'previa', 'previa', 'contato'] as const) {
      await ate(await criarContaDeTeste(d1, 'funil'), passo)
    }
    // Pagou primeiro (Black Friday) e não passou dos termos: só conta no cadastro.
    const pagouPrimeiro = await criarContaDeTeste(d1, 'funil')
    await ate(pagouPrimeiro, 'cadastro')
    await assinar(pagouPrimeiro)
    // Fundador e teste ficam fora; conta antiga fica fora dos 30 dias.
    const dono = await criarContaDeTeste(d1, 'funil')
    await daConta(d1, dono).atualizar(contas, { papel: 'fundador' })
    await ate(dono, 'contato')
    const teste = await criarContaDeTeste(d1, 'funil')
    await daConta(d1, teste).atualizar(contas, { teste: true })
    await ate(teste, 'contato')
    await ate(await criarContaDeTeste(d1, 'funil'), 'termos', AGORA - 40 * DIA_MS)

    const depois = await repo.funilDoOnboarding('30', AGORA)
    const mais = Object.fromEntries(
      depois.passos.map((p, i) => [p.passo, p.contas - antes.passos[i].contas]),
    )
    expect(mais).toEqual({
      cadastro: 7,
      termos: 5,
      perguntas: 4,
      perfil: 4,
      estilos: 3,
      previa: 3,
      pagamento: 1,
      pagou: 1,
      conexao: 1,
      contato: 1,
    })
    const tudo = await repo.funilDoOnboarding('tudo', AGORA)
    expect(tudo.passos[0].contas - antesTudo.passos[0].contas).toBe(8)
    expect(tudo.passos[1].contas - antesTudo.passos[1].contas).toBe(6)
    expect(depois.periodo).toBe('30')
    // Só números: nada do perfil de oferta sai da consulta.
    expect(JSON.stringify(depois)).not.toContain('SEGREDO')
  })

  it('calcula a queda de cada passo e escolhe a maior em porcentagem', () => {
    const funil = analisarFunil('7', {
      cadastro: 100,
      termos: 80,
      perguntas: 60,
      perfil: 60,
      estilos: 55,
      previa: 50,
      pagamento: 20,
      pagou: 4,
      conexao: 4,
      contato: 0,
    })
    expect(funil.passos[0]).toMatchObject({ contas: 100, doAnterior: null, queda: null })
    expect(funil.passos[1]).toMatchObject({ doAnterior: 0.8, perdidas: 20, queda: 0.2 })
    // pagou → conexão não perde ninguém; conexão → contato perde 100%.
    expect(funil.maiorQueda).toBe('contato')
    const zerado = Object.fromEntries(PASSOS_DO_FUNIL_DO_ONBOARDING.map((p) => [p, 0]))
    expect(analisarFunil('tudo', zerado as Record<PassoDoFunilDoOnboarding, number>)).toMatchObject(
      { maiorQueda: null },
    )
  })

  it('período desconhecido na URL vira o padrão', () => {
    expect(periodoDoFunil('7')).toBe('7')
    expect(periodoDoFunil(['tudo'])).toBe('tudo')
    expect(periodoDoFunil('365')).toBe('30')
    expect(periodoDoFunil(undefined)).toBe('30')
  })
})

describe('lista de contas por situação', () => {
  it('separa pagantes, aguardando, desistiu, sem assinatura, isentas e teste', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const paga = await criarContaDeTeste(d1, 'filtro')
    await assinar(paga)
    const aguardando = await criarContaDeTeste(d1, 'filtro')
    const desistiu = await criarContaDeTeste(d1, 'filtro')
    for (const [conta, prazo] of [
      [aguardando, AGORA + HORA_MS],
      [desistiu, AGORA - HORA_MS],
    ] as const) {
      await daConta(d1, conta).inserir(assinaturas, {
        id: novoId(),
        estado: 'pendente',
        meio: 'cartao',
        fundador: true,
        precoCentavos: 9_700,
        novaTentativaEm: prazo,
        criadoEm: AGORA - DIA_MS,
        atualizadoEm: AGORA - DIA_MS,
      })
    }
    const nova = await criarContaDeTeste(d1, 'filtro')
    const teste = await criarContaDeTeste(d1, 'filtro')
    await daConta(d1, teste).atualizar(contas, { teste: true })

    const ids = async (filtro: Parameters<typeof repo.listarContas>[2]) =>
      (await repo.listarContas({ limite: 100 }, AGORA, filtro)).itens.map((c) => c.contaId)
    expect(await ids('pagantes')).toContain(paga)
    expect(await ids('pagantes')).not.toContain(aguardando)
    expect(await ids('aguardando_pagamento')).toContain(aguardando)
    expect(await ids('aguardando_pagamento')).not.toContain(desistiu)
    expect(await ids('desistiu')).toContain(desistiu)
    expect(await ids('sem_assinatura')).toContain(nova)
    expect(await ids('sem_assinatura')).not.toContain(paga)
    expect(await ids('teste')).toEqual(expect.arrayContaining([teste]))
    expect(await ids('teste')).not.toContain(nova)

    const [linha] = (await repo.listarContas({ limite: 100 }, AGORA, 'desistiu')).itens.filter(
      (c) => c.contaId === desistiu,
    )
    expect(linha.assinatura).toBe('desistiu')
    // Quem não pode enviar não mostra fase nem limite.
    expect(linha.fase).toBeNull()
    expect(linha.limiteDeHoje).toBeNull()
  })
})

describe('alertas', () => {
  it('lista os pagamentos ignorados com "reembolso manual", com o que é preciso para devolver', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const antes = await repo.alertas(AGORA)

    const pagante = await criarContaDeTeste(d1, 'pagante')
    const recorrencia = `rec-${novoId()}`
    await assinar(pagante, recorrencia)
    const pelaAssinatura = await avisoDePagamento(
      'woovi',
      'reembolso manual: Pix Automático pago sem vaga disponível',
      {
        tipo: 'pagamento',
        evento: 'PIX_AUTOMATIC_COBR_COMPLETED',
        idRecorrencia: recorrencia,
        idParcela: 'parcela-1',
        valorCentavos: 9_700,
        pagador: 'DADO-DO-PAGADOR',
      },
    )

    const outro = await criarContaDeTeste(d1, 'pagante')
    const cobranca = `card_${novoId()}`
    await daConta(d1, outro).inserir(pagamentos, {
      id: novoId(),
      assinaturaId: await assinar(outro),
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: cobranca,
      valorCentavos: 5_000,
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    })
    const peloPagamento = await avisoDePagamento(
      'abacatepay',
      'reembolso manual: cobrança com valor abaixo do preço da assinatura',
      { id: 'log_1', evento: 'transparent.completed', cobrancaId: cobranca, devMode: false },
    )
    const semConta = await avisoDePagamento(
      'woovi',
      'reembolso manual: parcela paga de recorrência sem conta',
      { tipo: 'pagamento', idRecorrencia: 'rec-de-ninguem', idParcela: 'parcela-2' },
      AGORA - 20 * DIA_MS,
    )
    const fora = [
      await avisoDePagamento('woovi', 'conferir à mão: parcela paga sem valor', {}),
      await avisoDePagamento(
        'woovi',
        'reembolso manual: antigo',
        {},
        AGORA - JANELA_DOS_REEMBOLSOS_MS - DIA_MS,
      ),
      await avisoDePagamento('woovi', 'reembolso manual: já tratado', {}, AGORA, 'processado'),
      await avisoDePagamento('whatsmiau', 'reembolso manual: não é pagamento', {}),
    ]

    const depois = await repo.alertas(AGORA)
    const de = (id: string) => depois.reembolsos.find((r) => r.id === id)
    expect(de(pelaAssinatura)).toEqual({
      id: pelaAssinatura,
      provedor: 'woovi',
      tipo: 'PIX_AUTOMATIC_COBR_COMPLETED',
      motivo: 'reembolso manual: Pix Automático pago sem vaga disponível',
      valorCentavos: 9_700,
      idDaCobranca: 'parcela-1',
      idDaRecorrencia: recorrencia,
      idDoAviso: `aviso-${pelaAssinatura}`,
      contaId: pagante,
      conta: `Conta ${pagante}`,
      recebidoEm: AGORA - HORA_MS,
    })
    expect(de(peloPagamento)).toMatchObject({
      provedor: 'abacatepay',
      valorCentavos: null,
      idDaCobranca: cobranca,
      idDaRecorrencia: null,
      contaId: outro,
    })
    expect(de(semConta)).toMatchObject({ contaId: null, conta: null, idDaCobranca: 'parcela-2' })
    for (const id of fora) expect(de(id)).toBeUndefined()

    expect(depois.reembolsos.length - antes.reembolsos.length).toBe(3)
    expect(depois.total - antes.total).toBe(3)
    // Do resumo do aviso saem só identificadores e valor.
    expect(JSON.stringify(depois.reembolsos)).not.toContain('DADO-DO-PAGADOR')
    // Não entram na contagem dos avisos de instância desconhecida.
    expect(depois.avisos.deInstanciaDesconhecida).toBe(antes.avisos.deInstanciaDesconhecida)
  })

  it('traz buscas com verificação em anomalia ou falha, e deixa de fora as que deram certo', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'alerta')
    const escopo = daConta(d1, conta)
    const nova = (verificacao: 'ok' | 'anomalia' | 'falhou', criadoEm: number) => {
      const id = novoId()
      return escopo
        .inserir(buscas, { id, nicho: 'barbearia', cidade: 'Campinas', verificacao, criadoEm })
        .then(() => id)
    }
    const ok = await nova('ok', AGORA - HORA_MS)
    const anomalia = await nova('anomalia', AGORA - HORA_MS)
    const falhou = await nova('falhou', AGORA - 2 * HORA_MS)
    const antiga = await nova('falhou', AGORA - 8 * DIA_MS)

    const { buscas: achadas } = await repositorioAdmin(d1).alertas(AGORA)
    const ids = achadas.map((b) => b.id)
    expect(ids).toContain(anomalia)
    expect(ids).toContain(falhou)
    expect(ids).not.toContain(ok)
    expect(ids).not.toContain(antiga)
    expect(achadas.find((b) => b.id === anomalia)).toMatchObject({
      contaId: conta,
      verificacao: 'anomalia',
    })
    expect(achadas.find((b) => b.id === anomalia)?.conta).toContain('Conta')
  })

  it('traz avisos parados, com falha e ignorados por instância desconhecida, sem o corpo', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const antes = (await repo.alertas(AGORA)).avisos

    const parado = await aviso('recebido', AGORA - AVISO_PARADO_NO_PAINEL_MS - MINUTO_MS)
    const acabouDeChegar = await aviso('recebido', AGORA - 10_000)
    const comFalha = await aviso('falhou', AGORA - HORA_MS, 'erro ao gravar')
    const desconhecida = await aviso(
      'ignorado',
      AGORA - HORA_MS,
      'instância desconhecida ou conexão removida',
    )
    const outroIgnorado = await aviso('ignorado', AGORA - HORA_MS, 'mensagem do número pessoal')
    const processado = await aviso('processado', AGORA - HORA_MS)

    const { avisos } = await repo.alertas(AGORA)
    expect(avisos.parados - antes.parados).toBe(1)
    expect(avisos.comFalha - antes.comFalha).toBe(1)
    expect(avisos.deInstanciaDesconhecida - antes.deInstanciaDesconhecida).toBe(1)

    const problema = (id: string) => avisos.recentes.find((a) => a.id === id)?.problema
    expect(problema(parado)).toBe('parado')
    expect(problema(comFalha)).toBe('falhou')
    expect(problema(desconhecida)).toBe('instancia_desconhecida')
    expect(problema(acabouDeChegar)).toBeUndefined()
    expect(problema(outroIgnorado)).toBeUndefined()
    expect(problema(processado)).toBeUndefined()
    expect(JSON.stringify(avisos)).not.toContain('SEGREDO-DA-CONVERSA')
  })

  it('traz conexões banidas ou caídas e contas em pausa de proteção', async () => {
    const d1 = bancoDeTeste()
    const banida = await criarContaDeTeste(d1, 'banida')
    const caida = await criarContaDeTeste(d1, 'caida')
    const boa = await criarContaDeTeste(d1, 'boa')
    const pausadaPeloUsuario = await criarContaDeTeste(d1, 'usuario')
    await conectar(banida, 'banida')
    await conectar(caida, 'desconectada')
    await conectar(boa, 'conectada')
    const pausar = (conta: IdConta, motivo: 'recusas' | 'usuario') =>
      daConta(d1, conta).inserir(estadosDeEnvioDosVendedores, {
        vendedorId: vendedorPrincipalDa(conta),
        pausado: true,
        motivoDaPausa: motivo,
        pausadoEm: AGORA - HORA_MS,
        atualizadoEm: AGORA - HORA_MS,
      })
    await pausar(boa, 'recusas')
    await pausar(pausadaPeloUsuario, 'usuario')
    // O adicional em pausa de proteção também entra, com o nome dele (seção 16).
    const comAdicional = await criarContaDeTeste(d1, 'com-adicional')
    const adicional = await criarAdicional(d1, comAdicional, {
      criadoEm: AGORA - DIA_MS,
      nome: 'Embalagens',
    })
    await daConta(d1, comAdicional).inserir(estadosDeEnvioDosVendedores, {
      vendedorId: adicional,
      pausado: true,
      motivoDaPausa: 'silencio',
      pausadoEm: AGORA - HORA_MS,
      atualizadoEm: AGORA - HORA_MS,
    })

    const alertas = await repositorioAdmin(d1).alertas(AGORA)
    const comConexao = alertas.conexoes.map((c) => c.contaId)
    expect(comConexao).toContain(banida)
    expect(comConexao).toContain(caida)
    expect(comConexao).not.toContain(boa)
    expect(alertas.conexoes.find((c) => c.contaId === banida)?.estado).toBe('banida')

    const emPausa = alertas.pausas.map((p) => p.contaId)
    expect(emPausa).toContain(boa)
    expect(emPausa).not.toContain(pausadaPeloUsuario)
    expect(alertas.pausas.find((p) => p.contaId === boa)).toMatchObject({
      motivo: 'recusas',
      vendedor: null,
      fimPrevisto: AGORA - HORA_MS + DIA_MS,
    })
    expect(alertas.pausas.find((p) => p.contaId === comAdicional)).toMatchObject({
      vendedorId: adicional,
      vendedor: 'Embalagens',
      motivo: 'silencio',
    })
    expect(alertas.total).toBeGreaterThanOrEqual(3)
  })
})

describe('motor', () => {
  it('os intervalos do painel são os mesmos do registro do motor', () => {
    const doMotor = Object.fromEntries(ROTINAS.map((r) => [r.modulo, r.aCadaMinutos]))
    expect(INTERVALO_DAS_ROTINAS_MIN).toEqual(doMotor)
  })

  it('classifica a rotina: em dia, com erro, erro recente, atrasada e nunca rodou', () => {
    const em = (ultimaExecucaoEm: number, ultimoErroEm: number | null = null) => ({
      ultimaExecucaoEm,
      ultimoErroEm,
    })
    expect(situacaoDaRotina(em(AGORA - MINUTO_MS), 1, AGORA)).toBe('ok')
    expect(situacaoDaRotina(em(AGORA - MINUTO_MS, AGORA - MINUTO_MS), 1, AGORA)).toBe('erro')
    expect(situacaoDaRotina(em(AGORA - MINUTO_MS, AGORA - HORA_MS), 1, AGORA)).toBe('erro_recente')
    expect(situacaoDaRotina(em(AGORA - MINUTO_MS, AGORA - 2 * DIA_MS), 1, AGORA)).toBe('ok')
    expect(situacaoDaRotina(em(AGORA - atrasoToleradoMs(5) - 1), 5, AGORA)).toBe('atrasada')
    expect(situacaoDaRotina(em(AGORA - atrasoToleradoMs(5)), 5, AGORA)).toBe('ok')
    expect(situacaoDaRotina(null, 5, AGORA)).toBe('nunca_rodou')
    // Módulo sem rotina periódica não entra em alerta por não ter linha.
    expect(situacaoDaRotina(null, null, AGORA)).toBe('ok')
  })

  it('lista todos os módulos com a última execução, e a rotina com problema vira alerta', async () => {
    const d1 = bancoDeTeste()
    const gravar = (
      modulo: 'campanha' | 'saude' | 'avisos',
      ultimaExecucaoEm: number,
      ultimoErro: string | null,
    ) =>
      global(d1)
        .inserir(rotinas, {
          modulo,
          ultimaExecucaoEm,
          duracaoMs: 120,
          ultimoErro,
          ultimoErroEm: ultimoErro ? ultimaExecucaoEm : null,
        })
        .onConflictDoUpdate({
          target: rotinas.modulo,
          set: { ultimaExecucaoEm, ultimoErro, ultimoErroEm: ultimoErro ? ultimaExecucaoEm : null },
        })
    await gravar('campanha', AGORA - 30_000, null)
    await gravar('saude', AGORA - HORA_MS, 'D1_ERROR: falhou')
    await gravar('avisos', AGORA - 60_000, null)

    const repo = repositorioAdmin(d1)
    const modulos = await repo.motor(AGORA)
    expect(modulos.map((m) => m.modulo).sort()).toEqual([...MODULOS_DO_MOTOR].sort())
    expect(modulos.find((m) => m.modulo === 'campanha')).toMatchObject({
      situacao: 'ok',
      duracaoMs: 120,
      intervaloMin: 1,
    })
    expect(modulos.find((m) => m.modulo === 'saude')).toMatchObject({
      situacao: 'atrasada',
      ultimoErro: 'D1_ERROR: falhou',
    })
    expect(modulos.find((m) => m.modulo === 'avisos')).toMatchObject({
      situacao: 'ok',
      intervaloMin: 5,
    })

    const emAlerta = (await repo.alertas(AGORA)).rotinas.map((r) => r.modulo)
    expect(emAlerta).toContain('saude')
    expect(emAlerta).not.toContain('campanha')
    expect(emAlerta).not.toContain('avisos')
  })
})

describe('contas', () => {
  it('lista com paginação e limite, da mais nova para a mais antiga', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioAdmin(d1)
    const criadas: IdConta[] = []
    for (let i = 0; i < 3; i += 1) {
      const conta = await criarContaDeTeste(d1, 'lista')
      // Depois de qualquer conta criada com `Date.now()` pelos outros testes do mesmo banco.
      await daConta(d1, conta).atualizar(contas, { criadoEm: Date.now() + DIA_MS + i })
      criadas.push(conta)
    }

    const primeira = await repo.listarContas({ pagina: 1, limite: 2 }, AGORA)
    expect(primeira.itens.map((c) => c.contaId)).toEqual([criadas[2], criadas[1]])
    expect(primeira.total).toBeGreaterThanOrEqual(3)
    expect(primeira.paginas).toBe(Math.ceil(primeira.total / 2))

    const segunda = await repo.listarContas({ pagina: 2, limite: 2 }, AGORA)
    expect(segunda.itens[0]?.contaId).toBe(criadas[0])

    const enorme = await repo.listarContas({ limite: 9_999 }, AGORA)
    expect(enorme.limite).toBe(LIMITE_MAXIMO)
    expect(enorme.itens.length).toBeLessThanOrEqual(LIMITE_MAXIMO)
  })

  it('mostra etapa, número, rampa, pausa, última atividade e uso de busca do mês', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'linha')
    const escopo = daConta(d1, conta)
    // Relativo ao relógio, não a AGORA: as contas dos outros testes são de `Date.now()` e estas
    // duas precisam ser as mais novas da lista (com AGORA fixo, o teste vencia com o calendário).
    await escopo.atualizar(contas, {
      onboardingEtapa: 'busca',
      criadoEm: Date.now() + 366 * DIA_MS,
    })
    await conectar(conta, 'conectada')
    await escopo.inserir(estadosDeEnvioDosVendedores, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      faseDaRampa: 2,
      limiteReduzido: 7,
      pausado: true,
      motivoDaPausa: 'silencio',
      pausadoEm: AGORA - HORA_MS,
      ultimoEnvioEm: AGORA - 3 * HORA_MS,
      atualizadoEm: AGORA,
    })
    const busca = (criadoEm: number, chamadasAoMaps: number) =>
      escopo.inserir(buscas, {
        id: novoId(),
        nicho: 'pet shop',
        cidade: 'Santos',
        chamadasAoMaps,
        criadoEm,
      })
    await busca(AGORA - 2 * HORA_MS, 3)
    await busca(AGORA - DIA_MS, 2)
    await busca(AGORA - 40 * DIA_MS, 3) // mês anterior: não conta
    await conversa(conta, 'abordado')
    const origem = {
      fonte: 'ig',
      meio: 'social',
      campanha: null,
      conteudo: 'link_in_bio',
      termo: null,
      referencia: null,
      visitaEm: AGORA - DIA_MS,
    }
    await escopo.atualizar(contas, { origem })
    await assinar(conta)
    const antiga = await criarContaDeTeste(d1, 'antiga')
    await daConta(d1, antiga).atualizar(contas, { criadoEm: Date.now() + 365 * DIA_MS })

    const { itens } = await repositorioAdmin(d1).listarContas({ limite: 5 }, AGORA)
    const linha = itens.find((c) => c.contaId === conta)
    expect(linha).toMatchObject({
      etapaDoOnboarding: 'busca',
      estadoDoNumero: 'conectada',
      fase: 2,
      limiteDeHoje: 7,
      pausa: { motivo: 'silencio', desde: AGORA - HORA_MS },
      ultimaAtividadeEm: AGORA - 10 * MINUTO_MS,
      chamadasAoMapsNoMes: 5,
      buscasNoMes: 2,
      origem,
      assinatura: 'ativa',
    })
    expect(linha?.email).toMatch(/@teste\.invalid$/)
    // Conta sem UTM (ou de antes da medida) aparece sem origem e sem assinatura.
    expect(itens.find((c) => c.contaId === antiga)).toMatchObject({
      origem: null,
      assinatura: 'sem_assinatura',
    })
  })

  it('o detalhe traz saúde, campanhas e conversas por estágio, sem conteúdo de conversa nem perfil', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'detalhe')
    const escopo = daConta(d1, conta)
    await conectar(conta, 'conectada')
    await escopo.inserir(perfisDosVendedores, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      nomeDeApresentacao: 'SEGREDO-DO-PERFIL',
      texto: 'SEGREDO-DO-PERFIL',
      respostas: { oferta: 'SEGREDO-DO-PERFIL' },
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    })
    await escopo.inserir(campanhas, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: novoId(),
      nome: 'Barbearias de Campinas',
      estilo: 'direto',
      estado: 'pausada',
      criadoEm: AGORA - DIA_MS,
      atualizadoEm: AGORA - DIA_MS,
    })
    await conversa(conta, 'abordado')
    await conversa(conta, 'abordado')
    await conversa(conta, 'respondeu')
    await conversa(conta, null)
    await evento(conta, 'abordagem', AGORA - HORA_MS)

    const detalhe = await repositorioAdmin(d1).detalheDaConta(conta, AGORA)
    expect(detalhe?.conta.contaId).toBe(conta)
    expect(detalhe?.numero?.estado).toBe('conectada')
    expect(detalhe?.saude.semana.abordagens).toBe(1)
    expect(detalhe?.saude.limiteAtual).toBe(30)
    expect(detalhe?.campanhas).toEqual([
      expect.objectContaining({
        nome: 'Barbearias de Campinas',
        estado: 'pausada',
        andamento: {
          naFila: 0,
          abordados: 0,
          responderam: 0,
          interessadas: 0,
          fechadas: 0,
          perdidas: 0,
        },
      }),
    ])
    expect(detalhe?.conversas).toMatchObject({ externas: 1, total: 4 })
    expect(detalhe?.conversas.porEstagio).toMatchObject({ abordado: 2, respondeu: 1, fechado: 0 })

    const tudo = JSON.stringify(detalhe)
    expect(tudo).not.toContain('SEGREDO-DA-CONVERSA')
    expect(tudo).not.toContain('SEGREDO-DO-PERFIL')
    expect(tudo).not.toContain('direto')
  })

  it('o detalhe traz os vendedores com o número, a vaga e os pagamentos dos adicionais', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'vendedores')
    const outra = await criarContaDeTeste(d1, 'vendedores-outra')
    // A vaga liberada só soma na cota com a conta em acesso (trial vigente).
    await daConta(d1, conta).atualizar(contas, { trialAte: AGORA + 30 * DIA_MS })
    await conectar(conta, 'conectada')
    // Pago, com a renovação atrasada: os prazos são aplicados na leitura (nova tentativa).
    const pago = await criarAdicional(d1, conta, {
      criadoEm: AGORA - 40 * DIA_MS,
      pagoEm: AGORA - 31 * DIA_MS,
      periodoAte: AGORA - HORA_MS,
      nome: 'Tráfego pago',
    })
    const liberado = await criarAdicional(d1, conta, {
      origem: 'liberada',
      criadoEm: AGORA - DIA_MS,
      nome: 'Consultoria',
    })
    await criarAdicional(d1, outra, { criadoEm: AGORA - DIA_MS, pagoEm: AGORA - DIA_MS })

    const detalhe = (await repositorioAdmin(d1).detalheDaConta(conta, AGORA))!
    expect(detalhe.vendedores.map((v) => [v.id, v.papel, v.numero?.estado ?? null])).toEqual([
      [conta, 'principal', 'conectada'],
      [pago, 'adicional', null],
      [liberado, 'adicional', null],
    ])
    expect(detalhe.vendedores[1]!.adicional).toMatchObject({
      origem: 'paga',
      estado: 'em_tentativa',
      ocupaVaga: true,
      ultimoPagamento: { valorCentavos: 2_990, meio: 'cartao' },
    })
    expect(detalhe.vendedores[2]!.adicional).toMatchObject({
      origem: 'liberada',
      estado: 'ativo',
      ultimoPagamento: null,
    })
    expect(detalhe.vagas).toEqual({
      ocupadas: 2,
      teto: 2,
      pagos: 1,
      liberados: 1,
      mensalCentavos: 2_990,
      naCotaDoMes: 2,
    })
    // Só os pagamentos desta conta.
    expect(detalhe.pagamentosDeAdicionais).toEqual([
      expect.objectContaining({
        vendedor: { nome: 'Tráfego pago', apagado: false },
        estado: 'pago',
        valorCentavos: 2_990,
      }),
    ])
  })

  it('conta que não existe não tem detalhe', async () => {
    const repo = repositorioAdmin(bancoDeTeste())
    expect(await repo.detalheDaConta('conta-que-nao-existe', AGORA)).toBeNull()
    expect(await repo.detalheDaConta('', AGORA)).toBeNull()
  })
})

describe('lista de bloqueio', () => {
  it('consulta o número em qualquer formato e lista os recentes sem a conta de origem', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'bloqueio')
    const telefone = celular()
    await repositorioDeBloqueios(d1).bloquear(telefone, 'recusa', conta, AGORA + DIA_MS)

    const repo = repositorioAdmin(d1)
    const formatado = `+${telefone.slice(0, 2)} (${telefone.slice(2, 4)}) ${telefone.slice(4, 9)}-${telefone.slice(9)}`
    const achado = await repo.consultarBloqueio(formatado)
    expect(achado).toEqual({ telefone, motivo: 'recusa', criadoEm: AGORA + DIA_MS })
    expect(await repo.consultarBloqueio(celular())).toBeNull()
    expect(await repo.consultarBloqueio('')).toBeNull()

    const recentes = await repo.bloqueiosRecentes({ limite: 1 })
    expect(recentes.itens).toEqual([{ telefone, motivo: 'recusa', criadoEm: AGORA + DIA_MS }])
    expect(recentes.total).toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(recentes)).not.toContain(conta)
  })
})

// O painel atravessa contas de propósito; o que precisa valer é que o detalhe de UMA conta não
// traga nada de outra.
testarIsolamento('painel administrativo (detalhe de uma conta)', {
  async semear(d1, contaA) {
    const campanhaId = novoId()
    await daConta(d1, contaA).inserir(campanhas, {
      vendedorId: vendedorPrincipalDa(contaA),
      id: campanhaId,
      nome: 'Campanha da conta A',
      estilo: 'direto',
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    })
    await conversa(contaA, 'abordado')
    return { campanhaId }
  },
  tentativas: {
    'ver campanhas ou conversas da conta A no próprio detalhe': async (
      d1,
      contaB,
      { campanhaId },
    ) => {
      const detalhe = await repositorioAdmin(d1).detalheDaConta(contaB, AGORA)
      return {
        ...(detalhe?.campanhas.some((c) => c.id === campanhaId) ? { campanha: true } : {}),
        ...(detalhe?.conversas.total ? { conversas: detalhe.conversas.total } : {}),
      }
    },
  },
})
