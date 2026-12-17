// Envio da fila de e-mails com um provedor simulado (nunca a MillionSend real).
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { IdConta } from '../contratos/conta'
import { ErroDoEmail, type EmailParaEnviar, type ProvedorDeEmail } from '../contratos/email'
import { DIA_MS, MINUTO_MS } from '../contratos/tempo'
import { daConta } from '../db/dono'
import { assinaturas, conexoes } from '../db/esquema'
import { repositorioDeEmails } from '../db/repos/emails/emails'
import { enfileirarAvisosDeRenovacaoAnual } from '../db/repos/emails/renovacao-anual'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { enviarEmailsPendentes, esperaDaNovaTentativa, TENTATIVAS_DO_EMAIL } from './envio'
import { montarEmail } from './textos'
import { vendedorPrincipalDa } from '../contratos/vendedor'

function provedorSimulado(falha?: () => never) {
  const enviados: EmailParaEnviar[] = []
  const provedor: ProvedorDeEmail = {
    enviar: vi.fn(async (email: EmailParaEnviar) => {
      if (falha) falha()
      enviados.push(email)
      return { idNoProvedor: `id-${enviados.length}` }
    }),
  }
  return { provedor, enviados }
}

async function contaComConexao(estado: 'conectada' | 'desconectada' | 'banida') {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'email')
  const conexaoId = crypto.randomUUID()
  await daConta(d1, contaId).inserir(conexoes, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: conexaoId,
    instancia: `instancia-${conexaoId}`,
    estado,
    criadoEm: 1,
    atualizadoEm: 1,
  })
  return { d1, contaId, conexaoId }
}

const doEmail = async (contaId: IdConta) =>
  (await repositorioDeEmails(bancoDeTeste(), contaId).listar())[0]

