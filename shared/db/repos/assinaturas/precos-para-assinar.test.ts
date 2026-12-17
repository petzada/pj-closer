// O preço que a tela do /assinar mostra (`precosParaAssinar`) é o que `reservarVaga` grava (seções
// 20 e 21): uma regra por teste na leitura, e a comparação da leitura com a reserva nos mesmos
// cenários.
import { afterEach, describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import type { CicloDaAssinatura, PlanoDaAssinatura } from '../../../contratos/assinatura'
import type { PlanoDaTrocaHerdada } from '../../../assinatura/planos'
import { daConta } from '../../dono'
import { assinaturas, pagamentos } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste } from '../../testes/isolamento'
import { repositorioDeAssinaturas } from './assinaturas'
import { mudarChaveDosPlanos } from './planos'
import { repositorioDeRecuperacao } from '../recuperacao/recuperacao'

const d1 = bancoDeTeste()
let sequencia = 0

// A chave é global: volta ao normal no fim de cada teste.
afterEach(async () => {
  await mudarChaveDosPlanos(d1, 'desligado', 'fundador-teste', Date.now())
})

type Repo = ReturnType<typeof repositorioDeAssinaturas>

const chave = (valor: 'ligado' | 'desligado', agora: number) =>
  mudarChaveDosPlanos(d1, valor, 'fundador-teste', agora)

/** Reserva, cobra e confirma o pagamento (cartão). */
async function pagar(repo: Repo, agora: number, ciclo: CicloDaAssinatura = 'mensal') {
  const r = await repo.reservarVaga({ meio: 'cartao', agora, ciclo })
  if (!('assinatura' in r) || !r.assinatura) throw new Error(`reserva: ${r.resultado}`)
  sequencia += 1
  const fato = { provedor: 'abacatepay' as const, idNoProvedor: `precos-${sequencia}`, agora }
  const aberta = await repo.registrarCobrancaCriada(fato)
  const pago = await repo.registrarPagamentoConfirmado({
    ...fato,
    valorCentavos: aberta!.valorCentavos,
    pagoEm: agora,
  })
  if (pago.resultado !== 'aplicado') throw new Error(`pagamento: ${pago.resultado}`)
  return fato
}

/** Vencida há pouco (a vaga continua dela; basta pagar). */
async function vencer(contaId: IdConta, agora: number) {
  await daConta(d1, contaId).atualizar(assinaturas, {
    estado: 'vencida_leitura',
    periodoAte: agora,
    vencidaEm: agora,
    proximaCobrancaEm: null,
    novaTentativaEm: null,
  })
}

type Cenario = {
  nome: string
  /** Monta a conta; devolve o instante da leitura e da reserva. */
  montar: (agora: number) => Promise<{ contaId: IdConta; quando: number }>
  /** Reserva com cobrança sem resposta: não abre cobrança nova. */
  pendente?: boolean
}

const nova = async (nome: string) => ({ contaId: await criarContaDeTeste(d1, nome) })

/** Assinante que pagou `valor` no mensal e venceu. */
async function vencidaPagando(valor: number, agora: number) {
  const contaId = await criarContaDeTeste(d1, `travado-${valor}`)
  const repo = repositorioDeAssinaturas(d1, contaId)
  await pagar(repo, agora)
  await daConta(d1, contaId).atualizar(assinaturas, { precoCentavos: valor })
  await daConta(d1, contaId).atualizar(pagamentos, { valorCentavos: valor })
  await vencer(contaId, agora + 1)
  return { contaId, quando: agora + 2 }
}

/** Só pagou o anual e venceu. */
async function soPagouOAnual(agora: number) {
  const contaId = await criarContaDeTeste(d1, 'so-anual')
  await pagar(repositorioDeAssinaturas(d1, contaId), agora, 'anual')
  await vencer(contaId, agora + 1)
  return { contaId, quando: agora + 2 }
}

/** Pagou o mensal e teve o pagamento estornado. */
async function estornada(agora: number) {
  const contaId = await criarContaDeTeste(d1, 'estornada')
  const repo = repositorioDeAssinaturas(d1, contaId)
  const fato = await pagar(repo, agora)
  await repo.registrarEstorno({ ...fato, agora: agora + 1 })
  return { contaId, quando: agora + 2 }
}

