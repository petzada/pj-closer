// Marcas "Já conferi" e "Já devolvi" na fila "Para fazer" do painel novo (#616).
import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import { acoesAdministrativas, assinaturas, avisosRecebidos } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste } from '../../testes/isolamento'
import { repositorioAdmin } from './admin'
import { filaParaFazer } from './fila'
import { marcaDaLinha, marcarLinhaDaFila } from './marcas-da-fila'

const AGORA = Date.UTC(2026, 10, 11, 15, 0)

describe('marcas da fila', () => {
  it('marcar tira a linha da fila na hora, e marcar de novo é igual a marcar uma vez', async () => {
    const d1 = bancoDeTeste()
    const fundador = await criarContaDeTeste(d1, 'fundador')

    // Reserva do Pix sem a primeira parcela, aberta há um dia.
    const quemReservou = await criarContaDeTeste(d1, 'reservou')
    const reserva = crypto.randomUUID()
    await daConta(d1, quemReservou).inserir(assinaturas, {
      id: reserva,
      estado: 'pendente',
      meio: 'pix_automatico',
      provedor: 'woovi',
      precoCentavos: 6_799,
      idNoProvedor: 'rec-marcada',
      novaTentativaEm: AGORA,
      criadoEm: AGORA - DIA_MS,
      atualizadoEm: AGORA - DIA_MS,
    })
    // Pagamento para devolver à mão.
    const aviso = crypto.randomUUID()
    await global(d1).inserir(avisosRecebidos, {
      id: aviso,
      provedor: 'woovi',
      idNoProvedor: `aviso-${aviso}`,
      tipo: 'PIX_AUTOMATIC_COBR_COMPLETED',
      corpo: { idParcela: 'parcela-1', valorCentavos: 6_799 },
      estado: 'ignorado',
      erro: 'reembolso manual: parcela paga de recorrência sem conta',
      recebidoEm: AGORA - 2 * DIA_MS,
    })

    const antes = await filaParaFazer(d1, AGORA)
    expect(antes.porTipo).toMatchObject({ pix_nao_confirmado: 1, devolver_a_mao: 1 })

    const pix = { tipo: 'pix_nao_confirmado', assinaturaId: reserva } as const
    const devolver = { tipo: 'devolver_a_mao', avisoId: aviso } as const
    expect(await marcarLinhaDaFila(d1, pix, fundador, AGORA)).toEqual({
      ok: true,
      marca: { autor: fundador, marcadaEm: AGORA },
    })
    expect(await marcarLinhaDaFila(d1, devolver, fundador, AGORA)).toMatchObject({ ok: true })

    // As duas marcas entram no histórico do painel, com o autor e a conta quando se sabe.
    const historico = async () =>
      (await global(d1).selecionar(acoesAdministrativas)).map((a) => ({
        tipo: a.tipo,
        contaAlvo: a.contaAlvo,
        autor: a.autor,
      }))
    const registradas = [
      { tipo: 'conferir_pix_nao_confirmado', contaAlvo: quemReservou, autor: fundador },
      { tipo: 'registrar_devolucao_a_mao', contaAlvo: null, autor: fundador },
    ]
    expect(await historico()).toEqual(expect.arrayContaining(registradas))
    expect(await historico()).toHaveLength(2)

    const depois = await filaParaFazer(d1, AGORA)
    expect(depois.porTipo).toMatchObject({ pix_nao_confirmado: 0, devolver_a_mao: 0 })
    // O "Já devolvi" também tira o pagamento dos alertas do painel de hoje.
    expect(await repositorioAdmin(d1).reembolsosManuais(AGORA)).toEqual([])

    // Repetir não duplica nem troca quem e quando: vale a primeira marca.
    expect(await marcarLinhaDaFila(d1, pix, fundador, AGORA + HORA_MS)).toEqual({
      ok: false,
      motivo: 'ja_marcada',
    })
    expect(await marcaDaLinha(d1, pix)).toEqual({ autor: fundador, marcadaEm: AGORA })
    expect(await historico()).toHaveLength(2)
    expect(await filaParaFazer(d1, AGORA)).toEqual(depois)

    // Linha que não existe (ou de outro tipo) não grava marca.
    expect(
      await marcarLinhaDaFila(
        d1,
        { tipo: 'devolver_a_mao', avisoId: 'nao-existe' },
        fundador,
        AGORA,
      ),
    ).toEqual({ ok: false, motivo: 'nao_encontrada' })
    expect(await historico()).toHaveLength(2)
  })
})