describe('envio dos e-mails da fila', () => {
  it('manda uma vez, para o e-mail do login, com resposta ao suporte e chave de idempotência', async () => {
    const { d1, contaId, conexaoId } = await contaComConexao('banida')
    await repositorioDeEmails(d1, contaId).enfileirar(
      { tipo: 'numero_banido', chave: `banimento:${conexaoId}`, dados: { conexaoId } },
      1_000,
    )
    const { provedor, enviados } = provedorSimulado()
    const deps = { d1, provedor: () => provedor, siteUrl: 'https://pj-closer.teste', agora: 2_000 }

    const resumo = await enviarEmailsPendentes(deps)
    expect(resumo).toMatchObject({ enviados: 1, erros: [] })
    const meu = enviados.filter((e) => e.para === `${contaId}@teste.invalid`)
    expect(meu).toHaveLength(1)
    expect(meu[0]).toMatchObject({
      assunto: 'PJ Closer: o WhatsApp bloqueou o seu número',
      responderPara: 'suporte@pjcloser.com',
    })
    expect(meu[0].chaveDeIdempotencia).toMatch(/^pj-closer-email-/)
    expect(meu[0].texto).toContain('https://pj-closer.teste/numero')
    expect(await doEmail(contaId)).toMatchObject({ estado: 'enviado', enviadoEm: 2_000 })

    // A rotina seguinte não manda de novo.
    await enviarEmailsPendentes({ ...deps, agora: 3_000 })
    expect(enviados.filter((e) => e.para === `${contaId}@teste.invalid`)).toHaveLength(1)
  })

  it('descarta o aviso que não vale mais: o número voltou, a cobrança não está mais em tentativa', async () => {
    const { d1, contaId, conexaoId } = await contaComConexao('conectada')
    const repo = repositorioDeEmails(d1, contaId)
    await repo.enfileirar(
      { tipo: 'numero_caiu', chave: `queda:${conexaoId}:1`, dados: { conexaoId } },
      1_000,
    )
    await repo.enfileirar(
      { tipo: 'cobranca_falhou', chave: 'cobranca_falhou:a:1', dados: { novaTentativaEm: 9 } },
      1_000,
    )
    const { provedor, enviados } = provedorSimulado()
    await enviarEmailsPendentes({ d1, provedor: () => provedor, siteUrl: '', agora: 2_000 })

    expect(enviados.filter((e) => e.para === `${contaId}@teste.invalid`)).toHaveLength(0)
    const estados = (await repo.listar()).map((e) => [e.tipo, e.estado]).sort()
    expect(estados).toEqual([
      ['cobranca_falhou', 'descartado'],
      ['numero_caiu', 'descartado'],
    ])
  })

  it('e-mail de oferta liberada ou recusada que ficou na fila é descartado, sem quebrar (#210)', async () => {
    const { d1, contaId } = await contaComConexao('conectada')
    const repo = repositorioDeEmails(d1, contaId)
    await repo.enfileirar({ tipo: 'oferta_liberada', chave: 'oferta_liberada:1' }, 1_000)
    await repo.enfileirar({ tipo: 'oferta_recusada', chave: 'oferta_recusada:1' }, 1_000)
    const { provedor, enviados } = provedorSimulado()
    const resumo = await enviarEmailsPendentes({
      d1,
      provedor: () => provedor,
      siteUrl: '',
      agora: 2_000,
    })

    expect(resumo.erros).toEqual([])
    expect(enviados.filter((e) => e.para === `${contaId}@teste.invalid`)).toHaveLength(0)
    const estados = (await repo.listar()).map((e) => [e.tipo, e.estado]).sort()
    expect(estados).toEqual([
      ['oferta_liberada', 'descartado'],
      ['oferta_recusada', 'descartado'],
    ])
  })

  it('a queda sai enquanto o número segue fora; vira descarte se ele foi banido', async () => {
    const { d1, contaId, conexaoId } = await contaComConexao('desconectada')
    const repo = repositorioDeEmails(d1, contaId)
    await repo.enfileirar(
      { tipo: 'numero_caiu', chave: `queda:${conexaoId}:1`, dados: { conexaoId } },
      1_000,
    )
    await repo.enfileirar(
      { tipo: 'numero_caiu', chave: `queda:${conexaoId}:2`, dados: { conexaoId } },
      1_000,
    )
    const { provedor, enviados } = provedorSimulado()
    const [primeiro, segundo] = await repo.listar()
    // só o primeiro está pronto agora
    await repo.devolver(segundo.id, 0, '', 50_000, 1_000)
    await enviarEmailsPendentes({ d1, provedor: () => provedor, siteUrl: '', agora: 2_000 })
    expect((await repo.obter(primeiro.id))?.estado).toBe('enviado')

    await daConta(d1, contaId).atualizar(conexoes, { estado: 'banida' }, eq(conexoes.id, conexaoId))
    await enviarEmailsPendentes({ d1, provedor: () => provedor, siteUrl: '', agora: 60_000 })
    expect((await repo.obter(segundo.id))?.estado).toBe('descartado')
    expect(enviados.filter((e) => e.para === `${contaId}@teste.invalid`)).toHaveLength(1)
  })

  it('sem a chave da MillionSend, o e-mail falha com o motivo e nada mais quebra', async () => {
    const { d1, contaId, conexaoId } = await contaComConexao('banida')
    await repositorioDeEmails(d1, contaId).enfileirar(
      { tipo: 'numero_banido', chave: `banimento:${conexaoId}`, dados: { conexaoId } },
      1_000,
    )
    const resumo = await enviarEmailsPendentes({
      d1,
      provedor: () => {
        throw new ErroDoEmail('sem_configuracao', 'E-mail desligado: falta MILLIONSEND_API_KEY.')
      },
      siteUrl: '',
      agora: 2_000,
    })
    expect(resumo.erros).toContain('E-mail desligado: falta MILLIONSEND_API_KEY.')
    expect(await doEmail(contaId)).toMatchObject({
      estado: 'falhou',
      erro: 'E-mail desligado: falta MILLIONSEND_API_KEY.',
    })
  })

  it('falha passageira volta para a fila com espera crescente; a recusa encerra', async () => {
    const { d1, contaId, conexaoId } = await contaComConexao('banida')
    const repo = repositorioDeEmails(d1, contaId)
    await repo.enfileirar(
      { tipo: 'numero_banido', chave: `banimento:${conexaoId}`, dados: { conexaoId } },
      1_000,
    )
    const foraDoAr = provedorSimulado(() => {
      throw new ErroDoEmail('temporario', 'MillionSend recusou o e-mail (503)')
    })
    let agora = 2_000
    for (let tentativa = 1; tentativa < TENTATIVAS_DO_EMAIL; tentativa++) {
      await enviarEmailsPendentes({ d1, provedor: () => foraDoAr.provedor, siteUrl: '', agora })
      const email = await doEmail(contaId)
      expect(email).toMatchObject({ estado: 'pendente', tentativas: tentativa })
      expect(email.enviarAPartirDe).toBe(agora + esperaDaNovaTentativa(tentativa))
      agora = email.enviarAPartirDe
    }
    await enviarEmailsPendentes({ d1, provedor: () => foraDoAr.provedor, siteUrl: '', agora })
    expect(await doEmail(contaId)).toMatchObject({
      estado: 'falhou',
      tentativas: TENTATIVAS_DO_EMAIL,
    })

    const outra = await contaComConexao('banida')
    await repositorioDeEmails(outra.d1, outra.contaId).enfileirar(
      { tipo: 'numero_banido', chave: 'b', dados: { conexaoId: outra.conexaoId } },
      1_000,
    )
    const recusa = provedorSimulado(() => {
      throw new ErroDoEmail('recusado', 'MillionSend recusou o e-mail (422)')
    })
    await enviarEmailsPendentes({ d1, provedor: () => recusa.provedor, siteUrl: '', agora })
    expect(await doEmail(outra.contaId)).toMatchObject({ estado: 'falhou', tentativas: 1 })
  })

  it('destinatário suprimido na MillionSend: descarta de vez, sem erro no resumo (#257)', async () => {
    const { d1, contaId, conexaoId } = await contaComConexao('banida')
    await repositorioDeEmails(d1, contaId).enfileirar(
      { tipo: 'numero_banido', chave: `banimento:${conexaoId}`, dados: { conexaoId } },
      1_000,
    )
    const suprimido = provedorSimulado(() => {
      throw new ErroDoEmail(
        'suprimido',
        'MillionSend recusou o e-mail (422): all_recipients_suppressed: All recipients are suppressed',
        422,
      )
    })
    vi.spyOn(console, 'log').mockImplementation(() => {})

    const resumo = await enviarEmailsPendentes({
      d1,
      provedor: () => suprimido.provedor,
      siteUrl: '',
      agora: 2_000,
    })

    expect(resumo).toMatchObject({ descartados: 1, falharam: 0, devolvidos: 0, erros: [] })
    const email = await doEmail(contaId)
    expect(email).toMatchObject({ estado: 'descartado' })
    expect(email.erro).toContain('destinatário suprimido na MillionSend')
    // Não volta para a fila: a próxima passada não tenta de novo.
    await enviarEmailsPendentes({
      d1,
      provedor: () => suprimido.provedor,
      siteUrl: '',
      agora: 10 ** 12,
    })
    expect(suprimido.provedor.enviar).toHaveBeenCalledTimes(1)
  })
})

