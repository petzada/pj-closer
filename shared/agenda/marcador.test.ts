// Marcação da reunião (RF32; E6.2) com o Google simulado: evento com Meet e convite, desfecho e
// `desfecho.criado`, e a repetição sem segundo evento. Nenhuma API real.
import { describe, expect, it } from 'vitest'
import { cifrar } from '../contratos/cifragem'
import type { EventoDoMotor } from '../contratos/eventos'
import { HORA_MS, MINUTO_MS } from '../contratos/tempo'
import { repositorioDeAgendas } from '../db/repos/agendas/agendas'
import { repositorioDeDesfechos } from '../db/repos/desfechos/desfechos'
import { abordar, prepararCenario } from '../db/repos/conversas/testes/apoio'
import { criarResponsavelDeTeste } from '../db/testes/isolamento'
import { agendaDosResponsaveis } from './agenda-dos-responsaveis'
import { AgendaIndisponivel, HorarioIndisponivel, marcadorDeReuniao } from './marcador'
import { ofertaDeHorarios } from './oferta'
import { AMBIENTE_DE_TESTE, CHAVE_DE_TESTE, googleSimulado } from './testes/google-simulado'

/** Segunda-feira, 14/12/2026, 8h em Brasília. */
const AGORA = Date.UTC(2026, 11, 14, 11)

async function montar() {
  const cenario = await prepararCenario()
  const { d1, contaId } = cenario
  const conversa = await abordar(cenario)
  const responsavel = await criarResponsavelDeTeste(d1, contaId)
  await repositorioDeAgendas(d1, contaId, { gestor: true }).conectar(
    {
      responsavelId: responsavel,
      provedor: 'google',
      email: 'agenda@exemplo.invalid',
      calendarioId: 'primary',
      tokenCifrado: await cifrar('token-do-responsavel', CHAVE_DE_TESTE, 'agenda'),
      escopos: null,
    },
    AGORA,
  )
  const google = googleSimulado()
  google.contas.set('token-do-responsavel', {})
  const fila: EventoDoMotor[] = []
  const deps = {
    d1,
    contaId,
    ambiente: AMBIENTE_DE_TESTE,
    google: google.cliente(),
    agora: () => AGORA,
    fila: {
      async send(evento: EventoDoMotor) {
        fila.push(evento)
      },
    },
  }
  const marcador = marcadorDeReuniao(deps)
  const agenda = agendaDosResponsaveis(deps)
  const [horario] = await ofertaDeHorarios(agenda, [responsavel], AGORA)
  const pedido = {
    contaId,
    conversaId: conversa.id,
    leadId: cenario.lead.id,
    responsavelId: responsavel,
    horario,
  }
  const desfechos = () => repositorioDeDesfechos(d1, contaId, { gestor: true }).listar()
  return {
    ...cenario,
    conversa,
    responsavel,
    google,
    fila,
    marcador,
    agenda,
    horario,
    pedido,
    desfechos,
  }
}