/**
 * Pagava R$ 44,10, subiu ao Completo, renovou nele (o último pagamento é do Completo) e venceu: o
 * preço de volta é o travado de antes da subida, não o último pagamento.
 */
async function exCompleto(agora: number) {
  const contaId = await criarContaDeTeste(d1, 'ex-completo')
  const repo = repositorioDeAssinaturas(d1, contaId)
  await pagar(repo, agora)
  await daConta(d1, contaId).atualizar(assinaturas, { precoCentavos: 4_410 })
  await daConta(d1, contaId).atualizar(pagamentos, { valorCentavos: 4_410 })
  const subida = await repo.subirParaOCompleto(agora + 1)
  if (subida.resultado !== 'subiu') throw new Error(`subida: ${subida.resultado}`)
  await daConta(d1, contaId).atualizar(pagamentos, { valorCentavos: 9_700 })
  await vencer(contaId, agora + 2)
  return { contaId, quando: agora + 3 }
}

/** Reserva aberta no anual, ainda não paga. */
async function reservaNoAnual(agora: number) {
  const contaId = await criarContaDeTeste(d1, 'reserva-anual')
  await repositorioDeAssinaturas(d1, contaId).reservarVaga({
    meio: 'cartao',
    agora,
    ciclo: 'anual',
  })
  return { contaId, quando: agora + 1 }
}

/** Reserva aberta com a cobrança enviada e sem resposta (cartão processando). */
async function comCobrancaPendente(
  agora: number,
  reserva: { plano?: PlanoDaAssinatura; ciclo?: CicloDaAssinatura } = {},
  antes?: (contaId: IdConta) => Promise<unknown>,
) {
  const contaId = await criarContaDeTeste(d1, 'pendente')
  if (antes) await antes(contaId)
  const repo = repositorioDeAssinaturas(d1, contaId)
  await repo.reservarVaga({ meio: 'cartao', agora, ...reserva })
  sequencia += 1
  await repo.registrarCobrancaCriada({
    provedor: 'abacatepay',
    idNoProvedor: `pendente-${sequencia}`,
    agora,
  })
  return { contaId, quando: agora + 1 }
}

/** Oferta de recuperação (10%) valendo agora. */
const comRecuperacao = (agora: number) => (contaId: IdConta) =>
  repositorioDeRecuperacao(d1, contaId).criar(1, agora - 1)

async function precos(contaId: IdConta, quando: number) {
  const p = await repositorioDeAssinaturas(d1, contaId).precosParaAssinar(quando)
  if (!p) throw new Error('sem preços')
  return p
}

