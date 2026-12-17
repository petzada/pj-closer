// Escolha das contas e leitura da situação dos e-mails do vendedor (#675), no D1 descartável.
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, HORA_MS, MINUTO_MS, type Instante } from '../../../contratos/tempo'
import { idVendedor, vendedorPrincipalDa } from '../../../contratos/vendedor'
import { semanaDaSegunda } from '../../../email/vendedor/regras'
import { daConta } from '../../dono'
import {
  assinaturas,
  campanhas,
  conexoes,
  contas,
  conversas,
  estadosDeEnvioDosVendedores,
  filaDeEnvio,
  leads,
  pagamentos,
  vendedores,
} from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeEmails } from '../emails/emails'
import {
  contasNaVezDoResumo,
  contasNaVezDoVendedorParado,
  passadaDevida,
  repositorioDosEmailsDoVendedor,
} from './emails-do-vendedor'

/** Instante a partir da hora de Brasília (UTC-3). */
const brasilia = (dia: string, hora: number) =>
  Date.parse(`${dia}T00:00:00.000Z`) + (hora + 3) * HORA_MS
const PAGO = brasilia('2026-12-11', 10)
const DIA_4 = PAGO + 3 * DIA_MS + HORA_MS // segunda, 14/12, 11h
const novoId = () => crypto.randomUUID()

interface Cenario {
  pagoEm?: Instante
  reembolsou?: boolean
  meio?: 'cartao' | 'isenta'
  /** Cancelada pelo provedor: a marca fica só na assinatura, não na conta. */
  assinaturaCanceladaEm?: Instante
  marca?: Partial<{ teste: boolean; ofertasRecusadasEm: number; canceladaEm: number }>
}

async function pagante(cenario: Cenario = {}): Promise<IdConta> {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'vendedor')
  const escopo = daConta(d1, contaId)
  const pagoEm = cenario.pagoEm ?? PAGO
  if (cenario.marca) await escopo.atualizar(contas, cenario.marca)
  const assinaturaId = novoId()
  await escopo.inserir(assinaturas, {
    id: assinaturaId,
    estado: 'ativa',
    meio: cenario.meio ?? 'cartao',
    provedor: 'abacatepay',
    precoCentavos: 4_790,
    iniciadaEm: pagoEm,
    periodoAte: pagoEm + 30 * DIA_MS,
    canceladaEm: cenario.assinaturaCanceladaEm ?? null,
    criadoEm: pagoEm,
    atualizadoEm: pagoEm,
  })
  await escopo.inserir(pagamentos, {
    id: novoId(),
    assinaturaId,
    provedor: 'abacatepay',
    meio: 'cartao',
    idNoProvedor: novoId(),
    valorCentavos: 4_790,
    estado: cenario.reembolsou ? 'reembolsado' : 'pago',
    pagoEm,
    periodoDe: pagoEm,
    periodoAte: pagoEm + 30 * DIA_MS,
    criadoEm: pagoEm,
    atualizadoEm: pagoEm,
  })
  return contaId
}

/** Campanha do vendedor com `pendentes` abordagens na fila (e uma retomada, que não conta). */
async function campanha(
  contaId: IdConta,
  vendedorId: ReturnType<typeof idVendedor>,
  pendentes: number,
  estado: 'ativa' | 'pausada' = 'ativa',
) {
  const escopo = daConta(bancoDeTeste(), contaId)
  const campanhaId = novoId()
  await escopo.inserir(campanhas, {
    id: campanhaId,
    vendedorId,
    nome: 'Dentistas',
    estilo: 'direto',
    estado,
    criadoEm: PAGO,
    atualizadoEm: PAGO,
  })
  for (let i = 0; i < pendentes + 1; i++) {
    const leadId = novoId()
    await escopo.inserir(leads, {
      id: leadId,
      lugarId: `lugar-${leadId}`,
      nome: `Empresa ${i}`,
      telefone: `5511${Math.floor(Math.random() * 1e9)}`,
      criadoEm: PAGO,
    })
    await escopo.inserir(filaDeEnvio, {
      id: novoId(),
      vendedorId,
      campanhaId,
      leadId,
      tipo: i < pendentes ? 'abordagem' : 'retomada_1',
      criadoEm: PAGO,
    })
  }
}

