// "Ver mensagem" da fila contra os repositórios reais (D1 em memória) e o modelo simulado (nenhuma
// chamada à IA real, nenhum WhatsApp).
import { describe, expect, it } from 'vitest'
import { modeloSimulado } from '@shared/agente/testes/modelo-simulado'
import type { PreviaDaMensagemNaFila } from '@shared/contratos/campanha'
import { TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA } from '@shared/contratos/uso'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { repositorioDeEnvio } from '@shared/db/repos/campanhas/envio'
import { repositorioDaMensagemNaFila } from '@shared/db/repos/campanhas/mensagem-na-fila'
import { criarLeads } from '@shared/db/repos/campanhas/testes/apoio'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { repositorioDeUsoPorDia } from '@shared/db/repos/uso-por-dia/uso-por-dia'
import { daConta } from '@shared/db/dono'
import { leads } from '@shared/db/esquema'
import { criarContaDeTeste } from '@shared/db/testes/isolamento'
import { eq } from 'drizzle-orm'
import { corpoDe, dependenciasDeTeste, pedido } from '../onboarding/_lib/testes/apoio'
import {
  apagarMensagem,
  ERRO_DA_EMPRESA,
  ERRO_JA_SAIU,
  salvarMensagem,
  verMensagem,
} from './mensagem-na-fila'

const GERADA =
  'Olá, tudo bem? Aqui é Ana. Faço sites para salões em Campinas. Posso te mostrar como funciona?'

async function empresaNaFila(
  abordagemPropria: Parameters<
    ReturnType<typeof repositorioDeCampanhas>['criar']
  >[0]['abordagemPropria'] = null,
) {
  const conta = await criarContaDeTeste()
  const deps = dependenciasDeTeste(conta)
  await repositorioDePerfil(deps.d1, conta, vendedorPrincipalDa(conta)).salvarRevisado(
    {
      nomeDeApresentacao: 'Ana',
      texto: 'Eu faço sites para pequenos negócios, com agendamento online.',
      precoAPartirDeCentavos: null,
      portfolioUrl: null,
    },
    deps.agora,
  )
  const [lead] = await criarLeads(deps.d1, conta, 1)
  const { campanha } = await repositorioDeCampanhas(deps.d1, conta).criar(
    { nome: 'Salões', estilo: 'direto', leadIds: [lead.id], abordagemPropria },
    deps.agora,
  )
  const item = (await repositorioDaMensagemNaFila(deps.d1, conta).abordagem(campanha.id, lead.id))!
    .item
  return { conta, deps, campanhaId: campanha.id, leadId: lead.id, itemId: item.id }
}

const previasUsadas = (deps: ReturnType<typeof dependenciasDeTeste>) =>
  repositorioDeUsoPorDia(deps.d1, deps.contaId).usados('previa_de_mensagem', deps.agora)

