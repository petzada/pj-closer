// Vários números por conta (E4.4, RF68): cada agente tem o seu número, e a queda de um não pausa os
// outros. Mais a fila que pula o lead marcado como contador depois de entrar nela (RF11, RF12).
// Nada fala com WhatsApp nem IA de verdade: o provedor é simulado e a mensagem é a do usuário.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { repositorioDeAgentes } from '../../../shared/agentes/agentes'
import { numerosDosAgentes, numerosForaDoAr } from '../../../shared/agentes/numeros'
import type { IdConta } from '../../../shared/contratos/conta'
import { MINUTO_MS } from '../../../shared/contratos/tempo'
import { vendedorPrincipalDa, type IdVendedor } from '../../../shared/contratos/vendedor'
import { daConta } from '../../../shared/db/dono'
import { campanhas, filaDeEnvio, leads } from '../../../shared/db/esquema'
import { repositorioDeCampanhas } from '../../../shared/db/repos/campanhas/campanhas'
import { acordarEnvio, repositorioDeEnvio } from '../../../shared/db/repos/campanhas/envio'
import {
  celularNovo,
  contaPronta,
  criarLeads,
} from '../../../shared/db/repos/campanhas/testes/apoio'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDePerfil } from '../../../shared/db/repos/perfil/perfil'
import { repositorioDeVendedores } from '../../../shared/db/repos/vendedores/vendedores'
import { CARENCIA_DA_QUEDA_MS } from '../../../shared/regras/proximo-envio'
import { br } from '../../../shared/regras/testes/apoio'
import { MOTIVO_FORA_DA_ABORDAGEM, processarConta, type DependenciasDaCampanha } from './conta'

/** Segunda-feira, 10h em Brasília: dentro da janela padrão. */
const AGORA = br('2026-11-09T10:00')
/** Queda já fora da carência: o motor pausa o agente na hora. */
const CAIU_EM = AGORA - CARENCIA_DA_QUEDA_MS - MINUTO_MS

function montar(d1: D1Database) {
  const enviados: { instancia: string; telefone: string }[] = []
  const deps: DependenciasDaCampanha = {
    d1,
    provedor: {
      async enviarTexto(instancia, envio) {
        if (!('telefone' in envio.para)) throw new Error('a campanha envia para o telefone')
        enviados.push({ instancia, telefone: envio.para.telefone })
        return { idProvedor: `MSG-${crypto.randomUUID()}` }
      },
      verificarNumeros: async () => {
        throw new Error('o teste não confere números')
      },
    },
    // O motor pede o modelo antes de tomar o item (falta de chave não gasta item); gerar não roda.
    modelo: () => ({
      id: 'haiku' as const,
      gerar: async () => {
        throw new Error('o teste não chama a IA')
      },
    }),
    relogio: () => AGORA,
    aleatorio: () => 0,
    // Ritmo de sempre: a conexão já enviava muito antes do teste.
    inicioDaConexao: async () => ({
      inicioDaSessao: br('2026-08-03T10:00'),
      primeiraAbordagemEm: br('2026-08-03T11:00'),
    }),
    vagasDeAgentes: async () => 2,
  }
  return { deps, enviados }
}

/** Um segundo agente, ativo, com número próprio conectado e perfil revisado. */
async function segundoAgente(d1: D1Database, contaId: IdConta): Promise<IdVendedor> {
  const criado = await repositorioDeAgentes(d1, contaId).criar({
    nome: 'Assistente',
    vagas: 2,
    agora: AGORA - 1,
  })
  if (criado.resultado !== 'criado') throw new Error('o agente devia caber')
  const id = criado.agente.id
  await repositorioDeVendedores(d1, contaId).ativar(id, AGORA - 1)
  const conexoes = repositorioDeConexoes(d1, contaId, id)
  await conexoes.registrar({ instancia: `pj-closer-${id}` }, AGORA - 1)
  await conexoes.registrarEstado({ estado: 'conectada', numero: celularNovo() }, AGORA - 1)
  await repositorioDePerfil(d1, contaId, id).salvarRevisado(
    {
      nomeDeApresentacao: 'Assistente da Empresa Exemplo',
      texto: 'Atendimento automatizado da Empresa Exemplo.',
      precoAPartirDeCentavos: 90_000,
      portfolioUrl: null,
    },
    AGORA - 1,
  )
  await acordarEnvio(d1, contaId, id, AGORA - 1)
  return id
}

/** Um lead na fila do principal, com a mensagem escrita pelo usuário (sem IA). */
async function leadNaFila(d1: D1Database, contaId: IdConta) {
  const [lead] = await criarLeads(d1, contaId, 1)
  await repositorioDeCampanhas(d1, contaId).criar(
    {
      nome: 'Campanha',
      estilo: 'direto',
      abordagemPropria: { modo: 'exato', versoes: ['{saudacao}! Posso te mandar uma proposta?'] },
      leadIds: [lead.id],
    },
    AGORA - 1,
  )
  return lead
}