async function conversa(contaId: IdConta, marcos: Partial<typeof conversas.$inferInsert>) {
  await daConta(bancoDeTeste(), contaId).inserir(conversas, {
    id: novoId(),
    vendedorId: vendedorPrincipalDa(contaId),
    telefone: `5511${Math.floor(Math.random() * 1e9)}`,
    origem: 'bot',
    estagio: 'abordado',
    criadoEm: PAGO,
    atualizadoEm: PAGO,
    ...marcos,
  })
}

describe('escolha das contas do vendedor parado', () => {
  it('pagou entre 3 e 6 dias atrás, sem exclusão, sem o e-mail na fila e sem outro e-mail há 24 h', async () => {
    const d1 = bancoDeTeste()
    const vale = await pagante()
    const cedo = await pagante({ pagoEm: DIA_4 - 2 * DIA_MS })
    const antiga = await pagante({ pagoEm: DIA_4 - 30 * DIA_MS })
    const teste = await pagante({ marca: { teste: true } })
    const naoQuer = await pagante({ marca: { ofertasRecusadasEm: PAGO } })
    const cancelou = await pagante({ marca: { canceladaEm: PAGO + DIA_MS } })
    const cancelouNoBanco = await pagante({ assinaturaCanceladaEm: PAGO + DIA_MS })
    const isenta = await pagante({ meio: 'isenta' })
    const reembolsou = await pagante({ reembolsou: true })
    const jaNaFila = await pagante()
    // Na fila com a chave do e-mail (o tipo não importa para a escolha).
    await repositorioDeEmails(d1, jaNaFila).enfileirar(
      { tipo: 'progresso_da_ativacao', chave: 'vendedor_parado' },
      PAGO,
    )
    const outroEmailHoje = await pagante()
    await repositorioDeEmails(d1, outroEmailHoje).enfileirar(
      { tipo: 'ativacao_do_pagante', chave: 'ativacao:sem_envio_24h' },
      DIA_4 - 2 * HORA_MS,
    )
    const avisoDeConversa = await pagante()
    await repositorioDeEmails(d1, avisoDeConversa).enfileirar(
      { tipo: 'passagem', chave: 'passagem:1' },
      DIA_4 - HORA_MS,
    )
    const outroEmailAnteontem = await pagante()
    await repositorioDeEmails(d1, outroEmailAnteontem).enfileirar(
      { tipo: 'ativacao_do_pagante', chave: 'ativacao:sem_envio_24h' },
      DIA_4 - 25 * HORA_MS,
    )

    const naVez = await contasNaVezDoVendedorParado(d1, DIA_4)
    expect(naVez).toEqual(expect.arrayContaining([vale, avisoDeConversa, outroEmailAnteontem]))
    for (const fora of [
      cedo,
      antiga,
      teste,
      naoQuer,
      cancelou,
      cancelouNoBanco,
      isenta,
      reembolsou,
      jaNaFila,
      outroEmailHoje,
    ]) {
      expect(naVez).not.toContain(fora)
    }
    expect(
      (await repositorioDosEmailsDoVendedor(d1, cancelouNoBanco).elegibilidade()).naoRecebe,
    ).toBe('a conta pediu o cancelamento')
    // O fim da janela: 6 dias depois do pagamento ninguém mais entra.
    expect(await contasNaVezDoVendedorParado(d1, PAGO + 6 * DIA_MS)).not.toContain(vale)
  })
})

