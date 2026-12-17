import { describe, expect, expectTypeOf, it } from 'vitest'
import { ETAPAS_DO_ONBOARDING, idConta } from './conta'
import type { RegistroDoResultado, ResultadoDoDesfecho } from './desfecho'
import {
  agendaDosResponsaveisDeTeste,
  buscaDeEmpresasDeTeste,
  checkoutDeTeste,
  empresaDeTeste,
  filaDeTeste,
  marcadorDeReuniaoDeTeste,
  resultadoDeTeste,
  roletaDeTeste,
  simuladorDeConversaDeTeste,
} from './dubles'
import type { IcpDoAgente } from './agentes'
import { QUADROS_DO_ONBOARDING } from './onboarding'
import { idUsuarioDaConta } from './usuarios-da-conta'
import { chaveDaEntregaDeWebhook, type CorpoDoWebhook, type EventoDoWebhook } from './webhook'
import { ROTA_PARA_CONECTAR_A_AGENDA, enderecoParaConectarAAgenda } from './agenda'
import { vendedorPrincipalDa } from './vendedor'

const contaId = idConta('conta-de-teste')
const icp: IcpDoAgente = {
  versao: 1,
  cnaes: ['6920601'],
  regiao: { ufs: ['SP'], municipios: [], raio: null },
  portes: ['micro', 'pequena'],
  idadeMinimaMeses: null,
  idadeMaximaMeses: null,
  capitalMinimoCentavos: null,
  capitalMaximoCentavos: null,
  simples: 'qualquer',
  matrizOuFilial: 'qualquer',
  site: 'qualquer',
  notaMinimaNoMaps: null,
  avaliacoesMinimasNoMaps: null,
}

describe('contratos da fase A', () => {
  it('o registro do resultado e o corpo do webhook cobrem todos os valores das listas', () => {
    expectTypeOf<RegistroDoResultado['resultado']>().toEqualTypeOf<ResultadoDoDesfecho>()
    expectTypeOf<CorpoDoWebhook['evento']>().toEqualTypeOf<EventoDoWebhook>()
  })

  it('a chave do webhook tem um formato só', () => {
    expect(chaveDaEntregaDeWebhook({ evento: 'desfecho_criado', desfechoId: 'd1' })).toBe(
      'desfecho_criado:d1',
    )
    expect(
      chaveDaEntregaDeWebhook({ evento: 'resultado_marcado', desfechoId: 'd1', resultadoEm: 5 }),
    ).toBe('resultado_marcado:d1:5')
    expect(resultadoDeTeste(contaId).resultadoPor).toBe(contaId)
  })

  it('conectar a agenda: só volta para caminho interno', () => {
    expect(enderecoParaConectarAAgenda('/onboarding?q=1')).toBe(
      `${ROTA_PARA_CONECTAR_A_AGENDA}?voltar=%2Fonboarding%3Fq%3D1`,
    )
    expect(() => enderecoParaConectarAAgenda('https://fora.example')).toThrow()
    expect(() => enderecoParaConectarAAgenda('//fora.example')).toThrow()
  })

  it('os 7 quadros do onboarding vêm em ordem, entre as etapas herdadas e o fim', () => {
    const inicio = ETAPAS_DO_ONBOARDING.indexOf('cnpj')
    expect(ETAPAS_DO_ONBOARDING.slice(inicio, inicio + 7)).toEqual([...QUADROS_DO_ONBOARDING])
    expect(ETAPAS_DO_ONBOARDING.at(-1)).toBe('concluido')
    expect(inicio).toBeGreaterThan(ETAPAS_DO_ONBOARDING.indexOf('busca'))
  })
})