async function derrubar(d1: D1Database, contaId: IdConta, vendedorId: IdVendedor) {
  await repositorioDeConexoes(d1, contaId, vendedorId).registrarEstado(
    { estado: 'desconectada' },
    CAIU_EM,
  )
}

describe('vários números por conta (RF68)', () => {
  it('o número do segundo agente cai: só ele pausa, e o principal segue enviando', async () => {
    const { d1, contaId, instancia } = await contaPronta({ agora: AGORA - 1 })
    const principal = vendedorPrincipalDa(contaId)
    const segundo = await segundoAgente(d1, contaId)
    const lead = await leadNaFila(d1, contaId)
    await derrubar(d1, contaId, segundo)
    const { deps, enviados } = montar(d1)

    expect(await processarConta(deps, contaId, segundo)).toEqual({
      resultado: 'pausada',
      motivo: 'conexao_caiu',
    })
    expect(await processarConta(deps, contaId, principal)).toMatchObject({
      resultado: 'enviado',
      leadId: lead.id,
    })
    expect(enviados).toEqual([{ instancia, telefone: lead.telefone }])
    expect(await repositorioDeEnvio(d1, contaId, principal).obterEstado()).toMatchObject({
      pausado: false,
    })
    expect(await repositorioDeEnvio(d1, contaId, segundo).obterEstado()).toMatchObject({
      pausado: true,
      motivoDaPausa: 'conexao_caiu',
    })

    // O painel vê só o segundo fora do ar.
    const numeros = await numerosDosAgentes(d1, contaId, AGORA)
    expect(numeros.map((n) => [n.vendedorId, n.numero.situacao])).toEqual([
      [principal, 'conectado'],
      [segundo, 'caiu'],
    ])
    expect(numerosForaDoAr(numeros).map((n) => n.vendedorId)).toEqual([segundo])
  })

  it('o número do principal cai: o principal pausa, e o segundo agente não pausa', async () => {
    const { d1, contaId } = await contaPronta({ agora: AGORA - 1 })
    const principal = vendedorPrincipalDa(contaId)
    const segundo = await segundoAgente(d1, contaId)
    await leadNaFila(d1, contaId)
    await derrubar(d1, contaId, principal)
    const { deps, enviados } = montar(d1)

    expect(await processarConta(deps, contaId, principal)).toEqual({
      resultado: 'pausada',
      motivo: 'conexao_caiu',
    })
    // Passou pela conexão, pela assinatura e pela vaga: só não tem empresa na fila dele.
    expect(await processarConta(deps, contaId, segundo)).toMatchObject({
      resultado: 'nada_a_enviar',
    })
    expect(await repositorioDeEnvio(d1, contaId, segundo).obterEstado()).toMatchObject({
      pausado: false,
    })
    expect(enviados).toEqual([])
  })
})

describe('fila pula o lead que saiu da abordagem (RF11, RF12)', () => {
  it('marcado como contador depois de entrar na fila: sai sem envio', async () => {
    const { d1, contaId } = await contaPronta({ agora: AGORA - 1 })
    const lead = await leadNaFila(d1, contaId)
    await daConta(d1, contaId).atualizar(
      leads,
      { contadorMarcadoEm: AGORA - 1, validacao: 'contador' },
      eq(leads.id, lead.id),
    )
    const { deps, enviados } = montar(d1)

    const resultado = await processarConta(deps, contaId)
    expect(resultado).not.toMatchObject({ resultado: 'enviado' })
    expect(enviados).toEqual([])
    const [item] = await daConta(d1, contaId).selecionar(
      filaDeEnvio,
      eq(filaDeEnvio.leadId, lead.id),
    )
    expect(item).toMatchObject({
      estado: 'cancelado',
      motivoDoCancelamento: 'fora_da_abordagem',
    })
    expect(JSON.stringify(item)).toContain(MOTIVO_FORA_DA_ABORDAGEM)
  })

  it.each(['pendente', 'valida'] as const)(
    'marca de contador com a validação ainda %s: sai sem envio',
    async (validacao) => {
      const { d1, contaId } = await contaPronta({ agora: AGORA - 1 })
      const lead = await leadNaFila(d1, contaId)
      // Só a marca chegou (a validação não foi regravada): ela basta para tirar o lead da fila.
      await daConta(d1, contaId).atualizar(
        leads,
        { contadorMarcadoEm: AGORA - 1, validacao },
        eq(leads.id, lead.id),
      )
      const { deps, enviados } = montar(d1)

      await processarConta(deps, contaId)
      expect(enviados).toEqual([])
      const [item] = await daConta(d1, contaId).selecionar(
        filaDeEnvio,
        eq(filaDeEnvio.leadId, lead.id),
      )
      expect(item).toMatchObject({ estado: 'cancelado', motivoDoCancelamento: 'fora_da_abordagem' })
    },
  )

  it.each(['invalida', 'inativa'] as const)('validação %s: sai sem envio', async (validacao) => {
    const { d1, contaId } = await contaPronta({ agora: AGORA - 1 })
    const lead = await leadNaFila(d1, contaId)
    await daConta(d1, contaId).atualizar(leads, { validacao }, eq(leads.id, lead.id))
    const { deps, enviados } = montar(d1)

    await processarConta(deps, contaId)
    expect(enviados).toEqual([])
    const [item] = await daConta(d1, contaId).selecionar(
      filaDeEnvio,
      eq(filaDeEnvio.leadId, lead.id),
    )
    expect(item?.estado).toBe('cancelado')
  })
})

