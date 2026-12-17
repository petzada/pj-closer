// Rotas de `/api/assinatura` contra o repositório real da T15 (D1 em memória). Nenhum provedor de
// pagamento é chamado: os pagamentos são registrados direto no repositório, como os avisos fariam.
import { describe, expect, it } from 'vitest'
import { PRECO_CENTAVOS, type ConfiguracaoDoPlano } from '@shared/assinatura'
import { DIA_MS } from '@shared/contratos/tempo'
import { daConta } from '@shared/db/dono'
import { assinaturas, contas, pagamentos } from '@shared/db/esquema'
import {
  cobrancasDevidas,
  PREFIXO_DA_SUBIDA_NAO_APLICADA,
  repositorioDeAssinaturas,
} from '@shared/db/repos/assinaturas/assinaturas'
import { repositorioDeMotivos } from '@shared/db/repos/motivos/motivos'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { assinarNoCartao } from '@shared/pagamento/abacatepay'
import {
  AbacatePaySimulada,
  CELULAR_DE_TESTE,
  CPF_DE_TESTE,
  TOKEN_DE_TESTE,
} from '@shared/pagamento/abacatepay/testes/simulada'
import { iniciarPixAutomatico } from '@shared/pagamento/woovi'
import { WooviSimulada } from '@shared/pagamento/woovi/testes/woovi-simulada'
import { corpoDe, pedido } from '../onboarding/_lib/testes/apoio'
import {
  cancelarAssinatura,
  historicoDaAssinatura,
  lerOferta,
  resumoDaAssinatura,
  vagasDaAssinatura,
  type DependenciasDaAssinatura,
  type OfertaDeAssinatura,
} from './_lib/tratadores'
import type { AssinaturaNaTela, PagamentoNaTela } from './_lib/visao'

const AGORA = Date.UTC(2026, 10, 11, 15, 0, 0)
/** O banco de teste é compartilhado: cada teste escolhe a capacidade que quer simular. */
const PLANO: ConfiguracaoDoPlano = { conexoesContratadas: 1e6 }
const LOTADO: ConfiguracaoDoPlano = { conexoesContratadas: 0 }

async function conta(plano = PLANO, agora = AGORA) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'assinatura')
  const deps: DependenciasDaAssinatura = { d1, contaId, agora, plano }
  return { d1, contaId, deps, repo: repositorioDeAssinaturas(d1, contaId) }
}

let cobrancas = 0
/** Conta que reservou a vaga e teve o primeiro pagamento confirmado em `agora`. */
async function assinante(plano = PLANO, agora = AGORA) {
  const c = await conta(plano, agora)
  await c.repo.reservarVaga({ meio: 'cartao', agora })
  const idNoProvedor = `cobranca-t42-${++cobrancas}-${crypto.randomUUID().slice(0, 8)}`
  const aberta = await c.repo.registrarCobrancaCriada({
    provedor: 'abacatepay',
    idNoProvedor,
    agora,
  })
  await c.repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: aberta!.valorCentavos,
    pagoEm: agora,
    agora,
  })
  return c
}

const tela = async (deps: DependenciasDaAssinatura) =>
  corpoDe<AssinaturaNaTela>(await resumoDaAssinatura(deps))

describe('GET /api/assinatura', () => {
  it('conta sem assinatura: nada de cobrança e convite para assinar', async () => {
    const { deps } = await conta()
    expect(await tela(deps)).toMatchObject({
      situacao: 'sem_assinatura',
      precoCentavos: null,
      podeAssinar: true,
      podeCancelar: false,
    })
  })

  it('assinante: ativa, R$ 97, vencimento em um mês e garantia de 7 dias', async () => {
    const { deps } = await assinante()
    const t = await tela(deps)
    expect(t).toMatchObject({
      situacao: 'ativa',
      precoCentavos: PRECO_CENTAVOS,
      meio: 'cartao',
      garantiaAte: AGORA + 7 * DIA_MS,
      podeCancelar: true,
    })
    expect(t.proximoVencimentoEm).toBe(Date.UTC(2026, 11, 11, 15, 0, 0))
  })

  it('aplica os prazos pelo relógio: um mês e meio depois, sem pagar, está encerrada', async () => {
    const { deps } = await assinante()
    expect(await tela({ ...deps, agora: AGORA + 45 * DIA_MS })).toMatchObject({
      situacao: 'encerrada',
      podeAssinar: true,
      precoCentavos: PRECO_CENTAVOS,
    })
  })

  it('conta do fundador: isenta, sem preço nem cancelamento', async () => {
    const { d1, contaId, deps } = await conta()
    await daConta(d1, contaId).atualizar(contas, { papel: 'fundador' })
    expect(await tela(deps)).toMatchObject({
      situacao: 'isenta',
      rotulo: 'Conta isenta',
      precoCentavos: null,
      podeCancelar: false,
      podeAssinar: false,
    })
  })
})

