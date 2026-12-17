// `GET /api/exportacao`, pelo que a rota faz (`servico.ts`): banco em memória do ambiente de
// testes. O vendedor do filtro vem do endereço e só vale se for desta conta.
import { describe, expect, it } from 'vitest'
import { idVendedor } from '@shared/contratos/vendedor'
import { repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { T0, abordada } from '@shared/db/repos/exportacao/testes/apoio'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { exportarFunilEConversas } from './servico'

describe('exportarFunilEConversas', () => {
  it('filtra pelo vendedor da conta e ignora vendedor de outra conta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'exportacao')
    const outraConta = await criarContaDeTeste(d1, 'outra')
    const segundoId = idVendedor(`${contaId}-sites`)
    await repositorioDeVendedores(d1, contaId).novoAdicional({
      id: segundoId,
      nome: 'Sites',
      janela: { dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 },
      agora: T0,
    })
    await abordada(d1, contaId, {
      nome: 'Do principal',
      telefone: '5511911120001',
      ultimaMensagemEm: T0,
    })
    await abordada(d1, contaId, {
      nome: 'Do segundo',
      telefone: '5511911120002',
      ultimaMensagemEm: T0 + 1,
      vendedorId: segundoId,
    })

    const doSegundo = await exportarFunilEConversas(d1, contaId, { vendedor: segundoId }, T0)
    const deFora = await exportarFunilEConversas(d1, contaId, { vendedor: outraConta }, T0)

    expect(doSegundo).toMatchObject({ status: 200, linhas: 1, cortada: false })
    expect(doSegundo.status === 200 && doSegundo.arquivo).toContain('Do segundo')
    expect(doSegundo.status === 200 && doSegundo.arquivo).not.toContain('Do principal')
    expect(deFora).toMatchObject({ status: 200, linhas: 2 })
    expect(await exportarFunilEConversas(d1, contaId, { estagio: 'qualquer' }, T0)).toMatchObject({
      status: 400,
    })
  })
})
