import { testarIsolamento } from '../../testes/isolamento'
import { repositorioDeAssinaturas } from './assinaturas'
import { repositorioDeTrocasDeCartao } from './trocas-de-cartao'

const LIMITE = {
  teto: 5,
  janelaMs: 24 * 60 * 60_000,
  padraoDosPagamentos: 'cartao:%:adesao:%',
  provedor: 'abacatepay',
  janelaDaPendenteMs: 2 * 60_000,
}

testarIsolamento('trocas de cartão', {
  async semear(d1, contaA) {
    const agora = Date.now()
    const reserva = await repositorioDeAssinaturas(d1, contaA).reservarVaga({
      meio: 'cartao',
      agora,
    })
    if (!('assinatura' in reserva)) throw new Error('sem assinatura para semear')
    const chave = `cartao:${reserva.assinatura.id}:troca:${crypto.randomUUID()}`
    const troca = await repositorioDeTrocasDeCartao(d1, contaA).abrir(
      {
        assinaturaId: reserva.assinatura.id,
        chave,
        valorCentavos: 100,
        idDoClienteNoProvedor: 'cust_a',
        agora,
      },
      LIMITE,
    )
    if (!troca) throw new Error('troca não aberta')
    return { chave }
  },
  tentativas: {
    'ler a troca pela chave': (d1, contaB, { chave }) =>
      repositorioDeTrocasDeCartao(d1, contaB).porChave(chave),
    'listar as trocas': (d1, contaB) => repositorioDeTrocasDeCartao(d1, contaB).desde(0),
    'ler a troca pendente': (d1, contaB) => repositorioDeTrocasDeCartao(d1, contaB).pendente(),
    'fechar a troca': async (d1, contaB, { chave }) =>
      (await repositorioDeTrocasDeCartao(d1, contaB).concluir(chave, 'trocado', Date.now()))
        ? chave
        : null,
    'pedir a devolução': async (d1, contaB, { chave }) =>
      (await repositorioDeTrocasDeCartao(d1, contaB).pedirEstorno(chave, Date.now()))
        ? chave
        : null,
    'marcar a devolução': async (d1, contaB, { chave }) => {
      await repositorioDeTrocasDeCartao(d1, contaB).registrarEstorno(chave, Date.now())
      return null
    },
  },
})
