import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { modeloSimulado } from '../../../shared/agente/testes/modelo-simulado'
import { gerarAvisoDePassagem } from '../../../shared/agente/aviso-de-passagem'
import { gerarResumoDaPassagem } from '../../../shared/agente/resumo-da-passagem'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EventoDoTipo } from '../../../shared/contratos/eventos'
import {
  ErroDoProvedor,
  type DestinoDoEnvio,
  type ProvedorWhatsApp,
} from '../../../shared/contratos/whatsapp'
import { daConta, global } from '../../../shared/db/dono'
import { campanhas, configuracoes, conversas, leads, mensagens } from '../../../shared/db/esquema'
import type { PedidoDeAvisoComTom } from '../../../shared/agente/aviso-de-passagem'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { repositorioDeConversas } from '../../../shared/db/repos/conversas/conversas'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import { montarEmail } from '../../../shared/email/textos'
import {
  CHAVE_DO_AVISO_NO_CHAT_VOCE,
  repositorioDePassagens,
} from '../../../shared/db/repos/passagens/passagens'
import { repositorioDePerfil } from '../../../shared/db/repos/perfil/perfil'
import {
  apagarContasDeTeste,
  bancoDeTeste,
  criarContaDeTeste,
} from '../../../shared/db/testes/isolamento'
import { br } from '../../../shared/regras/testes/apoio'
import { dentroDoHorarioDeLembrete, lembreteDaVez } from './horarios'
import {
  enviarLembretes,
  idDaFalaDePassagem,
  INTERVALO_DO_REFORCO_MS,
  reforcarAvisoDePassagem,
  tratarPassagemDevolvida,
  tratarPassagemPedida,
  type DependenciasDaPassagem,
} from './passagem'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

const PESSOAL = '5511988887777'
const LEAD = '5511933334444'
const BOT = '5511922221111'
const AVISO_DA_IA =
  'Obrigado pela mensagem! Vou ver isso com calma e continuo a conversa com você por aqui.'

interface Envio {
  instancia: string
  para: DestinoDoEnvio
  texto: string
}

/**
 * Provedor simulado de uma conta: guarda os envios da instância dela (a rotina de lembretes roda
 * sobre todas as contas do banco de teste; envios de outras contas são aceitos e descartados).
 * `falhas` faz os próximos envios da instância lançarem, em ordem (`null` deixa passar).
 */
function provedorSimulado(c: Cenario, falhas: (Error | null)[] = []) {
  const instanciaDaConta = `pj-closer-${c.conta}`
  const envios: Envio[] = []
  const fila = [...falhas]
  const provedor: Pick<ProvedorWhatsApp, 'enviarTexto'> = {
    async enviarTexto(instancia, { para, texto }) {
      if (instancia !== instanciaDaConta) return { idProvedor: null }
      const falha = fila.shift()
      if (falha) throw falha
      envios.push({ instancia, para, texto })
      return { idProvedor: `msg-${envios.length}` }
    },
  }
  const para = (numero: string) => (e: Envio) => 'telefone' in e.para && e.para.telefone === numero
  const aoUsuario = (e: Envio) => para(PESSOAL)(e) || para(BOT)(e)
  return {
    provedor,
    envios,
    /** Aviso no WhatsApp pessoal cadastrado. */
    paraPessoal: () => envios.filter(para(PESSOAL)),
    /** Aviso na conversa "Você" (o próprio número conectado). */
    paraVoce: () => envios.filter(para(BOT)),
    paraUsuario: () => envios.filter(aoUsuario),
    paraLead: () => envios.filter((e) => !aoUsuario(e)),
  }
}

interface Cenario {
  d1: D1Database
  conta: IdConta
  conversaId: string
}

