import { describe, expect, it } from 'vitest'
import { TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA } from '../../../contratos/assinatura'
import { daConta } from '../../dono'
import { motivosDeSaida } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { comentarioLimpo, contarMotivosDeSaida, repositorioDeMotivos } from './motivos'

describe('motivos de saída', () => {
  it('grava o motivo e o comentário ligados à conta', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'motivo')
    const motivos = repositorioDeMotivos(d1, conta)
    const linha = await motivos.registrar({
      origem: 'cancelamento',
      motivo: 'preco',
      comentario: '  Achei caro  ',
      agora: 1_000,
    })
    expect(linha).toMatchObject({
      contaId: conta,
      origem: 'cancelamento',
      motivo: 'preco',
      comentario: 'Achei caro',
      criadoEm: 1_000,
    })
    expect(await motivos.listar()).toHaveLength(1)
  })

  it('pular a pergunta não grava nada', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'pulou')
    const motivos = repositorioDeMotivos(d1, conta)
    expect(await motivos.registrar({ origem: 'cancelamento', agora: 1_000 })).toBeNull()
    expect(
      await motivos.registrar({
        origem: 'cancelamento',
        motivo: 'inventado',
        comentario: '   ',
        agora: 1_000,
      }),
    ).toBeNull()
    expect(await motivos.listar()).toEqual([])
  })

  it('comentário sem motivo conta como "outro"; motivo desconhecido também', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'outro')
    const motivos = repositorioDeMotivos(d1, conta)
    const linha = await motivos.registrar({
      origem: 'reembolso',
      motivo: 'qualquer',
      comentario: 'não era o que eu esperava',
      agora: 1_000,
    })
    expect(linha).toMatchObject({ motivo: 'outro', comentario: 'não era o que eu esperava' })
  })

  it('corta o comentário longo e tira e-mail e telefone', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'longo')
    const linha = await repositorioDeMotivos(d1, conta).registrar({
      origem: 'cancelamento',
      motivo: 'outro',
      comentario: 'x'.repeat(5_000),
      agora: 1_000,
    })
    expect(linha?.comentario).toHaveLength(TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA)
    expect(comentarioLimpo('me liga no 11 91234-5678 ou ana@x.com.br')).toBe(
      'me liga no [telefone] ou [email]',
    )
    expect(comentarioLimpo(42)).toBeNull()
    // A reticência do próprio texto fica; só a que o corte põe é tirada.
    expect(comentarioLimpo('vou pensar…')).toBe('vou pensar…')
    expect(comentarioLimpo('y'.repeat(600))).toBe('y'.repeat(TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA))
  })

  it('a consulta conta por origem e motivo, sem fundador nem conta de teste', async () => {
    const d1 = bancoDeTeste()
    const desde = 9_000_000_000_000
    const [a, b, fundador, teste] = await Promise.all([
      criarContaDeTeste(d1, 'contagem-a'),
      criarContaDeTeste(d1, 'contagem-b'),
      criarContaDeTeste(d1, 'contagem-fundador'),
      criarContaDeTeste(d1, 'contagem-teste'),
    ])
    await d1.prepare(`update contas set papel = 'fundador' where id = ?`).bind(fundador).run()
    await d1.prepare(`update contas set teste = 1 where id = ?`).bind(teste).run()
    const agora = desde + 1
    await repositorioDeMotivos(d1, a).registrar({ origem: 'cancelamento', motivo: 'preco', agora })
    await repositorioDeMotivos(d1, b).registrar({
      origem: 'cancelamento',
      motivo: 'preco',
      comentario: 'caro demais',
      agora: agora + 1,
    })
    // A mesma conta repetindo o pedido conta uma vez só.
    await repositorioDeMotivos(d1, b).registrar({
      origem: 'cancelamento',
      motivo: 'preco',
      agora: agora + 2,
    })
    await repositorioDeMotivos(d1, b).registrar({
      origem: 'reembolso',
      motivo: 'dificil_de_usar',
      agora,
    })
    await repositorioDeMotivos(d1, a).registrar({
      origem: 'cancelamento',
      motivo: 'sem_tempo',
      agora: desde - 1, // antes do período
    })
    for (const conta of [fundador, teste]) {
      await repositorioDeMotivos(d1, conta).registrar({
        origem: 'cancelamento',
        motivo: 'preco',
        comentario: 'não conta',
        agora,
      })
    }

    const contagem = await contarMotivosDeSaida(d1, desde)
    expect(contagem.totais).toEqual([
      { origem: 'cancelamento', motivo: 'preco', total: 2 },
      { origem: 'reembolso', motivo: 'dificil_de_usar', total: 1 },
    ])
    expect(contagem.comentarios).toEqual([
      { origem: 'cancelamento', motivo: 'preco', comentario: 'caro demais', em: agora + 1 },
    ])
  })
})

testarIsolamento('motivos de saída', {
  async semear(d1, contaA) {
    await repositorioDeMotivos(d1, contaA).registrar({
      origem: 'cancelamento',
      motivo: 'preco',
      comentario: 'de A',
      agora: 1_000,
    })
    return null
  },
  tentativas: {
    'listar os motivos de A': (d1, contaB) => repositorioDeMotivos(d1, contaB).listar(),
    'gravar pela conta B': async (d1, contaB) => {
      await repositorioDeMotivos(d1, contaB).registrar({
        origem: 'cancelamento',
        motivo: 'outro',
        agora: 2_000,
      })
      return null
    },
    'ler a tabela pelo escopo de B': async (d1, contaB) =>
      daConta(d1, contaB).selecionar(motivosDeSaida),
  },
})
