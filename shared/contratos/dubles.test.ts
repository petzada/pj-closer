import { describe, expect, expectTypeOf, it } from 'vitest'
import { ETAPAS_DO_ONBOARDING, idConta } from './conta'
import type { RegistroDoResultado, ResultadoDoDesfecho } from './desfecho'
import {
  agendaDosResponsaveisDeTeste,
  buscaDeEmpresasDeTeste,
  checkoutDeTeste,
  empresaDeTeste,
  filaDeTeste,
  resultadoDeTeste,
  simuladorDeConversaDeTeste,
} from './dubles'
import type { IcpDoAgente } from './agentes'
import { QUADROS_DO_ONBOARDING } from './onboarding'
import { idUsuarioDaConta } from './usuarios-da-conta'
import type { CorpoDoWebhook, EventoDoWebhook } from './webhook'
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
      ...resultadoDeTeste(contaId),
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
