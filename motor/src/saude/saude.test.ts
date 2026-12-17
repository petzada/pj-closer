import type { D1Database, ExecutionContext } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import { partesDoAvisoDeProtecao } from '../../../shared/aviso-de-protecao'
import type { EmailParaEnviar } from '../../../shared/contratos/email'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import { ErroDoProvedor, type EstadoNoProvedor } from '../../../shared/contratos/whatsapp'
import { eq } from 'drizzle-orm'
import { daConta, global } from '../../../shared/db/dono'
import {
  avisosAoFundador,
  conexoes as conexoesDaConta,
  conversas,
  eventosDeSaude,
  leads,
  mensagens,
} from '../../../shared/db/esquema'
import { repositorioDeEnvio } from '../../../shared/db/repos/campanhas/envio'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import {
  apagarContasDeTeste,
  bancoDeTeste,
  criarContaDeTeste,
} from '../../../shared/db/testes/isolamento'
import { repositorioDeSaude, resumoDeSaude } from '../../../shared/db/repos/saude/saude'
import { enviarEmailsPendentes } from '../../../shared/email/envio'

import { br } from '../../../shared/regras/testes/apoio'
import type { Ambiente } from '../ambiente'
import { modulo } from '.'
import {
  avisarPeloWhatsApp,
  enviarAvisoDeProtecao,
  textoDoAvisoDeProtecao,
} from './aviso-ao-usuario'
import {
  avaliarConta,
  avisarQuedasSemVolta,
  conferirConexaoNoProvedor,
  conferirConexoesNoProvedor,
  conferirNumero,
  CONSULTAS_DE_CONEXAO_POR_ROTINA,
  ESPERA_DO_AVISO_DE_QUEDA_MS,
  ESPERAS_DO_D1_SOBRECARREGADO_MS,
  rotinaDeSaude,
  tratarMudancaDeConexao,
} from './monitor'
import { classificarQueda, codigoDaQueda } from './queda'
import {
  abordar,
  abordarVarias,
  estadoDe,
  eventosDe,
  NUMERO_A,
  NUMERO_B,
  prepararConta,
  type CenarioDeSaude,
} from './testes/apoio'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { conectarVendedor, criarAdicional } from '../../../shared/vendedores/testes/apoio'

/** Metade do limite da fase 1 (arredondada para cima): o limite com que a conta volta de uma pausa. */
const METADE = 15
/** Quanto o limite reduzido sobe por dia de calendário na fase 1. */
const PASSO = 3

/** Segunda-feira, 10h em Brasília. */
const T0 = br('2026-11-09T10:00')

const avaliar = (c: CenarioDeSaude, agora: number) => avaliarConta(c.d1, c.contaId, agora)

it('registra o limite diário no D1 uma vez por dia de Brasília', async () => {
  const c = await prepararConta(T0)
  for (let dia = 0; dia <= 6; dia++) {
    const agora = T0 + dia * DIA_MS
    await avaliar(c, agora)
    await avaliar(c, agora + MINUTO_MS)
    expect((await estadoDe(c))?.limitePorSaude).toBe(Math.min(40, 30 + 10 * Math.floor(dia / 3)))
    await abordarVarias(c, agora + HORA_MS, 1, 'resposta')
  }
})

const queda = (c: CenarioDeSaude, motivo: string | null) =>
  ({
    tipo: 'conexao.mudou',
    contaId: c.contaId,
    conexaoId: c.conexaoId,
    estado: 'desconectada',
    motivo,
  }) as const

/** Faz a conexão cair como a entrada de avisos faz: grava o estado e depois publica o evento. */
async function derrubar(c: CenarioDeSaude, motivo: string | null, agora: number) {
  await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).registrarEstado(
    { estado: 'desconectada', motivo },
    agora,
  )
  return tratarMudancaDeConexao(c.d1, queda(c, motivo), agora)
}

async function reconectar(c: CenarioDeSaude, numero: string | null, agora: number) {
  await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).registrarEstado(
    { estado: 'conectada', numero },
    agora,
  )
  return tratarMudancaDeConexao(
    c.d1,
    {
      tipo: 'conexao.mudou',
      contaId: c.contaId,
      conexaoId: c.conexaoId,
      estado: 'conectada',
      motivo: null,
    },
    agora,
  )
}

