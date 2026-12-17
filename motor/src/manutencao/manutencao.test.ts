import type { D1Database } from '@cloudflare/workers-types'
import { eq, getTableName } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../shared/contratos/conta'
import { DIA_MS, HORA_MS } from '../../../shared/contratos/tempo'
import { daConta, entreContas, global } from '../../../shared/db/dono'
import {
  assinaturas,
  avisosRecebidos,
  bloqueios,
  conexoes,
  buscas,
  campanhas,
  contas,
  conversas,
  eventosDeSaude,
  filaDeEnvio,
  leads,
  mensagens,
  reservas,
  TABELAS_DE_CONTA,
  usuarios,
  verificacoesDeWhatsapp,
} from '../../../shared/db/esquema'
import { repositorioDeAcoesAdministrativas } from '../../../shared/db/repos/admin/acoes'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import {
  bancoDeTeste,
  criarContaDeTeste,
  retratoDaConta,
} from '../../../shared/db/testes/isolamento'
import { DURACAO_DA_RESERVA_MS } from '../../../shared/regras/reserva'
import { br } from '../../../shared/regras/testes/apoio'
import { apagarContasCanceladas, expurgarLeadsNuncaAbordados, LOTE_DA_CONTA } from './expurgo'
import { criarOrcamento } from './orcamento'
import { LOTE_DE_RESERVAS, reverReservasVencidas } from './reservas'
import { modulo, rotinaDeManutencao } from '.'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

/** Segunda-feira, 10h em Brasília. */
const T0 = br('2026-11-09T10:00')

let sequencia = 0
/** Telefone único por chamada, no formato de comparação (celular com DDI). */
function telefone(): string {
  sequencia += 1
  return `55119${String(70_000_000 + sequencia).padStart(8, '0')}`
}

const semLimite = () => criarOrcamento({ tempoMs: 60_000, lotes: 10_000 })

async function lead(
  d1: D1Database,
  contaId: IdConta,
  dados: Partial<typeof leads.$inferInsert> = {},
): Promise<string> {
  const id = crypto.randomUUID()
  await daConta(d1, contaId).inserir(leads, {
    id,
    lugarId: `lugar-${id}`,
    nome: 'Clínica',
    telefone: telefone(),
    criadoEm: T0,
    ...dados,
  })
  return id
}

async function conversa(
  d1: D1Database,
  contaId: IdConta,
  dados: Partial<typeof conversas.$inferInsert> = {},
): Promise<string> {
  const id = crypto.randomUUID()
  await daConta(d1, contaId).inserir(conversas, {
    vendedorId: vendedorPrincipalDa(contaId),
    id,
    telefone: telefone(),
    abordadoEm: T0,
    criadoEm: T0,
    atualizadoEm: T0,
    ...dados,
  })
  return id
}

async function reservar(
  d1: D1Database,
  contaId: IdConta,
  dados: Partial<typeof reservas.$inferInsert> = {},
): Promise<string> {
  const numero = dados.telefone ?? telefone()
  await global(d1).inserir(reservas, {
    telefone: numero,
    reservadaPor: contaId,
    estado: 'ativa',
    reservadaEm: T0,
    expiraEm: T0 + DURACAO_DA_RESERVA_MS,
    ...dados,
  })
  return numero
}

const reserva = (d1: D1Database, numero: string) =>
  global(d1).primeiro(reservas, eq(reservas.telefone, numero))

const existeLead = async (d1: D1Database, contaId: IdConta, id: string) =>
  (await daConta(d1, contaId).primeiro(leads, eq(leads.id, id))) !== null

// ---------------------------------------------------------------------------------------------

