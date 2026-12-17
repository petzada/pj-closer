// Rotina da agenda (E6.1): conferência diária das conexões do Google e aviso de queda ao
// responsável, com o Google e o WhatsApp simulados (nenhuma API real).
import type { Queue } from '@cloudflare/workers-types'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { ofertaDeHorarios } from '../../../shared/agenda/oferta'
import { abordar } from '../../../shared/db/repos/conversas/testes/apoio'
import { cifrar } from '../../../shared/contratos/cifragem'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import { HORA_MS } from '../../../shared/contratos/tempo'
import {
  gestorPrincipalDa,
  type IdUsuarioDaConta,
} from '../../../shared/contratos/usuarios-da-conta'
import { repositorioDeAgendas } from '../../../shared/db/repos/agendas/agendas'
import { repositorioDeUsuariosDaConta } from '../../../shared/db/repos/conta/usuarios'
import {
  celularNovo,
  prepararCenario,
  provedorSimulado,
  T0,
} from '../../../shared/db/repos/conversas/testes/apoio'
import { criarResponsavelDeTeste } from '../../../shared/db/testes/isolamento'
import {
  AMBIENTE_DE_TESTE,
  CHAVE_DE_TESTE,
  googleSimulado,
} from '../../../shared/agenda/testes/google-simulado'
import { AVISO_DE_QUEDA_NAO_SAIU } from '../../../shared/agenda/agenda-dos-responsaveis'
import { paraEnvio } from '../../../shared/whatsapp/numero'
import type { Ambiente } from '../ambiente'
import type { ContextoDoMotor } from '../modulo'
import { agendaDoMotor, criarModuloDeAgenda, marcadorDoMotor } from './index'

async function montar() {
  const cenario = await prepararCenario()
  const { d1, contaId } = cenario
  const responsavel = await criarResponsavelDeTeste(d1, contaId)
  const whatsapp = celularNovo()
  await repositorioDeUsuariosDaConta(d1, contaId).definirWhatsapp(responsavel, whatsapp, T0)

  const google = googleSimulado()
  const provedor = provedorSimulado()
  const fila: EventoDoMotor[] = []
  const ambiente = {
    ...env,
    ...AMBIENTE_DE_TESTE,
    DB: d1,
    SITE_URL: 'https://app.exemplo.test',
    FILA_AVISOS: {
      async send(evento: EventoDoMotor) {
        fila.push(evento)
      },
    } as unknown as Queue<EventoDoMotor>,
  } as Ambiente
  const deps = {
    google: () => google.cliente(),
    provedor: () => provedor,
  }
  const modulo = criarModuloDeAgenda(deps)
  const contexto = (agora: number): ContextoDoMotor => ({
    ambiente,
    execucao: createExecutionContext(),
    agora,
  })
  const conectar = async (responsavelId: IdUsuarioDaConta, token: string, agora: number) =>
    repositorioDeAgendas(d1, contaId, { gestor: true }).conectar(
      {
        responsavelId,
        provedor: 'google',
        email: 'agenda@exemplo.invalid',
        calendarioId: 'primary',
        tokenCifrado: await cifrar(token, CHAVE_DE_TESTE, 'agenda'),
        escopos: null,
      },
      agora,
    )
  const agendaDe = async (responsavelId: IdUsuarioDaConta) =>
    (await repositorioDeAgendas(d1, contaId, { gestor: true }).doResponsavel(responsavelId))!
  return {
    ...cenario,
    fila,
    deps,
    responsavel,
    whatsapp,
    google,
    provedor,
    modulo,
    contexto,
    conectar,
    agendaDe,
  }
}

describe('rotina da agenda: conferência das conexões do Google', () => {
  it('a conexão que caiu vira expirada e o responsável recebe um aviso, uma vez', async () => {
    const { responsavel, whatsapp, google, provedor, modulo, contexto, conectar, agendaDe } =
      await montar()
    await conectar(responsavel, 'token-revogado', T0)
    google.contas.set('token-revogado', { revogada: true })

    const agora = T0 + 25 * HORA_MS
    await modulo.rotina!(contexto(agora))
    await modulo.rotina!(contexto(agora + 60_000))

    expect((await agendaDe(responsavel)).estado).toBe('expirada')
    const avisos = provedor.textos.filter(
      (t) => 'telefone' in t.para && t.para.telefone === paraEnvio(whatsapp),
    )
    expect(avisos).toHaveLength(1)
    expect(avisos[0].texto).toContain('Sua agenda do Google desconectou')
    expect(avisos[0].texto).toContain('https://app.exemplo.test/convite/agenda')
  })

  it('aviso que não sai (WhatsApp fora) fica anotado na agenda expirada', async () => {
    const { responsavel, google, provedor, modulo, contexto, conectar, agendaDe } = await montar()
    await conectar(responsavel, 'token-revogado-2', T0)
    google.contas.set('token-revogado-2', { revogada: true })
    provedor.falharEnvios(1)
    await modulo.rotina!(contexto(T0 + 25 * HORA_MS))
    const agenda = await agendaDe(responsavel)
    expect(agenda.estado).toBe('expirada')
    expect(agenda.erro?.startsWith(AVISO_DE_QUEDA_NAO_SAIU)).toBe(true)
  })

  it('renova a conexão viva uma vez por dia, sem avisar ninguém', async () => {
    const { contaId, google, provedor, modulo, contexto, conectar, agendaDe } = await montar()
    const gestor = gestorPrincipalDa(contaId)
    await conectar(gestor, 'token-vivo', T0)
    google.contas.set('token-vivo', {})

    // Antes de 24 horas, nem consulta o Google.
    await modulo.rotina!(contexto(T0 + 23 * HORA_MS))
    expect(google.pedidos.filter((p) => p.corpo.includes('token-vivo'))).toHaveLength(0)

    const agora = T0 + 25 * HORA_MS
    await modulo.rotina!(contexto(agora))
    expect(google.pedidos.filter((p) => p.corpo.includes('token-vivo'))).toHaveLength(1)
    const agenda = await agendaDe(gestor)
    expect(agenda.estado).toBe('conectada')
    expect(agenda.atualizadoEm).toBe(agora)
    expect(provedor.textos).toEqual([])
  })
})

describe('marcador do motor (E6.2)', () => {
  it('o mesmo pedido repetido (evento da fila de novo) cria um evento e publica na fila', async () => {
    const cenario = await montar()
    const { contaId, responsavel, google, fila, deps, contexto, conectar } = cenario
    await conectar(responsavel, 'token-da-reuniao', T0)
    google.contas.set('token-da-reuniao', {})
    const conversa = await abordar(cenario)
    const agora = T0 + HORA_MS
    const [horario] = await ofertaDeHorarios(
      agendaDoMotor(contexto(agora), contaId, deps),
      [responsavel],
      agora,
    )
    const pedido = {
      contaId,
      conversaId: conversa.id,
      leadId: cenario.lead.id,
      responsavelId: responsavel,
      horario,
    }
    const primeira = await marcadorDoMotor(contexto(agora), contaId, deps).marcar(pedido)
    const segunda = await marcadorDoMotor(contexto(agora + 60_000), contaId, deps).marcar(pedido)
    expect(segunda).toEqual(primeira)
    expect(google.eventos.size).toBe(1)
    expect(fila.filter((e) => e.tipo === 'desfecho.criado')).toContainEqual({
      tipo: 'desfecho.criado',
      contaId,
      desfechoId: primeira.desfechoId,
    })
  })
})