describe('aviso ao usuário na pausa de proteção (TS6)', () => {
  const PESSOAL = '5511977776666'
  const SITE = 'https://pjcloser.com/'

  function canal(c: CenarioDeSaude, falhar = false) {
    const enviados: { instancia: string; para: unknown; texto: string }[] = []
    const avisar = avisarPeloWhatsApp({
      d1: c.d1,
      siteUrl: SITE,
      provedor: () => ({
        async enviarTexto(instancia, envio) {
          if (falhar) throw new Error('WhatsMiau fora do ar')
          enviados.push({ instancia, para: envio.para, texto: envio.texto })
          return { idProvedor: null }
        },
      }),
    })
    return { enviados, avisar }
  }

  async function comPessoal(c: CenarioDeSaude) {
    await repositorioDeContas(c.d1, c.contaId).atualizar({ whatsappPessoal: PESSOAL }, T0)
  }

  it('avisa uma vez na pausa e uma vez na volta, no WhatsApp pessoal, pelo número do bot', async () => {
    const c = await prepararConta(T0)
    await comPessoal(c)
    const { enviados, avisar } = canal(c)
    const t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliarConta(c.d1, c.contaId, t, avisar)
    await avaliarConta(c.d1, c.contaId, t + HORA_MS, avisar)
    expect(enviados).toHaveLength(1)
    expect(enviados[0]).toMatchObject({
      instancia: `inst-${c.contaId}`,
      para: { telefone: PESSOAL },
    })
    expect(enviados[0].texto).toMatch(/pausamos/)
    expect(enviados[0].texto).toMatch(/24 horas/)
    expect(enviados[0].texto).toMatch(/ritmo menor/)
    expect(enviados[0].texto).toContain('https://pjcloser.com/conta')

    await avaliarConta(c.d1, c.contaId, t + DIA_MS, avisar)
    await avaliarConta(c.d1, c.contaId, t + DIA_MS + HORA_MS, avisar)
    expect(enviados).toHaveLength(2)
    expect(enviados[1].texto).toMatch(/voltaram/)
    expect(enviados[1].texto).toMatch(new RegExp(`até ${METADE} por dia`))
  })

  it('pausa por silêncio explica o silêncio', async () => {
    const c = await prepararConta(T0)
    await comPessoal(c)
    const { enviados, avisar } = canal(c)
    const t = await abordarVarias(c, T0, 60)
    await avaliarConta(c.d1, c.contaId, t, avisar)
    expect(enviados).toHaveLength(1)
    expect(enviados[0].texto).toMatch(/nenhuma empresa respondeu/)
  })

  it('sem WhatsApp pessoal, com a conexão caída ou com o provedor fora do ar: não falha', async () => {
    const semPessoal = await prepararConta(T0)
    const primeiro = canal(semPessoal)
    let t = await abordarVarias(semPessoal, T0, 5, 'recusa')
    await avaliarConta(semPessoal.d1, semPessoal.contaId, t, primeiro.avisar)
    expect(primeiro.enviados).toEqual([])
    expect((await estadoDe(semPessoal))?.pausado).toBe(true)
    expect(
      await enviarAvisoDeProtecao(
        { d1: semPessoal.d1, siteUrl: SITE, provedor: () => ({}) as never },
        semPessoal.contaId,
        { tipo: 'pausa', motivo: 'recusas' },
      ),
    ).toBe('sem_whatsapp_pessoal')

    const caida = await prepararConta(T0)
    await comPessoal(caida)
    await repositorioDeConexoes(
      caida.d1,
      caida.contaId,
      vendedorPrincipalDa(caida.contaId),
    ).registrarEstado({ estado: 'desconectada', motivo: '408: tempo esgotado' }, T0)
    expect(
      await enviarAvisoDeProtecao(
        { d1: caida.d1, siteUrl: SITE, provedor: () => ({}) as never },
        caida.contaId,
        { tipo: 'pausa', motivo: 'silencio' },
      ),
    ).toBe('conexao_caida')

    const foraDoAr = await prepararConta(T0)
    await comPessoal(foraDoAr)
    const falho = canal(foraDoAr, true)
    t = await abordarVarias(foraDoAr, T0, 5, 'recusa')
    await expect(avaliarConta(foraDoAr.d1, foraDoAr.contaId, t, falho.avisar)).resolves.toBe(
      undefined,
    )
    expect((await estadoDe(foraDoAr))?.motivoDaPausa).toBe('recusas')
  })

  describe('sem o WhatsApp pessoal, o aviso sai por e-mail', () => {
    const naFila = async (c: CenarioDeSaude) =>
      (await repositorioDeEmails(c.d1, c.contaId).listar()).filter(
        (e) => e.tipo === 'protecao_do_numero',
      )

    /** Roda o envio da fila com um provedor simulado e devolve os e-mails desta conta. */
    async function enviarFila(c: CenarioDeSaude, agora: number) {
      const enviados: EmailParaEnviar[] = []
      await enviarEmailsPendentes({
        d1: c.d1,
        siteUrl: SITE,
        agora,
        provedor: () => ({
          async enviar(email) {
            enviados.push(email)
            return { idNoProvedor: null }
          },
        }),
      })
      return enviados.filter((e) => e.para === `${c.contaId}@teste.invalid`)
    }

    it('conta sem WhatsApp pessoal: um e-mail na pausa e um na volta, com o texto do aviso', async () => {
      const c = await prepararConta(T0)
      const { enviados, avisar } = canal(c)
      const t = await abordarVarias(c, T0, 5, 'recusa')
      await avaliarConta(c.d1, c.contaId, t, avisar)
      await avaliarConta(c.d1, c.contaId, t + HORA_MS, avisar)
      expect(enviados).toEqual([])
      expect(await naFila(c)).toMatchObject([
        {
          chave: `protecao:pausa:${t}`,
          dados: { protecao: { tipo: 'pausa', motivo: 'recusas' } },
          estado: 'pendente',
          enviarAPartirDe: t,
        },
      ])

      const [email, ...outros] = await enviarFila(c, t + MINUTO_MS)
      expect(outros).toEqual([])
      expect(email.assunto).toBe(
        'PJ Closer: pausamos as mensagens novas para proteger o seu número',
      )
      expect(email.texto).toMatch(/pediram para não receber mais contato/)
      expect(email.texto).toMatch(/voltam sozinhos em 24 horas, num ritmo menor/)
      expect(email.texto).toContain('https://pjcloser.com/conta')
      expect(email.texto).not.toContain('*')
      // tudo o que o WhatsApp diria está no e-mail
      const { paragrafos } = partesDoAvisoDeProtecao({ tipo: 'pausa', motivo: 'recusas' }, SITE)
      for (const paragrafo of paragrafos) expect(email.texto).toContain(paragrafo)
      // já saiu: a fila não manda de novo
      expect(await enviarFila(c, t + 2 * MINUTO_MS)).toEqual([])

      await avaliarConta(c.d1, c.contaId, t + DIA_MS, avisar)
      await avaliarConta(c.d1, c.contaId, t + DIA_MS + HORA_MS, avisar)
      expect((await naFila(c)).map((e) => e.chave)).toEqual([
        `protecao:pausa:${t}`,
        `protecao:retomada:${t + DIA_MS}`,
      ])
      const [volta] = await enviarFila(c, t + DIA_MS + MINUTO_MS)
      expect(volta.assunto).toBe('PJ Closer: as mensagens novas voltaram')
      expect(volta.texto).toMatch(new RegExp(`até ${METADE} por dia`))
    })

    it('a mesma mudança avisada duas vezes vira um e-mail só', async () => {
      const c = await prepararConta(T0)
      const deps = { d1: c.d1, siteUrl: SITE, provedor: () => ({}) as never }
      const mudanca = { tipo: 'pausa', motivo: 'silencio' } as const
      expect(await enviarAvisoDeProtecao(deps, c.contaId, mudanca, T0)).toBe('sem_whatsapp_pessoal')
      expect(await enviarAvisoDeProtecao(deps, c.contaId, mudanca, T0)).toBe('sem_whatsapp_pessoal')
      expect(await naFila(c)).toHaveLength(1)
      // outra pausa, em outro instante, é outro aviso
      await enviarAvisoDeProtecao(deps, c.contaId, mudanca, T0 + 3 * DIA_MS)
      expect(await naFila(c)).toHaveLength(2)
    })

    it('WhatsApp pessoal igual ao número conectado, ou conexão caída: e-mail', async () => {
      const mesmo = await prepararConta(T0)
      await repositorioDeContas(mesmo.d1, mesmo.contaId).atualizar(
        { whatsappPessoal: NUMERO_A },
        T0,
      )
      const doMesmo = canal(mesmo)
      await doMesmo.avisar(mesmo.contaId, { tipo: 'pausa', motivo: 'recusas' }, T0)
      expect(doMesmo.enviados).toEqual([])
      expect(await naFila(mesmo)).toHaveLength(1)

      const caida = await prepararConta(T0)
      await comPessoal(caida)
      await repositorioDeConexoes(
        caida.d1,
        caida.contaId,
        vendedorPrincipalDa(caida.contaId),
      ).registrarEstado({ estado: 'desconectada', motivo: '408: tempo esgotado' }, T0)
      const daCaida = canal(caida)
      await daCaida.avisar(caida.contaId, { tipo: 'retomada', limiteDoDia: 5 }, T0)
      expect(daCaida.enviados).toEqual([])
      expect(await naFila(caida)).toMatchObject([{ chave: `protecao:retomada:${T0}` }])
    })

    it('aviso que saiu no WhatsApp pessoal não gera e-mail', async () => {
      const c = await prepararConta(T0)
      await comPessoal(c)
      const { enviados, avisar } = canal(c)
      await avisar(c.contaId, { tipo: 'pausa', motivo: 'recusas' }, T0)
      expect(enviados).toHaveLength(1)
      expect(await naFila(c)).toEqual([])
    })

    it('restrição do WhatsApp (erro 463) recusada também no aviso: segue por e-mail', async () => {
      const c = await prepararConta(T0)
      await comPessoal(c)
      const mudanca = { tipo: 'restricao', repetida: false, horas: 6 } as const
      const resultado = await enviarAvisoDeProtecao(
        {
          d1: c.d1,
          siteUrl: SITE,
          provedor: () => ({
            async enviarTexto() {
              throw new ErroDoProvedor('restricao_de_envio', 'erro 463', false, 500)
            },
          }),
        },
        c.contaId,
        mudanca,
        T0,
      )
      expect(resultado).toBe('restricao')
      expect(await naFila(c)).toMatchObject([{ chave: `protecao:restricao:${T0}` }])
      const [email] = await enviarFila(c, T0 + MINUTO_MS)
      expect(email.assunto).toBe(
        'PJ Closer: o WhatsApp não está deixando o seu número começar conversas novas agora',
      )
      expect(email.texto).toMatch(/cerca de 6 horas/)
      expect(email.texto).toContain('https://pjcloser.com/numero')
    })
  })

  it('texto em linguagem de leigo, sem link quando o endereço da plataforma falta', () => {
    const texto = textoDoAvisoDeProtecao({ tipo: 'pausa', motivo: 'recusas' }, undefined)
    expect(texto).toContain('Conta, na plataforma')
    expect(texto).not.toMatch(/undefined|null/)
    expect(textoDoAvisoDeProtecao({ tipo: 'retomada', limiteDoDia: null }, SITE)).toMatch(
      /num ritmo menor\./,
    )
  })
})

/** Avisos de pausa ao fundador desta conta (a fila é global no banco de teste). */
async function avisosDaPausa(c: { d1: D1Database; contaId: string }) {
  const todos = await global(c.d1).selecionar(avisosAoFundador)
  return todos.filter((a) => a.chave.startsWith(`pausa:${c.contaId}:`))
}

