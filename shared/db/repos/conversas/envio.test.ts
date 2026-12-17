// Resposta manual pelas Conversas com mais de um vendedor (decisões, seção 16): sai pelo número do
// vendedor da conversa, e o vendedor vencido só responde nos 3 primeiros dias.
import { describe, expect, it } from 'vitest'
import { DIA_MS } from '../../../contratos/tempo'
import { conectarVendedor, criarAdicional } from '../../../vendedores/testes/apoio'
import { bancoDeTeste, criarContaDeTeste } from '../../testes/isolamento'
import { repositorioDeConversas } from './conversas'
import { enviarMensagemDoUsuario, ErroDoEnvioDoUsuario } from './envio'
import { celularNovo, provedorSimulado, T0 } from './testes/apoio'

async function conversaDoAdicional(
  vaga?: NonNullable<Parameters<typeof criarAdicional>[2]>['vaga'],
) {
  const d1 = bancoDeTeste()
  // O principal nunca conectou um número: o envio não pode depender dele.
  const contaId = await criarContaDeTeste(d1, 'envio-adicional')
  const vendedorId = await criarAdicional(d1, contaId, { agora: T0, vaga })
  const instancia = `inst-${vendedorId}`
  await conectarVendedor(d1, contaId, vendedorId, { instancia, agora: T0 })
  const telefone = celularNovo()
  const conversa = await repositorioDeConversas(d1, contaId, vendedorId).abrirConversaExterna(
    { telefone, jid: `${telefone}@s.whatsapp.net`, nome: 'Fulano' },
    T0,
  )
  return { d1, contaId, vendedorId, instancia, conversa }
}

describe('enviarMensagemDoUsuario com vendedor adicional', () => {
  it('sai pelo número do vendedor da conversa, com o principal desconectado, e o eco casa', async () => {
    const { d1, contaId, vendedorId, instancia, conversa } = await conversaDoAdicional()
    const provedor = provedorSimulado()

    const mensagem = await enviarMensagemDoUsuario(
      d1,
      provedor,
      contaId,
      { conversaId: conversa.id, texto: 'Oi' },
      T0,
    )

    expect(provedor.textos.map((t) => t.instancia)).toEqual([instancia])
    expect(mensagem.estado).toBe('enviada')
    // O eco chega pela conexão do adicional: o repositório dele acha a mensagem.
    const eco = await repositorioDeConversas(d1, contaId, vendedorId).mensagemPeloIdProvedor(
      mensagem.idProvedor!,
    )
    expect(eco?.id).toBe(mensagem.id)
  })

  it('vencido responde até o dia 3; depois só lê', async () => {
    const vencidoEm = T0 - 2 * DIA_MS
    const { d1, contaId, conversa } = await conversaDoAdicional({ estado: 'vencido', vencidoEm })
    const provedor = provedorSimulado()
    const enviar = (agora: number) =>
      enviarMensagemDoUsuario(
        d1,
        provedor,
        contaId,
        { conversaId: conversa.id, texto: 'Oi' },
        agora,
      )

    await enviar(vencidoEm + 3 * DIA_MS - 1)
    expect(provedor.textos).toHaveLength(1)

    const recusa = await enviar(vencidoEm + 3 * DIA_MS).catch((e: unknown) => e)
    expect(recusa).toBeInstanceOf(ErroDoEnvioDoUsuario)
    expect((recusa as ErroDoEnvioDoUsuario).codigo).toBe('vendedor_parado')
    expect(provedor.textos).toHaveLength(1)
  })
})