describe('ciclo de vida da reserva', () => {
  const DEPOIS = T0 + DURACAO_DA_RESERVA_MS + HORA_MS

  it('vencida e sem resposta: libera', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'reserva')
    const numero = await reservar(d1, conta)
    await conversa(d1, conta, { telefone: numero }) // abordado, nunca respondeu
    const semConversa = await reservar(d1, conta)

    await reverReservasVencidas(d1, DEPOIS, semLimite())

    expect(await reserva(d1, numero)).toBeNull()
    expect(await reserva(d1, semConversa)).toBeNull()
  })

  it('antes dos 7 dias nada muda', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'reserva')
    const numero = await reservar(d1, conta)
    await reverReservasVencidas(d1, T0 + DURACAO_DA_RESERVA_MS - HORA_MS, semLimite())
    expect(await reserva(d1, numero)).toMatchObject({ estado: 'ativa' })
  })

  it('vencida em conversa ativa: segue reservada, sem prazo, até a conversa acabar', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'reserva')
    const numero = await reservar(d1, conta)
    const id = await conversa(d1, conta, {
      telefone: numero,
      respondeuEm: T0 + DIA_MS,
      estagio: 'respondeu',
    })

    await reverReservasVencidas(d1, DEPOIS, semLimite())
    expect(await reserva(d1, numero)).toMatchObject({ estado: 'em_conversa', expiraEm: null })

    // Idempotente: rodar de novo não muda nada.
    const segunda = await reverReservasVencidas(d1, DEPOIS + HORA_MS, semLimite())
    expect(await reserva(d1, numero)).toMatchObject({ estado: 'em_conversa', expiraEm: null })
    expect(segunda.liberadas + segunda.emConversa + segunda.fechadas).toBe(0)

    // A conversa foi encerrada: a reserva sai na execução seguinte.
    await daConta(d1, conta).atualizar(
      conversas,
      { encerradaEm: DEPOIS + DIA_MS },
      eq(conversas.id, id),
    )
    await reverReservasVencidas(d1, DEPOIS + 2 * DIA_MS, semLimite())
    expect(await reserva(d1, numero)).toBeNull()
  })

  it('venda fechada: sai da busca de todos por 30 dias e depois é liberada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'reserva')
    const numero = await reservar(d1, conta)
    await conversa(d1, conta, {
      telefone: numero,
      respondeuEm: T0 + DIA_MS,
      encerradaEm: T0 + 2 * DIA_MS,
      estagio: 'fechado',
    })

    await reverReservasVencidas(d1, DEPOIS, semLimite())
    expect(await reserva(d1, numero)).toMatchObject({
      estado: 'fechada',
      expiraEm: DEPOIS + 30 * DIA_MS,
    })

    await reverReservasVencidas(d1, DEPOIS + 30 * DIA_MS - 1, semLimite())
    expect(await reserva(d1, numero)).toMatchObject({ estado: 'fechada' })

    await reverReservasVencidas(d1, DEPOIS + 30 * DIA_MS, semLimite())
    expect(await reserva(d1, numero)).toBeNull()
  })

  it('fechada antiga, sem prazo: a rotina dá os 30 dias e depois libera', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'reserva')
    const numero = await reservar(d1, conta, { estado: 'fechada', expiraEm: null })
    await conversa(d1, conta, { telefone: numero, respondeuEm: T0 + DIA_MS, estagio: 'fechado' })

    const implantacao = T0 + 400 * DIA_MS
    await reverReservasVencidas(d1, implantacao, semLimite())
    expect(await reserva(d1, numero)).toMatchObject({
      estado: 'fechada',
      expiraEm: implantacao + 30 * DIA_MS,
    })
    await reverReservasVencidas(d1, implantacao + 30 * DIA_MS, semLimite())
    expect(await reserva(d1, numero)).toBeNull()
  })

  it('nos 7 dias da abordagem a rotina não solta nada, mesmo com a conversa encerrada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'reserva')
    // Em conversa e sem prazo, mas a conversa foi perdida no 2º dia.
    const numero = await reservar(d1, conta, { estado: 'em_conversa', expiraEm: null })
    await conversa(d1, conta, {
      telefone: numero,
      respondeuEm: T0 + DIA_MS,
      encerradaEm: T0 + 2 * DIA_MS,
      estagio: 'perdido',
    })
    await reverReservasVencidas(d1, T0 + 3 * DIA_MS, semLimite())
    await reverReservasVencidas(d1, T0 + DURACAO_DA_RESERVA_MS - 1, semLimite())
    expect(await reserva(d1, numero)).toMatchObject({ estado: 'em_conversa' })
    await reverReservasVencidas(d1, T0 + DURACAO_DA_RESERVA_MS, semLimite())
    expect(await reserva(d1, numero)).toBeNull()
  })

  it('a conversa de outra conta com o mesmo número não segura a reserva', async () => {
    const d1 = bancoDeTeste()
    const dona = await criarContaDeTeste(d1, 'dona')
    const outra = await criarContaDeTeste(d1, 'outra')
    const numero = await reservar(d1, dona)
    await conversa(d1, outra, { telefone: numero, respondeuEm: T0, estagio: 'fechado' })

    await reverReservasVencidas(d1, DEPOIS, semLimite())
    expect(await reserva(d1, numero)).toBeNull()
  })

  it('em mais de um lote, cada reserva olha só a conversa da conta que reservou', async () => {
    const d1 = bancoDeTeste()
    const contas = [await criarContaDeTeste(d1, 'a'), await criarContaDeTeste(d1, 'b')]
    const ativas: string[] = []
    const soltas: string[] = []
    for (let i = 0; i < LOTE_DE_RESERVAS + 5; i += 1) {
      const dona = contas[i % 2]
      const outra = contas[(i + 1) % 2]
      const numero = await reservar(d1, dona)
      if (i % 3 === 0) {
        // Só a outra conta conversa com o número: a reserva sai.
        await conversa(d1, outra, { telefone: numero, respondeuEm: T0, estagio: 'respondeu' })
        soltas.push(numero)
      } else {
        await conversa(d1, dona, { telefone: numero, respondeuEm: T0, estagio: 'respondeu' })
        ativas.push(numero)
      }
    }

    const resultado = await reverReservasVencidas(d1, DEPOIS, semLimite())

    expect(resultado).toMatchObject({
      revistas: LOTE_DE_RESERVAS + 5,
      emConversa: ativas.length,
      liberadas: soltas.length,
    })
    for (const numero of ativas) {
      expect(await reserva(d1, numero)).toMatchObject({ estado: 'em_conversa' })
    }
    for (const numero of soltas) expect(await reserva(d1, numero)).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------

describe('expurgo de empresas nunca abordadas', () => {
  const DEPOIS_DE_30_DIAS = T0 + 30 * DIA_MS

  it('apaga em 30 dias só quem nunca foi abordado nem está em uso', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'expurgo')
    const velho = await lead(d1, conta)
    const contatoManual = await lead(d1, conta, { whatsapp: 'sem_whatsapp' })
    const recente = await lead(d1, conta, { criadoEm: T0 + DIA_MS })
    const abordado = await lead(d1, conta, { abordadoEm: T0 + HORA_MS })
    const informadoPeloUsuario = await lead(d1, conta, {
      whatsapp: 'confirmado',
      origemDoTelefone: 'usuario',
    })
    // Importado de planilha (número do usuário): sai como o do Google; na fila, fica.
    const daPlanilha = await lead(d1, conta, { origem: 'planilha', origemDoTelefone: 'usuario' })
    const daPlanilhaNaFila = await lead(d1, conta, {
      origem: 'planilha',
      origemDoTelefone: 'usuario',
    })
    const naFila = await lead(d1, conta)
    const campanhaId = crypto.randomUUID()
    await daConta(d1, conta).inserir(campanhas, {
      vendedorId: vendedorPrincipalDa(conta),
      id: campanhaId,
      nome: 'Clínicas',
      estilo: 'direto',
      criadoEm: T0,
      atualizadoEm: T0,
    })
    await daConta(d1, conta).inserir(filaDeEnvio, {
      vendedorId: vendedorPrincipalDa(conta),
      id: crypto.randomUUID(),
      campanhaId,
      leadId: naFila,
      criadoEm: T0,
    })
    await daConta(d1, conta).inserir(filaDeEnvio, {
      vendedorId: vendedorPrincipalDa(conta),
      id: crypto.randomUUID(),
      campanhaId,
      leadId: daPlanilhaNaFila,
      criadoEm: T0,
    })
    const descartadoDaFila = await lead(d1, conta)
    await daConta(d1, conta).inserir(filaDeEnvio, {
      vendedorId: vendedorPrincipalDa(conta),
      id: crypto.randomUUID(),
      campanhaId,
      leadId: descartadoDaFila,
      estado: 'cancelado',
      criadoEm: T0,
    })
    const escreveuAntes = await lead(d1, conta, { telefone: '5511955556666' })
    await conversa(d1, conta, { telefone: '5511955556666', origem: 'externa' })

    // Um minuto antes dos 30 dias, nada sai.
    await expurgarLeadsNuncaAbordados(d1, DEPOIS_DE_30_DIAS - 60_000, semLimite())
    expect(await existeLead(d1, conta, velho)).toBe(true)

    const apagados = await expurgarLeadsNuncaAbordados(d1, DEPOIS_DE_30_DIAS, semLimite())
    expect(apagados).toBeGreaterThanOrEqual(4)
    expect(await existeLead(d1, conta, velho)).toBe(false)
    expect(await existeLead(d1, conta, contatoManual)).toBe(false)
    expect(await existeLead(d1, conta, descartadoDaFila)).toBe(false)
    expect(await existeLead(d1, conta, daPlanilha)).toBe(false)
    expect(await existeLead(d1, conta, daPlanilhaNaFila)).toBe(true)
    expect(await existeLead(d1, conta, recente)).toBe(true)
    expect(await existeLead(d1, conta, abordado)).toBe(true)
    expect(await existeLead(d1, conta, informadoPeloUsuario)).toBe(true)
    expect(await existeLead(d1, conta, naFila)).toBe(true)
    expect(await existeLead(d1, conta, escreveuAntes)).toBe(true)

    // Idempotente.
    await expurgarLeadsNuncaAbordados(d1, DEPOIS_DE_30_DIAS, semLimite())
    expect(await existeLead(d1, conta, recente)).toBe(true)
  })

  it('trabalha em lotes e para quando o orçamento acaba', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'lotes')
    const ids: string[] = []
    for (let i = 0; i < 100; i += 1) ids.push(await lead(d1, conta))
    const umLote = criarOrcamento({ tempoMs: 60_000, lotes: 1 })
    const primeiro = await expurgarLeadsNuncaAbordados(d1, T0 + 31 * DIA_MS, umLote)
    expect(primeiro).toBe(80)
    await expurgarLeadsNuncaAbordados(d1, T0 + 31 * DIA_MS, semLimite())
    for (const id of ids) expect(await existeLead(d1, conta, id)).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------

/** Uma conta com um pouco de tudo: buscas, leads, campanha, fila, conversa, mensagens e reserva. */
async function contaCheia(d1: D1Database, apelido: string, mensagensNaConversa = 3) {
  const contaId = await criarContaDeTeste(d1, apelido)
  const escopo = daConta(d1, contaId)
  const buscaId = crypto.randomUUID()
  await escopo.inserir(buscas, { id: buscaId, nicho: 'clínica', cidade: 'Mauá', criadoEm: T0 })
  const leadId = await lead(d1, contaId, { buscaId, abordadoEm: T0 })
  const numero = (await escopo.primeiro(leads, eq(leads.id, leadId)))!.telefone
  const campanhaId = crypto.randomUUID()
  await escopo.inserir(campanhas, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: campanhaId,
    nome: 'Clínicas',
    estilo: 'direto',
    criadoEm: T0,
    atualizadoEm: T0,
  })
  await escopo.inserir(filaDeEnvio, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: crypto.randomUUID(),
    campanhaId,
    leadId,
    estado: 'enviado',
    criadoEm: T0,
  })
  const conversaId = await conversa(d1, contaId, { leadId, campanhaId, telefone: numero })
  // Em inserções de várias linhas (o D1 aceita até 100 valores por comando: 10 mensagens de 8
  // campos, com a conta), todas juntas: uma ida ao D1 por mensagem passava dos 5 s na VPS com mais de 200
  // mensagens (#126). A ordem fica no `criadoEm`.
  const novas = Array.from({ length: mensagensNaConversa }, (_, i) => ({
    id: crypto.randomUUID(),
    conversaId,
    autor: 'bot' as const,
    estado: 'enviada' as const,
    texto: `Olá ${i}`,
    criadoEm: T0 + i,
  }))
  await Promise.all(
    Array.from({ length: Math.ceil(novas.length / 10) }, (_, i) =>
      escopo.inserir(mensagens, novas.slice(i * 10, i * 10 + 10)),
    ),
  )
  await escopo.inserir(eventosDeSaude, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: crypto.randomUUID(),
    conversaId,
    tipo: 'abordagem',
    criadoEm: T0,
  })
  await reservar(d1, contaId, { telefone: numero, estado: 'fechada', expiraEm: null })
  return { contaId, numero }
}

