// Rotas de subida e descida de plano (decisões, seção 20) contra o repositório real (D1 em
// memória), com a chave `planos` desligada: ela controla só a venda. Nenhum provedor é chamado.
import { describe, expect, it } from 'vitest'
import type { IdConta } from '@shared/contratos/conta'
import { DIA_MS } from '@shared/contratos/tempo'
import { daConta } from '@shared/db/dono'
import { assinaturas } from '@shared/db/esquema'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { corpoDe, pedido } from '../onboarding/_lib/testes/apoio'
import { resumoDaAssinatura } from './_lib/tratadores'
import type { AssinaturaNaTela } from './_lib/visao'
import { desfazerDescida, pedirDescida } from './descida/tratador'
import { subir } from './subida/tratador'

const AGORA = Date.UTC(2026, 11, 9, 15, 0, 0)

async function assinanteNoCompleto() {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'descida')
  const repo = repositorioDeAssinaturas(d1, contaId)
  await repo.reservarVaga({ meio: 'cartao', agora: AGORA, ciclo: 'mensal' })
  const idNoProvedor = `cobranca-descida-${crypto.randomUUID().slice(0, 8)}`
  const aberta = await repo.registrarCobrancaCriada({
    provedor: 'abacatepay',
    idNoProvedor,
    agora: AGORA,
  })
  await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: aberta!.valorCentavos,
    pagoEm: AGORA,
    agora: AGORA,
  })
  // Assinou o Completo enquanto a chave estava ligada; agora ela está desligada (padrão).
  await daConta(d1, contaId).atualizar(assinaturas, { plano: 'crescimento' })
  return { d1, contaId, repo }
}

describe('rotas de subida e descida com a chave desligada', () => {
  it('quem está no Completo desce e desfaz a descida', async () => {
    const { d1, contaId, repo } = await assinanteNoCompleto()
    const periodoAte = (await repo.obter())!.periodoAte!
    const agora = AGORA + 2 * DIA_MS

    const descida = await pedirDescida({ d1, contaId, agora })
    expect(descida.status).toBe(200)
    expect(await corpoDe(descida)).toMatchObject({ descidaEm: periodoAte })

    const desfeita = await desfazerDescida({ d1, contaId, agora: agora + 1 })
    expect(desfeita.status).toBe(200)
    expect(await corpoDe(desfeita)).toEqual({ desfeita: true })
    expect((await repo.obter())!.descidaDoPlanoEm).toBeNull()
  })

  it('subir sem o valor mostrado na tela responde 400 sem chamar o provedor', async () => {
    const { d1, contaId } = await assinanteNoCompleto()
    const resposta = await subir(pedido({}), {
      d1,
      contaId,
      agora: AGORA + DIA_MS,
      api: () => {
        throw new Error('o provedor não pode ser chamado')
      },
    })
    expect(resposta.status).toBe(400)
  })
})

describe('GET /api/assinatura com a chave desligada: o plano gravado vale sempre', () => {
  const ler = async (d1: ReturnType<typeof bancoDeTeste>, contaId: IdConta, agora: number) =>
    corpoDe<AssinaturaNaTela>(await resumoDaAssinatura({ d1, contaId, agora }))

  it('no Completo, manda os planos sem subida, com o preço de quem descer', async () => {
    const { d1, contaId, repo } = await assinanteNoCompleto()
    // Subiu do Essencial travado em R$ 44,10 (abaixo da tabela de R$ 47,90: volta a ele).
    await daConta(d1, contaId).atualizar(assinaturas, {
      precoCentavos: 9_700,
      precoAntesDoCompletoCentavos: 4_410,
    })
    const periodoAte = (await repo.obter())!.periodoAte!
    const agora = AGORA + 2 * DIA_MS

    expect((await ler(d1, contaId, agora)).planos).toEqual({
      plano: 'crescimento',
      descidaEm: null,
      podeSubir: false,
      motivoParaNaoSubir: 'ja_completo',
      precoDepoisDeDescerCentavos: 4_410,
    })

    // Com a descida marcada, a data dela aparece.
    await pedirDescida({ d1, contaId, agora })
    expect((await ler(d1, contaId, agora + 1)).planos).toMatchObject({
      descidaEm: periodoAte,
      precoDepoisDeDescerCentavos: 4_410,
    })
  })

  it('no Essencial, a resposta é a de antes (sem planos)', async () => {
    const { d1, contaId } = await assinanteNoCompleto()
    await daConta(d1, contaId).atualizar(assinaturas, { plano: 'inicial' })
    expect(await ler(d1, contaId, AGORA + DIA_MS)).not.toHaveProperty('planos')
  })
  it('no Completo anual, quem descer paga o Essencial anual', async () => {
    const { d1, contaId } = await assinanteNoCompleto()
    await daConta(d1, contaId).atualizar(assinaturas, { ciclo: 'anual', precoCentavos: 77_600 })
    expect((await ler(d1, contaId, AGORA + DIA_MS)).planos).toMatchObject({
      precoDepoisDeDescerCentavos: 38_320,
    })
  })

  it('descida vencida: a primeira leitura já responde como Essencial (sem planos)', async () => {
    const { d1, contaId, repo } = await assinanteNoCompleto()
    const periodoAte = (await repo.obter())!.periodoAte!
    await pedirDescida({ d1, contaId, agora: AGORA + DIA_MS })
    const depois = periodoAte + 1
    expect(await ler(d1, contaId, depois)).not.toHaveProperty('planos')
    expect((await repo.obter())!.plano).toBe('inicial')
    expect(await ler(d1, contaId, depois + 1)).not.toHaveProperty('planos')
  })
})
