// E-mails de progresso da primeira semana, do motor ao envio, com um provedor simulado (nunca a
// MillionSend real).
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '../../../shared/contratos/conta'
import type { EmailParaEnviar, ProvedorDeEmail } from '../../../shared/contratos/email'
import { DIA_MS, HORA_MS } from '../../../shared/contratos/tempo'
import { daConta, global } from '../../../shared/db/dono'
import {
  assinaturas,
  avisosAoFundador,
  conexoes,
  contas,
  conversas,
  estadosDeEnvioDosVendedores,
  pagamentos,
  passosDoPagamento,
  perfisDosVendedores,
} from '../../../shared/db/esquema'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import {
  contasParaEmailDeProgresso,
  ligarProgresso,
  repositorioDeProgresso,
} from '../../../shared/db/repos/progresso/progresso'
import {
  bancoDeTeste,
  criarContaDeTeste,
  testarIsolamento,
} from '../../../shared/db/testes/isolamento'
import { contaDoTokenDeDescadastro } from '../../../shared/email/descadastro'
import { enviarEmailsPendentes } from '../../../shared/email/envio'
import { rotinaDeRecuperacao } from './index'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

const PAGO = Date.UTC(2026, 11, 1, 15, 0)
const DIA_3 = PAGO + 3 * DIA_MS + HORA_MS
const DIA_6 = PAGO + 6 * DIA_MS + HORA_MS
const novoId = () => crypto.randomUUID()

interface Cenario {
  estadoDoPagamento?: 'pago' | 'reembolsado'
  conexao?: 'conectada' | 'desconectada' | null
  onboarding?: 'concluido' | 'conexao'
  abordadas?: number
  responderam?: number
  interessados?: number
  ultimoAcessoEm?: number | null
  marca?: Partial<{ teste: boolean; ofertasRecusadasEm: number; canceladaEm: number }>
}

/** Conta que pagou em `PAGO`, com o número, as conversas e o último acesso do cenário. */
async function pagante(cenario: Cenario = {}): Promise<IdConta> {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'progresso')
  const escopo = daConta(d1, contaId)
  await escopo.atualizar(contas, {
    onboardingEtapa: cenario.onboarding ?? 'concluido',
    ultimoAcessoEm: cenario.ultimoAcessoEm ?? null,
    ...cenario.marca,
  })
  const assinaturaId = novoId()
  await escopo.inserir(assinaturas, {
    id: assinaturaId,
    estado: cenario.estadoDoPagamento === 'reembolsado' ? 'encerrada' : 'ativa',
    meio: 'cartao',
    provedor: 'abacatepay',
    precoCentavos: 14_700,
    iniciadaEm: PAGO,
    periodoAte: PAGO + 30 * DIA_MS,
    criadoEm: PAGO,
    atualizadoEm: PAGO,
  })
  await escopo.inserir(pagamentos, {
    id: novoId(),
    assinaturaId,
    provedor: 'abacatepay',
    meio: 'cartao',
    idNoProvedor: novoId(),
    valorCentavos: 14_700,
    estado: cenario.estadoDoPagamento ?? 'pago',
    pagoEm: PAGO,
    periodoDe: PAGO,
    periodoAte: PAGO + 30 * DIA_MS,
    criadoEm: PAGO,
    atualizadoEm: PAGO,
  })
  const conexao = cenario.conexao === undefined ? 'conectada' : cenario.conexao
  if (conexao) {
    await escopo.inserir(conexoes, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: novoId(),
      instancia: `instancia-${novoId()}`,
      estado: conexao,
      criadoEm: PAGO,
      atualizadoEm: PAGO,
    })
  }
  // A conta conectada está enviando (os e-mails de ativação, de quem está parado, não entram aqui).
  if (conexao === 'conectada') {
    await escopo.inserir(estadosDeEnvioDosVendedores, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      ultimoEnvioEm: PAGO + 7 * DIA_MS,
      atualizadoEm: PAGO,
    })
  }
  const abordadas = cenario.abordadas ?? 0
  for (let i = 0; i < abordadas; i++) {
    const respondeu = i < (cenario.responderam ?? 0)
    const interessado = i < (cenario.interessados ?? 0)
    await escopo.inserir(conversas, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: novoId(),
      telefone: `55119${String(i).padStart(8, '0')}`,
      origem: 'bot',
      estagio: interessado ? 'interessado' : respondeu ? 'respondeu' : 'abordado',
      abordadoEm: PAGO + DIA_MS,
      respondeuEm: respondeu ? PAGO + 2 * DIA_MS : null,
      interessadoEm: interessado ? PAGO + 2 * DIA_MS : null,
      criadoEm: PAGO + DIA_MS,
      atualizadoEm: PAGO + DIA_MS,
    })
  }
  return contaId
}