/**
 * Marca de cancelamento sem `apagar_em` (conta antiga): o expurgo usa `cancelada_em` + 30 dias. O
 * cancelamento de verdade, que grava `apagar_em`, está em "coerência do apagamento", mais abaixo.
 */
async function cancelar(d1: D1Database, contaId: IdConta, canceladaEm: number) {
  await daConta(d1, contaId).atualizar(contas, { canceladaEm })
}

async function linhasDaConta(d1: D1Database, contaId: IdConta): Promise<number> {
  const retrato = await retratoDaConta(d1, contaId)
  return Object.values(retrato).reduce((soma, linhas) => soma + linhas.length, 0)
}

describe('apagamento da conta cancelada', () => {
  it('sem apagar_em gravado: apaga tudo 30 dias depois da marca, preservando bloqueio e cache de WhatsApp', async () => {
    const d1 = bancoDeTeste()
    const cancelada = await contaCheia(d1, 'cancelada')
    const recente = await contaCheia(d1, 'cancelada-recente')
    const ativa = await contaCheia(d1, 'ativa')
    await cancelar(d1, cancelada.contaId, T0)
    await cancelar(d1, recente.contaId, T0 + 10 * DIA_MS)
    // A conta cancelada gerou um bloqueio e uma verificação de WhatsApp: os dois são globais.
    await global(d1).inserir(bloqueios, {
      telefone: cancelada.numero,
      motivo: 'recusa',
      origemConta: cancelada.contaId,
      criadoEm: T0,
    })
    await global(d1).inserir(verificacoesDeWhatsapp, {
      telefone: cancelada.numero,
      temWhatsapp: true,
      verificadoEm: T0,
    })
    const retratoRecente = await retratoDaConta(d1, recente.contaId)
    const retratoAtiva = await retratoDaConta(d1, ativa.contaId)

    // Um minuto antes dos 30 dias, nada sai.
    await apagarContasCanceladas(d1, T0 + 30 * DIA_MS - 60_000, semLimite())
    expect(await linhasDaConta(d1, cancelada.contaId)).toBeGreaterThan(0)

    const resultado = await apagarContasCanceladas(d1, T0 + 30 * DIA_MS, semLimite())
    expect(resultado.contas).toBe(1)
    expect(resultado.linhas.mensagens).toBe(3)
    expect(resultado.linhas.leads).toBe(1)

    // Nada da conta sobra em nenhuma tabela de cliente, nem o usuário do login nem a reserva.
    expect(await linhasDaConta(d1, cancelada.contaId)).toBe(0)
    expect(await global(d1).primeiro(usuarios, eq(usuarios.id, cancelada.contaId))).toBeNull()
    expect(await reserva(d1, cancelada.numero)).toBeNull()

    // Bloqueio (sem a origem, tema 11 das melhorias do feedback) e cache de verificação sobrevivem.
    expect(await global(d1).primeiro(bloqueios, eq(bloqueios.telefone, cancelada.numero))).toEqual(
      expect.objectContaining({ origemConta: null }),
    )
    expect(
      await global(d1).primeiro(
        verificacoesDeWhatsapp,
        eq(verificacoesDeWhatsapp.telefone, cancelada.numero),
      ),
    ).not.toBeNull()

    // As outras contas não foram tocadas.
    expect(await retratoDaConta(d1, recente.contaId)).toEqual(retratoRecente)
    expect(await retratoDaConta(d1, ativa.contaId)).toEqual(retratoAtiva)
    expect(await reserva(d1, recente.numero)).not.toBeNull()
    expect(await reserva(d1, ativa.numero)).not.toBeNull()

    // Idempotente.
    const de_novo = await apagarContasCanceladas(d1, T0 + 31 * DIA_MS, semLimite())
    expect(de_novo.contas).toBe(0)
    expect(await retratoDaConta(d1, ativa.contaId)).toEqual(retratoAtiva)
  })

  it('com apagar_em gravado, vale essa data (fim do período pago + 30 dias)', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaCheia(d1, 'apagar-em')
    await daConta(d1, contaId).atualizar(contas, { canceladaEm: T0, apagarEm: T0 + 40 * DIA_MS })
    await apagarContasCanceladas(d1, T0 + 35 * DIA_MS, semLimite())
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)
    await apagarContasCanceladas(d1, T0 + 40 * DIA_MS, semLimite())
    expect(await linhasDaConta(d1, contaId)).toBe(0)
  })

  it('em lotes: continua na execução seguinte de onde parou', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaCheia(d1, 'grande', LOTE_DA_CONTA + 5)
    await cancelar(d1, contaId, T0)
    // Dois lotes: o primeiro vai nos avisos do WhatsApp da conta, o segundo nas mensagens.
    const parcial = await apagarContasCanceladas(
      d1,
      T0 + 31 * DIA_MS,
      criarOrcamento({ tempoMs: 60_000, lotes: 2 }),
    )
    expect(parcial).toMatchObject({ contas: 0, pendentes: 1 })
    expect(parcial.linhas.mensagens).toBe(LOTE_DA_CONTA)
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)

    const resto = await apagarContasCanceladas(d1, T0 + 31 * DIA_MS, semLimite())
    expect(resto.contas).toBe(1)
    expect(resto.linhas.mensagens).toBe(5)
    expect(await linhasDaConta(d1, contaId)).toBe(0)
  })

  it('apaga os avisos do WhatsApp recebidos pelas conexões da conta (com o texto das mensagens)', async () => {
    const d1 = bancoDeTeste()
    const cancelada = await contaCheia(d1, 'avisos-cancelada')
    const ativa = await contaCheia(d1, 'avisos-ativa')
    for (const [contaId, instancia] of [
      [cancelada.contaId, 'pj-closer-cancelada'],
      [ativa.contaId, 'pj-closer-ativa'],
    ] as const) {
      await daConta(d1, contaId).inserir(conexoes, {
        vendedorId: vendedorPrincipalDa(contaId),
        id: crypto.randomUUID(),
        instancia,
        estado: 'removida',
        criadoEm: T0,
        atualizadoEm: T0,
      })
      // Como chega do provedor: às vezes o nome exato, às vezes com o sufixo `_<hex>` da conta dele.
      for (const nome of [instancia, `${instancia}_df138d13`]) {
        await global(d1).inserir(avisosRecebidos, {
          id: crypto.randomUUID(),
          provedor: 'whatsmiau',
          idNoProvedor: `mensagem:${nome}:m1`,
          instancia: nome,
          tipo: 'mensagem_recebida',
          corpo: { conteudo: { tipo: 'texto', texto: 'conteudo-sentinela' } },
          recebidoEm: T0,
        })
      }
    }
    await cancelar(d1, cancelada.contaId, T0)

    const resultado = await apagarContasCanceladas(d1, T0 + 31 * DIA_MS, semLimite())
    expect(resultado.contas).toBe(1)
    expect(resultado.linhas.avisos_recebidos).toBe(2)
    const instancias = (await global(d1).selecionar(avisosRecebidos)).map((a) => a.instancia)
    expect(instancias.sort()).toEqual(['pj-closer-ativa', 'pj-closer-ativa_df138d13'])
  })

  it('conexão ainda viva: remove a instância no WhatsMiau antes de apagar a conta', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaCheia(d1, 'instancia-viva')
    await daConta(d1, contaId).inserir(conexoes, {
      vendedorId: vendedorPrincipalDa(contaId),
      id: crypto.randomUUID(),
      instancia: 'pj-closer-instancia-viva',
      estado: 'conectada',
      criadoEm: T0,
      atualizadoEm: T0,
    })
    await cancelar(d1, contaId, T0)

    // WhatsMiau fora: nada é apagado e a conta fica para a próxima execução.
    const fora = async () => {
      throw new Error('WhatsMiau fora')
    }
    const pendente = await apagarContasCanceladas(d1, T0 + 31 * DIA_MS, semLimite(), fora)
    expect(pendente).toMatchObject({ contas: 0, pendentes: 1 })
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)

    const removidas: string[] = []
    const resultado = await apagarContasCanceladas(d1, T0 + 31 * DIA_MS, semLimite(), async (i) => {
      removidas.push(i)
    })
    expect(resultado.contas).toBe(1)
    expect(removidas).toEqual(['pj-closer-instancia-viva'])
    expect(await linhasDaConta(d1, contaId)).toBe(0)
  })

  it('para pelo relógio, não só pelos lotes', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaCheia(d1, 'relogio')
    await cancelar(d1, contaId, T0)
    let tempo = 0
    const orcamento = criarOrcamento({ tempoMs: 1_000, lotes: 10_000, relogio: () => tempo })
    tempo = 1_000
    const resultado = await apagarContasCanceladas(d1, T0 + 31 * DIA_MS, orcamento)
    expect(resultado.contas).toBe(0)
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)
  })

  it('só o cancelamento pedido pelo usuário apaga; inadimplência guarda os dados', async () => {
    const d1 = bancoDeTeste()
    // Assinatura encerrada por falta de pagamento há 40 dias: a conta não foi cancelada.
    const inadimplente = await contaCheia(d1, 'inadimplente')
    await daConta(d1, inadimplente.contaId).inserir(assinaturas, {
      id: crypto.randomUUID(),
      estado: 'encerrada',
      meio: 'cartao',
      precoCentavos: 14_700,
      periodoAte: T0 - 10 * DIA_MS,
      vencidaEm: T0 - 10 * DIA_MS,
      encerradaEm: T0,
      criadoEm: T0 - 60 * DIA_MS,
      atualizadoEm: T0,
    })
    // Assinatura com cancelamento marcado só nela (estorno ou provedor): a conta também fica.
    const estornada = await contaCheia(d1, 'estornada')
    await daConta(d1, estornada.contaId).inserir(assinaturas, {
      id: crypto.randomUUID(),
      estado: 'encerrada',
      meio: 'pix_automatico',
      precoCentavos: 14_700,
      canceladaEm: T0,
      encerradaEm: T0,
      criadoEm: T0 - 60 * DIA_MS,
      atualizadoEm: T0,
    })
    // O próprio usuário cancelou a conta há 31 dias.
    const cancelou = await contaCheia(d1, 'cancelou')
    await cancelar(d1, cancelou.contaId, T0 + 9 * DIA_MS)
    const retratoInadimplente = await retratoDaConta(d1, inadimplente.contaId)
    const retratoEstornada = await retratoDaConta(d1, estornada.contaId)

    await apagarContasCanceladas(d1, T0 + 40 * DIA_MS, semLimite())

    expect(await retratoDaConta(d1, inadimplente.contaId)).toEqual(retratoInadimplente)
    expect(await retratoDaConta(d1, estornada.contaId)).toEqual(retratoEstornada)
    expect(await linhasDaConta(d1, cancelou.contaId)).toBe(0)
  })

  it('não apaga a conta do fundador nem a conta reativada', async () => {
    const d1 = bancoDeTeste()
    const fundador = await contaCheia(d1, 'fundador')
    await daConta(d1, fundador.contaId).atualizar(contas, { papel: 'fundador', canceladaEm: T0 })
    const reativada = await contaCheia(d1, 'reativada')
    await cancelar(d1, reativada.contaId, T0)
    await daConta(d1, reativada.contaId).atualizar(contas, { canceladaEm: null })

    await apagarContasCanceladas(d1, T0 + 60 * DIA_MS, semLimite())
    expect(await linhasDaConta(d1, fundador.contaId)).toBeGreaterThan(0)
    expect(await linhasDaConta(d1, reativada.contaId)).toBeGreaterThan(0)
  })

  it('conta cancelada que ganhou trial pelo painel não é apagada enquanto a marca não voltar', async () => {
    const d1 = bancoDeTeste()
    const fundador = await criarContaDeTeste(d1, 'fundador-trial')
    const { contaId } = await contaCheia(d1, 'cancelada-com-trial')
    await daConta(d1, contaId).atualizar(contas, { canceladaEm: T0, apagarEm: T0 + 30 * DIA_MS })

    // O fundador dá o trial com a data de apagamento já vencida.
    const quando = T0 + 40 * DIA_MS
    const trial = await repositorioDeAcoesAdministrativas(d1, fundador).executar(
      { tipo: 'conceder_trial', contaAlvo: contaId, dias: 7 },
      quando,
    )
    expect(trial).toMatchObject({
      ok: true,
      registro: { detalhe: { canceladaEmAnterior: T0, apagarEmAnterior: T0 + 30 * DIA_MS } },
    })
    const conta = await daConta(d1, contaId).primeiro(contas)
    expect(conta).toMatchObject({
      canceladaEm: null,
      apagarEm: null,
      trialAte: quando + 7 * DIA_MS,
    })

    await apagarContasCanceladas(d1, quando + 60_000, semLimite())
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)
    // Sem a marca o expurgo não apaga. Quem a devolve, quando o trial acaba sem pagamento, é a
    // tarefa de `fim-do-trial.ts`, que roda antes desta na rotina (testes em `fim-do-trial.test.ts`).
    await apagarContasCanceladas(d1, quando + 90 * DIA_MS, semLimite())
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)
  })

  it('conta cancelada que foi isenta pelo painel não é apagada', async () => {
    const d1 = bancoDeTeste()
    const fundador = await criarContaDeTeste(d1, 'fundador-isencao')
    const { contaId } = await contaCheia(d1, 'cancelada-isenta')
    await daConta(d1, contaId).atualizar(contas, { canceladaEm: T0, apagarEm: T0 + 30 * DIA_MS })

    const quando = T0 + 40 * DIA_MS
    const isencao = await repositorioDeAcoesAdministrativas(d1, fundador).executar(
      { tipo: 'isentar_conta', contaAlvo: contaId },
      quando,
    )
    expect(isencao).toMatchObject({
      ok: true,
      registro: { detalhe: { canceladaEmAnterior: T0, apagarEmAnterior: T0 + 30 * DIA_MS } },
    })
    expect(await daConta(d1, contaId).primeiro(contas)).toMatchObject({
      canceladaEm: null,
      apagarEm: null,
    })
    await apagarContasCanceladas(d1, quando + 90 * DIA_MS, semLimite())
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)
  })

  it('por garantia: a marca vencida não apaga a conta com trial em vigor nem a isenta', async () => {
    const d1 = bancoDeTeste()
    // Trial dado antes de o painel limpar as marcas: a conta ainda está marcada.
    const comTrial = await contaCheia(d1, 'marcada-com-trial')
    await daConta(d1, comTrial.contaId).atualizar(contas, {
      canceladaEm: T0,
      apagarEm: T0 + 30 * DIA_MS,
      trialAte: T0 + 50 * DIA_MS,
    })
    const isenta = await contaCheia(d1, 'marcada-isenta')
    await daConta(d1, isenta.contaId).atualizar(contas, { canceladaEm: T0 })
    await daConta(d1, isenta.contaId).inserir(assinaturas, {
      id: crypto.randomUUID(),
      estado: 'ativa',
      meio: 'isenta',
      precoCentavos: 0,
      criadoEm: T0,
      atualizadoEm: T0,
    })

    const durante = await apagarContasCanceladas(d1, T0 + 45 * DIA_MS, semLimite())
    expect(durante.contas).toBe(0)
    expect(await linhasDaConta(d1, comTrial.contaId)).toBeGreaterThan(0)
    expect(await linhasDaConta(d1, isenta.contaId)).toBeGreaterThan(0)

    // Sem o trial e sem a isenção, a marca que ficou volta a valer.
    await daConta(d1, isenta.contaId).apagar(assinaturas)
    await apagarContasCanceladas(d1, T0 + 50 * DIA_MS, semLimite())
    expect(await linhasDaConta(d1, comTrial.contaId)).toBe(0)
    expect(await linhasDaConta(d1, isenta.contaId)).toBe(0)
  })
})

