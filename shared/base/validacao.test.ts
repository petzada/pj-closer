// Validação antes da cota: D1 em memória, provedor de WhatsApp e situação cadastral simulados.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '../contratos/conta'
import type { NumeroVerificado } from '../contratos/whatsapp'
import { daConta } from '../db/dono'
import { leads } from '../db/esquema'
import { empresasQueConsomemCota, tentativasDaValidacao } from '../db/repos/base/validacao'
import { cacheDeVerificacao } from '../db/repos/leads/verificacoes'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { situacaoEmMemoria } from './testes/situacao-em-memoria'
import {
  consomeCota,
  ESPERA_ENTRE_TENTATIVAS_MS,
  type DependenciasDaValidacao,
  estadoDaValidacao,
  validarLeadsPendentes,
} from './validacao'

const AGORA = Date.parse('2026-12-10T12:00:00Z')

async function lead(
  d1: D1Database,
  contaId: IdConta,
  telefone: string,
  extra: {
    cnpj?: string
    contadorMarcadoEm?: number
    whatsapp?: 'confirmado' | 'nao_confirmado' | 'sem_whatsapp'
  } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  await daConta(d1, contaId).inserir(leads, {
    id,
    lugarId: `lugar-${telefone}`,
    nome: 'Empresa de Teste',
    telefone,
    whatsapp: 'nao_confirmado',
    criadoEm: 1,
    ...extra,
  })
  return id
}

async function estadoDe(d1: D1Database, contaId: IdConta, id: string) {
  const linha = await daConta(d1, contaId).primeiro(leads, eq(leads.id, id))
  return { validacao: linha?.validacao, whatsapp: linha?.whatsapp, validadoEm: linha?.validadoEm }
}

function provedor(comWhatsapp: string[]) {
  return {
    verificarNumeros: vi.fn(async (_instancia: string, numeros: string[]) =>
      numeros.map<NumeroVerificado>((numero) => ({
        numero,
        temWhatsApp: comWhatsapp.includes(numero),
        jid: comWhatsapp.includes(numero) ? `${numero}@s.whatsapp.net` : null,
      })),
    ),
  }
}

describe('estado da validação', () => {
  const base = {
    situacao: 'ativa' as const,
    contador: false,
    telefoneValido: true,
    whatsapp: 'confirmado' as const,
  }

  it('só a válida consome cota', () => {
    expect(estadoDaValidacao(base)).toBe('valida')
    expect(estadoDaValidacao({ ...base, situacao: 'inativa', contador: true })).toBe('inativa')
    expect(estadoDaValidacao({ ...base, contador: true })).toBe('contador')
    expect(estadoDaValidacao({ ...base, telefoneValido: false })).toBe('invalida')
    expect(estadoDaValidacao({ ...base, whatsapp: 'sem_whatsapp' })).toBe('invalida')
    expect(estadoDaValidacao({ ...base, whatsapp: 'nao_confirmado' })).toBe('pendente')
    expect(estadoDaValidacao({ ...base, situacao: 'desconhecida' })).toBe('valida')
    expect(
      (['pendente', 'valida', 'invalida', 'inativa', 'contador'] as const).filter(consomeCota),
    ).toEqual(['valida'])
  })
})