function provedorSimulado() {
  const enviados: EmailParaEnviar[] = []
  const provedor: ProvedorDeEmail = {
    enviar: vi.fn(async (email: EmailParaEnviar) => {
      enviados.push(email)
      return { idNoProvedor: `id-${enviados.length}` }
    }),
  }
  return { provedor, enviados }
}

async function enviar(agora: number) {
  const { provedor, enviados } = provedorSimulado()
  await enviarEmailsPendentes({
    d1: bancoDeTeste(),
    provedor: () => provedor,
    siteUrl: 'https://pj-closer.teste',
    agora,
    segredoDoDescadastro: 'segredo-de-teste',
  })
  return enviados
}

const daConta_ = (enviados: EmailParaEnviar[], contaId: IdConta) =>
  enviados.filter((e) => e.para === `${contaId}@teste.invalid`)

describe('e-mails de progresso da primeira semana', () => {
  it('quem entra na vez: pagou há 3 dias, sem entrar há 48 h, sem reembolso nem exclusão', async () => {
    const d1 = bancoDeTeste()
    const vale = await pagante()
    const entrouOntem = await pagante({ ultimoAcessoEm: DIA_3 - DIA_MS })
    const entrouHa2Dias = await pagante({ ultimoAcessoEm: DIA_3 - 49 * HORA_MS })
    const reembolsou = await pagante({ estadoDoPagamento: 'reembolsado' })
    const teste = await pagante({ marca: { teste: true } })
    const naoQuer = await pagante({ marca: { ofertasRecusadasEm: PAGO } })
    const cancelou = await pagante({ marca: { canceladaEm: PAGO + DIA_MS } })

    const naVez = await contasParaEmailDeProgresso(d1, DIA_3, 1)
    expect(naVez).toEqual(expect.arrayContaining([vale, entrouHa2Dias]))
    for (const fora of [entrouOntem, reembolsou, teste, naoQuer, cancelou]) {
      expect(naVez).not.toContain(fora)
    }
    // Antes do dia 3, ninguém; no dia 3 ainda não é a vez do 2.
    expect(await contasParaEmailDeProgresso(d1, PAGO + 3 * DIA_MS - HORA_MS, 1)).not.toContain(vale)
    expect(await contasParaEmailDeProgresso(d1, DIA_3, 2)).not.toContain(vale)
    // No dia 6, a vez é do 2, não mais do 1.
    expect(await contasParaEmailDeProgresso(d1, DIA_6, 1)).not.toContain(vale)
    expect(await contasParaEmailDeProgresso(d1, DIA_6, 2)).toContain(vale)
    // Depois dos 7 dias, nenhum.
    expect(await contasParaEmailDeProgresso(d1, PAGO + 7 * DIA_MS, 2)).not.toContain(vale)
  })

  it('o motor põe na fila uma vez e o envio sai em nome do Marcio com os números da conta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante({ abordadas: 12, responderam: 3, interessados: 1 })

    const resumo = await rotinaDeRecuperacao(d1, DIA_3)
    expect(resumo.erros).toEqual([])
    expect(resumo.progresso).toBeGreaterThanOrEqual(1)
    await rotinaDeRecuperacao(d1, DIA_3 + 5 * 60_000)
    const fila = await repositorioDeEmails(d1, contaId).listar()
    expect(fila.map((e) => [e.tipo, e.chave])).toEqual([['progresso_da_ativacao', 'progresso:1']])

    const meus = daConta_(await enviar(DIA_3 + 60_000), contaId)
    expect(meus).toHaveLength(1)
    expect(meus[0].nomeDoRemetente).toBe('Marcio do PJ Closer')
    expect(meus[0].assunto).toBe('3 empresas já responderam ao seu vendedor')
    expect(meus[0].texto).toContain('Faz 3 dias que você assinou')
    expect(meus[0].texto).toContain('abordou 12 empresas, e 3 responderam')
    expect(meus[0].texto).toContain('1 demonstrou interesse')
    expect(meus[0].texto).toContain('https://pj-closer.teste/conversas')
    // Link assinado de descadastro, sem a conta em claro.
    const link = /Não quero mais receber estes e-mails: (\S+)/.exec(meus[0].texto)?.[1] ?? ''
    expect(link).toMatch(/^https:\/\/pj-closer\.teste\/api\/email\/descadastro\?t=[\w-]+$/)
    expect(link).not.toContain(contaId)
    expect(await contaDoTokenDeDescadastro('segredo-de-teste', link.split('t=')[1])).toBe(contaId)
  })

  it('a chave do painel desligada: nada entra na fila, e o que já estava nela não sai', async () => {
    const d1 = bancoDeTeste()
    const naFila = await pagante({ abordadas: 3 })
    await rotinaDeRecuperacao(d1, DIA_3)
    expect(await repositorioDeEmails(d1, naFila).listar()).toHaveLength(1)
    const depois = await pagante({ abordadas: 3 })
    try {
      await ligarProgresso(d1, false, DIA_3)
      const resumo = await rotinaDeRecuperacao(d1, DIA_3 + 60_000)
      expect(resumo.erros).toEqual([])
      expect(await repositorioDeEmails(d1, depois).listar()).toHaveLength(0)
      expect(daConta_(await enviar(DIA_3 + 2 * 60_000), naFila)).toHaveLength(0)
      expect((await repositorioDeEmails(d1, naFila).listar())[0]).toMatchObject({
        estado: 'descartado',
        erro: 'os e-mails de progresso estão desligados no painel',
      })
    } finally {
      await ligarProgresso(d1, true, DIA_3)
    }
    // Religada, a conta que ficou de fora entra na próxima passada.
    await rotinaDeRecuperacao(d1, DIA_3 + 3 * 60_000)
    expect(await repositorioDeEmails(d1, depois).listar()).toHaveLength(1)
  })

  it('não sai se a pessoa entrou no PJ Closer entre a fila e o envio', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante({ abordadas: 4 })
    await rotinaDeRecuperacao(d1, DIA_3)
    expect(await repositorioDeEmails(d1, contaId).listar()).toHaveLength(1)

    await daConta(d1, contaId).atualizar(contas, { ultimoAcessoEm: DIA_3 + 30_000 })
    expect(daConta_(await enviar(DIA_3 + 60_000), contaId)).toHaveLength(0)
    expect((await repositorioDeEmails(d1, contaId).listar())[0]).toMatchObject({
      estado: 'descartado',
      erro: 'a pessoa entrou no PJ Closer nas últimas 48 h',
    })
  })

  it('sem resposta ainda: explica a rampa; no dia 6 sai o segundo', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante({ abordadas: 20 })
    await rotinaDeRecuperacao(d1, DIA_6)
    const fila = await repositorioDeEmails(d1, contaId).listar()
    // Só o 2: o 1 perdeu a vez.
    expect(fila.map((e) => e.chave)).toEqual(['progresso:2'])

    const [email] = daConta_(await enviar(DIA_6 + 60_000), contaId)
    expect(email.assunto).toBe('O seu vendedor já abordou 20 empresas')
    expect(email.texto).toContain('Faz 6 dias que você assinou')
    expect(email.texto).toContain('até 30 mensagens por dia no começo')
    expect(email.texto).toContain('Não dá para dizer o dia exato')
  })

  it('sem número conectado: o próximo passo é conectar', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante({ conexao: null, onboarding: 'conexao' })
    await rotinaDeRecuperacao(d1, DIA_3)
    const [email] = daConta_(await enviar(DIA_3 + 60_000), contaId)
    expect(email.assunto).toBe('Falta conectar o número para o seu vendedor começar')
    expect(email.texto).toContain('https://pj-closer.teste/comecar')
  })
})

