import { describe, expect, it } from 'vitest'
import { idUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import { idVendedor, vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { vendedores } from '../../esquema'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelDeTeste,
  testarIsolamento,
} from '../../testes/isolamento'
import { repositorioDeAceites } from './aceites'
import { registroDeAceitesDoNumeroPrincipal } from './numero-principal'

const TEXTO = 'Número principal pode ser bloqueado.\nEntendo o risco e quero usar o principal.'

describe('aceites do número principal', () => {
  it('um aceite por agente e versão: repetir devolve o primeiro, e cada agente tem o seu', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const principal = vendedorPrincipalDa(contaId)
    const gestor = idUsuarioDaConta(contaId)
    const outroGestor = await criarResponsavelDeTeste(d1, contaId)
    const outro = { id: idVendedor(`${contaId}-outro`) }
    await daConta(d1, contaId).inserir(vendedores, {
      id: outro.id,
      papel: 'adicional',
      nome: 'Outro',
      criadoEm: 1,
      atualizadoEm: 1,
    })
    const registro = registroDeAceitesDoNumeroPrincipal(d1, contaId)

    const primeiro = await registro.registrar({
      vendedorId: principal,
      usuarioId: gestor,
      versao: 'v1',
      texto: TEXTO,
      aceitoEm: 100,
    })
    const repetido = await registro.registrar({
      vendedorId: principal,
      usuarioId: outroGestor,
      versao: 'v1',
      texto: TEXTO,
      aceitoEm: 200,
    })
    expect(repetido).toEqual(primeiro)
    expect(primeiro).toEqual({
      vendedorId: principal,
      usuarioId: gestor,
      versao: 'v1',
      texto: TEXTO,
      aceitoEm: 100,
    })

    await registro.registrar({
      vendedorId: outro.id,
      usuarioId: gestor,
      versao: 'v1',
      texto: TEXTO,
      aceitoEm: 300,
    })
    await registro.registrar({
      vendedorId: principal,
      usuarioId: gestor,
      versao: 'v2',
      texto: TEXTO,
      aceitoEm: 400,
    })
    expect(await registro.doAgente(principal)).toMatchObject({ versao: 'v2', aceitoEm: 400 })
    expect(await registro.doAgente(outro.id)).toMatchObject({ versao: 'v1', aceitoEm: 300 })

    // Os aceites da conta (sem agente) seguem um por tipo e versão.
    const aceitesDaConta = repositorioDeAceites(d1, contaId)
    const termos = await aceitesDaConta.registrar('termos', 'v1', 500)
    expect(await aceitesDaConta.registrar('termos', 'v1', 600)).toEqual(termos)
  })
})

testarIsolamento('aceites do número principal', {
  async semear(d1, contaA) {
    await registroDeAceitesDoNumeroPrincipal(d1, contaA).registrar({
      vendedorId: vendedorPrincipalDa(contaA),
      usuarioId: idUsuarioDaConta(contaA),
      versao: 'v1',
      texto: TEXTO,
      aceitoEm: 1,
    })
    return { contaA }
  },
  tentativas: {
    'ler o aceite do agente de A': (d1, contaB, { contaA }) =>
      registroDeAceitesDoNumeroPrincipal(d1, contaB).doAgente(vendedorPrincipalDa(contaA)),
    'gravar aceite no agente de A': (d1, contaB, { contaA }) =>
      registroDeAceitesDoNumeroPrincipal(d1, contaB).registrar({
        vendedorId: vendedorPrincipalDa(contaA),
        usuarioId: idUsuarioDaConta(contaB),
        versao: 'v2',
        texto: TEXTO,
        aceitoEm: 2,
      }),
  },
})
