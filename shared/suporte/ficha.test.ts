// Ficha da conta do atendente de suporte: os números que ela mostra têm de ser os mesmos da tela
// Início (caso real de 25/11/2026: a tela dizia "até 5 por dia" e a ficha, 15, e o atendente
// explicou errado). Desde o #232 o começo da conexão não tem teto: as duas mostram a rampa.
import { describe, expect, it } from 'vitest'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { mudarChaveDoPlanoAnual } from '../db/repos/assinaturas/plano-anual'
import { mudarChaveDosPlanos } from '../db/repos/assinaturas/planos'
import { daConta } from '../db/dono'
import { assinaturas } from '../db/esquema'
import { conhecimentoDoSuporte } from './conhecimento'
import { fichaDaConta } from './ficha'
import { vendedorPrincipalDa } from '../contratos/vendedor'

const AGORA = Date.UTC(2026, 10, 25, 22, 0, 0)

describe('fichaDaConta', () => {
  it('número conectado hoje: o limite de hoje é o da rampa (15), como na tela', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const conexoes = repositorioDeConexoes(d1, conta, vendedorPrincipalDa(conta))
    await conexoes.registrar({ instancia: `ficha-${conta}` }, AGORA - 3 * 60 * 60 * 1000)
    await conexoes.registrarEstado(
      { estado: 'conectada', numero: '5511999990000' },
      AGORA - 3 * 60 * 60 * 1000,
    )

    const { texto } = await fichaDaConta(d1, conta, AGORA, '/inicio')

    expect(texto).toContain('limite por saúde e recuperação: 30 por dia')
    expect(texto).toContain(
      'LIMITE DE HOJE, o que vale de fato e a tela Início mostra: 30 abordagens',
    )
    expect(texto).not.toMatch(/até 5|começo da conexão/)
    expect(texto).toContain('final 0000')
    expect(texto).not.toContain('5511999990000')
  })

  it('sem número conectado: diz isso e o limite segue a rampa', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const { texto } = await fichaDaConta(d1, conta, AGORA, null)
    expect(texto).toContain('Número de WhatsApp: nenhum conectado')
    expect(texto).not.toMatch(/começo da conexão/)
  })

  // Decisões, seção 17: com a chave `plano_anual` desligada, a base do atendente fica sem o anual.
  it('o plano anual só chega ao atendente com a chave ligada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    // "\b": "manual" também tem "anual" dentro.
    expect(conhecimentoDoSuporte({ vendedoresAdicionais: true })).not.toMatch(/\banual\b/i)
    expect((await fichaDaConta(d1, conta, AGORA, null)).texto).not.toMatch(/\banual\b/i)

    await mudarChaveDoPlanoAnual(d1, 'ligado', conta, AGORA)
    const { texto } = await fichaDaConta(d1, conta, AGORA, null)
    expect(texto).toContain('PLANO ANUAL')
    // TODO(E11.2): o texto do anual (preço e parcelas) chega com a base do PJ Closer.
  })

  // Seção 20: com a chave `planos` desligada, o plano só aparece para quem está no Completo, com as
  // regras dos dois planos acrescentadas para ele; ligada, para todos.
  it('o plano da conta segue a chave planos; o Completo leva a descida marcada', async () => {
    const d1 = bancoDeTeste()
    const assinar = async (plano: 'inicial' | 'crescimento', descidaDoPlanoEm: number | null) => {
      const conta = await criarContaDeTeste(d1)
      await daConta(d1, conta).inserir(assinaturas, {
        id: crypto.randomUUID(),
        estado: 'ativa',
        meio: 'cartao',
        plano,
        precoCentavos: plano === 'crescimento' ? 11_990 : 6_799,
        iniciadaEm: AGORA - 10 * 86_400_000,
        periodoAte: AGORA + 20 * 86_400_000,
        proximaCobrancaEm: AGORA + 20 * 86_400_000,
        descidaDoPlanoEm,
        criadoEm: AGORA,
        atualizadoEm: AGORA,
      })
      return conta
    }
    const essencial = await assinar('inicial', null)
    const completo = await assinar('crescimento', AGORA + 20 * 86_400_000)
    const ficha = async (conta: Awaited<ReturnType<typeof assinar>>) =>
      (await fichaDaConta(d1, conta, AGORA, null)).texto

    // Desligada: o Essencial fica como sempre; o Completo aparece, com a descida e as regras.
    expect(await ficha(essencial)).not.toMatch(/plano Essencial|Completo/)
    const noCompleto = await ficha(completo)
    expect(noCompleto).toContain('plano Completo; descida para o Essencial marcada para 15/12/2026')
    expect(noCompleto).toContain('PLANOS ESSENCIAL E COMPLETO')

    // Ligada: o plano de todos; as regras dos dois planos já estão na base, não na ficha.
    await mudarChaveDosPlanos(d1, 'ligado', essencial, AGORA)
    expect(await ficha(essencial)).toMatch(/plano Essencial/)
    expect(await ficha(completo)).not.toContain('PLANOS ESSENCIAL E COMPLETO')
    await mudarChaveDosPlanos(d1, 'desligado', essencial, AGORA)
  })
})
