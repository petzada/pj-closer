import { describe, expect, it } from 'vitest'
import { MAXIMO_DE_CLIENTES_POR_IMPORTACAO } from '../../../base/clientes-atuais'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { suprimirCnpj } from '../protecao/cnpjs-suprimidos'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { repositorioDeBloqueios } from '../protecao/protecao'
import {
  clientesAtuaisDaConta,
  importarClientesAtuais,
  paginaDeClientesAtuais,
  removerClienteAtual,
} from './clientes-atuais'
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

describe('supressão por e-mail do cliente atual', () => {
  it('o lead com o e-mail do cliente sai, sem caixa, só na conta que o importou', async () => {
    const d1 = bancoDeTeste()
    const contaA = await criarContaDeTeste(d1, 'a')
    const contaB = await criarContaDeTeste(d1, 'b')
    const email = `cliente-${crypto.randomUUID()}@exemplo.test`
    const telefone = telefoneDeTeste()
    expect(
      await importarClientesAtuais(
        d1,
        contaA,
        [{ linha: 2, nome: 'Cliente', cnpj: null, telefone, email }],
        1,
      ),
    ).toBe(1)
    const [gravado] = await clientesAtuaisDaConta(d1, contaA)
    expect(gravado?.email).toBe(email)

    // Outro telefone e outro CNPJ, o mesmo e-mail com caixa diferente.
    const comEmail = {
      telefone: telefoneDeTeste(),
      cnpj: cnpjDeTeste(),
      email: email.toUpperCase(),
    }
    const semEmail = { telefone: telefoneDeTeste(), cnpj: cnpjDeTeste(), email: null }
    expect(await semSuprimidas(d1, contaA, [comEmail, semEmail])).toEqual([semEmail])
    expect(await semSuprimidas(d1, contaB, [comEmail])).toEqual([comEmail])
    expect(await repositorioDeOcultos(d1, contaA).estaOculta({ email: ` ${email} ` })).toBe(true)

    // Reimportar o mesmo e-mail com outro telefone completa a linha, não cria outra.
    expect(
      await importarClientesAtuais(
        d1,
        contaA,
        [{ linha: 2, nome: 'Cliente', cnpj: null, telefone: null, email }],
        2,
      ),
    ).toBe(0)
    expect(await clientesAtuaisDaConta(d1, contaA)).toHaveLength(1)
    expect((await paginaDeClientesAtuais(d1, contaA, { busca: 'exemplo.test' })).achados).toBe(1)
  })
})

describe('excluir à mão um cliente atual', () => {
  it('passa a linha a excluída: tirar o cliente da lista não desfaz a exclusão', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const telefone = telefoneDeTeste()
    await importarClientesAtuais(
      d1,
      conta,
      [{ linha: 2, nome: 'Cliente', cnpj: null, telefone, email: null }],
      1,
    )
    const [cliente] = await clientesAtuaisDaConta(d1, conta)
    const oculta = await repositorioDeOcultos(d1, conta).ocultar(
      { telefone, lugarId: null, nome: 'Cliente' },
      2,
    )
    expect(oculta).toMatchObject({ id: cliente!.id, motivo: 'excluida' })
    expect(await clientesAtuaisDaConta(d1, conta)).toEqual([])
    expect(await removerClienteAtual(d1, conta, cliente!.id)).toBe(false)
    expect(await repositorioDeOcultos(d1, conta).estaOculta({ telefone })).toBe(true)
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

describe('lista dos clientes atuais', () => {
  it('busca por nome, CNPJ ou telefone e remove só o cliente atual', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1)
    const cnpj = cnpjDeTeste()
    const telefone = telefoneDeTeste()
    await importarClientesAtuais(
      d1,
      conta,
      [
        { linha: 2, nome: 'Padaria Fictícia', cnpj, telefone: null, email: null },
        { linha: 3, nome: 'Clínica Modelo', cnpj: null, telefone, email: null },
      ],
      1,
    )
    const excluida = await repositorioDeOcultos(d1, conta).ocultar(
      { telefone: telefoneDeTeste(), lugarId: null, nome: 'Excluída à mão' },
      2,
    )

    const todos = await paginaDeClientesAtuais(d1, conta)
    expect(todos.total).toBe(2)
    expect(todos.clientes.map((c) => c.nome).sort()).toEqual(['Clínica Modelo', 'Padaria Fictícia'])
    const porNome = await paginaDeClientesAtuais(d1, conta, { busca: '  PADARIA ' })
    expect(porNome).toMatchObject({ total: 2, achados: 1 })
    expect(porNome.clientes[0]?.nome).toBe('Padaria Fictícia')
    expect(
      (await paginaDeClientesAtuais(d1, conta, { busca: cnpj.slice(2, 8) })).clientes[0]?.nome,
    ).toBe('Padaria Fictícia')
    expect(
      (await paginaDeClientesAtuais(d1, conta, { busca: telefone.slice(-6) })).clientes[0]?.nome,
    ).toBe('Clínica Modelo')
    expect((await paginaDeClientesAtuais(d1, conta, { busca: 'nada%' })).achados).toBe(0)

    expect(await removerClienteAtual(d1, conta, excluida.id)).toBe(false)
    const padaria = porNome.clientes[0]!
    expect(await removerClienteAtual(d1, conta, padaria.id)).toBe(true)
    expect(await removerClienteAtual(d1, conta, padaria.id)).toBe(false)
    // Removido, volta a poder ser abordado.
    expect(await semSuprimidas(d1, conta, [{ telefone: null, cnpj }])).toHaveLength(1)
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
    const [cliente] = await clientesAtuaisDaConta(d1, contaId)
    return { cnpj, id: cliente!.id }
  },
  tentativas: {
    'ler os clientes atuais de A': (d1, contaB) => clientesAtuaisDaConta(d1, contaB),
    'buscar os clientes atuais de A': async (d1, contaB, { cnpj }) =>
      (await paginaDeClientesAtuais(d1, contaB, { busca: cnpj })).clientes,
    'remover um cliente atual de A': (d1, contaB, { id }) => removerClienteAtual(d1, contaB, id),
    'ver o cliente de A como suprimido': async (d1, contaB, { cnpj }) => {
      const candidata = { telefone: null, cnpj }
      // Para B, o cliente de A continua livre: a lista de suprimidas de B fica vazia.
      const livres = await semSuprimidas(d1, contaB, [candidata])
      return livres.length === 1 ? [] : [candidata]
    },
  },
})