testarIsolamento('progresso da primeira semana', {
  async semear(d1, contaA) {
    const escopo = daConta(d1, contaA)
    const assinaturaId = novoId()
    await escopo.inserir(assinaturas, {
      id: assinaturaId,
      estado: 'ativa',
      meio: 'cartao',
      provedor: 'abacatepay',
      precoCentavos: 14_700,
      criadoEm: PAGO,
      atualizadoEm: PAGO,
    })
    await escopo.inserir(pagamentos, {
      id: novoId(),
      assinaturaId,
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: novoId(),
      valorCentavos: 14_700,
      estado: 'reembolsado',
      pagoEm: PAGO,
      criadoEm: PAGO,
      atualizadoEm: PAGO,
    })
    await escopo.atualizar(contas, { ultimoAcessoEm: PAGO })
    return null
  },
  tentativas: {
    'ver o primeiro pagamento de A': async (d1, contaB) =>
      (await repositorioDeProgresso(d1, contaB).situacao())?.primeiroPagoEm,
    'ver o reembolso de A': async (d1, contaB) =>
      (await repositorioDeProgresso(d1, contaB).situacao())?.reembolsou,
    'ver a assinatura de A': async (d1, contaB) =>
      (await repositorioDeProgresso(d1, contaB).situacao())?.assinaturaAtiva,
    'ver o último acesso de A': async (d1, contaB) =>
      (await repositorioDeProgresso(d1, contaB).situacao())?.ultimoAcessoEm,
  },
})

