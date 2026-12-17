// Rotina dos e-mails do vendedor (#675): quem entra na fila, quando, que cada e-mail entra uma vez e,
// do motor ao envio, com um provedor simulado (nunca a MillionSend), o que chega à pessoa.
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EmailParaEnviar, ProvedorDeEmail } from '../../../shared/contratos/email'
import { DIA_MS, HORA_MS, MINUTO_MS, type Instante } from '../../../shared/contratos/tempo'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'
import { daConta, global } from '../../../shared/db/dono'
import {
  assinaturas,
  campanhas,
  conexoes,
  configuracoes,
  contas,
  conversas,
  estadosDeEnvioDosVendedores,
  filaDeEnvio,
  leads,
  pagamentos,
} from '../../../shared/db/esquema'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { contaDoTokenDeDescadastro } from '../../../shared/email/descadastro'
import { enviarEmailsPendentes } from '../../../shared/email/envio'
import { like } from 'drizzle-orm'
import { rotinaDosEmailsDoVendedor } from './index'

const brasilia = (dia: string, hora: number) =>
  Date.parse(`${dia}T00:00:00.000Z`) + (hora + 3) * HORA_MS
const PAGO = brasilia('2026-12-11', 10) // sexta
const DIA_4 = PAGO + 3 * DIA_MS + HORA_MS // segunda, 14/12, 11h
const novoId = () => crypto.randomUUID()

interface Cenario {
  pagoEm?: Instante
  conectado?: boolean
  naFila?: number
  ultimoEnvioEm?: Instante | null
  interessada?: boolean
  /** A campanha (com as empresas da fila) foi pausada pelo cliente. */
  campanhaPausada?: boolean
}

async function pagante(c: Cenario = {}): Promise<IdConta> {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'rotina')
  const escopo = daConta(d1, contaId)
  const vendedorId = vendedorPrincipalDa(contaId)
  const pagoEm = c.pagoEm ?? PAGO
  const assinaturaId = novoId()
  await escopo.inserir(assinaturas, {
    id: assinaturaId,
    estado: 'ativa',
    meio: 'cartao',
    provedor: 'abacatepay',
    precoCentavos: 4_790,
    iniciadaEm: pagoEm,
    periodoAte: pagoEm + 30 * DIA_MS,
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
    estado: 'pago',
    pagoEm,
    periodoDe: pagoEm,
    periodoAte: pagoEm + 30 * DIA_MS,
    criadoEm: pagoEm,
    atualizadoEm: pagoEm,
  })
  if (c.conectado ?? true) {
    await escopo.inserir(conexoes, {
      id: novoId(),
      vendedorId,
      instancia: `i-${novoId()}`,
      estado: 'conectada',
      conectadaEm: pagoEm,
      criadoEm: pagoEm,
      atualizadoEm: pagoEm,
    })
  }
  await escopo.inserir(estadosDeEnvioDosVendedores, {
    vendedorId,
    ultimoEnvioEm: c.ultimoEnvioEm === undefined ? DIA_4 - HORA_MS : c.ultimoEnvioEm,
    atualizadoEm: pagoEm,
  })
  const campanhaId = novoId()
  await escopo.inserir(campanhas, {
    id: campanhaId,
    vendedorId,
    nome: 'Dentistas',
    estilo: 'direto',
    estado: c.campanhaPausada ? 'pausada' : 'ativa',
    criadoEm: pagoEm,
    atualizadoEm: pagoEm,
  })
  for (let i = 0; i < (c.naFila ?? 5); i++) {
    const leadId = novoId()
    await escopo.inserir(leads, {
      id: leadId,
      lugarId: `l-${leadId}`,
      nome: `Empresa ${i}`,
      telefone: `551191${String(i).padStart(6, '0')}`,
      criadoEm: pagoEm,
    })
    await escopo.inserir(filaDeEnvio, {
      id: novoId(),
      vendedorId,
      campanhaId,
      leadId,
      criadoEm: pagoEm,
    })
  }
  if (c.interessada) {
    await escopo.inserir(conversas, {
      id: novoId(),
      vendedorId,
      telefone: '5511999990000',
      origem: 'bot',
      estagio: 'interessado',
      abordadoEm: pagoEm,
      respondeuEm: pagoEm,
      interessadoEm: pagoEm + HORA_MS,
      criadoEm: pagoEm,
      atualizadoEm: pagoEm,
    })
  }
  return contaId
}

const rodar = (agora: Instante) => rotinaDosEmailsDoVendedor(bancoDeTeste(), agora)