async function prepararConta(
  opcoes: { whatsappPessoal?: string | null; conectada?: boolean } = {},
): Promise<Cenario> {
  const d1 = bancoDeTeste()
  const conta = await criarContaDeTeste(d1)
  const agora = Date.now()
  if (opcoes.whatsappPessoal !== null) {
    await repositorioDeContas(d1, conta).atualizar(
      { whatsappPessoal: opcoes.whatsappPessoal ?? PESSOAL },
      agora,
    )
  }
  const conexoes = repositorioDeConexoes(d1, conta, vendedorPrincipalDa(conta))
  await conexoes.registrar({ instancia: `pj-closer-${conta}` }, agora)
  if (opcoes.conectada !== false) {
    await conexoes.registrarEstado({ estado: 'conectada', numero: BOT }, agora)
  }
  await repositorioDePerfil(d1, conta, vendedorPrincipalDa(conta)).salvarRevisado(
    {
      nomeDeApresentacao: 'Ana Souza',
      texto: 'Faço sites para pequenos negócios.',
      precoAPartirDeCentavos: 90000,
      portfolioUrl: null,
    },
    agora,
  )
  const escopo = daConta(d1, conta)
  const leadId = crypto.randomUUID()
  await escopo.inserir(leads, {
    id: leadId,
    lugarId: `lugar-${leadId}`,
    nome: 'Padaria Pão Quente',
    telefone: LEAD,
    categoria: 'Padaria',
    cidade: 'Campinas',
    criadoEm: 1,
  })
  const conversaId = crypto.randomUUID()
  await escopo.inserir(conversas, {
    vendedorId: vendedorPrincipalDa(escopo.contaId),
    id: conversaId,
    leadId,
    telefone: LEAD,
    jid: `${LEAD}@s.whatsapp.net`,
    estagio: 'interessado',
    // Como o módulo de conversas deixa a conversa ao publicar `passagem.pedida`.
    falando: 'usuario',
    precisaDoUsuario: true,
    criadoEm: 1,
    atualizadoEm: 1,
  })
  await escopo.inserir(mensagens, {
    id: crypto.randomUUID(),
    conversaId,
    autor: 'lead',
    estado: 'recebida',
    texto: 'Quanto fica um site com cardápio? Quero fechar.',
    criadoEm: 2,
  })
  return { d1, conta, conversaId }
}

function evento(c: Cenario): EventoDoTipo<'passagem.pedida'> {
  return {
    tipo: 'passagem.pedida',
    contaId: c.conta,
    conversaId: c.conversaId,
    motivo: 'interesse',
    resumo: 'Quer fechar um site com cardápio.',
  }
}

function deps(
  c: Cenario,
  provedor: Pick<ProvedorWhatsApp, 'enviarTexto'>,
  agora: number,
  respostasDaIa: string[] = [AVISO_DA_IA],
): DependenciasDaPassagem {
  const modelo = modeloSimulado(respostasDaIa)
  return {
    d1: c.d1,
    provedor,
    criarModelo: () => modelo,
    gerarAviso: gerarAvisoDePassagem,
    siteUrl: 'https://pj-closer.teste/',
    agora,
  }
}

const passagemDe = async (c: Cenario) =>
  repositorioDePassagens(c.d1, c.conta).daConversa(c.conversaId)

/** Desliga o aviso na conversa "Você" (configuração global; o `afterEach` religa). */
async function desligarChatVoce(d1: D1Database) {
  await global(d1).inserir(configuracoes, {
    chave: CHAVE_DO_AVISO_NO_CHAT_VOCE,
    valor: 'desligado',
    atualizadoEm: 1,
  })
}

afterEach(async () => {
  vi.restoreAllMocks()
  await global(bancoDeTeste()).apagar(
    configuracoes,
    eq(configuracoes.chave, CHAVE_DO_AVISO_NO_CHAT_VOCE),
  )
})

