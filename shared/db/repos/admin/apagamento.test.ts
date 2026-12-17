import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { daConta, global } from '../../dono'
import {
  acoesAdministrativas,
  avisosRecebidos,
  bloqueios,
  cnpjsSuprimidos,
  conversas,
  leads,
  mensagens,
  reservas,
} from '../../esquema'
import { criarContaDeTeste } from '../../testes/isolamento'
import { abordar, celularNovo, prepararCenario, T0 } from '../conversas/testes/apoio'
import { repositorioDeConversas } from '../conversas/conversas'
import { repositorioDeReservas } from '../protecao/protecao'
import {
  alvoDoApagamento,
  avisosDosContatos,
  repositorioDoApagamento,
  type AlvoDoApagamento,
} from './apagamento'

const AGORA = T0 + 60_000
/** CNPJ aleatório com os dígitos verificadores certos (o painel recusa o que não fecha a conta). */
function cnpjNovo(): string {
  const base = String(Math.floor(Math.random() * 1e12)).padStart(12, '0')
  const digito = (texto: string) => {
    let soma = 0
    for (let i = 0; i < texto.length; i++) {
      soma += Number(texto[texto.length - 1 - i]) * ((i % 8) + 2)
    }
    const resto = soma % 11
    return resto < 2 ? 0 : 11 - resto
  }
  const primeiro = digito(base)
  return `${base}${primeiro}${digito(base + primeiro)}`
}

/**
 * A mesma empresa em duas contas: na A, lead da Receita abordado (com mensagem) e recusa
 * anterior; na B, achada pelo Google e enriquecida, com o segundo telefone e reserva. Na A fica
 * também um lead de outra empresa, que não pode sair.
 */
async function empresaEmDuasContas() {
  const cnpj = cnpjNovo()
  const a = await prepararCenario()
  await daConta(a.d1, a.contaId).atualizar(
    leads,
    { origem: 'receita', cnpj },
    eq(leads.id, a.lead.id),
  )
  const conversaA = await abordar(a)
  await repositorioDeConversas(a.d1, a.contaId).encerrarPorRecusa(conversaA.id, null, T0 + 1, {
    bloquearParaTodos: true,
  })

  const b = await prepararCenario()
  const telefone2 = celularNovo()
  await daConta(b.d1, b.contaId).atualizar(
    leads,
    { origem: 'google', cnpj, telefone: telefone2 },
    eq(leads.id, b.lead.id),
  )
  await repositorioDeReservas(b.d1).reservar(telefone2, b.contaId, T0)
  await abordar({ ...b, lead: { ...b.lead, telefone: telefone2 } })

  // Outra conta, com outra empresa, que fica.
  const outra = await prepararCenario()
  const d1 = a.d1
  const fundador = await criarContaDeTeste(d1, 'fundador')
  return {
    d1,
    cnpj,
    telefones: [a.lead.telefone, telefone2].sort(),
    contaA: a.contaId,
    contaB: b.contaId,
    outra,
    fundador,
    repo: repositorioDoApagamento(d1, env.RECEITA),
  }
}

const porCnpj = (cnpj: string): AlvoDoApagamento => ({ tipo: 'cnpj', valor: cnpj })

