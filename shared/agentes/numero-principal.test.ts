// Qualquer número com aviso e aceite no principal (E4.2, RF16): o aceite guarda data, usuário e o
// texto mostrado, só o gestor aceita, e o principal só conecta com o aceite da versão em vigor.
import { describe, expect, it } from 'vitest'
import { gestorPrincipalDa } from '../contratos/usuarios-da-conta'
import { idVendedor, vendedorPrincipalDa } from '../contratos/vendedor'
import { eq } from 'drizzle-orm'
import { daConta } from '../db/dono'
import { usuariosDaConta } from '../db/esquema'
import { repositorioDeVendedores } from '../db/repos/vendedores/vendedores'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelDeTeste,
  testarIsolamento,
} from '../db/testes/isolamento'
import { aceites } from '../db/esquema'
import {
  aceitarNumeroPrincipal,
  aceiteDoAgente,
  AVISO_DO_NUMERO_PRINCIPAL,
  conferirConexao,
  ESCOLHA_MARCADA_NA_TELA,
  ESCOLHA_RECOMENDADA,
  textoDoAvisoDoNumeroPrincipal,
} from './numero-principal'

const AGORA = Date.UTC(2026, 11, 17, 15, 0, 0)
const VERSAO: string = AVISO_DO_NUMERO_PRINCIPAL.versao

describe('escolha do número (RF16)', () => {
  const agente = idVendedor('agente-exemplo')
  const outroAgente = idVendedor('outro-agente-exemplo')

  it('a tela recomenda o dedicado, que conecta sem aceite, e traz o principal marcado', () => {
    expect(ESCOLHA_RECOMENDADA).toBe('dedicado')
    expect(ESCOLHA_MARCADA_NA_TELA).toBe('principal')
    expect(conferirConexao(agente, 'dedicado', null)).toEqual({ pode: true })
  })

  it('o principal só conecta com o aceite deste agente na versão em vigor', () => {
    const falta = { pode: false, motivo: 'falta_aceite' }
    expect(conferirConexao(agente, 'principal', null)).toEqual(falta)
    expect(
      conferirConexao(agente, 'principal', { vendedorId: agente, versao: '2000-01-01' }),
    ).toEqual(falta)
    expect(
      conferirConexao(agente, 'principal', { vendedorId: outroAgente, versao: VERSAO }),
    ).toEqual(falta)
    expect(conferirConexao(agente, 'principal', { vendedorId: agente, versao: VERSAO })).toEqual({
      pode: true,
    })
  })

  it('o texto mostrado traz o aviso e a frase do aceite', () => {
    expect(textoDoAvisoDoNumeroPrincipal()).toContain(AVISO_DO_NUMERO_PRINCIPAL.aviso)
    expect(textoDoAvisoDoNumeroPrincipal()).toContain(AVISO_DO_NUMERO_PRINCIPAL.aceite)
  })
})

describe('aceite do número principal', () => {
  it('grava data, usuário, versão e texto, e a data no agente só a primeira vez', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const vendedorId = vendedorPrincipalDa(contaId)
    const usuarioId = gestorPrincipalDa(contaId)
    const pedido = { vendedorId, usuarioId, marcado: true, versao: VERSAO, agora: AGORA }

    const resultado = await aceitarNumeroPrincipal(d1, contaId, pedido)
    const esperado = {
      vendedorId,
      usuarioId,
      versao: VERSAO,
      texto: textoDoAvisoDoNumeroPrincipal(),
      aceitoEm: AGORA,
    }
    expect(resultado).toEqual({ aceito: true, aceite: esperado })

    // Repetir não muda a data do aceite nem a do agente.
    const deNovo = await aceitarNumeroPrincipal(d1, contaId, { ...pedido, agora: AGORA + 60_000 })
    expect(deNovo).toEqual({ aceito: true, aceite: esperado })
    // Gravado na tabela `aceites`, uma linha só, e é o que a conexão confere.
    expect(await daConta(d1, contaId).contar(aceites)).toBe(1)
    expect(await aceiteDoAgente(d1, contaId, vendedorId)).toEqual(esperado)
    expect(
      conferirConexao(vendedorId, 'principal', await aceiteDoAgente(d1, contaId, vendedorId)),
    ).toEqual({ pode: true })
    expect(
      (await repositorioDeVendedores(d1, contaId).obter(vendedorId))?.numeroPrincipalAceitoEm,
    ).toBe(AGORA)
  })

  it('recusa sem a caixa marcada, com texto antigo, de responsável e de agente inexistente', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const outraConta = await criarContaDeTeste(d1, 'outra')
    const responsavel = await criarResponsavelDeTeste(d1, contaId)
    const pedido = {
      vendedorId: vendedorPrincipalDa(contaId),
      usuarioId: gestorPrincipalDa(contaId),
      marcado: true,
      versao: VERSAO,
      agora: AGORA,
    }
    const aceitar = (mudanca: Partial<typeof pedido>) =>
      aceitarNumeroPrincipal(d1, contaId, { ...pedido, ...mudanca })

    expect(await aceitar({ marcado: false })).toEqual({ aceito: false, motivo: 'sem_marcar' })
    expect(await aceitar({ versao: '2000-01-01' })).toEqual({
      aceito: false,
      motivo: 'versao_antiga',
    })
    expect(await aceitar({ usuarioId: responsavel })).toEqual({
      aceito: false,
      motivo: 'nao_e_gestor',
    })
    // O gestor de outra conta não é gestor desta.
    expect(await aceitar({ usuarioId: gestorPrincipalDa(outraConta) })).toEqual({
      aceito: false,
      motivo: 'nao_e_gestor',
    })
    expect(await aceitar({ vendedorId: vendedorPrincipalDa(outraConta) })).toEqual({
      aceito: false,
      motivo: 'agente_inexistente',
    })
    // O gestor que saiu da conta não aceita mais.
    await daConta(d1, contaId).atualizar(
      usuariosDaConta,
      { estado: 'removido' },
      eq(usuariosDaConta.id, gestorPrincipalDa(contaId)),
    )
    expect(await aceitar({})).toEqual({ aceito: false, motivo: 'nao_e_gestor' })
    expect(await daConta(d1, contaId).contar(aceites)).toBe(0)
    expect(
      (await repositorioDeVendedores(d1, contaId).obter(pedido.vendedorId))
        ?.numeroPrincipalAceitoEm,
    ).toBeNull()
  })
})

testarIsolamento('aceite do número principal', {
  async semear(d1, contaA) {
    await aceitarNumeroPrincipal(d1, contaA, {
      vendedorId: vendedorPrincipalDa(contaA),
      usuarioId: gestorPrincipalDa(contaA),
      marcado: true,
      versao: VERSAO,
      agora: AGORA,
    })
    return { contaA }
  },
  tentativas: {
    'aceitar o número principal do agente de A': async (d1, contaB, { contaA }) => {
      const resultado = await aceitarNumeroPrincipal(d1, contaB, {
        vendedorId: vendedorPrincipalDa(contaA),
        usuarioId: gestorPrincipalDa(contaB),
        marcado: true,
        versao: VERSAO,
        agora: AGORA + 1,
      })
      if (resultado.aceito) return resultado
      // Nem o aceite de A aparece para B.
      const doAgenteDeA = await aceiteDoAgente(d1, contaB, vendedorPrincipalDa(contaA))
      return [
        ...(await daConta(d1, contaB).selecionar(aceites)),
        ...(doAgenteDeA ? [doAgenteDeA] : []),
      ]
    },
  },
})