describe('evento passagem.pedida', () => {
  it('o aviso ao lead escrito pela IA leva o tom da campanha da conversa', async () => {
    const c = await prepararConta()
    const escopo = daConta(c.d1, c.conta)
    const campanhaId = crypto.randomUUID()
    await escopo.inserir(campanhas, {
      id: campanhaId,
      vendedorId: vendedorPrincipalDa(c.conta),
      nome: 'Padarias',
      estilo: 'consultivo',
      abordagemPropria: { modo: 'exato', versoes: ['{saudacao}! Faço sites para a {empresa}.'] },
      criadoEm: 1,
      atualizadoEm: 1,
    })
    await escopo.atualizar(conversas, { campanhaId }, eq(conversas.id, c.conversaId))
    const pedidos: PedidoDeAvisoComTom[] = []
    const comDeps = deps(c, provedorSimulado(c).provedor, br('2026-11-10T10:00'))
    const gerar = comDeps.gerarAviso
    comDeps.gerarAviso = (modelo, pedido) => {
      pedidos.push(pedido)
      return gerar(modelo, pedido)
    }

    await tratarPassagemPedida(evento(c), comDeps)

    expect(pedidos).toHaveLength(1)
    expect(pedidos[0]).toMatchObject({ estilo: 'consultivo', mensagemPropria: true })
  })

  it('registra, avisa o lead e avisa o usuário na conversa "Você", no pessoal e por e-mail', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    const agora = br('2026-11-10T10:00')

    const resultado = await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, agora))

    expect(resultado).toMatchObject({ nova: true, lead: 'enviado', usuario: 'enviado' })
    expect(simulado.envios).toHaveLength(3)
    const [aoLead, naConversaVoce, aoUsuario] = simulado.envios
    expect(aoLead).toEqual({
      instancia: `pj-closer-${c.conta}`,
      para: { telefone: LEAD },
      texto: AVISO_DA_IA,
    })
    // Número único: o aviso vai para o próprio número conectado (conversa "Você")...
    expect(naConversaVoce.instancia).toBe(`pj-closer-${c.conta}`)
    expect(naConversaVoce.para).toEqual({ telefone: BOT })
    // ...e, com o WhatsApp pessoal cadastrado, também para ele, com o mesmo texto.
    expect(aoUsuario.instancia).toBe(`pj-closer-${c.conta}`)
    expect(aoUsuario.para).toEqual({ telefone: PESSOAL })
    expect(aoUsuario.texto).toBe(naConversaVoce.texto)
    expect(aoUsuario.texto).toContain('🔥 Interessado esperando sua resposta')
    expect(aoUsuario.texto).toContain('Padaria Pão Quente')
    expect(aoUsuario.texto).toContain('(lembrete 1 de 3)')
    expect(aoUsuario.texto).toContain('Resumo: Quer fechar um site com cardápio.')
    expect(aoUsuario.texto).toMatch(/Responder: https:\/\/pj-closer\.teste\/c\/[0-9a-f]{10}/)

    expect(await passagemDe(c)).toMatchObject({
      estado: 'aberta',
      motivo: 'interesse',
      avisadoEm: agora,
      leadAvisadoEm: agora,
    })
    const gravadas = await daConta(c.d1, c.conta).selecionar(
      mensagens,
      eq(mensagens.autor, 'sistema'),
    )
    expect(gravadas).toEqual([
      expect.objectContaining({
        id: `aviso-de-passagem:${(await passagemDe(c))!.id}`,
        conversaId: c.conversaId,
        texto: AVISO_DA_IA,
        estado: 'enviada',
        idProvedor: 'msg-1',
      }),
    ])
    // E-mail em todo aviso (não só como reserva).
    const passagem = await passagemDe(c)
    expect(await repositorioDeEmails(c.d1, c.conta).listar()).toEqual([
      expect.objectContaining({ tipo: 'passagem', chave: `passagem:${passagem!.id}` }),
    ])
  })

  it('pessoal igual ao número conectado: um aviso só, na conversa "Você"', async () => {
    const c = await prepararConta({ whatsappPessoal: BOT })
    const simulado = provedorSimulado(c)
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, br('2026-11-10T10:00')))
    expect(simulado.paraVoce()).toHaveLength(1)
    expect(simulado.paraUsuario()).toHaveLength(1)
  })

  it('o mesmo evento entregue duas vezes não gera dois avisos', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    const agora = br('2026-11-10T10:00')
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, agora))
    const segunda = await tratarPassagemPedida(
      evento(c),
      deps(c, simulado.provedor, agora + 30_000),
    )

    expect(segunda).toMatchObject({ nova: false, lead: 'ja_enviado', usuario: 'ja_enviado' })
    expect(simulado.envios).toHaveLength(3)
    expect(await repositorioDeEmails(c.d1, c.conta).listar()).toHaveLength(1)
    expect(await repositorioDePassagens(c.d1, c.conta).contarPendentes()).toBe(1)
  })

  it('duas entregas ao mesmo tempo também saem uma vez só', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    const agora = br('2026-11-10T10:00')
    await Promise.all([
      tratarPassagemPedida(evento(c), deps(c, simulado.provedor, agora)),
      tratarPassagemPedida(evento(c), deps(c, simulado.provedor, agora + 1)),
    ])
    expect(simulado.paraPessoal()).toHaveLength(1)
    expect(simulado.paraVoce()).toHaveLength(1)
    expect(simulado.paraLead()).toHaveLength(1)
  })

  it('sem WhatsApp pessoal: o aviso vai só para a conversa "Você" (e por e-mail)', async () => {
    const c = await prepararConta({ whatsappPessoal: null })
    const simulado = provedorSimulado(c)
    const agora = br('2026-11-10T10:00')
    const resultado = await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, agora))
    expect(resultado).toMatchObject({ lead: 'enviado', usuario: 'enviado' })
    expect(simulado.paraPessoal()).toHaveLength(0)
    expect(simulado.paraVoce()).toHaveLength(1)
    expect(await passagemDe(c)).toMatchObject({ estado: 'aberta', avisadoEm: agora })
    expect(await repositorioDeEmails(c.d1, c.conta).listar()).toHaveLength(1)
  })

  it('sem pessoal e com a conversa "Você" desligada: sem destino no WhatsApp, fica a plataforma e o e-mail', async () => {
    const c = await prepararConta({ whatsappPessoal: null })
    await desligarChatVoce(c.d1)
    const simulado = provedorSimulado(c)
    const resultado = await tratarPassagemPedida(
      evento(c),
      deps(c, simulado.provedor, br('2026-11-10T10:00')),
    )
    expect(resultado).toMatchObject({ lead: 'enviado', usuario: 'sem_destino' })
    expect(simulado.paraUsuario()).toHaveLength(0)
    expect(await passagemDe(c)).toMatchObject({ estado: 'aberta', avisadoEm: null })
    expect(await repositorioDeEmails(c.d1, c.conta).listar()).toHaveLength(1)
    const [pendente] = await repositorioDePassagens(c.d1, c.conta).listarPendentes(Date.now())
    expect(pendente).toMatchObject({ empresa: 'Padaria Pão Quente', avisoEnviado: false })
  })

  it('conexão caída: registra a passagem sem falhar e sem enviar nada', async () => {
    const c = await prepararConta({ conectada: false })
    const simulado = provedorSimulado(c)
    const resultado = await tratarPassagemPedida(
      evento(c),
      deps(c, simulado.provedor, br('2026-11-10T10:00')),
    )
    expect(resultado).toMatchObject({ nova: true, lead: 'conexao_caida', usuario: 'conexao_caida' })
    expect(simulado.envios).toHaveLength(0)
    const passagem = await passagemDe(c)
    expect(passagem).toMatchObject({
      estado: 'aberta',
      avisadoEm: null,
      leadAvisadoEm: null,
    })

    // T47: o aviso vai por e-mail, uma vez só, mesmo com o evento entregue de novo.
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, br('2026-11-10T10:05')))
    const emails = await repositorioDeEmails(c.d1, c.conta).listar()
    expect(emails).toHaveLength(1)
    expect(emails[0]).toMatchObject({
      tipo: 'passagem',
      chave: `passagem:${passagem!.id}`,
      dados: { passagemId: passagem!.id, empresa: 'Padaria Pão Quente', motivo: evento(c).motivo },
    })
  })

  it('provedor recusa de vez (conexão fechada): não falha e o aviso fica como não enviado', async () => {
    const c = await prepararConta()
    const fechada = new ErroDoProvedor('conexao_fechada', 'fechada', false)
    const simulado = provedorSimulado(c, [fechada, fechada, fechada])
    const resultado = await tratarPassagemPedida(
      evento(c),
      deps(c, simulado.provedor, br('2026-11-10T10:00')),
    )
    expect(resultado).toMatchObject({
      lead: 'recusado_pelo_provedor',
      usuario: 'recusado_pelo_provedor',
    })
    expect(await passagemDe(c)).toMatchObject({ avisadoEm: null, leadAvisadoEm: null })
    // O e-mail sai mesmo com o WhatsApp recusado.
    expect((await repositorioDeEmails(c.d1, c.conta).listar()).map((e) => e.tipo)).toEqual([
      'passagem',
    ])
  })

  it('falha do provedor no aviso ao usuário: lança para a fila repetir, e a nova tentativa não repete o aviso ao lead', async () => {
    const c = await prepararConta()
    const indisponivel = new ErroDoProvedor('indisponivel', 'fora do ar', true, 503)
    // 1º envio (lead) passa; os dois do usuário falham; na nova entrega, só os do usuário saem.
    const simulado = provedorSimulado(c, [null, indisponivel, indisponivel])
    const agora = br('2026-11-10T10:00')

    await expect(tratarPassagemPedida(evento(c), deps(c, simulado.provedor, agora))).rejects.toBe(
      indisponivel,
    )
    expect(await passagemDe(c)).toMatchObject({ leadAvisadoEm: agora, avisadoEm: null })
    expect(simulado.paraLead()).toHaveLength(1)

    const novaTentativa = await tratarPassagemPedida(
      evento(c),
      deps(c, simulado.provedor, agora + 60_000),
    )
    expect(novaTentativa).toMatchObject({ nova: false, lead: 'ja_enviado', usuario: 'enviado' })
    expect(simulado.paraLead()).toHaveLength(1)
    expect(simulado.paraVoce()).toHaveLength(1)
    expect(simulado.paraPessoal()).toHaveLength(1)
  })

  it('um destino falha e o outro recebe: conta como enviado e não repete', async () => {
    const c = await prepararConta()
    const indisponivel = new ErroDoProvedor('indisponivel', 'fora do ar', true, 503)
    // Lead passa; a conversa "Você" falha; o pessoal recebe.
    const simulado = provedorSimulado(c, [null, indisponivel])
    const agora = br('2026-11-10T10:00')
    const resultado = await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, agora))
    expect(resultado).toMatchObject({ usuario: 'enviado' })
    expect(simulado.paraPessoal()).toHaveLength(1)
    expect(await passagemDe(c)).toMatchObject({ avisadoEm: agora })
  })

  it('IA fora do ar: o lead recebe o texto de reserva', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    const dependencias = deps(c, simulado.provedor, br('2026-11-10T10:00'))
    dependencias.criarModelo = () => {
      throw new Error('ANTHROPIC_API_KEY não configurada.')
    }
    await tratarPassagemPedida(evento(c), dependencias)
    expect(simulado.paraLead()[0].texto).toBe(
      'Obrigado pela mensagem! Vou ver isso com atenção e continuo a conversa com você por aqui.',
    )
  })

  it('conversa só com o código opaco (@lid): o aviso ao lead vai pelo JID', async () => {
    const c = await prepararConta()
    await daConta(c.d1, c.conta).atualizar(
      conversas,
      { telefone: null, jid: '123456789012345@lid' },
      eq(conversas.id, c.conversaId),
    )
    const simulado = provedorSimulado(c)
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, br('2026-11-10T10:00')))
    expect(simulado.envios[0].para).toEqual({ jid: '123456789012345@lid' })
  })
})