describe('pausa automática', () => {
  it('recusa alta: 5 recusas nas últimas 30 abordagens pausam com o motivo e a metade do limite', async () => {
    const c = await prepararConta(T0)
    let t = await abordarVarias(c, T0, 25)
    t = await abordarVarias(c, t, 5, 'recusa')
    await avaliar(c, t)

    expect(await estadoDe(c)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'recusas',
      pausadoEm: t,
      limiteReduzido: METADE,
    })
    const [pausa] = await eventosDe(c, 'pausa')
    expect(pausa.detalhe).toEqual({
      motivo: 'recusas',
      limiteReduzido: METADE,
      fimPrevisto: t + DIA_MS,
    })
  })

  it('exatamente no limiar: 4 recusas não pausam; a 5ª pausa; recusa fora das últimas 30 não conta', async () => {
    const c = await prepararConta(T0)
    let t = await abordarVarias(c, T0, 1, 'recusa')
    t = await abordarVarias(c, t, 26)
    t = await abordarVarias(c, t, 4, 'recusa')
    // 31 abordagens: a 1ª recusa ficou fora da janela de 30
    await avaliar(c, t)
    expect(await estadoDe(c)).toMatchObject({ pausado: false, limiteReduzido: null })

    t = await abordarVarias(c, t, 1, 'recusa')
    await avaliar(c, t)
    expect(await estadoDe(c)).toMatchObject({ pausado: true, motivoDaPausa: 'recusas' })
  })

  it('silêncio: 59 abordagens sem resposta não pausam; a 60ª pausa por silêncio', async () => {
    const c = await prepararConta(T0)
    let t = await abordarVarias(c, T0, 59)
    await avaliar(c, t)
    expect((await estadoDe(c))?.pausado).toBe(false)

    t = await abordarVarias(c, t, 1)
    await avaliar(c, t)
    expect(await estadoDe(c)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'silencio',
      limiteReduzido: METADE,
    })
  })

  it('uma resposta nas últimas 60 quebra o silêncio', async () => {
    const c = await prepararConta(T0)
    let t = await abordarVarias(c, T0, 1, 'resposta')
    t = await abordarVarias(c, t, 59)
    await avaliar(c, t)
    expect((await estadoDe(c))?.pausado).toBe(false)
  })

  it('primeira resposta que já é recusa: conta como recusa, não como resposta, e quebra o silêncio', async () => {
    const c = await prepararConta(T0)
    let t = await abordarVarias(c, T0, 1, 'resposta_e_recusa')
    t = await abordarVarias(c, t, 59)
    await avaliar(c, t)
    expect((await estadoDe(c))?.pausado).toBe(false)

    const resumo = await resumoDeSaude(c.d1, c.contaId, vendedorPrincipalDa(c.contaId), t)
    expect(resumo.semana).toEqual({ abordagens: 60, respostas: 0, recusas: 1 })

    t = await abordarVarias(c, t, 5, 'resposta_e_recusa')
    await avaliar(c, t)
    expect(await estadoDe(c)).toMatchObject({ pausado: true, motivoDaPausa: 'recusas' })
  })

  it('encerramento sem recusa por escrito ("já temos site") não conta para a pausa e quebra o silêncio', async () => {
    const c = await prepararConta(T0)
    let t = await abordarVarias(c, T0, 3, 'resposta_e_recusa_nao_explicita')
    t = await abordarVarias(c, t, 37)
    await avaliar(c, t)
    expect(await estadoDe(c)).toMatchObject({ pausado: false, limiteReduzido: null })
    expect(await avisosDaPausa(c)).toHaveLength(0)
  })

  it('5 recusas explícitas pausam e avisam o fundador com a última mensagem nossa e a do lead', async () => {
    const c = await prepararConta(T0)
    let t = await abordarVarias(c, T0, 25)
    const primeira = await abordar(c, t, 'resposta_e_recusa_explicita')
    const escopo = daConta(c.d1, c.contaId)
    await escopo.inserir(mensagens, [
      {
        id: 'm-bot',
        conversaId: primeira,
        autor: 'bot',
        estado: 'enviada',
        texto: 'Oi! Vi que vocês ainda não têm site.',
        criadoEm: t,
      },
      {
        id: 'm-lead',
        conversaId: primeira,
        autor: 'lead',
        estado: 'recebida',
        texto: 'não tenho interesse, pare de mandar',
        criadoEm: t + 30_000,
      },
    ])
    t = await abordarVarias(c, t + 60_000, 4, 'resposta_e_recusa_explicita')
    await avaliar(c, t)

    expect(await estadoDe(c)).toMatchObject({ pausado: true, motivoDaPausa: 'recusas' })
    const avisos = await avisosDaPausa(c)
    expect(avisos).toHaveLength(1)
    expect(avisos[0].chave).toBe(`pausa:${c.contaId}:${t}`)
    expect(avisos[0].texto).toContain('Campanha pausada por recusas')
    expect(avisos[0].texto).toContain('Nós: Oi! Vi que vocês ainda não têm site.')
    expect(avisos[0].texto).toContain('Lead: não tenho interesse, pare de mandar')
    expect(avisos[0].texto).toContain('3. ')

    // a repetição da avaliação não gera outro aviso
    await avaliar(c, t + MINUTO_MS)
    expect(await avisosDaPausa(c)).toHaveLength(1)
  })

  it('pausa do usuário é preservada: o monitor não troca o motivo nem reduz o limite', async () => {
    const c = await prepararConta(T0)
    await repositorioDeEnvio(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).pausar('usuario', T0)
    const t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliar(c, t)
    await avaliar(c, t + 2 * DIA_MS)
    expect(await estadoDe(c)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'usuario',
      pausadoEm: T0,
      limiteReduzido: null,
    })
    expect(await eventosDe(c, 'pausa')).toHaveLength(0)
  })

  it('a proteção passa por cima da pausa por conexão caída (que o agendador tira sozinho)', async () => {
    const c = await prepararConta(T0)
    await repositorioDeEnvio(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).pausarPeloAgendador(
      'conexao_caiu',
      T0,
      T0 + HORA_MS,
    )
    const t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliar(c, t)
    expect(await estadoDe(c)).toMatchObject({ pausado: true, motivoDaPausa: 'recusas' })
  })

  it('a repetição da avaliação não pausa duas vezes nem reduz o limite de novo', async () => {
    const c = await prepararConta(T0)
    const t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliar(c, t)
    await avaliar(c, t + MINUTO_MS)
    await avaliar(c, t + 5 * MINUTO_MS)
    expect(await estadoDe(c)).toMatchObject({ pausadoEm: t, limiteReduzido: METADE })
    expect(await eventosDe(c, 'pausa')).toHaveLength(1)
  })
})

describe('retomada e recuperação', () => {
  it('a pausa dura 24 horas e os envios voltam sozinhos, sem pausar de novo pela mesma janela', async () => {
    const c = await prepararConta(T0)
    const t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliar(c, t)

    await avaliar(c, t + DIA_MS - MINUTO_MS)
    expect((await estadoDe(c))?.pausado).toBe(true)

    await avaliar(c, t + DIA_MS)
    expect(await estadoDe(c)).toMatchObject({
      pausado: false,
      motivoDaPausa: null,
      limiteReduzido: METADE,
      proximoEnvioEm: t + DIA_MS,
    })
    expect(await eventosDe(c, 'retomada')).toHaveLength(1)

    // as 5 recusas de antes da pausa não pausam de novo
    await avaliar(c, t + DIA_MS + 5 * MINUTO_MS)
    expect((await estadoDe(c))?.pausado).toBe(false)
    expect(await eventosDe(c, 'retomada')).toHaveLength(1)
  })

  it('o limite sobe um pouco por dia de calendário até voltar ao limite da fase', async () => {
    const c = await prepararConta(T0) // fase 1: sobe PASSO por dia até o limite da fase
    const t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliar(c, t)
    const volta = t + DIA_MS // terça, ~10h
    await avaliar(c, volta)
    expect((await estadoDe(c))?.limiteReduzido).toBe(METADE)

    const limites: (number | null)[] = []
    for (const dia of ['11', '12', '13', '14', '15', '16']) {
      // duas rodadas no mesmo dia: sobe uma vez só
      await avaliar(c, br(`2026-11-${dia}T00:05`))
      await avaliar(c, br(`2026-11-${dia}T15:00`))
      limites.push((await estadoDe(c))?.limiteReduzido ?? null)
    }
    const esperados = [1, 2, 3, 4, 5, 6].map((dia) => {
      const valor = METADE + dia * PASSO
      return valor >= 30 ? null : valor
    })
    expect(limites).toEqual(esperados)

    const resumo = await resumoDeSaude(
      c.d1,
      c.contaId,
      vendedorPrincipalDa(c.contaId),
      br('2026-11-16T15:00'),
    )
    expect(resumo).toMatchObject({ limiteAtual: 30, emRecuperacao: false })
  })

  it('nova pausa durante a recuperação parte do limite reduzido que valia', async () => {
    const c = await prepararConta(T0)
    let t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliar(c, t)
    await avaliar(c, t + DIA_MS)
    await avaliar(c, br('2026-11-12T00:05'))
    const subido = METADE + 2 * PASSO // dois dias de calendário desde a volta
    expect((await estadoDe(c))?.limiteReduzido).toBe(subido)

    const cortado = Math.ceil(subido / 2)
    t = await abordarVarias(c, br('2026-11-12T10:00'), 5, 'recusa')
    await avaliar(c, t)
    expect(await estadoDe(c)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'recusas',
      limiteReduzido: cortado,
    })

    // a recuperação recomeça da nova volta
    await avaliar(c, t + DIA_MS)
    expect(await estadoDe(c)).toMatchObject({ pausado: false, limiteReduzido: cortado })
    await avaliar(c, br('2026-11-14T00:05'))
    expect((await estadoDe(c))?.limiteReduzido).toBe(cortado + PASSO)
  })
})