describe('precosParaAssinar: uma regra por teste', () => {
  it('conta nova: R$ 97 com a chave desligada; R$ 47,90 com ela ligada; Completo e anual de tabela', async () => {
    const agora = Date.now()
    const { contaId } = await nova('nova')
    const desligada = await precos(contaId, agora)
    expect(desligada.jaPagou).toBe(false)
    expect(desligada.inicial.mensal).toMatchObject({ precoCentavos: 9_700, origem: 'tabela' })
    expect(desligada.inicial.anual).toMatchObject({ precoCentavos: 38_320, origem: 'anual' })
    expect(desligada.crescimento.mensal).toMatchObject({
      precoCentavos: 9_700,
      origem: 'crescimento',
    })
    await chave('ligado', agora)
    const ligada = await precos(contaId, agora + 1)
    expect(ligada.inicial.mensal).toMatchObject({ precoCentavos: 4_790, origem: 'tabela' })
  })

  it('caso 1: quem só pagou o anual e volta no mensal paga como quem nunca pagou', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    const { contaId, quando } = await soPagouOAnual(agora)
    const p = await precos(contaId, quando)
    expect(p.jaPagou).toBe(true)
    expect(p.inicial.mensal).toMatchObject({ precoCentavos: 4_790, origem: 'tabela' })
    expect(p.inicial.anual.precoCentavos).toBe(38_320)
  })

  it('caso 2: depois de um estorno, o preço de hoje (com a chave, o teto do Essencial novo)', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    const { contaId, quando } = await estornada(agora)
    expect((await precos(contaId, quando)).inicial.mensal).toMatchObject({
      precoCentavos: 4_790,
      origem: 'tabela',
    })
  })

  it('caso 4: quem saiu do Completo volta pelo preço travado de antes da subida', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    const { contaId, quando } = await exCompleto(agora)
    expect((await precos(contaId, quando)).inicial.mensal).toMatchObject({
      precoCentavos: 4_410,
      origem: 'volta',
    })
  })

  it('caso 5: com a reserva aberta no anual, o mensal mostra o preço do mensal, não o da reserva', async () => {
    const agora = Date.now()
    const { contaId, quando } = await reservaNoAnual(agora)
    const p = await precos(contaId, quando)
    expect(p.inicial.mensal).toMatchObject({ precoCentavos: 9_700, origem: 'tabela' })
    expect(p.inicial.anual.precoCentavos).toBe(38_320)
  })

  // Seção 21: quem volta paga o último valor pago, com o teto do Essencial de tabela (R$ 47,90).
  it.each([
    [4_410, 4_410],
    [9_700, 4_790],
  ])(
    'preço travado de %i: quem volta com a chave ligada paga %i (teto de R$ 47,90)',
    async (valor, esperado) => {
      const agora = Date.now()
      await chave('ligado', agora - 1)
      const { contaId, quando } = await vencidaPagando(valor, agora)
      expect((await precos(contaId, quando)).inicial.mensal).toMatchObject({
        precoCentavos: esperado,
        origem: 'volta',
      })
    },
  )

  it('com a chave desligada, quem volta paga o que pagava (teto de R$ 97)', async () => {
    const agora = Date.now()
    const { contaId, quando } = await vencidaPagando(7_760, agora)
    expect((await precos(contaId, quando)).inicial.mensal).toMatchObject({
      precoCentavos: 7_760,
      origem: 'volta',
    })
  })

  it('cobrança sem resposta: a reserva fica no preço gravado; as outras combinações, na tabela', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    const completo = await comCobrancaPendente(agora, { plano: 'crescimento' })
    const p = await precos(completo.contaId, completo.quando)
    expect(p.crescimento.mensal).toMatchObject({ precoCentavos: 9_700, origem: 'gravado' })
    expect(p.inicial.mensal).toMatchObject({ precoCentavos: 4_790, origem: 'tabela' })
    expect(p.inicial.anual).toMatchObject({ precoCentavos: 38_320, origem: 'tabela' })
    expect(p.crescimento.anual).toMatchObject({ precoCentavos: 77_600, origem: 'tabela' })

    // A reserva anual pendente não vira o preço "por mês" do Essencial.
    const anual = await comCobrancaPendente(agora, { ciclo: 'anual' })
    const q = await precos(anual.contaId, anual.quando)
    expect(q.inicial.anual).toMatchObject({ precoCentavos: 38_320, origem: 'gravado' })
    expect(q.inicial.mensal).toMatchObject({ precoCentavos: 4_790, origem: 'tabela' })
  })

  it('recuperação vigente: o desconto, também na reserva com cobrança sem resposta', async () => {
    const agora = Date.now()
    const conta = await nova('recuperacao')
    await comRecuperacao(agora)(conta.contaId)
    expect((await precos(conta.contaId, agora)).inicial.mensal).toMatchObject({
      precoCentavos: 8_730,
      origem: 'recuperacao',
      desconto: { percentual: 10, cheioCentavos: 9_700 },
    })
    const pendente = await comCobrancaPendente(agora, {}, comRecuperacao(agora))
    expect((await precos(pendente.contaId, pendente.quando)).inicial.mensal).toMatchObject({
      precoCentavos: 8_730,
      origem: 'gravado',
      desconto: { percentual: 10, cheioCentavos: 9_700 },
    })
  })

  it('recuperação com a chave ligada: sobre o Essencial mensal (R$ 43,11), nunca no Completo nem no anual', async () => {
    const agora = Date.now()
    await chave('ligado', agora - 1)
    const conta = await nova('recuperacao-planos')
    await comRecuperacao(agora)(conta.contaId)
    const p = await precos(conta.contaId, agora)
    expect(p.inicial.mensal).toMatchObject({
      precoCentavos: 4_311,
      origem: 'recuperacao',
      desconto: { percentual: 10, cheioCentavos: 4_790 },
    })
    expect(p.inicial.anual).toMatchObject({ precoCentavos: 38_320, desconto: null })
    expect(p.crescimento.mensal).toMatchObject({ precoCentavos: 9_700, desconto: null })
    expect(p.crescimento.anual).toMatchObject({ precoCentavos: 77_600, desconto: null })
  })
})