/** Mensagem do lead recebida na conversa, no horário dado. */
async function mensagemDoLead(c: Cenario, id: string, texto: string, criadoEm: number) {
  await daConta(c.d1, c.conta).inserir(mensagens, {
    id,
    conversaId: c.conversaId,
    autor: 'lead',
    estado: 'recebida',
    texto,
    criadoEm,
  })
}

describe('fala de passagem da decisão (tema 4)', () => {
  const FALA = 'Perfeito, vou montar a proposta com o cardápio e te mando por aqui.'

  it('o lead recebe a fala que a decisão escreveu, sem IA, e o evento repetido não manda outra', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    const agora = br('2026-11-10T10:00')
    // Como a resposta do bot deixa a fala antes de publicar `passagem.pedida`.
    await repositorioDeConversas(c.d1, c.conta).prepararEnvio(
      c.conversaId,
      { id: idDaFalaDePassagem('msg-do-lead'), autor: 'bot', texto: FALA },
      agora,
    )
    const dependencias = deps(c, simulado.provedor, agora, [])

    await tratarPassagemPedida(evento(c), dependencias)
    await tratarPassagemPedida(evento(c), { ...dependencias, agora: agora + 30_000 })

    expect(simulado.paraLead().map((e) => e.texto)).toEqual([FALA])
    const gravadas = await repositorioDeConversas(c.d1, c.conta).mensagensDaConversa(c.conversaId)
    expect(gravadas.filter((m) => m.autor !== 'lead')).toEqual([
      expect.objectContaining({
        id: idDaFalaDePassagem('msg-do-lead'),
        autor: 'bot',
        estado: 'enviada',
      }),
    ])
  })

  it('sem a fala, a reserva da IA lê a conversa inteira', async () => {
    const c = await prepararConta()
    for (let i = 0; i < 10; i++)
      await mensagemDoLead(c, `antiga-${i}`, `mensagem antiga número ${i}`, 3 + i)
    const simulado = provedorSimulado(c)
    const modelo = modeloSimulado([AVISO_DA_IA])
    await tratarPassagemPedida(evento(c), {
      ...deps(c, simulado.provedor, br('2026-11-10T10:00')),
      criarModelo: () => modelo,
    })
    expect(simulado.paraLead().map((e) => e.texto)).toEqual([AVISO_DA_IA])
    expect(modelo.pedidos[0].sistema).toContain('Quanto fica um site com cardápio?')
    expect(modelo.pedidos[0].sistema).toContain('mensagem antiga número 9')
  })
})

