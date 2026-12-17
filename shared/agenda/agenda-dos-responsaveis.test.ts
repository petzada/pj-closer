// Horários livres reais, renovação automática e queda da conexão (E6.1), com o Google simulado.
import { describe, expect, it } from 'vitest'
import { cifrar, decifrar } from '../contratos/cifragem'
import type { IdConta } from '../contratos/conta'
import { HORA_MS } from '../contratos/tempo'
import type { IdUsuarioDaConta } from '../contratos/usuarios-da-conta'
import { repositorioDeAgendas, type AgendaConectada } from '../db/repos/agendas/agendas'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelDeTeste,
  testarIsolamento,
} from '../db/testes/isolamento'
import type { D1Database } from '@cloudflare/workers-types'
import { gestorPrincipalDa } from '../contratos/usuarios-da-conta'
import { agendaDosResponsaveis, conferirAgenda } from './agenda-dos-responsaveis'
import { agendasParaConferir, repositorioDaAgendaGoogle } from './agendas'
import { AMBIENTE_DE_TESTE, CHAVE_DE_TESTE, googleSimulado } from './testes/google-simulado'

/** Horário de Brasília em 14/12/2026 (segunda-feira), mais `dias`. */
const brasilia = (dias: number, hora: number, minuto = 0) =>
  Date.UTC(2026, 11, 14 + dias, hora + 3, minuto)
const AGORA = brasilia(0, 8)

async function conectar(
  d1: D1Database,
  contaId: IdConta,
  responsavelId: IdUsuarioDaConta,
  tokenDeRenovacao: string,
  agora = AGORA,
) {
  return repositorioDeAgendas(d1, contaId, { gestor: true }).conectar(
    {
      responsavelId,
      provedor: 'google',
      email: `${tokenDeRenovacao}@exemplo.invalid`,
      calendarioId: 'primary',
      tokenCifrado: await cifrar(tokenDeRenovacao, CHAVE_DE_TESTE, 'agenda'),
      escopos: null,
    },
    agora,
  )
}

async function cenario() {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'agenda')
  const ana = await criarResponsavelDeTeste(d1, contaId, 'ana')
  const bia = await criarResponsavelDeTeste(d1, contaId, 'bia')
  const google = googleSimulado()
  const caidas: AgendaConectada[] = []
  const deps = {
    d1,
    contaId,
    ambiente: AMBIENTE_DE_TESTE,
    google: google.cliente(),
    agora: () => AGORA,
    async aoCair(agenda: AgendaConectada) {
      caidas.push(agenda)
    },
  }
  const agenda = agendaDosResponsaveis(deps)
  const pedido = (responsaveis: IdUsuarioDaConta[], maximo = 3) => ({
    responsaveis,
    de: AGORA,
    ate: AGORA + 72 * HORA_MS,
    duracaoMinutos: 30,
    maximo,
  })
  const doResponsavel = (id: IdUsuarioDaConta) =>
    repositorioDaAgendaGoogle(d1, contaId).doResponsavel(id)
  return { d1, contaId, ana, bia, google, caidas, deps, agenda, pedido, doResponsavel }
}