// ---------------------------------------------------------------------------------------------

describe('coerência do apagamento: o cancelamento marca a data e o expurgo apaga nela', () => {
  const PEDIDO = T0 + 5 * DIA_MS

  async function pagar(d1: D1Database, contaId: IdConta, agora: number) {
    const repo = repositorioDeAssinaturas(d1, contaId)
    const idNoProvedor = `cobranca-${contaId}`
    await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
    await repo.registrarPagamentoConfirmado({
      provedor: 'abacatepay',
      idNoProvedor,
      valorCentavos: 14_700,
      pagoEm: agora,
      agora,
    })
  }

  /** O expurgo não apaga um minuto antes da data e apaga na data. */
  async function conferirExpurgo(d1: D1Database, contaId: IdConta, apagarEm: number) {
    expect((await daConta(d1, contaId).primeiro(contas))?.apagarEm).toBe(apagarEm)
    await apagarContasCanceladas(d1, apagarEm - 60_000, semLimite())
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)
    const resultado = await apagarContasCanceladas(d1, apagarEm, semLimite())
    expect(resultado.contas).toBe(1)
    expect(await linhasDaConta(d1, contaId)).toBe(0)
  }

  it('reserva nunca paga: cancelar só desfaz a reserva, e o expurgo não apaga a conta', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaCheia(d1, 'nunca-paga')
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora: T0 })

    await repo.registrarCancelamento({ agora: PEDIDO, pedidoPeloUsuario: true })
    const conta = await daConta(d1, contaId).primeiro(contas)
    expect(conta?.canceladaEm ?? null).toBeNull()
    expect(conta?.apagarEm ?? null).toBeNull()
    await apagarContasCanceladas(d1, PEDIDO + 31 * DIA_MS, semLimite())
    expect(await linhasDaConta(d1, contaId)).toBeGreaterThan(0)
  })

  it('assinatura já encerrada: apaga 30 dias depois do pedido, não do fim do período antigo', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaCheia(d1, 'encerrada')
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora: T0 - 60 * DIA_MS })
    await pagar(d1, contaId, T0 - 60 * DIA_MS)
    // Venceu por falta de pagamento e foi encerrada: sozinho, isso não apaga nada.
    await daConta(d1, contaId).atualizar(assinaturas, {
      estado: 'encerrada',
      periodoAte: T0 - 30 * DIA_MS,
      vencidaEm: T0 - 30 * DIA_MS,
      encerradaEm: T0 - 23 * DIA_MS,
      proximaCobrancaEm: null,
    })
    expect((await daConta(d1, contaId).primeiro(contas))?.apagarEm ?? null).toBeNull()

    await repo.registrarCancelamento({ agora: PEDIDO, pedidoPeloUsuario: true })
    await conferirExpurgo(d1, contaId, PEDIDO + 30 * DIA_MS)
  })

  it('com período pago em curso: apaga 30 dias depois do fim do período, não do pedido', async () => {
    const d1 = bancoDeTeste()
    const { contaId } = await contaCheia(d1, 'paga')
    const repo = repositorioDeAssinaturas(d1, contaId)
    await repo.reservarVaga({ meio: 'cartao', agora: T0 })
    await pagar(d1, contaId, T0)
    const fimDoPeriodo = (await repo.obter())?.periodoAte
    expect(fimDoPeriodo).toBeGreaterThan(PEDIDO)

    await repo.registrarCancelamento({ agora: PEDIDO, pedidoPeloUsuario: true })
    await conferirExpurgo(d1, contaId, fimDoPeriodo! + 30 * DIA_MS)
  })
})