describe('o que o fundador digita', () => {
  it('lê CNPJ (com pontuação ou letras) e telefone (com ou sem DDI, celular ou fixo)', () => {
    expect(alvoDoApagamento('12.345.678/0001-95')).toEqual(porCnpj('12345678000195'))
    expect(alvoDoApagamento('12ABC34501DE35')).toEqual(porCnpj('12ABC34501DE35'))
    const celular = { tipo: 'telefone', valor: '5511987654321' }
    expect(alvoDoApagamento('+55 (11) 98765-4321')).toEqual(celular)
    expect(alvoDoApagamento('11 98765-4321')).toEqual(celular)
    // Sem o nono dígito, como o WhatsApp às vezes manda: o formato do banco.
    expect(alvoDoApagamento('+55 11 8765-4321')).toEqual(celular)
    expect(alvoDoApagamento('(11) 3333-4444')).toEqual({ tipo: 'telefone', valor: '551133334444' })
  })

  it('recusa CNPJ com dígito verificador errado, CPF e número que não é telefone do Brasil', () => {
    expect(alvoDoApagamento('12.345.678/0001-90')).toBeNull()
    expect(alvoDoApagamento('00000000000000')).toBeNull()
    expect(alvoDoApagamento('123.456.789-09')).toBeNull()
    expect(alvoDoApagamento('12345678909')).toBeNull()
    expect(alvoDoApagamento('5500987654321')).toBeNull()
    expect(alvoDoApagamento('abc')).toBeNull()
  })
})