describe('ver e editar a mensagem na fila', () => {
  it('a prévia sai da função do envio, conta no teto e não é gravada como texto do usuário', async () => {
    const { deps, campanhaId, leadId, itemId } = await empresaNaFila()
    const modelo = modeloSimulado([GERADA])

    const resposta = await verMensagem({ ...deps, modelo: () => modelo }, campanhaId, leadId)
    expect(resposta.status).toBe(200)
    expect(await corpoDe<PreviaDaMensagemNaFila>(resposta)).toEqual({
      itemId,
      texto: GERADA,
      editado: false,
      salvoEm: null,
      previasRestantesHoje: TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA - 1,
    })
    // As instruções da primeira mensagem do motor, com o perfil do vendedor da campanha.
    expect(modelo.pedidos[0].sistema).toContain('Eu faço sites para pequenos negócios')
    const depois = await repositorioDaMensagemNaFila(deps.d1, deps.contaId).abordagem(
      campanhaId,
      leadId,
    )
    expect(depois!.item).toMatchObject({ textoDoUsuario: null, estado: 'pendente' })
  })

  it('salva, devolve o salvo sem IA nem teto, e volta ao automático', async () => {
    const { deps, campanhaId, leadId, itemId } = await empresaNaFila()
    const texto = 'Oi! Tenho uma ideia de site para vocês. Posso mandar os detalhes?'

    const salvou = await salvarMensagem(
      pedido({ texto: `  ${texto}  ` }, 'PUT'),
      deps,
      campanhaId,
      leadId,
    )
    expect(salvou.status).toBe(200)
    expect(await corpoDe<PreviaDaMensagemNaFila>(salvou)).toEqual({
      itemId,
      texto,
      editado: true,
      salvoEm: deps.agora,
      previasRestantesHoje: TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA,
    })

    // `deps.modelo` lança erro: a prévia com texto salvo não pode chamar a IA.
    const vista = await verMensagem(deps, campanhaId, leadId)
    expect(await corpoDe<PreviaDaMensagemNaFila>(vista)).toMatchObject({ texto, editado: true })
    expect(await previasUsadas(deps)).toBe(0)

    const apagou = await apagarMensagem(deps, campanhaId, leadId)
    expect(await corpoDe(apagou)).toEqual({ itemId, editado: false, salvoEm: null })
    const depois = await repositorioDaMensagemNaFila(deps.d1, deps.contaId).abordagem(
      campanhaId,
      leadId,
    )
    expect(depois!.item.textoDoUsuario).toBeNull()
  })

  it('recusa texto fora das regras da mensagem escrita pelo usuário', async () => {
    const { deps, campanhaId, leadId } = await empresaNaFila()
    const comLink = await salvarMensagem(
      pedido({ texto: 'Oi! Veja em www.anasites.exemplo.com.br' }, 'PUT'),
      deps,
      campanhaId,
      leadId,
    )
    expect(comLink.status).toBe(422)
    expect((await corpoDe(comLink)).erro).toMatch(/link/)
    const longo = await salvarMensagem(
      pedido({ texto: 'a'.repeat(601) }, 'PUT'),
      deps,
      campanhaId,
      leadId,
    )
    expect(longo.status).toBe(422)
  })

  it('no teto do dia recusa sem chamar a IA', async () => {
    const { deps, campanhaId, leadId } = await empresaNaFila()
    const uso = repositorioDeUsoPorDia(deps.d1, deps.contaId)
    for (let i = 0; i < TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA; i += 1)
      await uso.consumir('previa_de_mensagem', deps.agora)
    // `deps.modelo` lança erro se for chamado.
    const recusado = await verMensagem(deps, campanhaId, leadId)
    expect(recusado.status).toBe(429)
    expect(await corpoDe(recusado)).toMatchObject({ restantesHoje: 0 })
  })

  it('item que o motor já tomou: 409 em ver, salvar e apagar, sem gastar o teto', async () => {
    const { deps, campanhaId, leadId, itemId } = await empresaNaFila()
    const envio = repositorioDeEnvio(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
    expect(await envio.tomarItem(itemId, deps.agora)).not.toBeNull()

    const vista = await verMensagem(deps, campanhaId, leadId)
    expect(vista.status).toBe(409)
    expect(await corpoDe(vista)).toEqual({ erro: ERRO_JA_SAIU, codigo: 'item_indisponivel' })
    const salvou = await salvarMensagem(
      pedido({ texto: 'Oi! Posso mandar?' }, 'PUT'),
      deps,
      campanhaId,
      leadId,
    )
    expect(salvou.status).toBe(409)
    expect((await apagarMensagem(deps, campanhaId, leadId)).status).toBe(409)
    expect(await previasUsadas(deps)).toBe(0)
  })

  it('a IA falhou: 503 e a prévia volta para o teto do dia', async () => {
    const { deps, campanhaId, leadId } = await empresaNaFila()
    // `deps.modelo` lança erro: a prévia gastou a unidade antes e precisa devolver.
    const vista = await verMensagem(deps, campanhaId, leadId)
    expect(vista.status).toBe(503)
    expect(await previasUsadas(deps)).toBe(0)
  })

  it('mensagem própria que sai sem IA não gasta prévia', async () => {
    const texto = 'Oi, {empresa}! Faço sites para salões. Posso mostrar?'
    const { deps, campanhaId, leadId } = await empresaNaFila({ modo: 'exato', versoes: [texto] })
    // `deps.modelo` lança erro se for chamado.
    const vista = await verMensagem(deps, campanhaId, leadId)
    expect(vista.status).toBe(200)
    expect(await corpoDe<PreviaDaMensagemNaFila>(vista)).toMatchObject({
      editado: false,
      previasRestantesHoje: TETO_DE_PREVIAS_DE_MENSAGEM_POR_DIA,
    })
    expect(await previasUsadas(deps)).toBe(0)
  })

  it('recusa o texto que não sairia para esta empresa (variável sem valor, longo depois de preenchido)', async () => {
    const { deps, campanhaId, leadId } = await empresaNaFila()
    await daConta(deps.d1, deps.contaId).atualizar(
      leads,
      { cidade: null, nomeNaConversa: 'Salão '.repeat(20).trim() },
      eq(leads.id, leadId),
    )
    const semCidade = await salvarMensagem(
      pedido({ texto: 'Oi! Faço sites em {cidade}. Posso mostrar?' }, 'PUT'),
      deps,
      campanhaId,
      leadId,
    )
    expect(semCidade.status).toBe(422)
    expect((await corpoDe<{ campos: { texto: string } }>(semCidade)).campos.texto).toMatch(
      /\{cidade\}/,
    )
    const longo = await salvarMensagem(
      pedido({ texto: `Oi, {empresa}! ${'a'.repeat(560)}` }, 'PUT'),
      deps,
      campanhaId,
      leadId,
    )
    expect(longo.status).toBe(422)
    expect((await corpoDe<{ campos: { texto: string } }>(longo)).campos.texto).toMatch(/600/)
  })

  it('empresa de outra conta: 404', async () => {
    const { campanhaId, leadId } = await empresaNaFila()
    const outra = dependenciasDeTeste(await criarContaDeTeste())
    const vista = await verMensagem(outra, campanhaId, leadId)
    expect(vista.status).toBe(404)
    expect(await corpoDe(vista)).toEqual({ erro: ERRO_DA_EMPRESA })
    const salvou = await salvarMensagem(
      pedido({ texto: 'Oi! Posso mandar?' }, 'PUT'),
      outra,
      campanhaId,
      leadId,
    )
    expect(salvou.status).toBe(404)
  })
})