describe('GET /api/assinatura/historico', () => {
  it('lista os pagamentos da conta sem identificador do provedor', async () => {
    const { deps } = await assinante()
    const resposta = await historicoDaAssinatura(deps)
    const { pagamentos } = await corpoDe<{ pagamentos: PagamentoNaTela[] }>(resposta)
    expect(pagamentos).toHaveLength(1)
    expect(pagamentos[0]).toMatchObject({
      valorCentavos: PRECO_CENTAVOS,
      rotulo: 'Pago',
      meio: 'cartao',
      em: AGORA,
    })
    expect(Object.keys(pagamentos[0])).not.toContain('idNoProvedor')
  })

  it('diz o tipo da cobrança e, na subida paga, se ela valeu, sem o motivo interno', async () => {
    const { d1, contaId, deps, repo } = await assinante()
    const assinaturaId = (await repo.obter())!.id
    const subida = (id: string, erro: string | null) =>
      daConta(d1, contaId).inserir(pagamentos, {
        id,
        assinaturaId,
        provedor: 'abacatepay',
        meio: 'cartao',
        idNoProvedor: `subida-${crypto.randomUUID().slice(0, 8)}`,
        valorCentavos: 3_000,
        plano: 'crescimento',
        tipo: 'subida_de_plano',
        estado: 'pago',
        pagoEm: AGORA + DIA_MS,
        erro,
        criadoEm: AGORA + DIA_MS,
        atualizadoEm: AGORA + DIA_MS,
      })
    await subida('subida-valeu', null)
    await subida('subida-devolver', `${PREFIXO_DA_SUBIDA_NAO_APLICADA}cancelada`)

    const { pagamentos: lista } = await corpoDe<{ pagamentos: PagamentoNaTela[] }>(
      await historicoDaAssinatura(deps),
    )
    const porId = (id: string) => lista.find((p) => p.id === id)
    expect(lista.find((p) => p.tipo === 'mensalidade')).not.toHaveProperty('subidaValeu')
    expect(porId('subida-valeu')).toMatchObject({ tipo: 'subida_de_plano', subidaValeu: true })
    expect(porId('subida-devolver')).toMatchObject({ tipo: 'subida_de_plano', subidaValeu: false })
    expect(JSON.stringify(lista)).not.toContain('cancelada')
  })

  it('não mostra pagamento de outra conta', async () => {
    await assinante()
    const outra = await conta()
    const { pagamentos } = await corpoDe<{ pagamentos: unknown[] }>(
      await historicoDaAssinatura(outra.deps),
    )
    expect(pagamentos).toEqual([])
  })
})

describe('GET /api/assinatura/vagas', () => {
  const oferta = async (deps: DependenciasDaAssinatura) =>
    corpoDe<OfertaDeAssinatura>(await vagasDaAssinatura(deps))

  it('preço único: R$ 97 para todo mundo, sem falar de fundador', async () => {
    const { deps } = await conta()
    const o = await oferta(deps)
    expect(o).toMatchObject({
      vagaGarantida: false,
      precoCentavos: 9_700,
      precoCheioCentavos: 9_700,
      desconto: null,
      descontoVencido: false,
      jaPagou: false,
    })
    expect(o).not.toHaveProperty('promocao')
    expect(o).not.toHaveProperty('presente')
  })

  it('não fala de lotação: com as conexões contadas cheias, a oferta é a mesma', async () => {
    const { deps } = await conta(LOTADO)
    const o = await oferta(deps)
    expect(o).toMatchObject({ vagaGarantida: false, precoCentavos: PRECO_CENTAVOS })
    expect(o).not.toHaveProperty('haVaga')
  })

  it('quem tem reserva aberta vê o preço único, mesmo se a reserva foi aberta a R$ 147', async () => {
    const { d1, contaId, deps, repo } = await conta()
    await repo.reservarVaga({ meio: 'pix_automatico', agora: AGORA })
    expect(await oferta({ ...deps, plano: LOTADO })).toMatchObject({
      vagaGarantida: true,
      precoCentavos: PRECO_CENTAVOS,
    })
    await daConta(d1, contaId).atualizar(assinaturas, { precoCentavos: 14_700 })
    expect(await oferta(deps)).toMatchObject({ vagaGarantida: true, precoCentavos: PRECO_CENTAVOS })
  })

  it('quem já pagou e encerrou volta pelo preço único', async () => {
    const { deps } = await assinante()
    const depois = { ...deps, agora: AGORA + 60 * DIA_MS }
    expect(await lerOferta(depois)).toMatchObject({
      vagaGarantida: false,
      precoCentavos: PRECO_CENTAVOS,
    })
  })
})