describe('resumo do lead e ficha no aviso (tema 8)', () => {
  const RESUMO = [
    'Padaria em Campinas, nota 4,6 no Google.',
    'Quer um site com cardápio e disse que quer fechar.',
    'Mande a proposta com o cardápio para fechar.',
  ].join('\n')

  async function comFicha(c: Cenario) {
    await daConta(c.d1, c.conta).atualizar(
      leads,
      { nota: 4.6, avaliacoes: 58, mapsUrl: 'https://maps.google.com/?cid=7' },
      eq(leads.telefone, LEAD),
    )
  }

  it('a IA escreve o resumo uma vez; WhatsApp e e-mail levam a ficha e o resumo', async () => {
    const c = await prepararConta()
    await comFicha(c)
    const simulado = provedorSimulado(c)
    const agora = br('2026-11-10T10:00')
    // Resumo e aviso ao lead saem em paralelo: o modelo responde pelo pedido.
    const modelo = modeloSimulado(
      Array.from(
        { length: 4 },
        () => (p: { sistema: string }) =>
          p.sistema.includes('Escreva um resumo') ? RESUMO : AVISO_DA_IA,
      ),
    )
    const dependencias = {
      ...deps(c, simulado.provedor, agora),
      criarModelo: () => modelo,
      gerarResumo: gerarResumoDaPassagem,
    }

    await tratarPassagemPedida(evento(c), dependencias)
    await tratarPassagemPedida(evento(c), { ...dependencias, agora: agora + 30_000 })

    expect(modelo.pedidos.filter((p) => p.sistema.includes('Escreva um resumo'))).toHaveLength(1)
    expect((await passagemDe(c))?.resumoDoLead).toBe(RESUMO)
    const aviso = simulado.paraPessoal()[0].texto
    expect(aviso).toContain(
      'Padaria Pão Quente (Campinas)\nPadaria · nota 4,6 (58 avaliações)\nMaps: https://maps.google.com/?cid=7',
    )
    expect(aviso).toContain(`Resumo:\n${RESUMO}`)
    const [email] = await repositorioDeEmails(c.d1, c.conta).listar()
    expect(email.dados).toMatchObject({
      resumoDoLead: RESUMO,
      ficha: { ramo: 'Padaria', nota: 4.6, mapsUrl: 'https://maps.google.com/?cid=7' },
    })
    // O modelo do e-mail monta o mesmo texto do WhatsApp com a ficha e o resumo.
    const { texto } = montarEmail('passagem', email.dados, {
      siteUrl: 'https://pj-closer.teste',
      agora,
    })
    expect(texto).toContain('Padaria · nota 4,6 (58 avaliações)')
    expect(texto).toContain(`Resumo:\n${RESUMO}`)
  })

  it('IA demorada: o aviso sai no prazo, sem o resumo', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    await tratarPassagemPedida(evento(c), {
      ...deps(c, simulado.provedor, br('2026-11-10T10:00')),
      gerarResumo: () => new Promise<string | null>(() => {}),
      prazoDoResumoMs: 20,
    })
    expect(simulado.paraPessoal()[0].texto).toContain('Resumo: Quer fechar um site com cardápio.')
    expect((await passagemDe(c))?.resumoDoLead).toBeNull()
  })
})

