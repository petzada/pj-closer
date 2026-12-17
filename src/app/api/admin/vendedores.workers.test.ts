// Vagas de vendedor adicional pelo painel (liberar e remover), o reembolso com alvo e a chave de
// lançamento, contra o D1 em memória. Nenhum provedor real é chamado: o reembolso é "só registrar"
// e o WhatsApp é de mentira.
import { describe, expect, it } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import { DIA_MS } from '@shared/contratos/tempo'
import type { ProvedorWhatsApp } from '@shared/contratos/whatsapp'
import { global } from '@shared/db/dono'
import { acoesAdministrativas } from '@shared/db/esquema'
import { repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import { modoDosVendedoresAdicionais } from '@shared/db/repos/adicionais/lancamento'
import { criarAdicional } from '@shared/db/repos/adicionais/testes/apoio'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import {
  chaveDosVendedores,
  liberarVaga,
  reembolso,
  removerVaga,
  type DependenciasDoReembolso,
} from './tratadores'

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0)
const FUNDADOR = 'fundador-dos-testes' as IdConta

function semProvedor(): never {
  throw new Error('o teste não chama provedor de pagamento')
}

async function cenario() {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'vagas-do-painel')
  const removidas: string[] = []
  const deps: DependenciasDoReembolso = {
    d1,
    agora: AGORA,
    autor: FUNDADOR,
    abacatepay: semProvedor,
    woovi: semProvedor,
    whatsapp: () =>
      ({
        removerConexao: async (instancia: string) => void removidas.push(instancia),
      }) as unknown as ProvedorWhatsApp,
  }
  return { d1, contaId, deps, removidas }
}

const pedido = (corpo: unknown, metodo = 'POST') =>
  new Request('https://pj-closer.teste/api/admin/x', {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })

async function auditoria(d1: ReturnType<typeof bancoDeTeste>, contaId: IdConta) {
  const linhas = await global(d1).selecionar(acoesAdministrativas)
  return linhas
    .filter((l) => l.contaAlvo === contaId)
    .map((l) => ({ tipo: l.tipo, autor: l.autor, detalhe: l.detalhe }))
}

describe('vaga de vendedor adicional pelo painel', () => {
  it('libera com o motivo, até o teto de 4, e remove encerrando o vendedor e o número na hora', async () => {
    const { d1, contaId, deps, removidas } = await cenario()
    const adicionais = repositorioDeAdicionais(d1, contaId)

    // Sem motivo, não libera.
    expect((await liberarVaga(pedido({}), deps, contaId)).status).toBe(400)
    expect(await adicionais.ocupandoVaga()).toBe(0)

    const primeira = await liberarVaga(pedido({ justificativa: 'Caso de suporte' }), deps, contaId)
    expect(primeira.status).toBe(200)
    const { adicionalId } = (await primeira.json()) as { adicionalId: string }
    expect(await adicionais.obter(adicionalId)).toMatchObject({
      origem: 'liberada',
      estado: 'ativo',
      precoCentavos: 0,
    })
    for (const justificativa of ['Outra', 'Terceira', 'Quarta']) {
      expect((await liberarVaga(pedido({ justificativa }), deps, contaId)).status).toBe(200)
    }
    // No teto: a quinta não entra.
    const quinta = await liberarVaga(pedido({ justificativa: 'Mais uma' }), deps, contaId)
    expect(quinta.status).toBe(409)
    expect(await adicionais.ocupandoVaga()).toBe(4)

    // O vendedor da vaga conecta um número; remover a vaga tira a instância na hora.
    const vaga = (await adicionais.obter(adicionalId))!
    const conexoes = repositorioDeConexoes(d1, contaId, vaga.vendedorId)
    const { instancia } = await conexoes.registrar({ instancia: `pj-closer-${contaId}-2` }, AGORA)
    const remocao = await removerVaga(pedido({}, 'DELETE'), deps, contaId, adicionalId)
    expect(remocao.status).toBe(200)
    expect(await remocao.json()).toEqual({ ok: true, numeroRemovido: true })
    expect(removidas).toEqual([instancia])
    expect(await conexoes.obterAtiva()).toBeNull()
    expect((await adicionais.obter(adicionalId))!.estado).toBe('encerrado')
    const vendedor = await repositorioDeVendedores(d1, contaId).obter(vaga.vendedorId)
    expect(vendedor).toMatchObject({ estado: 'encerrado' })
    expect(vendedor!.apagadoEm).not.toBeNull()
    expect(await adicionais.ocupandoVaga()).toBe(3)

    expect(await auditoria(d1, contaId)).toEqual(
      expect.arrayContaining([
        {
          tipo: 'liberar_vendedor',
          autor: FUNDADOR,
          detalhe: { adicionalId, justificativa: 'Caso de suporte' },
        },
        { tipo: 'remover_vendedor', autor: FUNDADOR, detalhe: { adicionalId } },
      ]),
    )
  })

  it('não remove vaga paga nem vaga de outra conta', async () => {
    const { d1, contaId, deps } = await cenario()
    const outra = await criarContaDeTeste(d1, 'vagas-outra-conta')
    const paga = await criarAdicional(d1, contaId, {
      criadoEm: AGORA - DIA_MS,
      pagoEm: AGORA - DIA_MS,
      periodoAte: AGORA + 29 * DIA_MS,
    })
    const daOutra = await criarAdicional(d1, outra, { origem: 'liberada', criadoEm: AGORA })
    const vagaPaga = (await repositorioDeAdicionais(d1, contaId).doVendedor(paga))!
    const vagaDaOutra = (await repositorioDeAdicionais(d1, outra).doVendedor(daOutra))!

    for (const id of [vagaPaga.id, vagaDaOutra.id]) {
      expect((await removerVaga(pedido({}, 'DELETE'), deps, contaId, id)).status).toBe(404)
    }
    expect((await repositorioDeAdicionais(d1, contaId).obter(vagaPaga.id))!.estado).toBe('ativo')
    expect((await repositorioDeAdicionais(d1, outra).obter(vagaDaOutra.id))!.estado).toBe('ativo')
    expect(await auditoria(d1, contaId)).toEqual([])
  })
})

