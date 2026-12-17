import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { HORA_MS, MINUTO_MS } from '../../../contratos/tempo'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { planoInicial } from '../../../cotas/reabastecimento'
import { daConta } from '../../dono'
import { campanhas, estadosDeEnvioDosVendedores, filaDeEnvio, leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { criarAdicional } from '../adicionais/testes/apoio'
import { repositorioDeCampanhas } from '../campanhas/campanhas'
import { criarLeads } from '../campanhas/testes/apoio'
import {
  dadosDoUltimoAvisoDeFila,
  repositorioDeReabastecimento,
  vendedoresComFilaCurta,
} from './reabastecimento'

const AGORA = Date.parse('2026-12-14T13:00:00Z')

async function campanhaDeBusca(d1: D1Database, contaId: IdConta, nicho: string | null = 'salão') {
  const leads = await criarLeads(d1, contaId, 2)
  const { campanha } = await repositorioDeCampanhas(d1, contaId).criar(
    {
      nome: 'Salões',
      estilo: 'consultivo',
      nicho,
      cidade: 'Campinas',
      leadIds: leads.map((l) => l.id),
    },
    AGORA,
  )
  return campanha
}

testarIsolamento('reabastecimento da fila', {
  async semear(d1, contaA) {
    const campanha = await campanhaDeBusca(d1, contaA)
    const vendedorId = vendedorPrincipalDa(contaA)
    const repo = repositorioDeReabastecimento(d1, contaA)
    await repo.reservar(campanha.id, vendedorId, AGORA)
    await repo.reservarAvisoDeFila(vendedorId, 'desligado', AGORA)
    return { campanhaId: campanha.id, vendedorId }
  },
  tentativas: {
    'ler o reabastecimento de outra conta': (d1, contaB, { campanhaId }) =>
      repositorioDeReabastecimento(d1, contaB).obter(campanhaId),
    'reservar a campanha de outra conta': (d1, contaB, { campanhaId, vendedorId }) =>
      repositorioDeReabastecimento(d1, contaB).reservar(campanhaId, vendedorId, AGORA + HORA_MS),
    'concluir a passada de outra conta': (d1, contaB, { campanhaId }) =>
      repositorioDeReabastecimento(d1, contaB).concluir(
        campanhaId,
        { plano: planoInicial(), situacao: 'ok', buscou: true, adicionadas: 5 },
        AGORA,
      ),
    'marcar falha na campanha de outra conta': (d1, contaB, { campanhaId }) =>
      repositorioDeReabastecimento(d1, contaB).falhar(campanhaId, 0, planoInicial(), AGORA),
    'soltar a reserva de outra conta': (d1, contaB, { campanhaId }) =>
      repositorioDeReabastecimento(d1, contaB).soltar(campanhaId, AGORA, 'sem_cota'),
    'reservar o aviso de fila do vendedor de outra conta': (d1, contaB, { vendedorId }) =>
      repositorioDeReabastecimento(d1, contaB).reservarAvisoDeFila(
        vendedorId,
        'sem_cota',
        AGORA + 3 * 24 * HORA_MS,
      ),
    'ler o último aviso de fila de outra conta': (d1, contaB) =>
      dadosDoUltimoAvisoDeFila(d1, contaB, AGORA),
    'desligar o reabastecimento da campanha de outra conta': (d1, contaB, { campanhaId }) =>
      repositorioDeCampanhas(d1, contaB).definirReabastecimento(campanhaId, false, AGORA),
  },
})

describe('reabastecimento da campanha', () => {
  it('liga sozinho só na campanha nova de busca com nicho e cidade', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    expect((await campanhaDeBusca(d1, contaId)).reabastecer).toBe(true)
    const semNicho = await campanhaDeBusca(d1, contaId, null)
    expect(semNicho.reabastecer).toBe(false)
    // Sem nicho não há o que repetir: não liga nem a pedido.
    const repo = repositorioDeCampanhas(d1, contaId)
    expect(await repo.definirReabastecimento(semNicho.id, true, AGORA)).toBe(false)
  })

  it('sem fonte gravada (app anterior, entre a migration e a publicação): a de empresas novas não liga', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const escopo = daConta(d1, contaId)
    const doGoogle = await campanhaDeBusca(d1, contaId)
    const daReceita = await campanhaDeBusca(d1, contaId)
    for (const { leadId } of await escopo.selecionar(
      filaDeEnvio,
      eq(filaDeEnvio.campanhaId, daReceita.id),
    )) {
      await escopo.atualizar(leads, { origem: 'receita' }, eq(leads.id, leadId))
    }
    // Como o app anterior grava: sem a fonte e com a opção desligada.
    for (const { id } of [doGoogle, daReceita]) {
      await escopo.atualizar(campanhas, { fonte: null, reabastecer: false }, eq(campanhas.id, id))
    }
    const repo = repositorioDeCampanhas(d1, contaId)
    expect(await repo.definirReabastecimento(daReceita.id, true, AGORA)).toBe(false)
    expect(await repo.definirReabastecimento(doGoogle.id, true, AGORA)).toBe(true)
  })

  it('uma passada por vez: a reserva só volta depois de solta ou vencida, e respeita a espera', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const campanha = await campanhaDeBusca(d1, contaId)
    const vendedorId = vendedorPrincipalDa(contaId)
    const repo = repositorioDeReabastecimento(d1, contaId)

    const primeira = await repo.reservar(campanha.id, vendedorId, AGORA)
    expect(primeira?.plano.etapa).toBe('localizar')
    expect(await repo.reservar(campanha.id, vendedorId, AGORA + MINUTO_MS)).toBeNull()
    // Passada que caiu no meio: a reserva vence em 10 minutos.
    expect(await repo.reservar(campanha.id, vendedorId, AGORA + 10 * MINUTO_MS)).not.toBeNull()

    // Falha do Google: espera de 1 h antes de tentar de novo.
    await repo.falhar(campanha.id, 0, planoInicial(), AGORA + 10 * MINUTO_MS)
    expect(await repo.reservar(campanha.id, vendedorId, AGORA + 30 * MINUTO_MS)).toBeNull()
    const depois = await repo.reservar(campanha.id, vendedorId, AGORA + 71 * MINUTO_MS)
    expect(depois?.falhasSeguidas).toBe(1)

    // Desligada pela pessoa: nenhuma passada pega.
    await repo.soltar(campanha.id, AGORA + 72 * MINUTO_MS)
    await repositorioDeCampanhas(d1, contaId).definirReabastecimento(campanha.id, false, AGORA)
    expect(await repo.reservar(campanha.id, vendedorId, AGORA + 80 * MINUTO_MS)).toBeNull()
  })
})