describe('agenda dos responsáveis (Google)', () => {
  it('horários livres reais, na ordem da roleta, espalhados por turno', async () => {
    const { d1, contaId, ana, bia, google, agenda, pedido } = await cenario()
    await conectar(d1, contaId, ana, 'token-ana')
    await conectar(d1, contaId, bia, 'token-bia')
    // A Ana está ocupada a manhã de segunda inteira.
    google.contas.set('token-ana', {
      ocupados: [{ inicioEm: brasilia(0, 9), fimEm: brasilia(0, 12) }],
    })
    google.contas.set('token-bia', {})

    const horarios = await agenda.horariosLivres(pedido([ana, bia]))
    expect(horarios.map((h) => [h.responsavelId, h.inicioEm])).toEqual([
      [ana, brasilia(0, 12)],
      [ana, brasilia(1, 9)],
      [ana, brasilia(1, 12)],
    ])
    expect(horarios[0].fimEm - horarios[0].inicioEm).toBe(30 * 60_000)
    // A Bia não precisou ser consultada: a Ana já deu as 3 opções.
    expect(google.pedidos.filter((p) => p.corpo.includes('token-bia'))).toEqual([])

    // Na ordem inversa, a Bia (livre) vem primeiro.
    const invertida = await agenda.horariosLivres(pedido([bia, ana], 2))
    expect(invertida.map((h) => [h.responsavelId, h.inicioEm])).toEqual([
      [bia, brasilia(0, 9)],
      [bia, brasilia(0, 12)],
    ])
    expect(await agenda.estaConectada(ana)).toBe(true)
  })

  it('quem não tem agenda conectada não entra', async () => {
    const { d1, contaId, ana, bia, google, agenda, pedido } = await cenario()
    await conectar(d1, contaId, bia, 'token-bia')
    google.contas.set('token-bia', {})
    const horarios = await agenda.horariosLivres(pedido([ana, bia], 1))
    expect(horarios.map((h) => h.responsavelId)).toEqual([bia])
    expect(await agenda.estaConectada(ana)).toBe(false)
  })

  it('renovação automática: o token de renovação novo do Google substitui o antigo, cifrado', async () => {
    const { d1, contaId, ana, google, agenda, pedido, doResponsavel } = await cenario()
    await conectar(d1, contaId, ana, 'token-ana', AGORA - 2 * HORA_MS)
    google.contas.set('token-ana', { novoTokenDeRenovacao: 'token-ana-novo' })
    await agenda.horariosLivres(pedido([ana]))
    const depois = (await doResponsavel(ana))!
    expect(await decifrar(depois.tokenCifrado, CHAVE_DE_TESTE, 'agenda')).toBe('token-ana-novo')
    expect(depois.atualizadoEm).toBe(AGORA)
    expect(depois.estado).toBe('conectada')
  })

  it('conexão caída: vira expirada, avisa uma vez só e a roleta passa à próxima', async () => {
    const { d1, contaId, ana, bia, google, caidas, agenda, pedido, doResponsavel } = await cenario()
    await conectar(d1, contaId, ana, 'token-ana')
    await conectar(d1, contaId, bia, 'token-bia')
    google.contas.set('token-ana', { revogada: true })
    google.contas.set('token-bia', {})

    const horarios = await agenda.horariosLivres(pedido([ana, bia], 2))
    expect(horarios.map((h) => h.responsavelId)).toEqual([bia, bia])
    expect((await doResponsavel(ana))?.estado).toBe('expirada')
    expect(caidas.map((a) => a.responsavelId)).toEqual([ana])
    expect(await agenda.estaConectada(ana)).toBe(false)

    // Repetir não avisa de novo: a agenda expirada nem é consultada.
    await agenda.horariosLivres(pedido([ana, bia], 2))
    expect(caidas).toHaveLength(1)
  })

  it('permissão da agenda retirada também derruba a conexão', async () => {
    const { d1, contaId, ana, google, caidas, deps, doResponsavel } = await cenario()
    const agenda = await conectar(d1, contaId, ana, 'token-ana')
    google.contas.set('token-ana', { escopos: 'openid email' })
    expect(await conferirAgenda(deps, agenda)).toBe('caiu')
    expect((await doResponsavel(ana))?.estado).toBe('expirada')
    expect(caidas).toHaveLength(1)
  })

  it('token que não decifra mais (chave trocada) derruba a conexão', async () => {
    const { d1, contaId, ana, deps, doResponsavel } = await cenario()
    const agenda = await conectar(d1, contaId, ana, 'token-ana')
    const outraChave = btoa('outra-chave-de-teste-com-32-byte')
    expect(
      await conferirAgenda(
        { ...deps, ambiente: { ...deps.ambiente, CHAVE_DE_CIFRAGEM: outraChave } },
        agenda,
      ),
    ).toBe('caiu')
    expect((await doResponsavel(ana))?.estado).toBe('expirada')
  })

  it('Google fora: a agenda segue conectada com o erro anotado, e sem horário a leitura falha', async () => {
    const { d1, contaId, ana, google, caidas, agenda, pedido, doResponsavel } = await cenario()
    await conectar(d1, contaId, ana, 'token-ana')
    google.contas.set('token-ana', {})
    google.ficarFora(true)
    await expect(agenda.horariosLivres(pedido([ana]))).rejects.toThrow(/HTTP 503|backendError/)
    const depois = (await doResponsavel(ana))!
    expect(depois.estado).toBe('conectada')
    expect(depois.erro).toMatch(/503|backendError/)
    expect(caidas).toEqual([])

    google.ficarFora(false)
    expect(await agenda.horariosLivres(pedido([ana]))).toHaveLength(3)
    expect((await doResponsavel(ana))?.erro).toBeNull()
  })

  it('a conferência pega só as conectadas sem renovação há mais tempo', async () => {
    const { d1, contaId, ana, bia } = await cenario()
    const velha = await conectar(d1, contaId, ana, 'token-ana', AGORA - 30 * HORA_MS)
    const nova = await conectar(d1, contaId, bia, 'token-bia', AGORA)
    const ids = (await agendasParaConferir(d1, AGORA - 24 * HORA_MS, 100)).map((a) => a.id)
    expect(ids).toContain(velha.id)
    expect(ids).not.toContain(nova.id)
  })
})

testarIsolamento('agenda do Google (E6)', {
  async semear(d1, contaA) {
    const gestor = gestorPrincipalDa(contaA)
    const agenda = await conectar(d1, contaA, gestor, 'token-de-a')
    return { id: agenda.id, gestor }
  },
  tentativas: {
    'ler a agenda do gestor de A': async (d1, contaB, { gestor }) =>
      repositorioDaAgendaGoogle(d1, contaB).doResponsavel(gestor),
    'registrar renovação na agenda de A': async (d1, contaB, { id }) =>
      repositorioDaAgendaGoogle(d1, contaB).registrarRenovacao(id, 'v1:x:y', AGORA + 1),
    'registrar falha na agenda de A': async (d1, contaB, { id }) =>
      repositorioDaAgendaGoogle(d1, contaB).registrarFalha(id, 'erro', AGORA + 1),
    'derrubar a agenda de A': async (d1, contaB, { id }) =>
      (await repositorioDaAgendaGoogle(d1, contaB).marcarExpirada(id, 'erro', AGORA + 1)) || null,
  },
})