describe('queda e banimento', () => {
  it('identifica o código no motivo', () => {
    expect(
      codigoDaQueda('401: sessão encerrada (desconectada no aparelho ou número bloqueado)'),
    ).toBe(401)
    expect(codigoDaQueda('sem código')).toBeNull()
    expect(classificarQueda('403: acesso negado pelo WhatsApp (possível banimento)', 0)).toBe(
      'banimento',
    )
    expect(
      classificarQueda('401: sessão encerrada (desconectada no aparelho ou número bloqueado)', 0),
    ).toBe('queda')
    expect(classificarQueda('401: sessão encerrada', 1)).toBe('banimento')
    expect(classificarQueda('conta suspensa', 0)).toBe('banimento')
    expect(classificarQueda('515: reinício necessário', 3)).toBe('queda')
    expect(classificarQueda(null, 0)).toBe('queda')
  })

  it('queda comum: registra o fato e a conexão continua só desconectada', async () => {
    const c = await prepararConta(T0)
    expect(await derrubar(c, '428: conexão fechada', T0 + HORA_MS)).toBe('queda')
    const conexao = await repositorioDeConexoes(
      c.d1,
      c.contaId,
      vendedorPrincipalDa(c.contaId),
    ).obterAtiva()
    expect(conexao?.estado).toBe('desconectada')
    const [fato] = await eventosDe(c, 'queda')
    expect(fato).toMatchObject({ conexaoId: c.conexaoId, criadoEm: T0 + HORA_MS })
    expect(fato.detalhe).toMatchObject({ codigo: 428, classificacao: 'queda' })
    expect(await eventosDe(c, 'banimento')).toHaveLength(0)
    // T47: e-mail de queda na fila, para sair só se o número não voltar em 10 minutos.
    const [email] = await repositorioDeEmails(c.d1, c.contaId).listar()
    expect(email).toMatchObject({
      tipo: 'numero_caiu',
      dados: { conexaoId: c.conexaoId },
      enviarAPartirDe: T0 + HORA_MS + ESPERA_DO_AVISO_DE_QUEDA_MS,
    })
  })

  const avisoAoFundador = (c: CenarioDeSaude, chave: string) =>
    global(c.d1).primeiro(avisosAoFundador, eq(avisosAoFundador.chave, `numero:${chave}`))

  it('aviso de queda ao fundador: só sai se o número continuar fora depois da espera', async () => {
    const c = await prepararConta(T0, { limitePorSaude: 40 })
    const caiu = T0 + HORA_MS
    await derrubar(c, null, caiu)
    const chave = `queda:${c.conexaoId}:${caiu}`
    expect(await avisoAoFundador(c, chave)).toBeNull()

    await avisarQuedasSemVolta(c.d1, caiu + ESPERA_DO_AVISO_DE_QUEDA_MS - MINUTO_MS)
    expect(await avisoAoFundador(c, chave)).toBeNull()

    await avisarQuedasSemVolta(c.d1, caiu + ESPERA_DO_AVISO_DE_QUEDA_MS)
    const aviso = await avisoAoFundador(c, chave)
    expect(aviso?.texto).toContain('Número de cliente desconectado')
    expect(aviso?.criadoEm).toBe(caiu + ESPERA_DO_AVISO_DE_QUEDA_MS)

    // A queda sem volta tira 10 do limite e zera a sequência de dias (08/12/2026).
    expect(await estadoDe(c)).toMatchObject({ limitePorSaude: 30, diasSeguidos: 0 })

    // As rotinas seguintes encontram a mesma queda e não avisam nem reduzem de novo.
    await avisarQuedasSemVolta(c.d1, caiu + ESPERA_DO_AVISO_DE_QUEDA_MS + 5 * MINUTO_MS)
    expect((await avisoAoFundador(c, chave))?.criadoEm).toBe(caiu + ESPERA_DO_AVISO_DE_QUEDA_MS)
    expect(await eventosDe(c, 'reducao_por_queda')).toHaveLength(1)
  })

  it('queda que volta em segundos (WhatsMiau reabrindo a sessão) não avisa o fundador', async () => {
    const c = await prepararConta(T0)
    const caiu = T0 + HORA_MS
    await derrubar(c, null, caiu)
    await reconectar(c, NUMERO_A, caiu + 6_000)
    await avisarQuedasSemVolta(c.d1, caiu + ESPERA_DO_AVISO_DE_QUEDA_MS + 5 * MINUTO_MS)
    expect(await avisoAoFundador(c, `queda:${c.conexaoId}:${caiu}`)).toBeNull()
    // A queda continua registrada na saúde do número.
    expect(await eventosDe(c, 'queda')).toHaveLength(1)
  })

  it('número que nunca conectou (cliente ainda lendo o QR) não avisa queda ao fundador', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'saude')
    const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
    const conexao = await conexoes.registrar({ instancia: `inst-${contaId}` }, T0)
    await conexoes.registrarEstado({ estado: 'aguardando_qr' }, T0)
    // A tela do número sincroniza com o provedor, que devolve a sessão "fechada" até o QR ser lido.
    const fechou = T0 + MINUTO_MS
    await conexoes.registrarEstado({ estado: 'desconectada' }, fechou)
    expect((await conexoes.obterAtiva())?.desconectadaEm).toBe(fechou)

    await avisarQuedasSemVolta(d1, fechou + ESPERA_DO_AVISO_DE_QUEDA_MS + 5 * MINUTO_MS)
    expect(
      await global(d1).primeiro(
        avisosAoFundador,
        eq(avisosAoFundador.chave, `numero:queda:${conexao.id}:${fechou}`),
      ),
    ).toBeNull()
  })

  it('queda antiga demais não vira aviso', async () => {
    const c = await prepararConta(T0)
    const caiu = T0 + HORA_MS
    await derrubar(c, null, caiu)
    await avisarQuedasSemVolta(c.d1, caiu + 2 * DIA_MS)
    expect(await avisoAoFundador(c, `queda:${c.conexaoId}:${caiu}`)).toBeNull()
  })

  it('banimento avisa o fundador na hora', async () => {
    const c = await prepararConta(T0)
    await derrubar(c, '403: acesso negado pelo WhatsApp', T0 + HORA_MS)
    expect((await avisoAoFundador(c, `banimento:${c.conexaoId}`))?.texto).toContain('banido')
  })

  it('um 401 isolado é queda comum (usuário desconectou o aparelho)', async () => {
    const c = await prepararConta(T0)
    expect(await derrubar(c, '401: sessão encerrada', T0 + HORA_MS)).toBe('queda')
    expect(
      (await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva())
        ?.estado,
    ).toBe('desconectada')
  })

  it('banimento (403): marca a conexão como banida e preserva leads e conversas', async () => {
    const c = await prepararConta(T0)
    await abordarVarias(c, T0, 3, 'resposta')
    const antes = await daConta(c.d1, c.contaId).contar(conversas)
    const leadsAntes = await daConta(c.d1, c.contaId).contar(leads)

    expect(await derrubar(c, '403: acesso negado pelo WhatsApp', T0 + HORA_MS)).toBe('banimento')
    const conexao = await repositorioDeConexoes(
      c.d1,
      c.contaId,
      vendedorPrincipalDa(c.contaId),
    ).obterAtiva()
    expect(conexao).toMatchObject({
      estado: 'banida',
      motivoDaQueda: '403: acesso negado pelo WhatsApp',
    })
    const [banimento] = await eventosDe(c, 'banimento')
    // retrato da conexão para medir bloqueios nos primeiros envios (#116), sem o telefone
    expect(banimento.detalhe).toMatchObject({
      abordagensDaSessao: 3,
      primeiraAbordagemEm: T0,
      idadeDaConexaoMs: HORA_MS,
      idadeDaSessaoMs: HORA_MS,
      periodoDaConexao: 'periodo_inicial',
    })
    expect(JSON.stringify(banimento.detalhe)).not.toContain(NUMERO_A)
    expect(await daConta(c.d1, c.contaId).contar(conversas)).toBe(antes)
    expect(await daConta(c.d1, c.contaId).contar(leads)).toBe(leadsAntes)
  })

  it('401 persistente: caiu, reconectou e caiu de novo com 401 no mesmo dia é banimento', async () => {
    const c = await prepararConta(T0)
    expect(await derrubar(c, '401: sessão encerrada', T0 + HORA_MS)).toBe('queda')
    await reconectar(c, NUMERO_A, T0 + 2 * HORA_MS)
    expect(await derrubar(c, '401: sessão encerrada', T0 + 3 * HORA_MS)).toBe('banimento')
    expect(
      (await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva())
        ?.estado,
    ).toBe('banida')
  })

  it('aviso de queda atrasado de uma conexão que já voltou não bane', async () => {
    const c = await prepararConta(T0)
    await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).registrarEstado(
      { estado: 'desconectada', motivo: '403: acesso negado' },
      T0 + HORA_MS,
    )
    await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).registrarEstado(
      { estado: 'conectada' },
      T0 + 2 * HORA_MS,
    )
    expect(
      await tratarMudancaDeConexao(c.d1, queda(c, '403: acesso negado'), T0 + 3 * HORA_MS),
    ).toBe('queda')
    expect(
      (await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva())
        ?.estado,
    ).toBe('conectada')
  })

  it('eventos duplicados da fila: uma queda e um banimento registrados', async () => {
    const c = await prepararConta(T0)
    await derrubar(c, '403: acesso negado', T0 + HORA_MS)
    await tratarMudancaDeConexao(c.d1, queda(c, '403: acesso negado'), T0 + HORA_MS + MINUTO_MS)
    await tratarMudancaDeConexao(c.d1, queda(c, '403: acesso negado'), T0 + 2 * HORA_MS)
    expect(await eventosDe(c, 'queda')).toHaveLength(1)
    expect(await eventosDe(c, 'banimento')).toHaveLength(1)

    const comum = await prepararConta(T0)
    await derrubar(comum, '428: conexão fechada', T0 + HORA_MS)
    await tratarMudancaDeConexao(comum.d1, queda(comum, '428: conexão fechada'), T0 + 2 * HORA_MS)
    expect(await eventosDe(comum, 'queda')).toHaveLength(1)
    // T47: um e-mail por fato, mesmo com o evento repetido.
    expect((await repositorioDeEmails(c.d1, c.contaId).listar()).map((e) => e.tipo)).toEqual([
      'numero_banido',
    ])
    expect(
      (await repositorioDeEmails(comum.d1, comum.contaId).listar()).map((e) => e.tipo),
    ).toEqual(['numero_caiu'])
  })

  it('evento de conexão de outra conta é ignorado', async () => {
    const a = await prepararConta(T0)
    const b = await prepararConta(T0)
    const resultado = await tratarMudancaDeConexao(
      b.d1,
      { ...queda(a, '403: acesso negado'), contaId: b.contaId },
      T0 + HORA_MS,
    )
    expect(resultado).toBe('ignorado')
    expect(
      (await repositorioDeConexoes(a.d1, a.contaId, vendedorPrincipalDa(a.contaId)).obterAtiva())
        ?.estado,
    ).toBe('conectada')
    expect(await eventosDe(b, 'queda')).toHaveLength(0)
  })
})

