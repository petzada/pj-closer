import { describe, expect, it } from 'vitest'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import {
  alteracaoPeloProvedor,
  conexaoPelaInstancia,
  instanciasDoAviso,
  quedaAnteriorAReconexao,
  registrarEstadoPelaInstancia,
  repositorioDeConexoes,
} from './conexoes'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const instanciaNova = () => `pj-closer-teste-${crypto.randomUUID().slice(0, 8)}`

describe('repositorioDeConexoes', () => {
  it('registra uma conexão viva por conta; repetir devolve a mesma', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeConexoes(d1, conta, vendedorPrincipalDa(conta))
    expect(await repo.obterAtiva()).toBeNull()

    const instancia = instanciaNova()
    const criada = await repo.registrar({ instancia }, 1_000)
    expect(criada).toMatchObject({
      instancia,
      estado: 'criada',
      provedor: 'whatsmiau',
      contaId: conta,
    })
    const deNovo = await repo.registrar({ instancia: instanciaNova() }, 2_000)
    expect(deNovo.id).toBe(criada.id)
    expect(await repo.historico()).toHaveLength(1)
  })

  it('acompanha QR, conexão, queda e remoção; depois aceita um número novo', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeConexoes(d1, conta, vendedorPrincipalDa(conta))
    await repo.registrar({ instancia: instanciaNova() }, 1_000)

    expect(await repo.registrarEstado({ estado: 'aguardando_qr' }, 2_000)).toMatchObject({
      estado: 'aguardando_qr',
    })
    expect(
      await repo.registrarEstado({ estado: 'conectada', numero: '5511999990000' }, 3_000),
    ).toMatchObject({ estado: 'conectada', numero: '5511999990000', conectadaEm: 3_000 })
    // "conectando" é passageiro: não muda o que está gravado.
    expect(await repo.registrarEstado({ estado: 'conectando' }, 3_500)).toMatchObject({
      estado: 'conectada',
    })
    expect(
      await repo.registrarEstado(
        { estado: 'desconectada', motivo: '401: sessão encerrada' },
        4_000,
      ),
    ).toMatchObject({
      estado: 'desconectada',
      desconectadaEm: 4_000,
      motivoDaQueda: '401: sessão encerrada',
      numero: '5511999990000',
    })
    // Repetir a queda não muda o horário.
    expect(await repo.registrarEstado({ estado: 'desconectada' }, 9_000)).toMatchObject({
      desconectadaEm: 4_000,
    })
    // A volta (e a sincronização da tela) não regrava `conectadaEm`: fica a primeira abertura,
    // âncora da carência antes da primeira mensagem (#116).
    expect(await repo.registrarEstado({ estado: 'conectada' }, 4_500)).toMatchObject({
      estado: 'conectada',
      conectadaEm: 3_000,
    })
    expect(await repo.registrarEstado({ estado: 'conectada' }, 4_600)).toMatchObject({
      conectadaEm: 3_000,
    })

    expect(await repo.marcarRemovida((await repo.obterAtiva())!.id, 5_000)).toMatchObject({
      estado: 'removida',
      removidaEm: 5_000,
    })
    expect(await repo.obterAtiva()).toBeNull()
    expect(await repo.registrarEstado({ estado: 'conectada' }, 6_000)).toBeNull()

    const nova = await repo.registrar({ instancia: instanciaNova() }, 7_000)
    expect(nova.estado).toBe('criada')
    expect(await repo.historico()).toHaveLength(2)
  })

  it('conexão banida não volta por aviso do provedor', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const repo = repositorioDeConexoes(d1, conta, vendedorPrincipalDa(conta))
    await repo.registrar({ instancia: instanciaNova() }, 1_000)
    expect(await repo.marcarBanida('403: banido', 2_000)).toMatchObject({ estado: 'banida' })
    expect(await repo.registrarEstado({ estado: 'conectada' }, 3_000)).toMatchObject({
      estado: 'banida',
    })
  })
})

describe('entrada de avisos (pela instância)', () => {
  it('acha a conta pela instância e aplica o estado', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const instancia = instanciaNova()
    await repositorioDeConexoes(d1, conta, vendedorPrincipalDa(conta)).registrar(
      { instancia },
      1_000,
    )

    expect(await conexaoPelaInstancia(d1, instancia)).toMatchObject({ contaId: conta, instancia })
    expect(await conexaoPelaInstancia(d1, 'nao-existe')).toBeNull()

    expect(
      await registrarEstadoPelaInstancia(d1, instancia, { estado: 'conectada' }, 2_000),
    ).toMatchObject({ estado: 'conectada', contaId: conta })
    expect(
      await registrarEstadoPelaInstancia(d1, 'nao-existe', { estado: 'conectada' }, 2_000),
    ).toBeNull()
  })

  it('acha a conexão quando o provedor manda o nome com o sufixo da conta dele', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const instancia = instanciaNova()
    await repositorioDeConexoes(d1, conta, vendedorPrincipalDa(conta)).registrar(
      { instancia },
      1_000,
    )
    // Formato observado nos avisos do WhatsMiau em produção: `<instanceName>_<8 hexadecimais>`.
    const doAviso = `${instancia}_df138d13`

    expect(instanciasDoAviso(doAviso)).toEqual([doAviso, instancia])
    expect(instanciasDoAviso(instancia)).toEqual([instancia])
    expect(await conexaoPelaInstancia(d1, doAviso)).toMatchObject({ contaId: conta, instancia })
    expect(
      await registrarEstadoPelaInstancia(
        d1,
        doAviso,
        { estado: 'conectada', numero: '5511912345678' },
        2_000,
      ),
    ).toMatchObject({ contaId: conta, estado: 'conectada', numero: '5511912345678' })
    // Outro sufixo não inventa conexão: a instância sem o sufixo também precisa existir.
    expect(await conexaoPelaInstancia(d1, 'pj-closer-outra_df138d13')).toBeNull()
  })
})