/** Envia a fila com um provedor simulado e devolve só o que foi para a conta. */
async function enviar(contaId: IdConta, agora: Instante): Promise<EmailParaEnviar[]> {
  const enviados: EmailParaEnviar[] = []
  const provedor: ProvedorDeEmail = {
    enviar: vi.fn(async (email: EmailParaEnviar) => {
      enviados.push(email)
      return { idNoProvedor: `id-${enviados.length}` }
    }),
  }
  await enviarEmailsPendentes({
    d1: bancoDeTeste(),
    provedor: () => provedor,
    siteUrl: 'https://pj-closer.teste',
    agora,
    segredoDoDescadastro: 'segredo-de-teste',
  })
  return enviados.filter((e) => e.para === `${contaId}@teste.invalid`)
}

/** O link assinado de descadastro aponta para a conta, sem ela em claro. */
async function conferirDescadastro(email: EmailParaEnviar, contaId: IdConta) {
  const link = /Não quero mais receber estes e-mails: (\S+)/.exec(email.texto)?.[1] ?? ''
  expect(link).toMatch(/^https:\/\/pj-closer\.teste\/api\/email\/descadastro\?t=[\w-]+$/)
  expect(link).not.toContain(contaId)
  expect(await contaDoTokenDeDescadastro('segredo-de-teste', link.split('t=')[1])).toBe(contaId)
}

async function estados(contaId: IdConta): Promise<string[]> {
  return (await repositorioDeEmails(bancoDeTeste(), contaId).listar()).map((e) => e.estado)
}

async function chaves(contaId: IdConta): Promise<string[]> {
  return (await repositorioDeEmails(bancoDeTeste(), contaId).listar()).map((e) => e.chave)
}

async function esquecerPassadas() {
  await global(bancoDeTeste()).apagar(configuracoes, like(configuracoes.chave, 'passada:%'))
}