describe('textos', () => {
  const contexto = { siteUrl: 'https://pj-closer.teste', agora: Date.UTC(2026, 10, 12, 15) }

  it('todo aviso tem o caminho de suporte e não promete resultado', () => {
    const casos = [
      montarEmail('cobranca_falhou', { novaTentativaEm: Date.UTC(2026, 10, 13, 15) }, contexto),
      montarEmail('assinatura_vencida', { vencidaEm: Date.UTC(2026, 10, 12, 15) }, contexto),
      montarEmail('numero_caiu', { conexaoId: 'c' }, contexto),
      montarEmail('numero_banido', { conexaoId: 'c' }, contexto),
      montarEmail(
        'passagem',
        { passagemId: 'p', empresa: 'Padaria', motivo: 'interesse' },
        contexto,
      ),
    ]
    for (const { assunto, texto } of casos) {
      expect(assunto).toMatch(/^PJ Closer/)
      expect(texto).toContain('(11) 99999-0000')
      expect(texto).not.toMatch(/garant|vend(a|er) mais|clientes novos/i)
    }
    expect(casos[0].texto).toContain('13/11 às 12:00')
    expect(casos[1].texto).toContain('Até 15/11 às 12:00')
    expect(casos[1].texto).toContain('removida em 19/11')
    expect(casos[4].assunto).toBe('PJ Closer: Padaria precisa de você')
    expect(casos[4].texto).toContain('https://pj-closer.teste/conversas')
  })

  it('aviso de interessado no texto novo: espera, empresa, fala do lead, link curto e número', () => {
    const { assunto, texto } = montarEmail(
      'passagem',
      {
        passagemId: 'p',
        empresa: 'Clínica Bella Pele',
        motivo: 'interesse',
        lembrete: 'lembrete_2h',
        cidade: 'Santo André',
        ultimaMensagem: 'Quanto fica um site com agenda?',
        resumo: 'quer site com agendamento, pediu preço.',
        conversaId: 'abcdef12-3456-7890-abcd-ef1234567890',
        passagemEm: contexto.agora - 2 * 60 * 60 * 1000,
      },
      contexto,
    )
    expect(assunto).toBe('PJ Closer: 🔥 Interessado esperando há 2 h · Clínica Bella Pele')
    expect(texto).toContain('Clínica Bella Pele (Santo André)')
    expect(texto).toContain('“Quanto fica um site com agenda?”')
    expect(texto).toContain('Resumo: quer site com agendamento, pediu preço.')
    expect(texto).toContain('Responder: https://pj-closer.teste/c/abcdef1234')
    expect(texto).toContain('(lembrete 2 de 3)')
  })

  it('acesso encerrado: número desconectado, dados guardados e como voltar', () => {
    const { assunto, texto } = montarEmail('acesso_encerrado', { conexaoId: 'c' }, contexto)
    expect(assunto).toBe('PJ Closer: o seu número foi desconectado')
    expect(texto).toContain('foi desconectado')
    expect(texto).toContain('continuam guardadas')
    expect(texto).toContain('https://pj-closer.teste/assinar')
    expect(texto).toContain('(11) 99999-0000')
  })

  it('renovação anual: data, valor e como cancelar; descartada se cancelou depois de entrar na fila', async () => {
    const d1 = bancoDeTeste()
    const renova = Date.UTC(2028, 2, 10, 15)
    const agora = renova - 7 * DIA_MS
    const contas = [await criarContaDeTeste(d1, 'anual'), await criarContaDeTeste(d1, 'anual')]
    for (const contaId of contas) {
      await daConta(d1, contaId).inserir(assinaturas, {
        id: crypto.randomUUID(),
        estado: 'ativa',
        meio: 'cartao',
        ciclo: 'anual',
        precoCentavos: 34_200,
        periodoAte: renova,
        proximaCobrancaEm: renova,
        criadoEm: 1,
        atualizadoEm: 1,
      })
    }
    await enfileirarAvisosDeRenovacaoAnual(d1, agora)
    const [fica, cancela] = contas
    await daConta(d1, cancela).atualizar(assinaturas, {
      canceladaEm: agora,
      proximaCobrancaEm: null,
    })

    const { provedor, enviados } = provedorSimulado()
    await enviarEmailsPendentes({ d1, provedor: () => provedor, siteUrl: contexto.siteUrl, agora })
    const meu = enviados.filter((e) => e.para === `${fica}@teste.invalid`)
    expect(meu).toHaveLength(1)
    expect(meu[0].assunto).toBe('PJ Closer: sua assinatura anual renova em 10/03/2028')
    expect(meu[0].texto).toContain('R$ 342,00 à vista no cartão de crédito')
    expect(meu[0].texto).toContain('Conta › Assinatura: https://pj-closer.teste/conta')
    expect(meu[0].texto).toContain(
      'Sua assinatura anual do plano Essencial renova em 10/03/2028 por R$ 342,00.',
    )
    expect(enviados.filter((e) => e.para === `${cancela}@teste.invalid`)).toHaveLength(0)
    expect(await doEmail(cancela)).toMatchObject({
      estado: 'descartado',
      erro: 'a renovação foi cancelada',
    })
  })

  it('renovação anual: diz o plano quando o aviso traz; o aviso antigo, sem plano, fica como era', () => {
    const base = { renovacaoEm: Date.UTC(2028, 2, 10, 15), valorCentavos: 34_200 }
    const comPlano = montarEmail('renovacao_anual', { ...base, plano: 'essencial' }, contexto)
    expect(comPlano.texto).toContain(
      'Sua assinatura anual do plano Essencial renova em 10/03/2028 por R$ 342,00.',
    )
    expect(comPlano.texto).not.toMatch(/valor atual|mesmo valor/)
    const semPlano = montarEmail('renovacao_anual', base, contexto)
    expect(semPlano.texto).toContain('o valor atual da sua assinatura anual')
    expect(semPlano.texto).not.toMatch(/plano (Essencial|Completo)/)
  })

  it('nome de empresa vindo de fora entra em uma linha só e com tamanho limitado', () => {
    const { assunto, texto } = montarEmail(
      'passagem',
      { passagemId: 'p', empresa: `Padaria\r\nBcc: outro@exemplo.com\n\n${'x'.repeat(300)}` },
      contexto,
    )
    expect(assunto).not.toMatch(/[\r\n]/)
    expect(assunto.length).toBeLessThanOrEqual(110)
    expect(assunto).toMatch(/^PJ Closer: Padaria Bcc: outro@exemplo\.com x+ precisa de você$/)
    expect(texto.split('\n')[2]).toMatch(/^Padaria Bcc: /)
  })

  it('a espera entre tentativas cresce até 3 horas', () => {
    expect([1, 2, 3, 4, 9].map(esperaDaNovaTentativa)).toEqual(
      [5, 15, 60, 180, 180].map((m) => m * MINUTO_MS),
    )
  })
})