describe('validação dos leads pendentes', () => {
  it('verifica antes e só a válida abordada consome cota', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    await cacheDeVerificacao(d1).gravar(
      [{ telefone: '5521900004006', temWhatsapp: true, jid: null }],
      AGORA - 1_000,
    )
    const ids = {
      valida: await lead(d1, conta, '5521900004001'),
      semWhatsapp: await lead(d1, conta, '5521900004002'),
      inativa: await lead(d1, conta, '5521900004003', { cnpj: '66000000000103' }),
      contador: await lead(d1, conta, '5521900004004', { contadorMarcadoEm: 500 }),
      telefoneRuim: await lead(d1, conta, '55123'),
      doCache: await lead(d1, conta, '5521900004006'),
    }
    const whatsapp = provedor(['5521900004001'])
    const resumo = await validarLeadsPendentes({
      d1,
      contaId: conta,
      provedor: whatsapp,
      instancia: 'instancia-de-teste',
      situacao: situacaoEmMemoria({ '66000000000103': 'inativa' }),
      tentativas: tentativasDaValidacao(d1, conta),
      agora: () => AGORA,
    })

    // Só os dois que ainda podiam ser válidos e não estavam no cache foram ao provedor.
    expect(whatsapp.verificarNumeros).toHaveBeenCalledOnce()
    expect([...whatsapp.verificarNumeros.mock.calls[0]![1]].sort()).toEqual([
      '5521900004001',
      '5521900004002',
    ])
    expect(resumo).toMatchObject({
      lidos: 6,
      numerosVerificados: 2,
      verificacao: 'ok',
      porEstado: { valida: 2, invalida: 2, inativa: 1, contador: 1, pendente: 0 },
    })
    expect(await estadoDe(d1, conta, ids.valida)).toEqual({
      validacao: 'valida',
      whatsapp: 'confirmado',
      validadoEm: AGORA,
    })
    expect(await estadoDe(d1, conta, ids.semWhatsapp)).toMatchObject({
      validacao: 'invalida',
      whatsapp: 'sem_whatsapp',
    })
    expect((await estadoDe(d1, conta, ids.inativa)).validacao).toBe('inativa')
    expect((await estadoDe(d1, conta, ids.contador)).validacao).toBe('contador')
    expect((await estadoDe(d1, conta, ids.telefoneRuim)).validacao).toBe('invalida')
    expect((await estadoDe(d1, conta, ids.doCache)).validacao).toBe('valida')

    // Todas abordadas no mês: só as duas válidas contam na cota.
    await daConta(d1, conta).atualizar(leads, { abordadoEm: AGORA + 1_000 })
    expect(await empresasQueConsomemCota(d1, conta, AGORA, AGORA + 30 * 86_400_000)).toBe(2)
    expect(await empresasQueConsomemCota(d1, conta, AGORA + 2_000, AGORA + 3_000)).toBe(0)

    // Repetir não muda nada: não há mais pendentes.
    expect(
      (
        await validarLeadsPendentes({
          d1,
          contaId: conta,
          provedor: whatsapp,
          instancia: 'x',
          tentativas: tentativasDaValidacao(d1, conta),
        })
      ).lidos,
    ).toBe(0)
  })

  it('provedor fora, anomalia ou sem conexão: fica pendente e nada vai ao cache', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const telefones = Array.from(
      { length: 10 },
      (_, i) => `55219000050${String(i).padStart(2, '0')}`,
    )
    for (const telefone of telefones) await lead(d1, conta, telefone)
    // Cada chamada depois da espera da anterior: aqui se vê o resultado de cada falha, não a espera.
    let chamada = 0
    const deps = () => {
      const agora = AGORA + chamada++ * ESPERA_ENTRE_TENTATIVAS_MS
      return {
        d1,
        contaId: conta,
        instancia: 'instancia-de-teste',
        tentativas: tentativasDaValidacao(d1, conta),
        agora: () => agora,
      }
    }

    const falha = await validarLeadsPendentes({
      ...deps(),
      provedor: { verificarNumeros: vi.fn(async () => Promise.reject(new Error('fora do ar'))) },
    })
    expect(falha).toMatchObject({ verificacao: 'falhou', porEstado: { pendente: 10 } })

    const anomalia = await validarLeadsPendentes({ ...deps(), provedor: provedor([]) })
    expect(anomalia).toMatchObject({ verificacao: 'anomalia', porEstado: { pendente: 10 } })
    expect((await cacheDeVerificacao(d1).validas(telefones, AGORA)).size).toBe(0)

    const semConexao = provedor(telefones)
    expect(
      await validarLeadsPendentes({ ...deps(), instancia: null, provedor: semConexao }),
    ).toMatchObject({ verificacao: 'sem_conexao', porEstado: { pendente: 10 } })
    expect(semConexao.verificarNumeros).not.toHaveBeenCalled()
    expect(await empresasQueConsomemCota(d1, conta, 0, AGORA * 2)).toBe(0)
  })

  it('o pendente que não resolve espera antes de voltar ao provedor e não é regravado', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const id = await lead(d1, conta, '5521900008001')
    const tentativas = tentativasDaValidacao(d1, conta)
    const foraDoAr = { verificarNumeros: vi.fn(async () => Promise.reject(new Error('fora'))) }
    const validar = (agora: number, provedor: DependenciasDaValidacao['provedor'] = foraDoAr) =>
      validarLeadsPendentes({
        d1,
        contaId: conta,
        provedor,
        instancia: 'instancia-de-teste',
        tentativas,
        agora: () => agora,
      })

    expect((await validar(AGORA)).porEstado.pendente).toBe(1)
    expect((await daConta(d1, conta).primeiro(leads, eq(leads.id, id)))?.validacaoTentadaEm).toBe(
      AGORA,
    )
    expect(await estadoDe(d1, conta, id)).toEqual({
      validacao: 'pendente',
      whatsapp: 'nao_confirmado',
      validadoEm: null,
    })

    // Antes da espera, nem lê o lead.
    expect((await validar(AGORA + ESPERA_ENTRE_TENTATIVAS_MS - 1)).lidos).toBe(0)
    expect(foraDoAr.verificarNumeros).toHaveBeenCalledOnce()

    // Depois da espera, tenta de novo.
    const deVolta = provedor(['5521900008001'])
    expect((await validar(AGORA + ESPERA_ENTRE_TENTATIVAS_MS, deVolta)).porEstado.valida).toBe(1)
  })

  it('o lead já sabido sem WhatsApp vira inválido sem ir ao provedor', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const id = await lead(d1, conta, '5521900008101', { whatsapp: 'sem_whatsapp' })
    const whatsapp = provedor(['5521900008101'])
    const resumo = await validarLeadsPendentes({
      d1,
      contaId: conta,
      provedor: whatsapp,
      instancia: 'instancia-de-teste',
      tentativas: tentativasDaValidacao(d1, conta),
      agora: () => AGORA,
    })
    expect(resumo.porEstado.invalida).toBe(1)
    expect(whatsapp.verificarNumeros).not.toHaveBeenCalled()
    expect((await estadoDe(d1, conta, id)).validacao).toBe('invalida')
  })
})