describe('marcar a reunião (E6.2)', () => {
  it('a oferta tem até 3 opções nas próximas 72 horas, com 2 horas de antecedência', async () => {
    const { agenda, responsavel } = await montar()
    const opcoes = await ofertaDeHorarios(agenda, [responsavel], AGORA)
    expect(opcoes).toHaveLength(3)
    for (const opcao of opcoes) {
      expect(opcao.inicioEm).toBeGreaterThanOrEqual(AGORA + 2 * HORA_MS)
      expect(opcao.fimEm).toBeLessThanOrEqual(AGORA + 72 * HORA_MS)
      expect(opcao.fimEm - opcao.inicioEm).toBe(30 * MINUTO_MS)
    }
    expect(await ofertaDeHorarios(agenda, [], AGORA)).toEqual([])
  })

  it('cria o evento com o Meet e o convite ao lead, grava o desfecho e publica', async () => {
    const { marcador, pedido, google, fila, desfechos, contaId, conversa, responsavel, horario } =
      await montar()
    const { desfechoId } = await marcador.marcar({
      ...pedido,
      emailDoLead: ' Lead@Exemplo.invalid ',
    })

    const [evento] = [...google.eventos.values()]
    expect(google.eventos.size).toBe(1)
    expect(evento.corpo.attendees).toEqual([{ email: 'lead@exemplo.invalid' }])
    expect(evento.enviarConvites).toBe('all')
    expect(evento.corpo.conferenceData?.createRequest.requestId).toBe(evento.corpo.id)
    expect(evento.corpo.summary).toBe('Reunião: Padaria do Zé')
    expect(evento.corpo.start.dateTime).toBe(new Date(horario.inicioEm).toISOString())

    const [desfecho] = await desfechos()
    expect(desfecho).toMatchObject({
      id: desfechoId,
      estado: 'marcado',
      conversaId: conversa.id,
      responsavelId: responsavel,
      inicioEm: horario.inicioEm,
      fimEm: horario.fimEm,
      eventoExternoId: evento.corpo.id,
    })
    expect(desfecho.local).toMatch(/^https:\/\/meet\.google\.com\//)
    expect(fila).toEqual([{ tipo: 'desfecho.criado', contaId, desfechoId }])
  })

  it('repetição: o mesmo pedido não cria dois eventos nem dois desfechos', async () => {
    const { marcador, pedido, google, desfechos } = await montar()
    const primeira = await marcador.marcar(pedido)
    const segunda = await marcador.marcar(pedido)
    expect(segunda).toEqual(primeira)
    expect(google.eventos.size).toBe(1)
    expect(await desfechos()).toHaveLength(1)
  })

  it('repetição: o Google criou mas a resposta se perdeu, a nova tentativa usa o mesmo evento', async () => {
    const { marcador, pedido, google, desfechos, fila } = await montar()
    google.perderRespostasDaCriacao(1)
    await expect(marcador.marcar(pedido)).rejects.toThrow(/503/)
    expect(await desfechos()).toEqual([])

    const { desfechoId } = await marcador.marcar(pedido)
    expect(google.eventos.size).toBe(1)
    const [desfecho] = await desfechos()
    expect(desfecho.id).toBe(desfechoId)
    expect(desfecho.eventoExternoId).toBe([...google.eventos.values()][0].corpo.id)
    expect(fila).toHaveLength(1)
  })

  it('repetição: desfecho gravado e publicação perdida, a nova tentativa publica de novo', async () => {
    const { pedido, google, desfechos, d1, contaId } = await montar()
    const fila: EventoDoMotor[] = []
    let falhar = true
    const marcador = marcadorDeReuniao({
      d1,
      contaId,
      ambiente: AMBIENTE_DE_TESTE,
      google: google.cliente(),
      agora: () => AGORA,
      fila: {
        async send(evento: EventoDoMotor) {
          if (falhar) {
            falhar = false
            throw new Error('fila fora')
          }
          fila.push(evento)
        },
      },
    })
    await expect(marcador.marcar(pedido)).rejects.toThrow('fila fora')
    const { desfechoId } = await marcador.marcar(pedido)
    expect(fila).toEqual([{ tipo: 'desfecho.criado', contaId, desfechoId }])
    expect(google.eventos.size).toBe(1)
    expect(await desfechos()).toHaveLength(1)
  })

  it('horário que deixou de estar livre falha com erro claro e não cria nada', async () => {
    const { marcador, pedido, google, desfechos, horario } = await montar()
    google.contas.set('token-do-responsavel', {
      ocupados: [
        { inicioEm: horario.inicioEm - 15 * MINUTO_MS, fimEm: horario.inicioEm + MINUTO_MS },
      ],
    })
    await expect(marcador.marcar(pedido)).rejects.toBeInstanceOf(HorarioIndisponivel)
    expect(google.eventos.size).toBe(0)
    expect(await desfechos()).toEqual([])
  })

  it('endereço ou telefone vão no local do evento, sem Meet; sem e-mail, sem convidado', async () => {
    const { marcador, pedido, google, desfechos } = await montar()
    await marcador.marcar({ ...pedido, local: { tipo: 'endereco', texto: 'Rua Fictícia, 100' } })
    const [evento] = [...google.eventos.values()]
    expect(evento.corpo.location).toBe('Rua Fictícia, 100')
    expect(evento.corpo.conferenceData).toBeUndefined()
    expect(evento.corpo.attendees).toEqual([])
    expect(evento.enviarConvites).toBe('none')
    expect((await desfechos())[0].local).toBe('Rua Fictícia, 100')
  })

  it('agenda que caiu não marca: erro claro para a roleta passar ao próximo', async () => {
    const { marcador, pedido, google } = await montar()
    google.contas.set('token-do-responsavel', { revogada: true })
    await expect(marcador.marcar(pedido)).rejects.toBeInstanceOf(AgendaIndisponivel)
    await expect(marcador.marcar(pedido)).rejects.toBeInstanceOf(AgendaIndisponivel)
    expect(google.eventos.size).toBe(0)
  })

  it('não marca pedido de outra conta', async () => {
    const { marcador, pedido } = await montar()
    await expect(marcador.marcar({ ...pedido, contaId: 'outra' as never })).rejects.toThrow(
      'outra conta',
    )
  })
})