describe('escolha das contas do resumo semanal', () => {
  const semana = semanaDaSegunda('2026-12-21')
  const agora = brasilia('2026-12-21', 10)

  it('só quem já pagava no começo da semana, sem o resumo dela na fila, até o limite', async () => {
    const d1 = bancoDeTeste()
    const antiga = await pagante({ pagoEm: brasilia('2026-12-01', 10) })
    const novaNaSemana = await pagante({ pagoEm: brasilia('2026-12-15', 10) })
    const jaRecebeu = await pagante({ pagoEm: brasilia('2026-12-01', 10) })
    await repositorioDeEmails(d1, jaRecebeu).enfileirar(
      { tipo: 'progresso_da_ativacao', chave: 'resumo_semanal:2026-12-21' },
      agora - MINUTO_MS * 30,
    )
    // O resumo da semana anterior não segura o desta (só o de 24 h atrás seguraria).
    await repositorioDeEmails(d1, antiga).enfileirar(
      { tipo: 'progresso_da_ativacao', chave: 'resumo_semanal:2026-12-14' },
      agora - 7 * DIA_MS,
    )

    const naVez = await contasNaVezDoResumo(d1, semana, agora, 1_000)
    expect(naVez).toContain(antiga)
    expect(naVez).not.toContain(novaNaSemana)
    expect(naVez).not.toContain(jaRecebeu)
    expect(await contasNaVezDoResumo(d1, semana, agora, 1)).toHaveLength(1)
  })
})

describe('situação dos vendedores e números da semana', () => {
  it('a fila conta só abordagens pendentes de campanha ativa, por vendedor, o principal primeiro', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante()
    const principal = vendedorPrincipalDa(contaId)
    const adicional = idVendedor(`${contaId}-sites`)
    const escopo = daConta(d1, contaId)
    await escopo.inserir(vendedores, {
      id: adicional,
      papel: 'adicional',
      nome: 'Sites e sistemas',
      estado: 'ativo',
      criadoEm: PAGO - DIA_MS,
      atualizadoEm: PAGO,
    })
    await escopo.inserir(conexoes, {
      id: novoId(),
      vendedorId: principal,
      instancia: `i-${novoId()}`,
      estado: 'conectada',
      conectadaEm: PAGO,
      criadoEm: PAGO,
      atualizadoEm: PAGO,
    })
    await escopo.inserir(estadosDeEnvioDosVendedores, {
      vendedorId: principal,
      pausado: true,
      ultimoEnvioEm: PAGO + DIA_MS,
      atualizadoEm: PAGO,
    })
    await campanha(contaId, principal, 3)
    await campanha(contaId, principal, 5, 'pausada')
    await campanha(contaId, adicional, 2)

    const lista = await repositorioDosEmailsDoVendedor(d1, contaId).vendedores()
    expect(lista).toEqual([
      expect.objectContaining({
        vendedorId: principal,
        conexao: 'conectada',
        pausado: true,
        naFila: 3,
        ultimoEnvioEm: PAGO + DIA_MS,
      }),
      expect.objectContaining({
        vendedorId: adicional,
        nome: 'Sites e sistemas',
        conexao: null,
        pausado: false,
        naFila: 2,
      }),
    ])
  })

  it('a fila é lida pelo índice da conta, sem passar pela fila das outras contas (#674)', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'plano')
    const consultas: string[] = []
    const espiao = new Proxy(d1, {
      get(alvo, nome) {
        if (nome === 'prepare') {
          return (consulta: string) => {
            consultas.push(consulta)
            return alvo.prepare(consulta)
          }
        }
        const valor = Reflect.get(alvo, nome)
        return typeof valor === 'function' ? valor.bind(alvo) : valor
      },
    })
    await repositorioDosEmailsDoVendedor(espiao, contaId).vendedores()
    const daFila = consultas.find((c) => c.includes('from "fila_de_envio"')) ?? ''
    const parametros = Array.from({ length: daFila.split('?').length - 1 }, () => 'x')
    const { results } = await d1
      .prepare(`explain query plan ${daFila}`)
      .bind(...parametros)
      .all<{ detail: string }>()
    expect(results.map((l) => l.detail).join('\n')).toMatch(
      /SEARCH fila_de_envio USING INDEX \w+ \(conta_id=\?/,
    )
  })

  it('a semana vai de segunda a domingo; a resposta automática desfeita não conta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante()
    const { de, ate } = semanaDaSegunda('2026-12-21')
    const dentro = de + DIA_MS
    // Abordada e respondida na semana, e uma que se interessou.
    await conversa(contaId, {
      abordadoEm: dentro,
      respondeuEm: dentro + HORA_MS,
      ultimaMensagemEm: dentro + HORA_MS,
    })
    await conversa(contaId, {
      abordadoEm: dentro,
      respondeuEm: dentro,
      interessadoEm: dentro + HORA_MS,
      estagio: 'interessado',
      ultimaMensagemEm: dentro + HORA_MS,
    })
    // Atendente virtual: o agente desfez a resposta (`respondeu_em` nulo).
    await conversa(contaId, {
      abordadoEm: dentro,
      respondeuEm: null,
      ultimaMensagemEm: dentro + 2 * HORA_MS,
    })
    // Da semana anterior e da semana do envio: fora.
    await conversa(contaId, { abordadoEm: de - HORA_MS, ultimaMensagemEm: de - HORA_MS })
    await conversa(contaId, { abordadoEm: ate, ultimaMensagemEm: ate })

    const repo = repositorioDosEmailsDoVendedor(d1, contaId)
    const numeros = await repo.numerosDaSemana(de, ate)
    expect(numeros.get(vendedorPrincipalDa(contaId))).toEqual({
      abordadas: 3,
      responderam: 2,
      interessadas: 1,
    })
    expect(await repo.interessadasAteHoje()).toBe(1)
  })
})