describe('dublês das interfaces entre épicos', () => {
  it('fila: guarda os eventos publicados e o atraso', async () => {
    const fila = filaDeTeste()
    const evento = {
      tipo: 'desfecho.resultado_marcado' as const,
      contaId,
      desfechoId: 'd1',
      resultadoEm: 1_000,
    }
    await fila.send(evento)
    await fila.sendBatch([{ body: { tipo: 'webhook.entregar', contaId, entregaId: 'e1' } }], {
      delaySeconds: 30,
    })
    expect(fila.publicados).toEqual([
      { evento },
      { evento: { tipo: 'webhook.entregar', contaId, entregaId: 'e1' }, atrasoSegundos: 30 },
    ])
  })

  it('busca: amostra cortada no tamanho e parcela com WhatsApp só das verificadas', async () => {
    const busca = buscaDeEmpresasDeTeste(
      [
        empresaDeTeste({ cnpj: '1', whatsappVerificado: true }),
        empresaDeTeste({ cnpj: '2', whatsappVerificado: false }),
        empresaDeTeste({ cnpj: '3', whatsappVerificado: null }),
        empresaDeTeste({ cnpj: '4' }),
      ],
      1200,
    )
    const amostra = await busca.amostra(icp, 3)
    expect(amostra.total).toBe(1200)
    expect(amostra.empresas.map((empresa) => empresa.cnpj)).toEqual(['1', '2', '3'])
    expect(amostra.parcelaComWhatsapp).toBe(0.5)
    expect(busca.pedidos).toEqual([[icp, 3]])
    expect((await buscaDeEmpresasDeTeste([]).amostra(icp, 5)).parcelaComWhatsapp).toBeNull()
  })

  it('simulação: devolve falas com a empresa e a variação, sem enviar nada', async () => {
    const simulador = simuladorDeConversaDeTeste()
    const conversa = await simulador.simular({
      vendedorId: vendedorPrincipalDa(contaId),
      empresa: empresaDeTeste(),
      variacao: 2,
    })
    expect(conversa.falas[0]).toEqual({
      autor: 'agente',
      texto: expect.stringContaining('variação 2'),
    })
    expect(simulador.pedidos).toHaveLength(1)
  })

  it('agenda: só responsáveis conectados, dentro da janela, na duração, em ordem e até o máximo', async () => {
    const ana = idUsuarioDaConta('ana')
    const bia = idUsuarioDaConta('bia')
    const hora = 60 * 60_000
    const agenda = agendaDosResponsaveisDeTeste(
      [ana],
      [
        { responsavelId: ana, inicioEm: 3 * hora, fimEm: 5 * hora },
        { responsavelId: ana, inicioEm: 1 * hora, fimEm: 2 * hora },
        { responsavelId: ana, inicioEm: 2 * hora, fimEm: 2 * hora + 10 * 60_000 },
        { responsavelId: bia, inicioEm: 1 * hora, fimEm: 2 * hora },
        { responsavelId: ana, inicioEm: 80 * hora, fimEm: 81 * hora },
      ],
    )
    expect(await agenda.estaConectada(ana)).toBe(true)
    expect(await agenda.estaConectada(bia)).toBe(false)
    const livres = await agenda.horariosLivres({
      responsaveis: [ana, bia],
      de: 0,
      ate: 72 * hora,
      duracaoMinutos: 30,
      maximo: 3,
    })
    expect(livres).toEqual([
      { responsavelId: ana, inicioEm: 1 * hora, fimEm: 1 * hora + 30 * 60_000 },
      { responsavelId: ana, inicioEm: 3 * hora, fimEm: 3 * hora + 30 * 60_000 },
    ])

    // vale a ordem da roleta, não a do horário: a bia vem antes mesmo com horário mais tarde
    const ambas = agendaDosResponsaveisDeTeste(
      [ana, bia],
      [
        { responsavelId: ana, inicioEm: 1 * hora, fimEm: 2 * hora },
        { responsavelId: bia, inicioEm: 5 * hora, fimEm: 6 * hora },
      ],
    )
    const pedido = { de: 0, ate: 72 * hora, duracaoMinutos: 60, maximo: 1 }
    expect(await ambas.horariosLivres({ ...pedido, responsaveis: [bia, ana] })).toEqual([
      { responsavelId: bia, inicioEm: 5 * hora, fimEm: 6 * hora },
    ])
  })

  it('marcar reunião: um desfecho por conversa, publicado uma vez só', async () => {
    const fila = filaDeTeste()
    const marcador = marcadorDeReuniaoDeTeste(fila)
    const ana = idUsuarioDaConta('ana')
    const pedido = {
      contaId,
      conversaId: 'c1',
      leadId: 'l1',
      responsavelId: ana,
      horario: { responsavelId: ana, inicioEm: 0, fimEm: 1 },
    }
    const primeiro = await marcador.marcar(pedido)
    expect(await marcador.marcar(pedido)).toEqual(primeiro)
    expect(fila.publicados).toEqual([
      { evento: { tipo: 'desfecho.criado', contaId, desfechoId: primeiro.desfechoId } },
    ])
    expect((await marcador.marcar({ ...pedido, conversaId: 'c2' })).desfechoId).not.toBe(
      primeiro.desfechoId,
    )
  })

  it('roleta: devolve a ordem de preferência e guarda a consulta', async () => {
    const roleta = roletaDeTeste([idUsuarioDaConta('bia'), idUsuarioDaConta('ana')])
    const lead = { leadId: 'l1', uf: 'SP', municipio: null, cnae: null }
    expect(await roleta.proximosResponsaveis(lead)).toEqual(['bia', 'ana'])
    expect(roleta.consultas).toEqual([lead])
  })

  it('checkout: repetir não abre outro pagamento; pago, não cobra de novo', async () => {
    const checkout = checkoutDeTeste({ valorCentavos: 100 })
    const pedido = {
      plano: 'inicial' as const,
      meio: 'pix' as const,
      agentesAdicionais: 0,
      pacotesDeEmpresasExtras: 0,
    }
    expect(await checkout.situacao()).toBe('sem_pedido')
    const primeiro = await checkout.iniciar(pedido)
    expect(await checkout.iniciar(pedido)).toEqual(primeiro)
    expect(await checkout.situacao()).toBe('aguardando')

    // outro pedido (outro plano) abre outro pagamento
    const outro = await checkout.iniciar({ ...pedido, plano: 'escala' })
    expect(outro).not.toEqual(primeiro)

    checkout.pagar()
    expect(await checkout.situacao()).toBe('paga')
    expect(await checkout.iniciar(pedido)).toEqual({ tipo: 'ja_paga' })

    const recusado = checkoutDeTeste()
    await recusado.iniciar({ ...pedido, meio: 'cartao' })
    recusado.recusar()
    expect(await recusado.situacao()).toBe('recusada')
    expect((await recusado.iniciar({ ...pedido, meio: 'cartao' })).tipo).toBe('cartao')
  })
})