describe('alteracaoPeloProvedor', () => {
  it('ignora inexistente e conectando, e nunca sai de estado final', () => {
    const atual = { estado: 'conectada' as const, numero: null }
    expect(alteracaoPeloProvedor(atual, { estado: 'inexistente' }, 1)).toBeNull()
    expect(alteracaoPeloProvedor(atual, { estado: 'conectando' }, 1)).toBeNull()
    expect(
      alteracaoPeloProvedor({ estado: 'removida', numero: null }, { estado: 'conectada' }, 1),
    ).toBeNull()
  })

  it('queda mais antiga que a última reconexão não vale; a mais nova vale (#146)', () => {
    const atual = { estado: 'conectada' as const, numero: null, reconectadaEm: 1_000 }
    expect(alteracaoPeloProvedor(atual, { estado: 'desconectada', horario: 999 }, 5_000)).toBeNull()
    expect(
      alteracaoPeloProvedor(atual, { estado: 'desconectada', horario: 1_001 }, 5_000),
    ).toMatchObject({ estado: 'desconectada', desconectadaEm: 5_000 })
    // Sem horário no aviso (consulta ao provedor) ou sem reconexão registrada: vale como sempre.
    expect(alteracaoPeloProvedor(atual, { estado: 'desconectada' }, 5_000)).toMatchObject({
      estado: 'desconectada',
    })
    expect(
      alteracaoPeloProvedor(
        { estado: 'conectada', numero: null, reconectadaEm: null },
        { estado: 'desconectada', horario: 1 },
        5_000,
      ),
    ).toMatchObject({ estado: 'desconectada' })
    expect(quedaAnteriorAReconexao({ reconectadaEm: 1_000 }, null)).toBe(false)
  })

  it('a reconexão guarda o horário mais recente, mesmo com aviso de conectada fora de ordem', () => {
    const atual = { estado: 'desconectada' as const, numero: null, reconectadaEm: 2_000 }
    expect(
      alteracaoPeloProvedor(atual, { estado: 'conectada', horario: 3_000 }, 9_000),
    ).toMatchObject({ reconectadaEm: 3_000 })
    expect(
      alteracaoPeloProvedor(atual, { estado: 'conectada', horario: 1_500 }, 9_000),
    ).toMatchObject({ reconectadaEm: 2_000 })
    // Confirmação por consulta (sem horário do provedor): não mexe (relógios diferentes).
    expect(alteracaoPeloProvedor(atual, { estado: 'conectada' }, 9_000)).toMatchObject({
      reconectadaEm: 2_000,
    })
    expect(
      alteracaoPeloProvedor({ ...atual, reconectadaEm: null }, { estado: 'conectada' }, 9_000),
    ).toMatchObject({ reconectadaEm: null })
    // Horário adiantado demais (lido errado) não fica gravado.
    expect(
      alteracaoPeloProvedor(atual, { estado: 'conectada', horario: 9_000 + 10 * 60_000 }, 9_000),
    ).toMatchObject({ reconectadaEm: 2_000 })
  })
})

testarIsolamento('conexões', {
  async semear(d1, contaA) {
    const instancia = instanciaNova()
    const repo = repositorioDeConexoes(d1, contaA, vendedorPrincipalDa(contaA))
    const conexao = await repo.registrar({ instancia }, Date.now())
    await repo.registrarEstado({ estado: 'conectada', numero: '5511911112222' }, Date.now())
    return { instancia, conexaoId: conexao.id }
  },
  tentativas: {
    'ler a conexão de A': async (d1, contaB) =>
      repositorioDeConexoes(d1, contaB, vendedorPrincipalDa(contaB)).obterAtiva(),
    'ler o histórico de A': async (d1, contaB) =>
      repositorioDeConexoes(d1, contaB, vendedorPrincipalDa(contaB)).historico(),
    'mudar o estado da conexão de A': async (d1, contaB) =>
      repositorioDeConexoes(d1, contaB, vendedorPrincipalDa(contaB)).registrarEstado(
        { estado: 'desconectada', motivo: 'ataque' },
        1,
      ),
    'marcar a conexão de A como banida': async (d1, contaB) =>
      repositorioDeConexoes(d1, contaB, vendedorPrincipalDa(contaB)).marcarBanida('ataque', 1),
    'remover a conexão de A pelo id': async (d1, contaB, { conexaoId }) =>
      repositorioDeConexoes(d1, contaB, vendedorPrincipalDa(contaB)).marcarRemovida(conexaoId, 1),
    'registrar conexão com a instância de A': async (d1, contaB, { instancia }) => {
      // A instância é única na plataforma: a inserção é ignorada e a conta B não ganha a de A.
      await repositorioDeConexoes(d1, contaB, vendedorPrincipalDa(contaB)).registrar(
        { instancia },
        1,
      )
      return null
    },
  },
})