describe('número novo e reconexão', () => {
  it('o mesmo número reconectado não reinicia a rampa nem a pausa', async () => {
    const c = await prepararConta(T0, { fase: 3, faseDesde: T0 - 20 * DIA_MS, limiteReduzido: 8 })
    await avaliar(c, T0) // registra o número A
    await derrubar(c, '428: conexão fechada', T0 + HORA_MS)
    expect(await reconectar(c, NUMERO_A, T0 + 2 * HORA_MS)).toBe('conectada')
    await avaliar(c, T0 + 2 * HORA_MS)
    expect(await estadoDe(c)).toMatchObject({
      faseDaRampa: 3,
      faseDesde: T0 - 20 * DIA_MS,
      limiteReduzido: 8,
    })
    expect(await eventosDe(c, 'reconexao')).toHaveLength(1)
  })

  it('a volta tira a pausa "o número caiu" na hora; o aviso atrasado com o número fora não tira', async () => {
    const c = await prepararConta(T0)
    const envio = repositorioDeEnvio(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    await derrubar(c, '428: conexão fechada', T0 + HORA_MS)
    await envio.pausarPeloAgendador('conexao_caiu', T0 + HORA_MS, T0 + 2 * HORA_MS)
    // Aviso de conectada que chega com a conexão gravada ainda fora: a pausa fica.
    await tratarMudancaDeConexao(
      c.d1,
      {
        tipo: 'conexao.mudou',
        contaId: c.contaId,
        conexaoId: c.conexaoId,
        estado: 'conectada',
        motivo: null,
      },
      T0 + HORA_MS,
    )
    expect(await estadoDe(c)).toMatchObject({ pausado: true, motivoDaPausa: 'conexao_caiu' })

    expect(await reconectar(c, NUMERO_A, T0 + 90 * MINUTO_MS)).toBe('conectada')
    expect(await estadoDe(c)).toMatchObject({
      pausado: false,
      motivoDaPausa: null,
      proximoEnvioEm: T0 + 90 * MINUTO_MS,
    })
  })

  it('número novo depois de banimento: a rampa volta à 1ª fase e a contagem de saúde recomeça', async () => {
    const c = await prepararConta(T0, { fase: 3, faseDesde: T0 - 20 * DIA_MS, limitePorSaude: 40 })
    await avaliar(c, T0)
    let t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliar(c, t)
    expect(await estadoDe(c)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'recusas',
      limiteReduzido: 20,
    })
    await derrubar(c, '403: acesso negado', t + MINUTO_MS)

    // a tela de número remove a conexão banida e cria outra; o usuário lê o QR com o número B
    const conexoes = repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    await conexoes.marcarRemovida((await conexoes.obterAtiva())!.id, t + HORA_MS)
    const nova = await conexoes.registrar({ instancia: `inst-${c.contaId}-2` }, t + HORA_MS)
    // o aviso de conexão chega antes de a tela gravar o número: nada muda ainda
    await conexoes.registrarEstado({ estado: 'conectada' }, t + 2 * HORA_MS)
    expect(await conferirNumero(c.d1, c.contaId, t + 2 * HORA_MS)).toBe('sem_numero')
    await conexoes.registrarEstado({ estado: 'conectada', numero: NUMERO_B }, t + 2 * HORA_MS)
    await avaliar(c, t + 2 * HORA_MS)

    expect(await estadoDe(c)).toMatchObject({
      faseDaRampa: 1,
      faseDesde: null,
      limitePorSaude: 30,
      diasSeguidos: 0,
      limiteReduzido: null,
      pausado: false,
      motivoDaPausa: null,
    })
    const reconexoes = await eventosDe(c, 'reconexao')
    expect(reconexoes.find((e) => e.conexaoId === nova.id)?.detalhe).toEqual({
      numero: NUMERO_B,
      numeroNovo: true,
    })

    // as recusas do número antigo não contam para o novo
    t = t + 3 * HORA_MS
    await abordarVarias({ ...c, conexaoId: nova.id }, t, 2, 'recusa')
    await avaliar(c, t + HORA_MS)
    expect((await estadoDe(c))?.pausado).toBe(false)
    const resumo = await resumoDeSaude(c.d1, c.contaId, vendedorPrincipalDa(c.contaId), t + HORA_MS)
    expect(resumo.semana).toEqual({ abordagens: 2, respostas: 0, recusas: 2 })

    // repetição não reinicia de novo
    await repositorioDeEnvio(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).pausar(
      'usuario',
      t + HORA_MS,
    )
    expect(await conferirNumero(c.d1, c.contaId, t + 2 * HORA_MS)).toBe('mesmo_numero')
    expect((await estadoDe(c))?.motivoDaPausa).toBe('usuario')
  })

  it('conta que já tinha número antes do monitor: troca detectada pelo histórico', async () => {
    const c = await prepararConta(T0, { fase: 2, faseDesde: T0 - 10 * DIA_MS })
    const conexoes = repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    await conexoes.marcarRemovida((await conexoes.obterAtiva())!.id, T0)
    await conexoes.registrar({ instancia: `inst-${c.contaId}-2` }, T0)
    await conexoes.registrarEstado({ estado: 'conectada', numero: NUMERO_B }, T0)
    expect(await conferirNumero(c.d1, c.contaId, T0)).toBe('numero_novo')
    expect((await estadoDe(c))?.faseDaRampa).toBe(1)
  })
})