describe('reforço do aviso com mensagem nova do lead', () => {
  it('avisa na hora, uma vez por mensagem, e no máximo um a cada 15 minutos', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    const inicio = br('2026-11-10T10:00')
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, inicio))
    const avisosIniciais = simulado.paraUsuario().length

    // Dentro dos 15 minutos do aviso da passagem: sem reforço.
    await mensagemDoLead(c, 'nova-1', 'Alguém aí?', inicio + 5 * 60_000)
    const reforcar = (mensagemId: string, agora: number) =>
      reforcarAvisoDePassagem(deps(c, simulado.provedor, agora), {
        contaId: c.conta,
        conversaId: c.conversaId,
        mensagemId,
      })
    expect(await reforcar('nova-1', inicio + 5 * 60_000)).toBe('dentro_do_intervalo')

    // Passados os 15 minutos: reforço pelos mesmos canais (WhatsApp e e-mail).
    const depois = inicio + INTERVALO_DO_REFORCO_MS + 60_000
    await mensagemDoLead(c, 'nova-2', 'Preciso do orçamento hoje.', depois)
    expect(await reforcar('nova-2', depois)).toBe('enviado')
    const reforcos = simulado.paraUsuario().slice(avisosIniciais)
    expect(reforcos).toHaveLength(2)
    expect(reforcos[0].texto).toContain('mandou mensagem nova')
    expect(reforcos[0].texto).not.toContain('lembrete')

    // Evento repetido da mesma mensagem: não avisa de novo.
    expect(await reforcar('nova-2', depois + 10_000)).toBe('ja_enviado')
    // Outra mensagem logo depois do reforço: dentro do intervalo.
    await mensagemDoLead(c, 'nova-3', 'Oi?', depois + 2 * 60_000)
    expect(await reforcar('nova-3', depois + 2 * 60_000)).toBe('dentro_do_intervalo')
    expect(simulado.paraUsuario().slice(avisosIniciais)).toHaveLength(2)
    expect(simulado.paraLead()).toHaveLength(1)

    const emails = await repositorioDeEmails(c.d1, c.conta).listar()
    expect(emails.map((e) => e.chave)).toContain(
      `passagem:${(await passagemDe(c))!.id}:reforco:nova-2`,
    )
  })

  it('o usuário já respondeu: sem reforço', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    const inicio = br('2026-11-10T10:00')
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, inicio))
    await daConta(c.d1, c.conta).atualizar(
      conversas,
      { precisaDoUsuario: false },
      eq(conversas.id, c.conversaId),
    )
    const depois = inicio + INTERVALO_DO_REFORCO_MS + 60_000
    await mensagemDoLead(c, 'nova', 'E aí?', depois)
    expect(
      await reforcarAvisoDePassagem(deps(c, simulado.provedor, depois), {
        contaId: c.conta,
        conversaId: c.conversaId,
        mensagemId: 'nova',
      }),
    ).toBe('sem_passagem_aberta')
  })
})