// ---------------------------------------------------------------------------------------------

describe('rotina do módulo', () => {
  it('roda as tarefas e registra quantos itens saíram', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'rotina')
    const numero = await reservar(d1, conta)
    const velho = await lead(d1, conta)
    const resumo = await rotinaDeManutencao(d1, T0 + 31 * DIA_MS, semLimite())
    expect(resumo.apagamentosRepostos).toBe(0)
    expect(resumo.reservas.liberadas).toBeGreaterThanOrEqual(1)
    expect(resumo.leadsApagados).toBeGreaterThanOrEqual(1)
    expect(await reserva(d1, numero)).toBeNull()
    expect(await existeLead(d1, conta, velho)).toBe(false)
  })

  it('o módulo do motor usa a rotina', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'modulo')
    const velho = await lead(d1, conta)
    await modulo.rotina!({
      ambiente: { DB: d1 } as never,
      execucao: {} as never,
      agora: T0 + 31 * DIA_MS,
    })
    expect(await existeLead(d1, conta, velho)).toBe(false)
  })
})

it('todas as tabelas de cliente estão cobertas pelo apagamento da conta', async () => {
  // Se uma tabela de cliente nova aparecer, ela precisa sair junto com a conta (em lote ou em
  // cascata pelo usuário do login). Este teste confere pelo resultado: conta cheia, nada sobra.
  const d1 = bancoDeTeste()
  const { contaId } = await contaCheia(d1, 'cobertura')
  await cancelar(d1, contaId, T0)
  await apagarContasCanceladas(d1, T0 + 31 * DIA_MS, semLimite())
  const escopo = entreContas(d1, 'teste: conferir que nada sobrou da conta apagada')
  for (const tabela of Object.values(TABELAS_DE_CONTA)) {
    const sobra = await escopo.contar(tabela, eq(tabela.contaId, contaId))
    expect(sobra, getTableName(tabela)).toBe(0)
  }
})