describe('ativação de quem pagou (4.5)', () => {
  it('sem número: e-mail em 2 h e em 24 h, em nome do Marcio, com o link do número; para ao conectar', async () => {
    const d1 = bancoDeTeste()
    const semNumero = await pagante({ conexao: null, onboarding: 'conexao' })
    const conectou = await pagante({ conexao: null, onboarding: 'conexao' })

    await rotinaDeRecuperacao(d1, PAGO + HORA_MS)
    expect(await repositorioDeEmails(d1, semNumero).listar()).toEqual([])

    await rotinaDeRecuperacao(d1, PAGO + 2 * HORA_MS)
    const chaves = async (contaId: IdConta) =>
      (await repositorioDeEmails(d1, contaId).listar()).map((e) => e.chave)
    expect(await chaves(semNumero)).toEqual(['ativacao:sem_numero_2h'])
    const meus = daConta_(await enviar(PAGO + 2 * HORA_MS + 60_000), semNumero)
    expect(meus).toHaveLength(1)
    expect(meus[0].nomeDoRemetente).toBe('Marcio do PJ Closer')
    expect(meus[0].assunto).toBe('Falta 1 passo para o seu vendedor começar')
    expect(meus[0].texto).toContain('https://pj-closer.teste/numero')

    // quem conectou antes das 24 h não recebe o segundo
    await daConta(d1, conectou).inserir(conexoes, {
      vendedorId: vendedorPrincipalDa(conectou),
      id: novoId(),
      instancia: `instancia-${novoId()}`,
      estado: 'conectada',
      conectadaEm: PAGO + 3 * HORA_MS,
      criadoEm: PAGO,
      atualizadoEm: PAGO,
    })
    await daConta(d1, conectou).inserir(estadosDeEnvioDosVendedores, {
      vendedorId: vendedorPrincipalDa(conectou),
      ultimoEnvioEm: PAGO + 5 * HORA_MS,
      atualizadoEm: PAGO,
    })
    await rotinaDeRecuperacao(d1, PAGO + 25 * HORA_MS)
    expect(await chaves(semNumero)).toEqual(['ativacao:sem_numero_2h', 'ativacao:sem_numero_24h'])
    expect(await chaves(conectou)).toEqual(['ativacao:sem_numero_2h'])
  })

  it('às 9h de Brasília, o fundador recebe a lista dos pagantes sem envio, uma vez por dia', async () => {
    const d1 = bancoDeTeste()
    const contaId = await pagante({ conexao: null, onboarding: 'conexao' })
    const nove = Date.UTC(2026, 11, 3, 12, 5) // 9h05 em Brasília
    await rotinaDeRecuperacao(d1, nove - HORA_MS)
    await rotinaDeRecuperacao(d1, nove)
    await rotinaDeRecuperacao(d1, nove + HORA_MS)
    const avisos = await global(d1).selecionar(avisosAoFundador)
    const doDia = avisos.filter((a) => a.chave === 'pagantes-sem-envio:2026-12-03')
    expect(doDia).toHaveLength(1)
    expect(doDia[0].texto).toMatch(/^Pagantes sem envio: \d+/)
    expect(doDia[0].texto).toContain(`${contaId}@teste.invalid`)
    expect(doDia[0].texto).toContain('sem número')
  })
})