describe('pedido de apagamento de uma empresa (#396)', () => {
  it('apaga a empresa em todas as contas, bloqueia os telefones, suprime o CNPJ e registra quem apagou', async () => {
    const { d1, cnpj, telefones, contaA, contaB, outra, fundador, repo } =
      await empresaEmDuasContas()

    const levantamento = await repo.levantar(porCnpj(cnpj))
    expect(levantamento.cnpjs).toEqual([cnpj])
    expect(levantamento.telefones).toEqual(telefones)
    expect(levantamento.contas).toHaveLength(2)
    for (const conta of [contaA, contaB]) {
      expect(levantamento.contas.find((c) => c.contaId === conta)).toMatchObject({
        leads: 1,
        conversas: 1,
        mensagens: 1,
      })
    }
    expect(levantamento.outros.reservas).toBeGreaterThanOrEqual(1)

    const resultado = await repo.apagar({
      alvo: porCnpj(cnpj),
      confirmacao: cnpj,
      justificativa: 'Pedido do titular por e-mail',
      autor: fundador,
      agora: AGORA,
    })
    expect(resultado).toMatchObject({
      ok: true,
      registro: {
        tipo: 'apagar_empresa',
        autor: fundador,
        criadoEm: AGORA,
        detalhe: {
          justificativa: 'Pedido do titular por e-mail',
          cnpj,
          contas: 2,
          conversas: 2,
          mensagens: 2,
        },
      },
    })

    for (const conta of [contaA, contaB]) {
      expect(await daConta(d1, conta).contar(leads, eq(leads.cnpj, cnpj))).toBe(0)
      expect(await daConta(d1, conta).contar(conversas)).toBe(0)
      expect(await daConta(d1, conta).contar(mensagens)).toBe(0)
    }
    // A outra empresa continua lá.
    expect(await daConta(d1, outra.contaId).contar(leads)).toBe(1)
    for (const telefone of telefones) {
      expect(await global(d1).primeiro(bloqueios, eq(bloqueios.telefone, telefone))).toMatchObject({
        motivo: 'pedido',
        origemConta: null,
      })
      expect(await global(d1).contar(reservas, eq(reservas.telefone, telefone))).toBe(0)
    }
    expect(
      await global(d1).primeiro(cnpjsSuprimidos, eq(cnpjsSuprimidos.cnpj, cnpj)),
    ).toMatchObject({ motivo: 'pedido_de_apagamento' })
  })

  it('pelo telefone, apaga só esse número: o CNPJ achado aparece, mas não é suprimido', async () => {
    const { d1, cnpj, telefones, contaA, contaB, fundador, repo } = await empresaEmDuasContas()
    const [pedido, outro] = [telefones[0]!, telefones[1]!]
    const contaDoPedido = (await daConta(d1, contaA).contar(leads, eq(leads.telefone, pedido)))
      ? contaA
      : contaB
    const contaDoOutro = contaDoPedido === contaA ? contaB : contaA
    const alvo = alvoDoApagamento(pedido)!
    const levantamento = await repo.levantar(alvo)
    expect(levantamento).toMatchObject({
      cnpjs: [],
      telefones: [pedido],
      cnpjsEncontrados: [cnpj],
    })

    await repo.apagar({
      alvo,
      confirmacao: pedido,
      justificativa: 'Pedido do titular',
      autor: fundador,
      agora: AGORA,
    })
    expect(await daConta(d1, contaDoPedido).contar(conversas)).toBe(0)
    expect(await daConta(d1, contaDoPedido).contar(leads, eq(leads.cnpj, cnpj))).toBe(0)
    // O outro telefone da empresa e o CNPJ não foram pedidos: ficam.
    expect(await daConta(d1, contaDoOutro).contar(leads, eq(leads.telefone, outro))).toBe(1)
    expect(await daConta(d1, contaDoOutro).contar(conversas)).toBe(1)
    // (A recusa da conta A já o suprimiu por pedido de parar; o motivo não muda.)
    expect(
      await global(d1).primeiro(cnpjsSuprimidos, eq(cnpjsSuprimidos.cnpj, cnpj)),
    ).toMatchObject({ motivo: 'pedido_de_parar' })
  })

  it('pelo CNPJ, o telefone de contador em outra empresa fica bloqueado, mas a outra empresa fica', async () => {
    const { d1, cnpj, telefones, outra, fundador, repo } = await empresaEmDuasContas()
    const compartilhado = telefones[0]!
    await daConta(d1, outra.contaId).atualizar(
      leads,
      { telefone: compartilhado, cnpj: cnpjNovo() },
      eq(leads.id, outra.lead.id),
    )

    const levantamento = await repo.levantar(porCnpj(cnpj))
    expect(levantamento.telefones).toEqual(telefones)
    expect(levantamento.foraDoPedido).toEqual({ leads: 1, conversas: 0 })

    await repo.apagar({
      alvo: porCnpj(cnpj),
      confirmacao: cnpj,
      justificativa: 'Pedido do titular',
      autor: fundador,
      agora: AGORA,
    })
    expect(await daConta(d1, outra.contaId).contar(leads)).toBe(1)
    expect(
      await global(d1).primeiro(bloqueios, eq(bloqueios.telefone, compartilhado)),
    ).toMatchObject({ motivo: 'pedido' })
  })

  it('aviso recebido sai pelo contato exato (com e sem o nono dígito), não por trecho do corpo', async () => {
    const { d1, fundador, repo } = await empresaEmDuasContas()
    const pedido = celularNovo()
    const semNono = `55${pedido.slice(2, 4)}${pedido.slice(5)}`
    const aviso = (idNoProvedor: string, corpo: unknown) =>
      global(d1).inserir(avisosRecebidos, {
        id: crypto.randomUUID(),
        provedor: 'whatsmiau',
        idNoProvedor,
        instancia: 'pj-closer-teste',
        tipo: 'mensagem_recebida',
        corpo,
        recebidoEm: T0,
      })
    const contato = (telefone: string | null, texto = 'oi') => ({
      tipo: 'mensagem_recebida',
      contato: { telefone, jid: `${telefone}@s.whatsapp.net`, nome: null },
      conteudo: { tipo: 'texto', texto },
    })
    await aviso('do-pedido', contato(pedido))
    await aviso('sem-nono', contato(semNono))
    // Outro contato que cita o número no texto, e número que contém o pedido: ficam.
    await aviso('cita', contato(celularNovo(), `me liga no ${pedido}`))
    await aviso('contem', contato(`${pedido}1`))

    const alvo = alvoDoApagamento(pedido)!
    expect((await repo.levantar(alvo)).outros.avisos).toBe(2)
    await repo.apagar({
      alvo,
      confirmacao: pedido,
      justificativa: 'Pedido do titular',
      autor: fundador,
      agora: AGORA,
    })
    const restantes = await global(d1).selecionarCampos(
      { id: avisosRecebidos.idNoProvedor },
      avisosRecebidos,
    )
    expect(restantes.map((a) => a.id).sort()).toEqual(expect.arrayContaining(['cita', 'contem']))
    expect(restantes.map((a) => a.id)).not.toContain('do-pedido')
    expect(restantes.map((a) => a.id)).not.toContain('sem-nono')
  })

  it('pelo celular, o mesmo número sem o nono dígito que é de fixo (2 a 5) não casa', async () => {
    const { d1, fundador, outra, repo } = await empresaEmDuasContas()
    const corpo = String(Math.floor(Math.random() * 1e6)).padStart(6, '0')
    const fixo = `551123${corpo}`
    const celular = `5511923${corpo}`
    await daConta(d1, outra.contaId).atualizar(
      leads,
      { telefone: fixo },
      eq(leads.id, outra.lead.id),
    )
    const alvo = alvoDoApagamento(celular)!
    expect((await repo.levantar(alvo)).foraDoPedido.leads).toBe(0)
    await repo.apagar({
      alvo,
      confirmacao: celular,
      justificativa: 'Pedido do titular',
      autor: fundador,
      agora: AGORA,
    })
    expect(await daConta(d1, outra.contaId).contar(leads, eq(leads.telefone, fixo))).toBe(1)
    expect(await global(d1).contar(bloqueios, eq(bloqueios.telefone, fixo))).toBe(0)
  })

  it('acha o aviso pelo índice do contato, sem varrer a tabela', async () => {
    const consulta = global(env.DB)
      .selecionarCampos(
        { id: avisosRecebidos.id },
        avisosRecebidos,
        avisosDosContatos([celularNovo()]),
      )
      .toSQL()
    const { results } = await env.DB.prepare(`explain query plan ${consulta.sql}`)
      .bind(...consulta.params)
      .all<{ detail: string }>()
    const plano = results.map((linha) => linha.detail).join(' | ')
    expect(plano).toContain('avisos_recebidos_contato_idx')
    expect(plano).not.toMatch(/SCAN avisos_recebidos(?! USING)/)
  })

  it('rodar de novo não quebra, mantém o bloqueio e não grava outra auditoria', async () => {
    const { d1, cnpj, telefones, fundador, repo } = await empresaEmDuasContas()
    const pedido = {
      alvo: porCnpj(cnpj),
      confirmacao: cnpj,
      justificativa: 'Pedido do titular',
      autor: fundador,
    }
    expect((await repo.apagar({ ...pedido, agora: AGORA })).ok).toBe(true)
    const segunda = await repo.apagar({ ...pedido, agora: AGORA + 1000 })
    expect(segunda).toMatchObject({ ok: true, registro: null })

    expect(
      await global(d1).contar(acoesAdministrativas, eq(acoesAdministrativas.autor, fundador)),
    ).toBe(1)
    for (const telefone of telefones) {
      expect(await global(d1).contar(bloqueios, eq(bloqueios.telefone, telefone))).toBe(1)
    }
  })

  it('confirmação com outro número ou sem o motivo: nada muda', async () => {
    const { d1, cnpj, contaA, fundador, repo } = await empresaEmDuasContas()
    const base = { alvo: porCnpj(cnpj), autor: fundador, agora: AGORA }
    expect(
      await repo.apagar({ ...base, confirmacao: cnpjNovo(), justificativa: 'Pedido' }),
    ).toEqual({ ok: false, motivo: 'confirmacao_diferente' })
    expect(await repo.apagar({ ...base, confirmacao: cnpj, justificativa: '  ' })).toEqual({
      ok: false,
      motivo: 'sem_motivo',
    })
    expect(await daConta(d1, contaA).contar(leads, eq(leads.cnpj, cnpj))).toBe(1)
    expect(
      await global(d1).contar(acoesAdministrativas, eq(acoesAdministrativas.autor, fundador)),
    ).toBe(0)
  })
})