describe('POST /api/assinatura/cancelamento', () => {
  const cancelar = (deps: DependenciasDaAssinatura, corpo: unknown = { confirmar: true }) =>
    cancelarAssinatura(pedido(corpo), deps)

  it('cancela: sem próxima cobrança e funciona até o fim do período', async () => {
    const { deps, repo } = await assinante()
    const resposta = await cancelar({ ...deps, agora: AGORA + DIA_MS })
    expect(resposta.status).toBe(200)
    expect(await corpoDe<AssinaturaNaTela>(resposta)).toMatchObject({
      situacao: 'ativa',
      rotulo: 'Cancelada',
      cancelada: true,
      precoCentavos: PRECO_CENTAVOS,
      proximoVencimentoEm: null,
      acessoAte: Date.UTC(2026, 11, 11, 15, 0, 0),
      podeCancelar: false,
    })
    expect(await repo.obter()).toMatchObject({
      canceladaEm: AGORA + DIA_MS,
      proximaCobrancaEm: null,
    })
  })

  it('repetir o cancelamento não muda nada', async () => {
    const { deps, repo } = await assinante()
    await cancelar({ ...deps, agora: AGORA + DIA_MS })
    const de_novo = await cancelar({ ...deps, agora: AGORA + 2 * DIA_MS })
    expect(de_novo.status).toBe(200)
    expect((await repo.obter())?.canceladaEm).toBe(AGORA + DIA_MS)
  })

  it('grava o motivo e o comentário, ligados à conta da sessão', async () => {
    const { d1, contaId, deps, repo } = await assinante()
    const resposta = await cancelar(
      { ...deps, agora: AGORA + DIA_MS },
      { confirmar: true, motivo: 'preco', comentario: ' Ficou caro ', contaId: 'outra' },
    )
    expect(resposta.status).toBe(200)
    expect((await repo.obter())?.canceladaEm).toBe(AGORA + DIA_MS)
    expect(await repositorioDeMotivos(d1, contaId).listar()).toEqual([
      expect.objectContaining({
        contaId,
        origem: 'cancelamento',
        motivo: 'preco',
        comentario: 'Ficou caro',
        criadoEm: AGORA + DIA_MS,
      }),
    ])
  })

  it('pular a pergunta não bloqueia: cancela e não grava motivo', async () => {
    const { d1, contaId, deps, repo } = await assinante()
    expect((await cancelar(deps, { confirmar: true })).status).toBe(200)
    expect((await repo.obter())?.canceladaEm).toBe(AGORA)
    expect(await repositorioDeMotivos(d1, contaId).listar()).toEqual([])
  })

  it('motivo estranho ou comentário enorme não bloqueiam: o texto é cortado', async () => {
    const { d1, contaId, deps, repo } = await assinante()
    const resposta = await cancelar(deps, {
      confirmar: true,
      motivo: 'nao-existe',
      comentario: 'a'.repeat(10_000),
    })
    expect(resposta.status).toBe(200)
    expect((await repo.obter())?.canceladaEm).toBe(AGORA)
    const [linha] = await repositorioDeMotivos(d1, contaId).listar()
    expect(linha).toMatchObject({ motivo: 'outro' })
    expect(linha?.comentario).toHaveLength(500)

    const outra = await assinante()
    const tipoErrado = await cancelar(outra.deps, { confirmar: true, motivo: 7, comentario: {} })
    expect(tipoErrado.status).toBe(200)
    expect(await repositorioDeMotivos(outra.d1, outra.contaId).listar()).toEqual([])
  })

  it('Pix já encerrado pela rota do Pix: o motivo do segundo pedido não se perde', async () => {
    // A tela chama `/api/pagamento/pix/cancelar` antes; com a vaga só reservada, a assinatura
    // fica encerrada e este pedido responde 409, mas o motivo é gravado.
    const { d1, contaId, deps, repo } = await conta(PLANO)
    await repo.reservarVaga({ meio: 'pix_automatico', agora: AGORA })
    await repo.registrarCancelamento({ agora: AGORA, pedidoPeloUsuario: true })
    const resposta = await cancelar(deps, { confirmar: true, motivo: 'problema_no_whatsapp' })
    expect(resposta.status).toBe(409)
    expect(await repositorioDeMotivos(d1, contaId).listar()).toEqual([
      expect.objectContaining({ origem: 'cancelamento', motivo: 'problema_no_whatsapp' }),
    ])
  })

  it('assinatura encerrada sem cancelamento recente: 409 e nenhum motivo gravado', async () => {
    // Encerrada por falta de pagamento (aba antiga com o botão ainda na tela).
    const encerrada = await assinante()
    const tarde = { ...encerrada.deps, agora: AGORA + 45 * DIA_MS }
    const resposta = await cancelar(tarde, { confirmar: true, motivo: 'preco' })
    expect(resposta.status).toBe(409)
    expect(await repositorioDeMotivos(encerrada.d1, encerrada.contaId).listar()).toEqual([])

    // Cancelada pela rota do Pix há muito tempo: também não grava.
    const antiga = await conta(PLANO)
    await antiga.repo.reservarVaga({ meio: 'pix_automatico', agora: AGORA })
    await antiga.repo.registrarCancelamento({ agora: AGORA, pedidoPeloUsuario: true })
    const depois = await cancelar(
      { ...antiga.deps, agora: AGORA + DIA_MS },
      { confirmar: true, motivo: 'preco' },
    )
    expect(depois.status).toBe(409)
    expect(await repositorioDeMotivos(antiga.d1, antiga.contaId).listar()).toEqual([])
  })

  it('Pix ativo cancelado antes pela rota do Pix: o segundo pedido responde 200 e grava o motivo', async () => {
    // O caminho real da tela: `/api/pagamento/pix/cancelar` marca o cancelamento e só depois vem
    // este pedido, com o motivo.
    const { d1, contaId, deps, repo } = await conta(PLANO)
    await repo.reservarVaga({ meio: 'pix_automatico', agora: AGORA })
    const idNoProvedor = `pix-motivo-${crypto.randomUUID().slice(0, 8)}`
    const aberta = await repo.registrarCobrancaCriada({
      provedor: 'woovi',
      idNoProvedor,
      agora: AGORA,
    })
    await repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor,
      valorCentavos: aberta!.valorCentavos,
      pagoEm: AGORA,
      agora: AGORA,
    })
    await repo.registrarCancelamento({ agora: AGORA + DIA_MS, pedidoPeloUsuario: true })

    const resposta = await cancelar(
      { ...deps, agora: AGORA + DIA_MS },
      { confirmar: true, motivo: 'sem_tempo', comentario: 'volto em março' },
    )
    expect(resposta.status).toBe(200)
    expect(await corpoDe<AssinaturaNaTela>(resposta)).toMatchObject({ cancelada: true })
    expect(await repositorioDeMotivos(d1, contaId).listar()).toEqual([
      expect.objectContaining({ motivo: 'sem_tempo', comentario: 'volto em março' }),
    ])
  })

  it('repetir o cancelamento com motivo grava uma resposta por pedido', async () => {
    const { d1, contaId, deps } = await assinante()
    await cancelar(deps, { confirmar: true, motivo: 'preco' })
    const de_novo = await cancelar(
      { ...deps, agora: AGORA + 1 },
      { confirmar: true, motivo: 'sem_tempo' },
    )
    expect(de_novo.status).toBe(200)
    expect((await repositorioDeMotivos(d1, contaId).listar()).map((m) => m.motivo)).toEqual([
      'sem_tempo',
      'preco',
    ])
  })

  it('exige a confirmação e ignora qualquer outro dado do navegador', async () => {
    const { deps, repo } = await assinante()
    expect((await cancelar(deps, {})).status).toBe(422)
    expect((await cancelar(deps, { confirmar: false })).status).toBe(422)
    expect((await repo.obter())?.canceladaEm).toBeNull()

    const resposta = await cancelar(deps, { confirmar: true, precoCentavos: 1, contaId: 'outra' })
    expect(resposta.status).toBe(200)
    expect((await repo.obter())?.precoCentavos).toBe(PRECO_CENTAVOS)
  })

  it('recusa quando não há o que cancelar', async () => {
    const semAssinatura = await conta()
    expect((await cancelar(semAssinatura.deps)).status).toBe(409)

    const encerrada = await assinante()
    expect((await cancelar({ ...encerrada.deps, agora: AGORA + 45 * DIA_MS })).status).toBe(409)

    const fundador = await conta()
    await daConta(fundador.d1, fundador.contaId).atualizar(contas, { papel: 'fundador' })
    const resposta = await cancelar(fundador.deps)
    expect(resposta.status).toBe(409)
    expect((await corpoDe<{ erro: string }>(resposta)).erro).toContain('isenta')
  })

  it('cartão: apaga o cartão guardado; o acesso segue até o fim do período e nada mais é cobrado', async () => {
    const c = await conta(PLANO)
    const api = new AbacatePaySimulada()
    const adesao = await assinarNoCartao(
      { d1: c.d1, api, plano: PLANO },
      {
        contaId: c.contaId,
        usuario: { nome: 'Ana', email: `${c.contaId}@teste.invalid` },
        token: TOKEN_DE_TESTE,
        cpf: CPF_DE_TESTE,
        celular: CELULAR_DE_TESTE,
        consentimento: true,
        agora: AGORA,
      },
    )
    expect(adesao).toEqual({ resultado: 'pago' })
    expect((await c.repo.obter())!.idNoProvedor).toMatch(/^card_token_/)

    const resposta = await cancelar({ ...c.deps, agora: AGORA + DIA_MS })

    expect(resposta.status).toBe(200)
    expect(await corpoDe<AssinaturaNaTela>(resposta)).toMatchObject({
      situacao: 'ativa',
      cancelada: true,
      acessoAte: Date.UTC(2026, 11, 11, 15, 0, 0),
    })
    const depois = (await c.repo.obter())!
    expect(depois).toMatchObject({ canceladaEm: AGORA + DIA_MS, idNoProvedor: null })
    const devidas = await cobrancasDevidas(c.d1, Date.UTC(2026, 11, 12), 'cartao', 10_000)
    expect(devidas.map((d) => d.contaId)).not.toContain(c.contaId)
  })

  it('Pix Automático ainda ligado: encerra a recorrência na Woovi antes de registrar', async () => {
    const c = await conta(PLANO)
    const woovi = new WooviSimulada()
    const inicio = await iniciarPixAutomatico(
      {
        d1: c.d1,
        woovi,
        plano: PLANO,
        contaId: c.contaId,
        usuario: { nome: 'Ana', email: 'ana@teste.invalid' },
        agora: AGORA,
      },
      {
        cpf: '52998224725',
        telefone: '5511912345678',
        endereco: { cep: '01310100', rua: 'R', numero: '1', bairro: 'B', cidade: 'C', uf: 'SP' },
      },
    )
    expect(inicio.situacao).toBe('aguardando_autorizacao')
    const idRecorrencia = (await c.repo.obter())!.idNoProvedor!
    await c.repo.registrarPagamentoConfirmado({
      provedor: 'woovi',
      idNoProvedor: `parcela-${crypto.randomUUID()}`,
      valorCentavos: PRECO_CENTAVOS,
      pagoEm: AGORA,
      agora: AGORA,
    })

    // Sem a Woovi configurada não cancela: o banco continuaria cobrando.
    const semWoovi = await cancelar({ ...c.deps, woovi: null, agora: AGORA + DIA_MS })
    expect(semWoovi.status).toBe(502)
    expect((await c.repo.obter())!.canceladaEm).toBeNull()

    const resposta = await cancelar({ ...c.deps, woovi, agora: AGORA + DIA_MS })
    expect(resposta.status).toBe(200)
    expect(woovi.canceladas).toEqual([idRecorrencia])
    expect((await c.repo.obter())!.canceladaEm).toBe(AGORA + DIA_MS)
  })

  it('não cancela a assinatura de outra conta', async () => {
    const dona = await assinante()
    const outra = await conta()
    await cancelar(outra.deps)
    expect((await dona.repo.obter())?.canceladaEm).toBeNull()
  })
})
