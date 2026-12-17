// Ensino do vendedor na resposta do bot (temas 5 e 8 das melhorias do feedback): os fatos que o
// lead contou são gravados e voltam ao modelo na resposta seguinte, a ficha entra na decisão, e a
// passagem por pergunta grava a pergunta na lista "Não soube responder". Tudo simulado: o modelo,
// o provedor e a fila.
import type { D1Database, Queue } from '@cloudflare/workers-types'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import {
  modeloSimulado,
  type RespostaSimulada,
} from '../../../shared/agente/testes/modelo-simulado'
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { daConta } from '../../../shared/db/dono'
import { contas } from '../../../shared/db/esquema'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeConversas } from '../../../shared/db/repos/conversas/conversas'
import {
  abordar,
  avisoDeMensagem,
  jidDe,
  prepararCenario as prepararCenarioSemAssinatura,
  provedorSimulado,
  T0,
  type Cenario,
} from '../../../shared/db/repos/conversas/testes/apoio'
import {
  repositorioDeEnsino,
  repositorioDeFatosDoLead,
} from '../../../shared/db/repos/ensino/ensino'
import type { Ambiente } from '../ambiente'
import type { ContextoDoMotor } from '../modulo'
import type { DependenciasDosAvisos } from './dependencias'
import { criarModuloDeAvisos } from './index'

async function prepararCenario(): Promise<Cenario> {
  const cenario = await prepararCenarioSemAssinatura()
  const repo = repositorioDeAssinaturas(cenario.d1, cenario.contaId)
  await repo.reservarVaga({ meio: 'cartao', agora: T0 })
  const idNoProvedor = `cobranca-${cenario.contaId}`
  await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora: T0 })
  await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: 14_700,
    pagoEm: T0,
    agora: T0,
  })
  return cenario
}

/**
 * O D1 do motor com uma falha: a gravação dos fatos do lead lança (o resto passa para o banco de
 * verdade). Simula o banco fora do ar só naquele comando.
 */
function bancoQueFalhaAoGravarFatos(d1: D1Database): D1Database {
  return new Proxy(d1, {
    get(alvo, nome) {
      const valor = Reflect.get(alvo, nome)
      if (nome !== 'prepare') return typeof valor === 'function' ? valor.bind(alvo) : valor
      return (consulta: string) => {
        if (/^update\b[\s\S]*"fatos_do_lead"/i.test(consulta)) throw new Error('D1 fora do ar')
        return Reflect.apply(valor, alvo, [consulta])
      }
    },
  })
}

/** O módulo de avisos com tudo simulado e a fila drenada na mão. */
function montar(
  cenario: Cenario,
  respostas: RespostaSimulada[],
  opcoes: { falharAoGravarFatos?: boolean } = {},
) {
  const fila: EventoDoMotor[] = []
  const ambiente = {
    ...env,
    ...(opcoes.falharAoGravarFatos ? { DB: bancoQueFalhaAoGravarFatos(env.DB) } : {}),
    FILA_AVISOS: {
      async send(evento: EventoDoMotor) {
        fila.push(evento)
      },
    } as unknown as Queue<EventoDoMotor>,
  } as Ambiente
  const modelo = modeloSimulado(respostas)
  const provedor = provedorSimulado()
  const deps: DependenciasDosAvisos = {
    provedor: () => provedor,
    modelo: () => modelo,
    transcrever: async () => '',
    aleatorio: () => 0.5,
  }
  const modulo = criarModuloDeAvisos(deps)
  const contexto = (agora: number): ContextoDoMotor => ({
    ambiente,
    execucao: createExecutionContext(),
    agora,
  })
  return {
    modelo,
    provedor,
    /** O lead escreve e o motor trata tudo o que é dos avisos. */
    async leadEscreve(id: string, texto: string, agora: number) {
      const corpo = avisoDeMensagem({
        instancia: cenario.instancia,
        id,
        remoteJid: jidDe(cenario.lead.telefone),
        conteudo: { conversation: texto },
        horario: agora,
      })
      const resposta = await modulo.aviso!(
        'whatsmiau',
        new Request('https://motor.teste/avisos/whatsmiau/segredo', {
          method: 'POST',
          body: JSON.stringify(corpo),
        }),
        contexto(agora),
      )
      expect(resposta.status).toBe(200)
      while (fila.length) {
        const evento = fila.shift()!
        if (evento.tipo === 'aviso.recebido' || evento.tipo === 'conversa.responder')
          await modulo.evento!(evento, contexto(agora + 30_000))
      }
    },
  }
}