describe('e-mail da fila acabando', () => {
  it('com dois vendedores avisados, cada e-mail leva os dados do seu', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const campanha = await campanhaDeBusca(d1, contaId)
    await repositorioDeCampanhas(d1, contaId).definirReabastecimento(campanha.id, false, AGORA)
    const principal = vendedorPrincipalDa(contaId)
    const repo = repositorioDeReabastecimento(d1, contaId)
    for (const vendedorId of [principal, await criarAdicional(d1, contaId, { criadoEm: AGORA })]) {
      // A campanha já criou o estado de envio do principal.
      await daConta(d1, contaId)
        .inserir(estadosDeEnvioDosVendedores, { vendedorId, atualizadoEm: AGORA })
        .onConflictDoNothing()
      const em = vendedorId === principal ? AGORA : AGORA + 1
      expect(await repo.reservarAvisoDeFila(vendedorId, 'desligado', em)).toBe(true)
    }
    // O último aviso é o do adicional (sem campanha): sem o vendedor, o do principal se perdia.
    expect((await dadosDoUltimoAvisoDeFila(d1, contaId, AGORA + 1, principal))?.naFila).toBe(2)
  })
})

describe('custo no D1 (#674)', () => {
  it('a fila é lida pela conta ou pela campanha, nunca pelas abordagens de todas as contas', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const campanha = await campanhaDeBusca(d1, contaId)
    const consultas: { texto: string; valores: unknown[] }[] = []
    const espiao = new Proxy(d1, {
      get(alvo, chave) {
        if (chave !== 'prepare') return Reflect.get(alvo, chave).bind(alvo)
        return (texto: string) => {
          const comando = alvo.prepare(texto)
          const ligar = comando.bind.bind(comando)
          comando.bind = (...valores: unknown[]) => {
            if (/from "fila_de_envio"/.test(texto)) consultas.push({ texto, valores })
            return ligar(...valores)
          }
          return comando
        }
      },
    })
    await vendedoresComFilaCurta(espiao, { soLigadas: true })
    await repositorioDeReabastecimento(espiao, contaId).ufDaCampanha(campanha.id, 'Campinas')

    expect(consultas).toHaveLength(2)
    for (const { texto, valores } of consultas) {
      const { results } = await d1
        .prepare(`explain query plan ${texto}`)
        .bind(...valores)
        .all<{ detail: string }>()
      expect(results[0].detail).toMatch(/fila_de_envio_(vez|campanha)_idx/)
    }
  })
})