describe('descida de plano: o agente que para termina as conversas (decisão do fundador)', () => {
  it('além das vagas, só retoma quem já abordou; a abordagem nova espera e sai quando ele volta', async () => {
    const { d1, contaId } = await contaPronta({ agora: AGORA - 1 })
    const segundo = await segundoAgente(d1, contaId)
    const [abordado, novo] = await criarLeads(d1, contaId, 2)
    // A campanha nasce no principal e passa ao segundo agente: a criação ainda confere a vigência
    // pelo adicional (a conferência pelas vagas em todos os caminhos é da #106).
    const { campanha } = await repositorioDeCampanhas(d1, contaId).criar(
      {
        nome: 'Campanha do segundo',
        estilo: 'direto',
        abordagemPropria: { modo: 'exato', versoes: ['{saudacao}! Posso te mandar uma proposta?'] },
        leadIds: [abordado.id],
      },
      AGORA - 1,
    )
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(campanhas, { vendedorId: segundo }, eq(campanhas.id, campanha.id))
    await escopo.atualizar(
      filaDeEnvio,
      { vendedorId: segundo },
      eq(filaDeEnvio.campanhaId, campanha.id),
    )
    const { deps, enviados } = montar(d1)
    expect(await processarConta(deps, contaId, segundo)).toMatchObject({
      resultado: 'enviado',
      tipo: 'abordagem',
      leadId: abordado.id,
    })
    // Um lead novo entra na campanha depois.
    await repositorioDeCampanhas(d1, contaId).adicionarLeads(campanha.id, [novo.id], AGORA)
    await escopo.atualizar(filaDeEnvio, { vendedorId: segundo }, eq(filaDeEnvio.leadId, novo.id))

    // Quinta: a conta desceu de plano e o segundo agente ficou fora das vagas.
    let agora = br('2026-11-12T10:00')
    const descida: DependenciasDaCampanha = {
      ...deps,
      relogio: () => agora,
      vagasDeAgentes: async () => 1,
      modelo: () => ({
        id: 'haiku' as const,
        gerar: async () => ({
          texto: 'Oi, tudo bem? Se fizer sentido, te mostro dois exemplos de trabalhos parecidos.',
          uso: { tokensEntrada: 100, tokensSaida: 20 },
          modeloExato: 'simulado',
          motivoDeParada: 'fim' as const,
        }),
      }),
    }
    await repositorioDeEnvio(d1, contaId, segundo).agendar(agora, agora)
    expect(await processarConta(descida, contaId, segundo)).toMatchObject({
      resultado: 'enviado',
      tipo: 'retomada_1',
      leadId: abordado.id,
    })
    // O resto do dia: a abordagem do lead novo não sai, e o agente não fica pausado.
    for (let hora = 11; hora <= 17; hora++) {
      agora = br(`2026-11-12T${hora}:00`)
      await repositorioDeEnvio(d1, contaId, segundo).agendar(agora, agora)
      expect(await processarConta(descida, contaId, segundo)).not.toMatchObject({
        resultado: 'enviado',
      })
    }
    expect(enviados.map((e) => e.telefone)).toEqual([abordado.telefone, abordado.telefone])
    expect(await repositorioDeEnvio(d1, contaId, segundo).obterEstado()).toMatchObject({
      pausado: false,
    })
    const itemDoNovo = await daConta(d1, contaId).primeiro(
      filaDeEnvio,
      eq(filaDeEnvio.leadId, novo.id),
    )
    expect(itemDoNovo).toMatchObject({ tipo: 'abordagem', estado: 'pendente' })

    // Sexta: o gestor refez a escolha (ou subiu de plano). A abordagem nova sai.
    agora = br('2026-11-13T10:00')
    await repositorioDeEnvio(d1, contaId, segundo).agendar(agora, agora)
    expect(
      await processarConta({ ...descida, vagasDeAgentes: async () => 2 }, contaId, segundo),
    ).toMatchObject({ resultado: 'enviado', tipo: 'abordagem', leadId: novo.id })
  })

  it('pausado pela regra antiga (fora das vagas): o ciclo tira a pausa', async () => {
    const { d1, contaId } = await contaPronta({ agora: AGORA - 1 })
    const segundo = await segundoAgente(d1, contaId)
    const envio = repositorioDeEnvio(d1, contaId, segundo)
    await envio.pausarPeloAgendador('vendedor_fora_de_vigor', AGORA - 1, AGORA - 1)
    const { deps } = montar(d1)

    await processarConta({ ...deps, vagasDeAgentes: async () => 1 }, contaId, segundo)
    expect((await envio.obterEstado())?.pausado).toBe(false)
  })
})