describe('ensino do vendedor na resposta do bot', () => {
  it('grava os fatos do lead e os reenvia na resposta seguinte; a ficha entra na decisão', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const fatos = ['Atende só com hora marcada']
    const m = montar(cenario, [
      {
        json: {
          acao: 'responder',
          texto: 'Faz sentido. Como os clientes marcam hoje?',
          resumo: '',
          fatos,
        },
      },
      { json: { acao: 'responder', texto: 'Entendi, obrigado!', resumo: '', fatos: [] } },
    ])

    await m.leadEscreve('LEAD-1', 'Oi, aqui só atendemos com hora marcada.', T0 + 60_000)
    expect(m.provedor.textos).toHaveLength(1)
    expect(m.modelo.pedidos[0].sistema).toContain('- Avaliações no Google: 40')
    expect(m.modelo.pedidos[0].sistema).not.toContain('Fatos que o lead já contou')
    const repoFatos = repositorioDeFatosDoLead(cenario.d1, cenario.contaId)
    expect(await repoFatos.ler(conversa.id)).toEqual(fatos)

    await m.leadEscreve('LEAD-2', 'Pelo WhatsApp mesmo.', T0 + 600_000)
    expect(m.modelo.pedidos[1].sistema).toContain('- Atende só com hora marcada')
    // A lista vazia da segunda decisão não apaga o que já foi contado.
    expect(await repoFatos.ler(conversa.id)).toEqual(fatos)
  })

  it('falha ao gravar os fatos do lead não derruba a resposta', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(
      cenario,
      [
        {
          json: {
            acao: 'responder',
            texto: 'Faz sentido. Como os clientes marcam hoje?',
            resumo: '',
            fatos: ['Atende só com hora marcada'],
          },
        },
      ],
      { falharAoGravarFatos: true },
    )

    await m.leadEscreve('LEAD-1', 'Oi, aqui só atendemos com hora marcada.', T0 + 60_000)
    expect(m.provedor.textos.map((t) => t.texto)).toEqual([
      'Faz sentido. Como os clientes marcam hoje?',
    ])
    expect(await repositorioDeFatosDoLead(cenario.d1, cenario.contaId).ler(conversa.id)).toBeNull()
  })

  it('conta com pedido de exclusão não responde, não passa a conversa nem avisa', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    await daConta(cenario.d1, cenario.contaId).atualizar(contas, { exclusaoPedidaEm: T0 })
    const m = montar(cenario, [
      {
        json: {
          acao: 'passar_pergunta',
          texto: 'Boa pergunta, vou ver isso com atenção e te respondo por aqui.',
          resumo: 'Quer saber se emite nota fiscal.',
          fatos: [],
        },
      },
    ])

    await m.leadEscreve('LEAD-NF', 'Vocês emitem nota fiscal?', T0 + 60_000)
    expect(m.modelo.pedidos).toHaveLength(0)
    expect(m.provedor.textos).toHaveLength(0)
    expect(
      await repositorioDeConversas(cenario.d1, cenario.contaId).obter(conversa.id),
    ).toMatchObject({ falando: 'bot' })
  })

  it('a passagem por pergunta grava a pergunta do lead em "Não soube responder"', async () => {
    const cenario = await prepararCenario()
    const conversa = await abordar(cenario)
    const m = montar(cenario, [
      {
        json: {
          acao: 'passar_pergunta',
          texto: 'Boa pergunta, vou ver isso com atenção e te respondo por aqui.',
          resumo: 'Quer saber se emite nota fiscal.',
          fatos: [],
        },
      },
    ])

    await m.leadEscreve('LEAD-NF', 'Vocês emitem nota fiscal?', T0 + 60_000)
    const ensino = repositorioDeEnsino(
      cenario.d1,
      cenario.contaId,
      vendedorPrincipalDa(cenario.contaId),
    )
    expect(await ensino.listar()).toMatchObject([
      { pergunta: 'Vocês emitem nota fiscal?', conversaId: conversa.id, estado: 'aberta' },
    ])
    expect(
      await repositorioDeConversas(cenario.d1, cenario.contaId).obter(conversa.id),
    ).toMatchObject({ falando: 'usuario' })
  })
})