// Muitas contas e passadas por teste: com a suíte inteira rodando, passa dos 5 s padrão.
describe('rotina dos e-mails do vendedor', { timeout: 30_000 }, () => {
  it('fora do horário comercial não faz nada', async () => {
    await esquecerPassadas()
    const parado = await pagante({ conectado: false })
    expect(await rodar(DIA_4 - 3 * HORA_MS)).toEqual({ parados: 0, resumos: 0, erros: [] })
    expect(await rodar(PAGO + DIA_MS + HORA_MS)).toEqual({ parados: 0, resumos: 0, erros: [] })
    expect(await chaves(parado)).toEqual([])
  })

  it('dia 4: campanha pausada pelo cliente com empresas esperando não é fila vazia; número caído é', async () => {
    await esquecerPassadas()
    const pausou = await pagante({ campanhaPausada: true, ultimoEnvioEm: null })
    const pausouECaiu = await pagante({ campanhaPausada: true, conectado: false })
    const vazia = await pagante({ naFila: 0 })
    await rodar(DIA_4)
    expect(await chaves(pausou)).toEqual([])
    expect(await chaves(pausouECaiu)).toEqual(['vendedor_parado'])
    expect(await chaves(vazia)).toEqual(['vendedor_parado'])
  })

  it('dia 4, do motor ao envio: em nome do Marcio, com o motivo e o descadastro; descartado se voltou', async () => {
    await esquecerPassadas()
    const contaId = await pagante({ conectado: false })
    const voltou = await pagante({ conectado: false })
    await rodar(DIA_4)
    expect(await chaves(contaId)).toEqual(['vendedor_parado'])
    expect(await chaves(voltou)).toEqual(['vendedor_parado'])

    // Entre a fila e o envio, o número de uma das contas foi conectado de novo.
    await daConta(bancoDeTeste(), voltou).inserir(conexoes, {
      id: novoId(),
      vendedorId: vendedorPrincipalDa(voltou),
      instancia: `i-${novoId()}`,
      estado: 'conectada',
      conectadaEm: DIA_4,
      criadoEm: DIA_4,
      atualizadoEm: DIA_4,
    })
    const agora = DIA_4 + MINUTO_MS
    const [email] = await enviar(contaId, agora)
    expect(email.nomeDoRemetente).toBe('Marcio do PJ Closer')
    expect(email.assunto).toBe('Seu vendedor está parado: o WhatsApp não está conectado')
    expect(email.texto).toContain('https://pj-closer.teste/numero')
    await conferirDescadastro(email, contaId)
    expect(await estados(contaId)).toEqual(['enviado'])
    expect(await estados(voltou)).toEqual(['descartado'])
  })

  it('resumo, do motor ao envio: do PJ Closer, com os números e o descadastro; descartado se a pessoa saiu', async () => {
    await esquecerPassadas()
    const contaId = await pagante({ pagoEm: brasilia('2026-11-20', 10) })
    const saiu = await pagante({ pagoEm: brasilia('2026-11-20', 10) })
    const de = brasilia('2026-12-14', 0) // segunda que abre a semana resumida
    await daConta(bancoDeTeste(), contaId).inserir(conversas, {
      id: novoId(),
      vendedorId: vendedorPrincipalDa(contaId),
      telefone: '5511955554444',
      origem: 'bot',
      estagio: 'respondeu',
      abordadoEm: de + DIA_MS,
      respondeuEm: de + 2 * DIA_MS,
      ultimaMensagemEm: de + 2 * DIA_MS,
      criadoEm: de,
      atualizadoEm: de,
    })
    const segunda = brasilia('2026-12-21', 9.5)
    for (let passada = 0; passada < 8; passada++) await rodar(segunda + passada * 10 * MINUTO_MS)
    expect(await chaves(contaId)).toEqual(['resumo_semanal:2026-12-21'])

    await daConta(bancoDeTeste(), saiu).atualizar(contas, { ofertasRecusadasEm: segunda })
    const [email] = await enviar(contaId, segunda + 2 * HORA_MS)
    expect(email.nomeDoRemetente).toBeUndefined()
    expect(email.assunto).toBe('Sua semana no PJ Closer: 1 empresa abordada')
    expect(email.texto).toContain('Responderam: 1')
    await conferirDescadastro(email, contaId)
    expect(await estados(contaId)).toEqual(['enviado'])
    expect(await estados(saiu)).toEqual(['descartado'])
  })

  it('dia 4: só o vendedor parado e sem interessada, uma vez por conta', async () => {
    await esquecerPassadas()
    const desconectado = await pagante({ conectado: false })
    const filaVazia = await pagante({ naFila: 0 })
    // Pagou na quinta e nunca enviou: na terça já são 48 h de dias de envio.
    const semEnvio = await pagante({ pagoEm: PAGO - DIA_MS, ultimoEnvioEm: null })
    // Enviou na sexta: na segunda ainda não parou (o fim de semana não conta).
    const enviouSexta = await pagante({ ultimoEnvioEm: PAGO + 7 * HORA_MS })
    const enviando = await pagante()
    const comInteressada = await pagante({ conectado: false, interessada: true })

    const resumo = await rodar(DIA_4)
    expect(resumo.erros).toEqual([])
    for (const conta of [desconectado, filaVazia]) {
      expect(await chaves(conta)).toEqual(['vendedor_parado'])
    }
    for (const conta of [enviando, comInteressada, enviouSexta])
      expect(await chaves(conta)).toEqual([])

    // A próxima passada (uma hora depois) e as dos outros dias não repetem; a conta que só agora
    // parou entra, se ainda está na vez.
    await daConta(bancoDeTeste(), enviando).atualizar(conexoes, { estado: 'desconectada' })
    await rodar(DIA_4 + 30 * MINUTO_MS) // dentro do intervalo da passada: nada é lido
    expect(await chaves(enviando)).toEqual([])
    await rodar(DIA_4 + HORA_MS)
    await rodar(DIA_4 + DIA_MS)
    for (const conta of [desconectado, filaVazia, semEnvio, enviando]) {
      expect(await chaves(conta)).toEqual(['vendedor_parado'])
    }
  })

  it('resumo: um por semana e por conta, no ritmo das passadas', async () => {
    await esquecerPassadas()
    const antigas = await Promise.all(
      Array.from({ length: 25 }, () => pagante({ pagoEm: brasilia('2026-11-20', 10) })),
    )
    const segunda = brasilia('2026-12-21', 9.5)

    const primeira = await rodar(segunda)
    expect(primeira.erros).toEqual([])
    expect(primeira.resumos).toBe(20)
    // Dentro dos 10 minutos, a passada não se repete.
    expect((await rodar(segunda + 5 * MINUTO_MS)).resumos).toBe(0)
    for (let passada = 1; passada <= 6; passada++) await rodar(segunda + passada * 10 * MINUTO_MS)
    for (const conta of antigas) expect(await chaves(conta)).toEqual(['resumo_semanal:2026-12-21'])

    // Na semana seguinte, o próximo.
    for (let passada = 0; passada < 8; passada++) {
      await rodar(brasilia('2026-12-28', 10) + passada * 10 * MINUTO_MS)
    }
    expect(await chaves(antigas[0])).toEqual([
      'resumo_semanal:2026-12-21',
      'resumo_semanal:2026-12-28',
    ])
  })
})