describe('passada de escolha', () => {
  it('uma por intervalo, mesmo com duas rotinas ao mesmo tempo', async () => {
    const d1 = bancoDeTeste()
    const nome = `teste-${novoId()}`
    const [a, b] = await Promise.all([
      passadaDevida(d1, nome, HORA_MS, PAGO),
      passadaDevida(d1, nome, HORA_MS, PAGO),
    ])
    expect([a, b].filter(Boolean)).toHaveLength(1)
    expect(await passadaDevida(d1, nome, HORA_MS, PAGO + HORA_MS - 1)).toBe(false)
    expect(await passadaDevida(d1, nome, HORA_MS, PAGO + HORA_MS)).toBe(true)
  })
})

testarIsolamento('e-mails do vendedor', {
  async semear(d1, contaA) {
    const escopo = daConta(d1, contaA)
    const vendedorId = vendedorPrincipalDa(contaA)
    await escopo.inserir(conexoes, {
      id: novoId(),
      vendedorId,
      instancia: `i-${novoId()}`,
      estado: 'conectada',
      conectadaEm: PAGO,
      criadoEm: PAGO,
      atualizadoEm: PAGO,
    })
    await campanha(contaA, vendedorId, 2)
    await conversa(contaA, {
      abordadoEm: PAGO,
      interessadoEm: PAGO,
      precisaDoUsuario: true,
      ultimaMensagemEm: PAGO,
    })
    return null
  },
  tentativas: {
    'ver a fila e a conexão dos vendedores de A': async (d1, contaB) =>
      (await repositorioDosEmailsDoVendedor(d1, contaB).vendedores()).filter(
        (v) => v.naFila > 0 || v.conexao !== null,
      ),
    'contar os números da semana de A': async (d1, contaB) => [
      ...(
        await repositorioDosEmailsDoVendedor(d1, contaB).numerosDaSemana(0, PAGO + DIA_MS)
      ).values(),
    ],
    'contar as interessadas e as conversas esperando de A': async (d1, contaB) => {
      const repo = repositorioDosEmailsDoVendedor(d1, contaB)
      return (await repo.interessadasAteHoje()) + (await repo.esperandoResposta()) > 0
        ? ['vazou']
        : []
    },
  },
})
