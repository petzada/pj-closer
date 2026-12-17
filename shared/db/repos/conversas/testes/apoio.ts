// Apoio dos testes de conversas e do módulo de avisos: conta com número conectado, perfil revisado
// e um lead; provedor de WhatsApp simulado (nunca chama API real); corpos de aviso do WhatsMiau.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../../contratos/conta'
import {
  ErroDoProvedor,
  type DestinoDoEnvio,
  type EnvioAceito,
  type MidiaBaixada,
  type Presenca,
  type ProvedorWhatsApp,
  type ReferenciaDeMidia,
} from '../../../../contratos/whatsapp'
import { normalizarAviso } from '../../../../whatsapp'
import { bancoDeTeste, criarContaDeTeste } from '../../../testes/isolamento'
import { repositorioDeConexoes } from '../../conexoes/conexoes'
import { repositorioDeContas } from '../../contas/contas'
import { repositorioDeLeads, type Lead } from '../../leads/leads'
import { repositorioDePerfil } from '../../perfil/perfil'
import { repositorioDeReservas } from '../../protecao/protecao'
import { repositorioDeConversas, type Conversa } from '../conversas'
import { vendedorPrincipalDa } from '../../../../contratos/vendedor'

export const T0 = Date.UTC(2026, 10, 11, 13, 0, 0)

/**
 * Celular brasileiro novo a cada chamada (bloqueio e reserva são globais entre os testes). Depois
 * do nono dígito vem 6 a 9: sem o nono, o número continua reconhecível como celular (os fixos
 * começam em 2 a 5).
 */
export function celularNovo(): string {
  const primeiro = 6 + Math.floor(Math.random() * 4)
  const sete = String(Math.floor(Math.random() * 1e7)).padStart(7, '0')
  return `55119${primeiro}${sete}`
}

export interface Cenario {
  d1: D1Database
  contaId: IdConta
  instancia: string
  pessoal: string
  lead: Lead
}

/** Conta pronta: WhatsApp pessoal, número conectado, perfil revisado, um lead reservado. */
export async function prepararCenario(): Promise<Cenario> {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'conversas')
  const instancia = `pj-closer-${contaId}`
  const pessoal = celularNovo()
  await repositorioDeContas(d1, contaId).atualizar({ whatsappPessoal: pessoal }, T0)

  const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
  await conexoes.registrar({ instancia }, T0)
  await conexoes.registrarEstado({ estado: 'conectada', numero: celularNovo() }, T0)

  await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).salvarRevisado(
    {
      nomeDeApresentacao: 'Marcio',
      texto: 'Marcio faz sites para pequenas empresas de São Paulo.',
      precoAPartirDeCentavos: 90_000,
      portfolioUrl: null,
    },
    T0,
  )

  const leads = repositorioDeLeads(d1, contaId)
  const buscaId = await leads.registrarBusca(
    { nicho: 'padaria', cidade: 'São Paulo', semSite: true },
    T0,
  )
  const [lead] = await leads.concluirBusca(
    buscaId,
    { resultadosBrutos: 1, resultadosAproveitaveis: 1, numerosVerificados: 1 },
    [
      {
        lugarId: `lugar-${crypto.randomUUID()}`,
        nome: 'Padaria do Zé',
        telefone: celularNovo(),
        categoria: 'Padaria',
        cidade: 'São Paulo',
        temSite: false,
        classificacaoDeSite: 'sem_site',
        avaliacoes: 40,
        prioridade: 10,
      },
    ],
    T0,
  )
  await repositorioDeReservas(d1).reservar(lead.telefone, contaId, T0)
  return { d1, contaId, instancia, pessoal, lead }
}

export const TEXTO_DA_ABORDAGEM =
  'Oi! Aqui é o assistente do Marcio. Vi a Padaria do Zé no Google Maps e queria mostrar um site.'

/** Abordagem como a campanha faz: abre a conversa, grava pendente, envia e confirma. */
export async function abordar(cenario: Cenario, idProvedor = 'ABORDAGEM-1'): Promise<Conversa> {
  const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
  const conversa = await repo.abrirConversaDoBot(
    {
      leadId: cenario.lead.id,
      campanhaId: null,
      telefone: cenario.lead.telefone,
      nomeDoContato: cenario.lead.nome,
    },
    T0,
  )
  const { mensagem } = await repo.prepararEnvio(
    conversa.id,
    { autor: 'bot', texto: TEXTO_DA_ABORDAGEM, iniciadaPeloBot: true },
    T0,
  )
  await repo.confirmarEnvio(mensagem.id, idProvedor, T0)
  return (await repo.obter(conversa.id)) as Conversa
}

export interface ProvedorSimulado extends ProvedorWhatsApp {
  textos: { instancia: string; para: DestinoDoEnvio; texto: string }[]
  presencas: { para: DestinoDoEnvio; presenca: Presenca; duracaoMs?: number }[]
  midias: ReferenciaDeMidia[]
  /** As próximas `n` chamadas de envio falham como provedor fora do ar. */
  falharEnvios(n: number): void
  /** Roda durante o "digitando" (para simular o usuário assumindo nesse meio-tempo). */
  aoDigitar?: () => Promise<void>
}

export function provedorSimulado(): ProvedorSimulado {
  let falhas = 0
  let sequencia = 0
  const naoUsado = async (): Promise<never> => {
    throw new Error('não usado nos testes')
  }
  const provedor: ProvedorSimulado = {
    nome: 'whatsmiau',
    textos: [],
    presencas: [],
    midias: [],
    falharEnvios(n) {
      falhas = n
    },
    criarConexao: naoUsado,
    removerConexao: naoUsado,
    obterQr: naoUsado,
    estadoDaConexao: naoUsado,
    verificarNumeros: naoUsado,
    normalizarAviso,
    async enviarTexto(instancia, envio): Promise<EnvioAceito> {
      if (falhas > 0) {
        falhas -= 1
        throw new ErroDoProvedor('indisponivel', 'WhatsMiau fora do ar', true, 503)
      }
      sequencia += 1
      provedor.textos.push({ instancia, para: envio.para, texto: envio.texto })
      return { idProvedor: `ENVIADA-${sequencia}` }
    },
    async enviarPresenca(_instancia, envio) {
      provedor.presencas.push(envio)
      await provedor.aoDigitar?.()
    },
    async baixarMidia(_instancia, midia): Promise<MidiaBaixada> {
      provedor.midias.push(midia)
      return { bytes: new Uint8Array([1, 2, 3, 4]).buffer, tipoMime: 'audio/ogg' }
    },
  }
  return provedor
}

/** Corpo de aviso `messages.upsert` do WhatsMiau. */
export function avisoDeMensagem(opcoes: {
  instancia: string
  id: string
  remoteJid: string
  fromMe?: boolean
  horario?: number
  conteudo?: Record<string, unknown>
  chave?: Record<string, unknown>
  extra?: Record<string, unknown>
}) {
  return {
    event: 'messages.upsert',
    instance: opcoes.instancia,
    date_time: new Date(opcoes.horario ?? T0).toISOString(),
    data: {
      key: {
        id: opcoes.id,
        fromMe: opcoes.fromMe ?? false,
        remoteJid: opcoes.remoteJid,
        ...opcoes.chave,
      },
      pushName: 'Zé',
      message: opcoes.conteudo ?? { conversation: 'oi' },
      messageTimestamp: Math.floor((opcoes.horario ?? T0) / 1000),
      ...opcoes.extra,
    },
  }
}

export const jidDe = (telefone: string) => `${telefone}@s.whatsapp.net`