describe('evento passagem.devolvida', () => {
  it('encerra a passagem', async () => {
    const c = await prepararConta()
    const simulado = provedorSimulado(c)
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, br('2026-11-10T10:00')))
    const devolvida = await tratarPassagemDevolvida(
      { tipo: 'passagem.devolvida', contaId: c.conta, conversaId: c.conversaId },
      { d1: c.d1, agora: br('2026-11-10T11:00') },
    )
    expect(devolvida).toMatchObject({ estado: 'devolvida' })
    expect(await passagemDe(c)).toBeNull()
  })
})

describe('lembretes', () => {
  // Banco só com a conta do teste: a rotina de lembretes varre as passagens abertas de todas as
  // contas, e as 12 deixadas pelos testes de `passagem.pedida` venciam junto, com e-mail e envio
  // cada uma. Era a maior parte do tempo do primeiro teste daqui e passava dos 5 s na VPS (#179).
  beforeEach(() => apagarContasDeTeste())

  /** Roda a rotina e devolve só o que ela fez com a passagem do cenário. */
  async function rodar(c: Cenario, simulado: ReturnType<typeof provedorSimulado>, agora: number) {
    const passagem = await passagemDe(c)
    const tratados = await enviarLembretes(deps(c, simulado.provedor, agora))
    return tratados.filter((t) => t.passagemId === passagem?.id)
  }

  async function comPassagem(em: number, opcoes?: Parameters<typeof prepararConta>[0]) {
    const c = await prepararConta(opcoes)
    const simulado = provedorSimulado(c)
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, em))
    simulado.envios.length = 0
    return { c, simulado }
  }

  it('lembrete de 2 horas e do dia seguinte; depois, mais nenhum', async () => {
    const inicio = br('2026-11-10T10:00')
    const { c, simulado } = await comPassagem(inicio)

    expect(await rodar(c, simulado, br('2026-11-10T11:59'))).toEqual([])
    expect(await rodar(c, simulado, br('2026-11-10T12:00'))).toEqual([
      expect.objectContaining({ lembrete: 'lembrete_2h', resultado: 'enviado' }),
    ])
    expect(simulado.envios.map((e) => e.para)).toEqual([{ telefone: BOT }, { telefone: PESSOAL }])
    expect(simulado.envios[0].texto).toContain('esperando há 2 h')
    expect(simulado.envios[0].texto).toContain('(lembrete 2 de 3)')
    expect(await rodar(c, simulado, br('2026-11-10T12:05'))).toEqual([])

    expect(await rodar(c, simulado, br('2026-11-11T09:59'))).toEqual([])
    expect(await rodar(c, simulado, br('2026-11-11T10:00'))).toEqual([
      expect.objectContaining({ lembrete: 'lembrete_dia_seguinte', resultado: 'enviado' }),
    ])
    expect(simulado.envios[2].texto).toContain('(lembrete 3 de 3)')

    expect(await rodar(c, simulado, br('2026-11-12T10:00'))).toEqual([])
    expect(await rodar(c, simulado, br('2026-11-15T10:00'))).toEqual([])
    expect(simulado.envios).toHaveLength(4)
    // Cada lembrete também vai por e-mail, com chave própria.
    const passagem = await passagemDe(c)
    expect((await repositorioDeEmails(c.d1, c.conta).listar()).map((e) => e.chave).sort()).toEqual(
      [
        `passagem:${passagem!.id}`,
        `passagem:${passagem!.id}:lembrete_2h`,
        `passagem:${passagem!.id}:lembrete_dia_seguinte`,
      ].sort(),
    )
  })

  it('lembrete que cairia de madrugada espera as 8h', async () => {
    const { c, simulado } = await comPassagem(br('2026-11-10T23:30'))
    // 2 horas depois seria 1h30 da manhã.
    expect(await rodar(c, simulado, br('2026-11-11T01:30'))).toEqual([])
    expect(await rodar(c, simulado, br('2026-11-11T07:59'))).toEqual([])
    expect(await rodar(c, simulado, br('2026-11-11T08:00'))).toEqual([
      expect.objectContaining({ lembrete: 'lembrete_2h', resultado: 'enviado' }),
    ])
    // O do dia seguinte (23h30 do dia 11) também passa para as 8h do dia 12.
    expect(await rodar(c, simulado, br('2026-11-11T23:30'))).toEqual([])
    expect(await rodar(c, simulado, br('2026-11-12T08:00'))).toEqual([
      expect.objectContaining({ lembrete: 'lembrete_dia_seguinte', resultado: 'enviado' }),
    ])
    expect(simulado.envios).toHaveLength(4)
  })

  it('passagem assumida antes do lembrete não gera lembrete', async () => {
    const { c, simulado } = await comPassagem(br('2026-11-10T10:00'))
    await repositorioDePassagens(c.d1, c.conta).assumir(c.conversaId, br('2026-11-10T11:00'))
    expect(await rodar(c, simulado, br('2026-11-10T12:00'))).toEqual([])
    expect(await rodar(c, simulado, br('2026-11-11T10:00'))).toEqual([])
    expect(simulado.envios).toHaveLength(0)
  })

  it('usuário respondeu (mensagem humana zerou precisaDoUsuario): sem lembrete e passagem assumida', async () => {
    const { c, simulado } = await comPassagem(br('2026-11-10T10:00'))
    await daConta(c.d1, c.conta).atualizar(
      conversas,
      { precisaDoUsuario: false },
      eq(conversas.id, c.conversaId),
    )
    expect(await rodar(c, simulado, br('2026-11-10T12:00'))).toEqual([])
    expect(simulado.envios).toHaveLength(0)
    expect(await passagemDe(c)).toMatchObject({ estado: 'assumida' })
  })

  it('nova entrega depois que o usuário já respondeu não avisa de novo', async () => {
    const c = await prepararConta()
    const indisponivel = new ErroDoProvedor('indisponivel', 'fora do ar', true, 503)
    const simulado = provedorSimulado(c, [null, indisponivel, indisponivel])
    const agora = br('2026-11-10T10:00')
    await expect(tratarPassagemPedida(evento(c), deps(c, simulado.provedor, agora))).rejects.toBe(
      indisponivel,
    )
    await daConta(c.d1, c.conta).atualizar(
      conversas,
      { precisaDoUsuario: false },
      eq(conversas.id, c.conversaId),
    )
    const novaTentativa = await tratarPassagemPedida(
      evento(c),
      deps(c, simulado.provedor, agora + 60_000),
    )
    expect(novaTentativa).toMatchObject({ lead: 'ja_enviado', usuario: 'passagem_fechada' })
    expect(simulado.paraUsuario()).toHaveLength(0)
  })

  it('sem destino no WhatsApp, o lembrete conta como dado e vai só por e-mail', async () => {
    const { c, simulado } = await comPassagem(br('2026-11-10T10:00'), { whatsappPessoal: null })
    await desligarChatVoce(c.d1)
    expect(await rodar(c, simulado, br('2026-11-10T12:00'))).toEqual([
      expect.objectContaining({ lembrete: 'lembrete_2h', resultado: 'sem_destino' }),
    ])
    expect(await rodar(c, simulado, br('2026-11-10T12:05'))).toEqual([])
    expect(simulado.envios).toHaveLength(0)
    expect(await repositorioDeEmails(c.d1, c.conta).listar()).toHaveLength(2)
  })

  it('falha do provedor no lembrete: tenta de novo na rodada seguinte', async () => {
    const c = await prepararConta()
    const indisponivel = new ErroDoProvedor('indisponivel', 'fora do ar', true, 503)
    // Lead, "Você" e pessoal passam; os dois envios do lembrete falham na primeira rodada.
    const simulado = provedorSimulado(c, [null, null, null, indisponivel, indisponivel])
    await tratarPassagemPedida(evento(c), deps(c, simulado.provedor, br('2026-11-10T10:00')))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await rodar(c, simulado, br('2026-11-10T12:00'))).toEqual([
      expect.objectContaining({ lembrete: 'lembrete_2h', resultado: 'falhou' }),
    ])
    expect(await rodar(c, simulado, br('2026-11-10T12:05'))).toEqual([
      expect.objectContaining({ lembrete: 'lembrete_2h', resultado: 'enviado' }),
    ])
    expect(simulado.paraPessoal()).toHaveLength(2) // aviso inicial + um lembrete
    expect(simulado.paraVoce()).toHaveLength(2)
  })
})

describe('horários dos lembretes', () => {
  it('8h às 20h de Brasília', () => {
    expect(dentroDoHorarioDeLembrete(br('2026-11-10T07:59'))).toBe(false)
    expect(dentroDoHorarioDeLembrete(br('2026-11-10T08:00'))).toBe(true)
    expect(dentroDoHorarioDeLembrete(br('2026-11-10T19:59'))).toBe(true)
    expect(dentroDoHorarioDeLembrete(br('2026-11-10T20:00'))).toBe(false)
  })

  it('rotina parada: se os dois venceram, sai só o do dia seguinte', () => {
    const passagem = {
      criadoEm: br('2026-11-10T10:00'),
      lembrete2hEm: null,
      lembreteDiaSeguinteEm: null,
    }
    expect(lembreteDaVez(passagem, br('2026-11-11T10:00'))).toBe('lembrete_dia_seguinte')
    expect(lembreteDaVez(passagem, br('2026-11-11T21:00'))).toBeNull()
  })
})