describe('recuperação em 1 hora (4.7)', () => {
  it('saiu do /assinar sem pagar: um e-mail 30 a 60 min depois, com as empresas da prévia', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'checkout')
    const saiu = Date.UTC(2026, 11, 10, 15, 0) // fora da Black Friday
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(contas, { onboardingEtapa: 'busca' })
    await escopo.inserir(perfisDosVendedores, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      respostas: {
        _previa: JSON.stringify({
          nicho: 'Clínicas de estética',
          cidade: 'Santo André',
          empresas: [
            { nome: 'Bella Pele' },
            { nome: 'Renova' },
            { nome: 'Lumi' },
            { nome: 'Vita' },
          ],
        }),
      },
      criadoEm: saiu,
      atualizadoEm: saiu,
    })
    for (const passo of ['visitou', 'saiu'] as const) {
      await escopo.inserir(passosDoPagamento, {
        id: novoId(),
        passo,
        primeiraEm: saiu - 60_000,
        ultimaEm: saiu,
      })
    }
    const chaves = async () =>
      (await repositorioDeEmails(d1, contaId).listar())
        .filter((e) => e.tipo === 'recuperacao_do_checkout')
        .map((e) => e.chave)

    await rotinaDeRecuperacao(d1, saiu + 20 * 60_000)
    expect(await chaves()).toEqual([])
    await rotinaDeRecuperacao(d1, saiu + 35 * 60_000)
    await rotinaDeRecuperacao(d1, saiu + 40 * 60_000)
    expect(await chaves()).toEqual(['checkout:1'])

    const meus = daConta_(await enviar(saiu + 36 * 60_000), contaId).filter((e) =>
      e.assunto.includes('esperando'),
    )
    expect(meus).toHaveLength(1)
    expect(meus[0].nomeDoRemetente).toBe('Marcio do PJ Closer')
    expect(meus[0].assunto).toBe('Suas 4 empresas em Santo André estão esperando')
    expect(meus[0].texto).toContain('Bella Pele, Renova, Lumi e mais 1')
    expect(meus[0].texto).toContain('https://pj-closer.teste/assinar')
  })
})