describe('módulo e rotina', () => {
  it('a rotina reavalia as contas e o módulo trata `conexao.mudou`', async () => {
    // A rotina passa por todas as contas do banco: só a deste teste, para não levar segundos no CI.
    await apagarContasDeTeste()
    const c = await prepararConta(T0)
    const t = await abordarVarias(c, T0, 5, 'recusa')
    expect(await rotinaDeSaude(c.d1, t)).toBeGreaterThan(0)
    expect((await estadoDe(c))?.motivoDaPausa).toBe('recusas')

    const contexto = {
      ambiente: { DB: c.d1 } as unknown as Ambiente,
      execucao: {} as ExecutionContext,
      agora: t + HORA_MS,
    }
    await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).registrarEstado(
      { estado: 'desconectada', motivo: '403: acesso negado' },
      t + HORA_MS,
    )
    await modulo.evento?.(queda(c, '403: acesso negado'), contexto)
    expect(
      (await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva())
        ?.estado,
    ).toBe('banida')
    await modulo.evento?.(
      { tipo: 'passagem.devolvida', contaId: c.contaId, conversaId: 'qualquer' },
      contexto,
    )
    expect(await eventosDe(c, 'banimento')).toHaveLength(1)

    // um dia depois, a rotina pelo módulo encerra a pausa de proteção
    await modulo.rotina?.({ ...contexto, agora: t + DIA_MS })
    expect((await estadoDe(c))?.pausado).toBe(false)
  })

  /**
   * O D1 da conta com a consulta das recusas falhando por baixo da camada de dados, como no
   * o drizzle embrulha o erro do D1 em `cause`. `falha` devolve o erro de cada execução
   * (ou `null` para executar de verdade); `execucoes` conta as execuções dessa consulta.
   */
  function d1QueFalhaNasRecusas(d1Real: D1Database, falha: () => Error | null) {
    const contagem = { execucoes: 0 }
    const falhaAoExecutar = <T extends object>(alvo: T): T =>
      new Proxy(alvo, {
        get(objeto, nome) {
          if (nome === 'bind') {
            return (...valores: unknown[]) =>
              falhaAoExecutar((objeto as { bind: (...v: unknown[]) => object }).bind(...valores))
          }
          const valor = Reflect.get(objeto, nome)
          if (nome === 'all' || nome === 'raw' || nome === 'first' || nome === 'run') {
            return (...args: unknown[]) => {
              contagem.execucoes += 1
              const erro = falha()
              return erro
                ? Promise.reject(erro)
                : (valor as (...a: unknown[]) => unknown).apply(objeto, args)
            }
          }
          return typeof valor === 'function' ? valor.bind(objeto) : valor
        },
      })
    const d1 = new Proxy(d1Real, {
      get(alvo, nome) {
        if (nome === 'prepare') {
          return (consulta: string) => {
            // eslint-disable-next-line no-restricted-syntax -- simula a falha do D1 por baixo da camada de dados
            const preparada = alvo.prepare(consulta)
            const dasRecusas =
              consulta.includes('from "eventos_de_saude"') && consulta.includes(' in (')
            return dasRecusas ? falhaAoExecutar(preparada) : preparada
          }
        }
        const valor = Reflect.get(alvo, nome)
        return typeof valor === 'function' ? valor.bind(alvo) : valor
      },
    })
    return { d1, contagem }
  }

  const rejeicao = (promessa: Promise<unknown>) =>
    promessa.then(
      () => null,
      (falha: unknown) => falha,
    )

  it('conta que falha numa consulta: o erro sobe com a causa do D1, na mensagem e em `cause`', async () => {
    await apagarContasDeTeste()
    const c = await prepararConta(T0)
    const t = await abordarVarias(c, T0, 5, 'recusa')
    const falhaDoD1 = new Error('D1_ERROR: Network connection lost.')
    const { d1 } = d1QueFalhaNasRecusas(c.d1, () => falhaDoD1)

    const erro = await rejeicao(rotinaDeSaude(d1, t))
    expect(erro).toBeInstanceOf(Error)
    const lancado = erro as Error
    expect(lancado.message).toContain(`${c.contaId}: D1_ERROR: Network connection lost.`)
    expect(lancado.message).toContain('(em Failed query:')
    let causa: unknown = lancado.cause
    while (causa instanceof Error && causa.cause != null) causa = causa.cause
    expect(causa).toBe(falhaDoD1)
  })

  it('D1 sobrecarregado por instantes: espera, tenta de novo e a rodada termina sem erro', async () => {
    await apagarContasDeTeste()
    const c = await prepararConta(T0)
    const t = await abordarVarias(c, T0, 5, 'recusa')
    let falhas = 1
    const { d1 } = d1QueFalhaNasRecusas(c.d1, () =>
      falhas-- > 0
        ? new Error('D1_ERROR: D1 DB is overloaded. Requests queued for too long.')
        : null,
    )
    const esperas: number[] = []

    await rotinaDeSaude(d1, t, undefined, undefined, async (ms) => {
      esperas.push(ms)
    })
    expect(esperas).toEqual([ESPERAS_DO_D1_SOBRECARREGADO_MS[0]])
    expect((await estadoDe(c))?.motivoDaPausa).toBe('recusas')
  })

  it('D1 sobrecarregado que não passa: a rodada para no vendedor e o erro sobe uma vez só', async () => {
    await apagarContasDeTeste()
    const a = await prepararConta(T0)
    const b = await prepararConta(T0)
    const t = await abordarVarias(a, T0, 5, 'recusa')
    await abordarVarias(b, T0, 5, 'recusa')
    const sobrecarga = new Error('D1_ERROR: D1 DB is overloaded. Requests queued for too long.')
    const { d1, contagem } = d1QueFalhaNasRecusas(a.d1, () => sobrecarga)
    const esperas: number[] = []

    const erro = (await rejeicao(
      rotinaDeSaude(d1, t, undefined, undefined, async (ms) => {
        esperas.push(ms)
      }),
    )) as Error
    expect(erro.message).toMatch(/^Monitor de saúde interrompido: D1 sobrecarregado em 1 de 2/)
    expect(esperas).toEqual([...ESPERAS_DO_D1_SOBRECARREGADO_MS])
    // O outro vendedor nem foi consultado: só as tentativas do primeiro, cada uma com as duas
    // consultas que passam pela falha (respostas e recusas, em paralelo).
    expect(contagem.execucoes).toBe(2 * (ESPERAS_DO_D1_SOBRECARREGADO_MS.length + 1))
    let causa: unknown = erro.cause
    while (causa instanceof Error && causa.cause != null) causa = causa.cause
    expect(causa).toBe(sobrecarga)
  })
})