describe('precosParaAssinar mostra o que reservarVaga grava', () => {
  const cenarios: Cenario[] = [
    {
      nome: 'conta nova',
      montar: async (agora) => ({ ...(await nova('cmp-nova')), quando: agora }),
    },
    { nome: 'só pagou o anual', montar: soPagouOAnual },
    { nome: 'estornada', montar: estornada },
    { nome: 'ex-Completo', montar: exCompleto },
    { nome: 'reserva aberta no anual', montar: reservaNoAnual },
    { nome: 'travado em 5880', montar: (agora) => vencidaPagando(5_880, agora) },
    { nome: 'travado em 4410', montar: (agora) => vencidaPagando(4_410, agora) },
    { nome: 'travado em 9700', montar: (agora) => vencidaPagando(9_700, agora) },
    {
      nome: 'recuperação vigente',
      montar: async (agora) => {
        const conta = await nova('cmp-recuperacao')
        await comRecuperacao(agora)(conta.contaId)
        return { ...conta, quando: agora }
      },
    },
    {
      nome: 'cobrança pendente no Completo',
      pendente: true,
      montar: (agora) => comCobrancaPendente(agora, { plano: 'crescimento' }),
    },
    {
      nome: 'cobrança pendente com recuperação vigente',
      pendente: true,
      montar: (agora) => comCobrancaPendente(agora, {}, comRecuperacao(agora)),
    },
  ]
  const combinacoes: [PlanoDaTrocaHerdada, CicloDaAssinatura][] = [
    ['inicial', 'mensal'],
    ['inicial', 'anual'],
    ['crescimento', 'mensal'],
    ['crescimento', 'anual'],
  ]

  for (const valor of ['desligado', 'ligado'] as const) {
    describe(`chave ${valor}`, () => {
      it.each(cenarios.map((c) => [c.nome, c] as const))('%s', async (_nome, cenario) => {
        for (const [plano, ciclo] of combinacoes) {
          const agora = Date.now()
          await chave(valor, agora - 1)
          const { contaId, quando } = await cenario.montar(agora)
          const repo = repositorioDeAssinaturas(d1, contaId)
          const lido = (await precos(contaId, quando))[plano][ciclo]
          const r = await repo.reservarVaga({ meio: 'cartao', agora: quando, ciclo, plano })
          if (!('assinatura' in r) || !r.assinatura) throw new Error(`reserva: ${r.resultado}`)
          const contexto = `${plano} ${ciclo}`
          // Com cobrança sem resposta, a reserva não troca de plano nem de ciclo (fica como está):
          // as outras combinações mostram a tabela, e não há cobrança nova a abrir.
          if (r.assinatura.plano !== plano || r.assinatura.ciclo !== ciclo) {
            expect({ contexto, origem: lido.origem }).toEqual({ contexto, origem: 'tabela' })
            continue
          }
          expect({ contexto, preco: r.assinatura.precoCentavos }).toEqual({
            contexto,
            preco: lido.precoCentavos,
          })
          if (cenario.pendente) continue
          // A primeira cobrança no cartão é o primeiro mês mostrado, ou o preço.
          sequencia += 1
          const aberta = await repo.registrarCobrancaCriada({
            provedor: 'abacatepay',
            idNoProvedor: `cmp-${sequencia}`,
            agora: quando,
          })
          expect({ contexto, cobranca: aberta?.valorCentavos }).toEqual({
            contexto,
            cobranca: lido.primeiroMesCentavos ?? lido.precoCentavos,
          })
        }
      })
    })
  }
})
