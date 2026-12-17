import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { campanhas } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeCampanhas } from './campanhas'
import { repositorioDeEnvio } from './envio'
import { aceitaTextoDoUsuario, repositorioDaMensagemNaFila } from './mensagem-na-fila'
import { criarLeads } from './testes/apoio'

const T0 = Date.UTC(2026, 11, 8, 13, 0, 0)

async function campanhaComUmLead() {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'mensagem-na-fila')
  const [lead] = await criarLeads(d1, contaId, 1)
  const { campanha } = await repositorioDeCampanhas(d1, contaId).criar(
    { nome: 'Salões', estilo: 'direto', leadIds: [lead.id] },
    T0,
  )
  const repo = repositorioDaMensagemNaFila(d1, contaId)
  const abordagem = (await repo.abordagem(campanha.id, lead.id))!
  return { d1, contaId, campanha, lead, repo, item: abordagem.item }
}

describe('repositorioDaMensagemNaFila', () => {
  it('grava e apaga o texto do item pendente', async () => {
    const { campanha, lead, repo, item } = await campanhaComUmLead()
    expect(await repo.salvarTexto(item.id, 'Oi! Posso mandar?', T0)).toMatchObject({
      textoDoUsuario: 'Oi! Posso mandar?',
      textoDoUsuarioSalvoEm: T0,
    })
    expect((await repo.abordagem(campanha.id, lead.id))!.item.textoDoUsuario).toBe(
      'Oi! Posso mandar?',
    )
    expect(await repo.salvarTexto(item.id, null, T0 + 1)).toMatchObject({
      textoDoUsuario: null,
      textoDoUsuarioSalvoEm: null,
    })
  })

  it('corrida com o motor: o texto salvo antes de tomar sai; depois de tomado não grava', async () => {
    const { d1, contaId, repo, item } = await campanhaComUmLead()
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    // O motor leu o item (sem texto) e o usuário salvou antes de ele tomar: vale o salvo.
    const lido = (await envio.proximoDaFila(T0))!.item
    expect(lido.textoDoUsuario).toBeNull()
    await repo.salvarTexto(item.id, 'Oi! Texto do usuário.', T0)
    const tomado = await envio.tomarItem(item.id, T0)
    expect(tomado).toMatchObject({ estado: 'enviando', textoDoUsuario: 'Oi! Texto do usuário.' })

    // Já tomado: salvar e apagar não mudam nada.
    expect(await repo.salvarTexto(item.id, 'Oi! Tarde demais.', T0)).toBeNull()
    expect(await repo.salvarTexto(item.id, null, T0)).toBeNull()
    expect((await envio.enviadosAoLead(item.leadId)).length).toBe(0)
    const depois = await repo.abordagem(item.campanhaId, item.leadId)
    expect(depois!.item.textoDoUsuario).toBe('Oi! Texto do usuário.')
    expect(aceitaTextoDoUsuario(depois!)).toBe(false)
  })

  it('o texto salvo não segue a empresa para outra campanha (movida ou recriada)', async () => {
    const { d1, contaId, campanha, lead, repo, item } = await campanhaComUmLead()
    const campanhasDaConta = repositorioDeCampanhas(d1, contaId)
    await repo.salvarTexto(item.id, 'Oi! Texto da campanha de salões.', T0)

    // Movida para outra campanha antes da vez: volta ao automático.
    const { campanha: outra } = await campanhasDaConta.criar(
      { nome: 'Barbearias', estilo: 'direto', leadIds: [lead.id], mover: true },
      T0 + 1,
    )
    const movida = (await repo.abordagem(outra.id, lead.id))!.item
    expect(movida).toMatchObject({ textoDoUsuario: null, textoDoUsuarioSalvoEm: null })

    // Salva de novo, arquiva (a linha fica cancelada com o texto) e entra numa terceira campanha:
    // o item recriado nasce sem o texto.
    await repo.salvarTexto(movida.id, 'Oi! Texto das barbearias.', T0 + 2)
    await campanhasDaConta.arquivar(outra.id, T0 + 3)
    const { campanha: terceira } = await campanhasDaConta.criar(
      { nome: 'Salões de novo', estilo: 'direto', leadIds: [lead.id] },
      T0 + 4,
    )
    const recriada = (await repo.abordagem(terceira.id, lead.id))!.item
    expect(recriada).toMatchObject({
      estado: 'pendente',
      textoDoUsuario: null,
      textoDoUsuarioSalvoEm: null,
    })
    expect(campanha.id).not.toBe(terceira.id)
  })

  it('campanha arquivada não aceita texto', async () => {
    const { d1, contaId, campanha, repo, item } = await campanhaComUmLead()
    // Só o estado da campanha (o arquivar de verdade também cancela os itens pendentes).
    await daConta(d1, contaId).atualizar(
      campanhas,
      { estado: 'arquivada' },
      eq(campanhas.id, campanha.id),
    )
    expect(await repo.salvarTexto(item.id, 'Oi! Posso mandar?', T0)).toBeNull()
  })
})

testarIsolamento('mensagem na fila', {
  async semear(d1, contaA) {
    const [lead] = await criarLeads(d1, contaA, 1)
    const { campanha } = await repositorioDeCampanhas(d1, contaA).criar(
      { nome: 'Da conta A', estilo: 'direto', leadIds: [lead.id] },
      T0,
    )
    const { item } = (await repositorioDaMensagemNaFila(d1, contaA).abordagem(
      campanha.id,
      lead.id,
    ))!
    return { campanhaId: campanha.id, leadId: lead.id, itemId: item.id }
  },
  tentativas: {
    'ler o item da fila de A': (d1, b, a) =>
      repositorioDaMensagemNaFila(d1, b).abordagem(a.campanhaId, a.leadId),
    'salvar texto num item de A': (d1, b, a) =>
      repositorioDaMensagemNaFila(d1, b).salvarTexto(a.itemId, 'Oi! Invasão.', T0),
    'apagar o texto de um item de A': (d1, b, a) =>
      repositorioDaMensagemNaFila(d1, b).salvarTexto(a.itemId, null, T0),
  },
})
