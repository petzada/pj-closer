import { describe, expect, it } from 'vitest'
import { MAXIMO_DE_CLIENTES_POR_IMPORTACAO } from '../../../base/clientes-atuais'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { suprimirCnpj } from '../protecao/cnpjs-suprimidos'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { repositorioDeBloqueios } from '../protecao/protecao'
import { clientesAtuaisDaConta, importarClientesAtuais } from './clientes-atuais'
import { semSuprimidas } from './supressao'

/** CNPJ fictício e único por chamada (14 dígitos; a supressão não confere os verificadores). */
function cnpjDeTeste(): string {
  return `9${String(Math.floor(Math.random() * 1e13)).padStart(13, '0')}`
}

function telefoneDeTeste(): string {
  // Celular com o 9 e o primeiro dígito 9: escrito sem o 9, ainda é reconhecido como celular.
  return `552199${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`
}

describe('supressão entre contas', () => {
  it('quem pediu para sair numa conta não é abordado por nenhuma', async () => {
    const d1 = bancoDeTeste()
    const contaA = await criarContaDeTeste(d1, 'a')
    const contaB = await criarContaDeTeste(d1, 'b')
    const telefone = telefoneDeTeste()
    const outroTelefone = telefoneDeTeste()
    const cnpj = cnpjDeTeste()
    const livre = { telefone: telefoneDeTeste(), cnpj: cnpjDeTeste() }

    // O lead pede para parar na conversa da conta A (RF7): número e CNPJ suprimidos.
    await repositorioDeBloqueios(d1).bloquear(telefone, 'pedido', contaA, 1, {
      cnpj,
      motivo: 'pedido_de_parar',
    })

    const candidatas = [
      { telefone, cnpj: null },
      // Outro telefone da mesma empresa.
      { telefone: outroTelefone, cnpj },
      livre,
    ]
    for (const conta of [contaA, contaB]) {
      expect(await semSuprimidas(d1, conta, candidatas)).toEqual([livre])
    }
  })

  it('o CNPJ suprimido por apagamento também vale para todas as contas', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const cnpj = cnpjDeTeste()
    await suprimirCnpj(d1, cnpj, 'pedido_de_apagamento', 1)
    expect(await semSuprimidas(d1, conta, [{ telefone: telefoneDeTeste(), cnpj }])).toEqual([])
  })
})

describe('clientes atuais', () => {
  it('o cliente importado sai só da conta que o importou, por CNPJ ou telefone', async () => {
    const d1 = bancoDeTeste()
    const contaA = await criarContaDeTeste(d1, 'a')
    const contaB = await criarContaDeTeste(d1, 'b')
    const cnpj = cnpjDeTeste()
    const telefone = telefoneDeTeste()
    const clientes = [
      { linha: 2, nome: 'Cliente Um', cnpj, telefone: null, email: null },
      { linha: 3, nome: 'Cliente Dois', cnpj: null, telefone, email: null },
    ]
    expect(await importarClientesAtuais(d1, contaA, clientes, 1)).toBe(2)
    // Repetir não duplica.
    expect(await importarClientesAtuais(d1, contaA, clientes, 2)).toBe(0)
    expect(await clientesAtuaisDaConta(d1, contaA)).toHaveLength(2)

    const candidatas = [
      // Achado pela busca da Receita (lugar `receita:<cnpj>`) com outro telefone.
      { telefone: telefoneDeTeste(), cnpj },
      // Achado pelo Google, mesmo número escrito sem o 9.
      { telefone: `5521${telefone.slice(5)}`, lugarId: 'lugar-do-google' },
    ]
    expect(await semSuprimidas(d1, contaA, candidatas)).toEqual([])
    expect(await semSuprimidas(d1, contaB, candidatas)).toEqual(candidatas)
  })
})

describe('cliente atual que já estava oculto', () => {
  it('a oculta à mão pelo telefone ganha o CNPJ do cliente importado', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const telefone = telefoneDeTeste()
    const cnpj = cnpjDeTeste()
    await repositorioDeOcultos(d1, conta).ocultar(
      { telefone, lugarId: 'lugar-do-google', nome: 'Empresa Oculta' },
      1,
    )

    // Não vira outra linha: completa a existente.
    expect(
      await importarClientesAtuais(
        d1,
        conta,
        [{ linha: 2, nome: 'Cliente', cnpj, telefone, email: null }],
        2,
      ),
    ).toBe(0)

    // A mesma empresa, achada pela Receita com outro telefone e o CNPJ com máscara.
    const mascarado = `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
    expect(
      await semSuprimidas(d1, conta, [
        { telefone: telefoneDeTeste(), cnpj },
        { telefone: telefoneDeTeste(), cnpj: mascarado, lugarId: 'outro-lugar' },
      ]),
    ).toEqual([])
  })

  it('recusa no servidor a importação acima do máximo', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const clientes = Array.from({ length: MAXIMO_DE_CLIENTES_POR_IMPORTACAO + 1 }, (_, i) => ({
      linha: i + 2,
      nome: 'Cliente',
      cnpj: null,
      telefone: telefoneDeTeste(),
      email: null,
    }))
    await expect(importarClientesAtuais(d1, conta, clientes, 1)).rejects.toThrow(RangeError)
    expect(await clientesAtuaisDaConta(d1, conta)).toEqual([])
  })
})

testarIsolamento('clientes atuais', {
  semear: async (d1, contaId) => {
    const cnpj = cnpjDeTeste()
    await importarClientesAtuais(
      d1,
      contaId,
      [{ linha: 2, nome: 'Cliente de A', cnpj, telefone: telefoneDeTeste(), email: null }],
      1,
    )
    return { cnpj }
  },
  tentativas: {
    'ler os clientes atuais de A': (d1, contaB) => clientesAtuaisDaConta(d1, contaB),
    'ver o cliente de A como suprimido': async (d1, contaB, { cnpj }) => {
      const candidata = { telefone: null, cnpj }
      // Para B, o cliente de A continua livre: a lista de suprimidas de B fica vazia.
      const livres = await semSuprimidas(d1, contaB, [candidata])
      return livres.length === 1 ? [] : [candidata]
    },
  },
})