describe('queda sem aviso do provedor', () => {
  function provedorComEstado(estados: Record<string, EstadoNoProvedor | Error>) {
    const consultas: string[] = []
    return {
      consultas,
      async estadoDaConexao(instancia: string) {
        consultas.push(instancia)
        const estado = estados[instancia] ?? 'conectada'
        if (estado instanceof Error) throw estado
        return { estado, numero: null }
      },
    }
  }

  it('a rotina consulta o provedor e registra a queda descoberta, uma vez só', async () => {
    const c = await prepararConta(T0)
    const provedor = provedorComEstado({ [`inst-${c.contaId}`]: 'desconectada' })

    expect(await conferirConexaoNoProvedor(c.d1, c.contaId, T0 + HORA_MS, provedor)).toBe('queda')
    expect(
      await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva(),
    ).toMatchObject({
      estado: 'desconectada',
      desconectadaEm: T0 + HORA_MS,
    })
    const quedas = await eventosDe(c, 'queda')
    expect(quedas).toHaveLength(1)
    expect(quedas[0]).toMatchObject({ criadoEm: T0 + HORA_MS })
    expect((quedas[0].detalhe as { motivo: string }).motivo).toMatch(/sem aviso do provedor/)

    // repetir (ou o aviso atrasado chegar depois) não duplica a queda
    expect(await conferirConexaoNoProvedor(c.d1, c.contaId, T0 + 2 * HORA_MS, provedor)).toBe(
      'fora',
    )
    await tratarMudancaDeConexao(c.d1, queda(c, null), T0 + 3 * HORA_MS)
    expect(await eventosDe(c, 'queda')).toHaveLength(1)
    expect(
      await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva(),
    ).toMatchObject({
      estado: 'desconectada',
      desconectadaEm: T0 + HORA_MS,
    })
  })

  it('a volta sem aviso: conexão gravada como caída e aberta no provedor volta a conectada', async () => {
    const c = await prepararConta(T0)
    await derrubar(c, null, T0 + HORA_MS)
    const numeroAntes = (
      await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva()
    )?.numero
    const fora = provedorComEstado({ [`inst-${c.contaId}`]: 'desconectada' })
    expect(await conferirConexaoNoProvedor(c.d1, c.contaId, T0 + 2 * HORA_MS, fora)).toBe('fora')

    const aberta = provedorComEstado({})
    expect(await conferirConexaoNoProvedor(c.d1, c.contaId, T0 + 3 * HORA_MS, aberta)).toBe(
      'voltou',
    )
    expect(
      await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva(),
    ).toMatchObject({
      estado: 'conectada',
      // a volta não regrava a primeira abertura (#116)
      conectadaEm: T0,
      motivoDaQueda: null,
      numero: numeroAntes,
    })
    // repetir não muda mais nada: já está conectada e aberta
    expect(await conferirConexaoNoProvedor(c.d1, c.contaId, T0 + 4 * HORA_MS, aberta)).toBe(
      'aberta',
    )
  })

  it('aguardando QR, reabrindo ou consulta que falha não viram volta', async () => {
    const reabrindo = await prepararConta(T0)
    const semResposta = await prepararConta(T0)
    for (const c of [reabrindo, semResposta]) await derrubar(c, null, T0 + HORA_MS)
    const provedor = provedorComEstado({
      [`inst-${reabrindo.contaId}`]: 'conectando',
      [`inst-${semResposta.contaId}`]: new Error('WhatsMiau fora do ar'),
    })
    expect(
      await conferirConexaoNoProvedor(reabrindo.d1, reabrindo.contaId, T0 + 2 * HORA_MS, provedor),
    ).toBe('fora')
    expect(
      await conferirConexaoNoProvedor(
        semResposta.d1,
        semResposta.contaId,
        T0 + 2 * HORA_MS,
        provedor,
      ),
    ).toBe('falhou')
    for (const c of [reabrindo, semResposta]) {
      expect(
        (await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva())
          ?.estado,
      ).toBe('desconectada')
    }

    const qr = await prepararConta(T0)
    await repositorioDeConexoes(qr.d1, qr.contaId, vendedorPrincipalDa(qr.contaId)).registrarEstado(
      { estado: 'aguardando_qr' },
      T0 + HORA_MS,
    )
    const consultas = provedorComEstado({})
    expect(await conferirConexaoNoProvedor(qr.d1, qr.contaId, T0 + 2 * HORA_MS, consultas)).toBe(
      'sem_conexao',
    )
    expect(consultas.consultas).toHaveLength(0)
  })

  it('conexão aberta, reabrindo ou consulta que falha não viram queda', async () => {
    const aberta = await prepararConta(T0)
    const reabrindo = await prepararConta(T0)
    const semResposta = await prepararConta(T0)
    const provedor = provedorComEstado({
      [`inst-${reabrindo.contaId}`]: 'conectando',
      [`inst-${semResposta.contaId}`]: new Error('WhatsMiau fora do ar'),
    })
    expect(await conferirConexaoNoProvedor(aberta.d1, aberta.contaId, T0, provedor)).toBe('aberta')
    expect(await conferirConexaoNoProvedor(reabrindo.d1, reabrindo.contaId, T0, provedor)).toBe(
      'aberta',
    )
    expect(await conferirConexaoNoProvedor(semResposta.d1, semResposta.contaId, T0, provedor)).toBe(
      'falhou',
    )
    for (const c of [aberta, reabrindo, semResposta]) {
      expect(
        (await repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId)).obterAtiva())
          ?.estado,
      ).toBe('conectada')
      expect(await eventosDe(c, 'queda')).toHaveLength(0)
    }
  })

  // Dois testes, não um (juntos passavam dos 5 s na VPS, #126). O limite por ciclo precisa de mais
  // contas conectadas que o limite e vai direto na consulta, a parte da rotina que gira entre as
  // contas: a avaliação de cada conta, que a rotina faz em seguida, não muda nada aqui e custava
  // uma volta inteira pelas 26. A queda e a volta, pela rotina, precisam de uma conta só, com o
  // banco só com ela: com as contas dos testes anteriores do arquivo, a rotina girava dezenas de
  // rodadas até chegar à conta certa.
  it('consulta com limite por ciclo, e quem ficou de fora entra no ciclo seguinte', async () => {
    const contas = await Promise.all(
      Array.from({ length: CONSULTAS_DE_CONEXAO_POR_ROTINA + 1 }, () => prepararConta(T0)),
    )
    const ids = contas.map((c) => c.contaId)
    const provedor = provedorComEstado({})
    const { d1 } = contas[0]
    expect(await conferirConexoesNoProvedor(d1, ids, T0 + HORA_MS, provedor)).toBe(
      CONSULTAS_DE_CONEXAO_POR_ROTINA,
    )
    expect(provedor.consultas).toHaveLength(CONSULTAS_DE_CONEXAO_POR_ROTINA)

    const proximoCiclo = T0 + HORA_MS + 5 * MINUTO_MS
    expect(await conferirConexoesNoProvedor(d1, ids, proximoCiclo, provedor)).toBe(
      CONSULTAS_DE_CONEXAO_POR_ROTINA,
    )
    expect(new Set(provedor.consultas)).toEqual(new Set(ids.map((id) => `inst-${id}`)))
  })

  it('pela rotina: a queda some da conta conectada e a volta é descoberta', async () => {
    await apagarContasDeTeste()
    const c = await prepararConta(T0)
    await rotinaDeSaude(
      c.d1,
      T0 + HORA_MS,
      undefined,
      provedorComEstado({ [`inst-${c.contaId}`]: 'aguardando_qr' }),
    )
    expect(await eventosDe(c, 'queda')).toHaveLength(1)
    const conexoes = repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    expect((await conexoes.obterAtiva())?.estado).toBe('desconectada')

    // o provedor reabre a sessão sem avisar: a rotina descobre a volta
    await rotinaDeSaude(c.d1, T0 + HORA_MS + 5 * MINUTO_MS, undefined, provedorComEstado({}))
    expect((await conexoes.obterAtiva())?.estado).toBe('conectada')
  })
})