describe('reembolso com alvo', () => {
  it('o alvo adicional devolve só o pagamento dele e encerra só aquele vendedor', async () => {
    const { d1, contaId, deps, removidas } = await cenario()
    const adicionais = repositorioDeAdicionais(d1, contaId)
    const [alvo, outro] = await Promise.all(
      ['Tráfego pago', 'Consultoria'].map((nome) =>
        criarAdicional(d1, contaId, {
          criadoEm: AGORA - DIA_MS,
          pagoEm: AGORA - DIA_MS,
          periodoAte: AGORA + 29 * DIA_MS,
          nome,
        }),
      ),
    )
    const vagaAlvo = (await adicionais.doVendedor(alvo!))!
    const vagaDoOutro = (await adicionais.doVendedor(outro!))!
    const conexoes = repositorioDeConexoes(d1, contaId, alvo!)
    const { instancia } = await conexoes.registrar({ instancia: `pj-closer-${contaId}-2` }, AGORA)

    const resposta = await reembolso(
      pedido({ devolverNoProvedor: false, adicionalId: vagaAlvo.id, justificativa: 'Arrependeu' }),
      deps,
      contaId,
    )
    expect(resposta.status).toBe(200)
    expect(await resposta.json()).toMatchObject({
      ok: true,
      resultado: { valorCentavos: 2_990, devolvidoNoProvedor: false, numeroRemovido: true },
    })
    expect((await adicionais.pagamentos(vagaAlvo.id))[0]!.estado).toBe('reembolsado')
    expect((await adicionais.obter(vagaAlvo.id))!.estado).toBe('encerrado')
    expect(removidas).toEqual([instancia])
    // O outro vendedor segue, com o pagamento dele.
    expect((await adicionais.obter(vagaDoOutro.id))!.estado).toBe('ativo')
    expect((await adicionais.pagamentos(vagaDoOutro.id))[0]!.estado).toBe('pago')
    expect(await auditoria(d1, contaId)).toEqual([
      {
        tipo: 'reembolsar_adicional',
        autor: FUNDADOR,
        detalhe: {
          adicionalId: vagaAlvo.id,
          valorCentavos: 2_990,
          devolvidoNoProvedor: false,
          justificativa: 'Arrependeu',
        },
      },
    ])

    // Repetir não devolve de novo; adicional de outra conta não existe aqui.
    const repetido = await reembolso(
      pedido({ devolverNoProvedor: false, adicionalId: vagaAlvo.id }),
      deps,
      contaId,
    )
    expect(repetido.status).toBe(409)
    const outraConta = await criarContaDeTeste(d1, 'reembolso-outra-conta')
    const cruzado = await reembolso(
      pedido({ devolverNoProvedor: false, adicionalId: vagaDoOutro.id }),
      deps,
      outraConta,
    )
    expect(cruzado.status).toBe(404)
    expect((await adicionais.pagamentos(vagaDoOutro.id))[0]!.estado).toBe('pago')
  })
})

describe('chave de lançamento dos vendedores adicionais', () => {
  it('muda o modo com auditoria e recusa valor de fora e mudança para o mesmo modo', async () => {
    const { d1, deps } = await cenario()
    expect(await modoDosVendedoresAdicionais(d1)).toBe('desligado')
    expect((await chaveDosVendedores(pedido({ modo: 'pix' }), deps)).status).toBe(400)
    expect((await chaveDosVendedores(pedido({ modo: 'desligado' }), deps)).status).toBe(409)
    expect((await chaveDosVendedores(pedido({ modo: 'cartao' }), deps)).status).toBe(200)
    expect(await modoDosVendedoresAdicionais(d1)).toBe('cartao')
    const mudancas = (await global(d1).selecionar(acoesAdministrativas)).filter(
      (l) => l.tipo === 'mudar_vendedores_adicionais' && l.autor === FUNDADOR,
    )
    expect(mudancas.map((l) => l.detalhe)).toEqual([{ modo: 'cartao' }])
  })
})
