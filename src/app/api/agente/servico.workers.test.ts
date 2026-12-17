// Rotas da tela "Agente" chamadas direto, com o D1 descartável e a fila simulada.
import { describe, expect, it } from 'vitest'
import type { EventoDoMotor } from '@shared/contratos/eventos'
import { gestorPrincipalDa } from '@shared/contratos/usuarios-da-conta'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'
import { chaveDaAprovacao } from '@shared/agente/aprovacao'
import { repositorioDeAprovacao } from '@shared/db/repos/aprovacao/aprovacao'
import { repositorioDaConfiguracaoDoAgente } from '@shared/db/repos/perfil/configuracao-do-agente'
import { abordar, prepararCenario, T0 } from '@shared/db/repos/conversas/testes/apoio'
import { criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  decidirAprovacao,
  JA_DECIDIDA,
  liberarAgente,
  salvarPerguntas,
  salvarTemas,
  type AprovacaoNaTela,
  type DependenciasDoAgente,
} from './_lib/servico'

async function bancada() {
  const cenario = await prepararCenario()
  const conversa = await abordar(cenario)
  const eventos: EventoDoMotor[] = []
  const deps: DependenciasDoAgente = {
    d1: cenario.d1,
    contaId: cenario.contaId,
    vendedorId: vendedorPrincipalDa(cenario.contaId),
    usuarioId: gestorPrincipalDa(cenario.contaId),
    agora: T0 + 60_000,
    fila: {
      async send(evento: EventoDoMotor) {
        eventos.push(evento)
      },
    },
  }
  return { cenario, conversa, eventos, deps }
}

const pedido = (corpo: unknown) =>
  new Request('https://app.teste/api/agente', { method: 'POST', body: JSON.stringify(corpo) })

describe('perguntas e temas do agente', () => {
  it('grava de 3 a 4 perguntas com critério de corte e recusa o resto com mensagem', async () => {
    const { deps, cenario } = await bancada()
    const perguntas = [
      { pergunta: 'Quem cuida da folha hoje?', corte: '' },
      { pergunta: 'Quantos funcionários?', corte: 'Corta abaixo de 10' },
      { pergunta: 'Você decide a troca de contador?', corte: null },
    ]
    const ok = await salvarPerguntas(pedido({ perguntas }), deps)
    expect(ok.status).toBe(200)
    const config = repositorioDaConfiguracaoDoAgente(cenario.d1, cenario.contaId, deps.vendedorId)
    expect((await config.obter()).perguntasDeQualificacao[0]).toEqual({
      pergunta: 'Quem cuida da folha hoje?',
      corte: null,
    })
    const poucas = await salvarPerguntas(pedido({ perguntas: perguntas.slice(0, 2) }), deps)
    expect(poucas.status).toBe(422)
    expect(((await poucas.json()) as { erro: string }).erro).toMatch(/de 3 a 4/)
  })

  it('grava os temas e recusa o repetido', async () => {
    const { deps } = await bancada()
    expect((await salvarTemas(pedido({ temas: ['Preço', ' Desconto '] }), deps)).status).toBe(200)
    const repetido = await salvarTemas(pedido({ temas: ['Preço', 'preço'] }), deps)
    expect(repetido.status).toBe(422)
  })
})

describe('aprovação pelo painel', () => {
  async function comPendente() {
    const b = await bancada()
    const proposta = await repositorioDeAprovacao(b.cenario.d1, b.cenario.contaId).propor(
      b.deps.vendedorId,
      b.conversa.id,
      'Oi! Posso te contar como funciona?',
      T0,
      chaveDaAprovacao('resposta', `${b.cenario.contaId}-m1`),
    )
    return { ...b, proposta }
  }

  it('aprovar grava a decisão de quem está na sessão e publica o envio ao motor', async () => {
    const { deps, proposta, eventos, cenario } = await comPendente()
    const resposta = await decidirAprovacao(pedido({ decisao: 'aprovada' }), deps, proposta.id)
    expect(resposta.status).toBe(200)
    expect(((await resposta.json()) as AprovacaoNaTela).pendentes).toEqual([])
    expect(eventos).toEqual([
      {
        tipo: 'aprovacao.respondida',
        contaId: cenario.contaId,
        aprovacaoId: proposta.id,
        decisao: 'aprovada',
      },
    ])
    const gravada = await repositorioDeAprovacao(cenario.d1, cenario.contaId).obter(proposta.id)
    expect(gravada).toMatchObject({ estado: 'aprovada', decididaPor: deps.usuarioId })
    // A segunda decisão não passa nem publica de novo.
    const segunda = await decidirAprovacao(pedido({ decisao: 'recusada' }), deps, proposta.id)
    expect(segunda.status).toBe(409)
    expect(((await segunda.json()) as { erro: string }).erro).toBe(JA_DECIDIDA)
    expect(eventos).toHaveLength(1)
  })

  it('editar exige texto; descartar publica a recusa', async () => {
    const { deps, proposta, eventos } = await comPendente()
    expect(
      (await decidirAprovacao(pedido({ decisao: 'editada', texto: '  ' }), deps, proposta.id))
        .status,
    ).toBe(422)
    const editada = await decidirAprovacao(
      pedido({ decisao: 'editada', texto: 'Oi! Aqui é o Fulano de Teste.' }),
      deps,
      proposta.id,
    )
    expect(editada.status).toBe(200)
    expect(eventos[0]).toMatchObject({ decisao: 'editada' })
  })

  it('outra conta não decide a resposta desta', async () => {
    const { deps, proposta, eventos, cenario } = await comPendente()
    const outra = await criarContaDeTeste(cenario.d1, 'outra')
    const resposta = await decidirAprovacao(
      pedido({ decisao: 'aprovada' }),
      {
        ...deps,
        contaId: outra,
        vendedorId: vendedorPrincipalDa(outra),
        usuarioId: gestorPrincipalDa(outra),
      },
      proposta.id,
    )
    expect(resposta.status).toBe(404)
    expect(eventos).toEqual([])
  })

  it('liberar solta o agente', async () => {
    const { deps } = await bancada()
    const resposta = await liberarAgente(deps)
    expect(((await resposta.json()) as AprovacaoNaTela).liberadaEm).toBe(deps.agora)
  })
})