describe('aviso de restrição do WhatsApp (erro 463)', () => {
  const PESSOAL = '5511977776666'

  it('explica em linguagem simples, sem prometer o que não se sabe', () => {
    const texto = textoDoAvisoDeProtecao(
      { tipo: 'restricao', repetida: false, horas: 6 },
      'https://pjcloser.com',
    )
    expect(texto).toMatch(/não está deixando o seu número começar conversas novas/)
    expect(texto).toMatch(/chip novo/)
    expect(texto).toMatch(/cerca de 6 horas/)
    expect(texto).toMatch(/foto e nome no perfil/)
    expect(texto).toContain('https://pjcloser.com/numero')
    expect(textoDoAvisoDeProtecao({ tipo: 'restricao', repetida: true, horas: 24 }, null)).toMatch(
      /recusou outra vez[\s\S]*24 horas/,
    )
  })

  it('se o próprio aviso voltar com 463, só registra, sem tentar de novo', async () => {
    const c = await prepararConta(T0)
    await repositorioDeContas(c.d1, c.contaId).atualizar({ whatsappPessoal: PESSOAL }, T0)
    let chamadas = 0
    const resultado = await enviarAvisoDeProtecao(
      {
        d1: c.d1,
        siteUrl: null,
        provedor: () => ({
          async enviarTexto() {
            chamadas += 1
            throw new ErroDoProvedor('restricao_de_envio', 'erro 463', false, 500)
          },
        }),
      },
      c.contaId,
      { tipo: 'restricao', repetida: false, horas: 6 },
    )
    expect(resultado).toBe('restricao')
    expect(chamadas).toBe(1)
  })
})

describe('começo da conexão (#116)', () => {
  it('lê a primeira abordagem só desta conexão', async () => {
    const c = await prepararConta(T0)
    const saude = repositorioDeSaude(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    const conexao = { id: c.conexaoId, criadoEm: T0, conectadaEm: T0 }
    expect(await saude.inicioDaConexao(conexao)).toMatchObject({
      inicioDaSessao: T0,
      primeiraAbordagemEm: null,
    })

    // abordagem de uma conexão anterior da mesma conta não conta para a conexão viva
    const anterior = crypto.randomUUID()
    await daConta(c.d1, c.contaId).inserir(conexoesDaConta, {
      vendedorId: vendedorPrincipalDa(c.contaId),
      id: anterior,
      instancia: `inst-anterior-${c.contaId}`,
      estado: 'removida',
      removidaEm: T0 - DIA_MS,
      criadoEm: T0 - 30 * DIA_MS,
      atualizadoEm: T0 - DIA_MS,
    })
    await daConta(c.d1, c.contaId).inserir(eventosDeSaude, {
      vendedorId: vendedorPrincipalDa(c.contaId),
      id: crypto.randomUUID(),
      conexaoId: anterior,
      tipo: 'abordagem',
      criadoEm: T0 - 10 * DIA_MS,
    })

    await abordarVarias(c, T0 + HORA_MS, 3)
    expect(await saude.inicioDaConexao(conexao)).toMatchObject({
      inicioDaSessao: T0,
      primeiraAbordagemEm: T0 + HORA_MS,
    })
  })

  it('a carência conta da primeira abertura, não da criação da conexão (QR lido horas depois)', async () => {
    const c = await prepararConta(T0)
    const saude = repositorioDeSaude(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    // conexão preparada às 7h, QR lido às 10h, sem `reconexao` gravado ainda
    const conexao = { id: c.conexaoId, criadoEm: T0 - 3 * HORA_MS, conectadaEm: T0 }
    const inicio = await saude.inicioDaConexao(conexao)
    expect(inicio).toMatchObject({ inicioDaSessao: T0, primeiraAbordagemEm: null })
  })

  it('reconexão do primeiro número que chega atrasada não zera o começo da sessão', async () => {
    const c = await prepararConta(T0)
    const saude = repositorioDeSaude(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    const conexao = { id: c.conexaoId, criadoEm: T0, conectadaEm: T0 }
    await abordarVarias(c, T0 + HORA_MS, 3)
    await saude.registrarEvento({
      id: `reconexao:${c.conexaoId}:${NUMERO_A}:inicio`,
      tipo: 'reconexao',
      conexaoId: c.conexaoId,
      detalhe: { numero: NUMERO_A, numeroNovo: false },
      criadoEm: T0 + 2 * HORA_MS,
    })
    expect(await saude.inicioDaConexao(conexao)).toMatchObject({
      inicioDaSessao: T0,
      primeiraAbordagemEm: T0 + HORA_MS,
    })
  })

  it('mesmo número numa conexão nova (sem reconexão gravada) recomeça a carência', async () => {
    const c = await prepararConta(T0)
    const saude = repositorioDeSaude(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    // a conexão anterior, com o mesmo número, já abordou bastante
    const anterior = crypto.randomUUID()
    await daConta(c.d1, c.contaId).inserir(conexoesDaConta, {
      vendedorId: vendedorPrincipalDa(c.contaId),
      id: anterior,
      instancia: `inst-mesmo-${c.contaId}`,
      estado: 'removida',
      numero: NUMERO_A,
      removidaEm: T0 - HORA_MS,
      criadoEm: T0 - 30 * DIA_MS,
      atualizadoEm: T0 - HORA_MS,
    })
    for (let i = 0; i < 3; i++) {
      await daConta(c.d1, c.contaId).inserir(eventosDeSaude, {
        vendedorId: vendedorPrincipalDa(c.contaId),
        id: crypto.randomUUID(),
        conexaoId: anterior,
        tipo: 'abordagem',
        criadoEm: T0 - 2 * HORA_MS + i,
      })
    }
    const conexao = { id: c.conexaoId, criadoEm: T0, conectadaEm: T0 + MINUTO_MS }
    expect(await saude.inicioDaConexao(conexao)).toMatchObject({
      inicioDaSessao: T0 + MINUTO_MS,
      primeiraAbordagemEm: null,
    })
  })

  it('outro número lido na mesma conexão recomeça a sessão: carência de novo', async () => {
    const c = await prepararConta(T0)
    const saude = repositorioDeSaude(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    const conexao = { id: c.conexaoId, criadoEm: T0, conectadaEm: T0 }
    await abordarVarias(c, T0 + HORA_MS, 3)
    const trocou = T0 + 5 * DIA_MS
    await saude.registrarEvento({
      id: `reconexao:${c.conexaoId}:${NUMERO_B}:x`,
      tipo: 'reconexao',
      conexaoId: c.conexaoId,
      detalhe: { numero: NUMERO_B, numeroNovo: true },
      criadoEm: trocou,
    })
    expect(await saude.inicioDaConexao(conexao)).toMatchObject({
      inicioDaSessao: trocou,
      primeiraAbordagemEm: null,
    })
    const retrato = await saude.retratoDoBloqueio(conexao, trocou + MINUTO_MS)
    expect(retrato).toEqual({
      idadeDaConexaoMs: trocou + MINUTO_MS - T0,
      idadeDaSessaoMs: MINUTO_MS,
      abordagensDaSessao: 0,
      primeiraAbordagemEm: null,
      periodoDaConexao: 'carencia',
    })
  })
})

describe('vendedores adicionais: saúde por vendedor (seção 16)', () => {
  it('o número de outro vendedor da conta em pausa de proteção leva a pausa junto', async () => {
    const c = await prepararConta(T0)
    const t = await abordarVarias(c, T0, 5, 'recusa')
    await avaliar(c, t)
    const doPrincipal = await estadoDe(c)
    expect(doPrincipal?.motivoDaPausa).toBe('recusas')

    // O número sai do principal e entra num vendedor adicional da mesma conta.
    const conexoes = repositorioDeConexoes(c.d1, c.contaId, vendedorPrincipalDa(c.contaId))
    await conexoes.marcarRemovida((await conexoes.obterAtiva())!.id, t + MINUTO_MS)
    const adicional = await criarAdicional(c.d1, c.contaId)
    await conectarVendedor(c.d1, c.contaId, adicional, {
      instancia: `inst-${adicional}`,
      numero: NUMERO_A,
      agora: t + MINUTO_MS,
    })
    expect(await conferirNumero(c.d1, c.contaId, t + 2 * MINUTO_MS, adicional)).toBe(
      'primeiro_numero',
    )
    const herdado = await repositorioDeSaude(c.d1, c.contaId, adicional).obterEstado()
    expect(herdado).toMatchObject({
      pausado: true,
      motivoDaPausa: 'recusas',
      pausadoEm: doPrincipal?.pausadoEm,
    })

    // Repetição não muda o início da pausa.
    await conferirNumero(c.d1, c.contaId, t + 3 * MINUTO_MS, adicional)
    expect((await repositorioDeSaude(c.d1, c.contaId, adicional).obterEstado())?.pausadoEm).toBe(
      doPrincipal?.pausadoEm,
    )
  })
})
