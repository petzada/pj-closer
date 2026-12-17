// Limpeza do corpo dos avisos antigos de conversa pessoal. O banco de teste é compartilhado: cada
// teste confere só as linhas que criou.
import { describe, expect, it } from 'vitest'
import type { AvisoNormalizado } from '../../../shared/contratos/whatsapp'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import { bancoDeTeste } from '../../../shared/db/testes/isolamento'
import { limparAvisosDeConversaPessoal, RECEBIDOS_ATE } from './avisos-pessoais'
import { criarOrcamento } from './orcamento'

const ANTES = Date.UTC(2026, 10, 17, 12)

function mensagem(
  id: string,
  contato: { telefone: string | null; jid: string },
  tipo: 'mensagem_recebida' | 'mensagem_enviada' = 'mensagem_recebida',
): AvisoNormalizado {
  return {
    idUnico: id,
    instancia: 'inst-limpeza',
    horarioProvedor: ANTES,
    tipo,
    idMensagem: id,
    contato: { ...contato, nome: 'Dona Maria' },
    conteudo: { tipo: 'texto', texto: 'segredo de família' },
  } as AvisoNormalizado
}

/** Grava um aviso e o deixa ignorado como o código antigo deixava: com o corpo inteiro. */
async function ignoradoAntigo(
  aviso: AvisoNormalizado,
  motivo: string,
  recebidoEm = ANTES,
  provedor: 'whatsmiau' | 'abacatepay' = 'whatsmiau',
): Promise<string> {
  const repo = repositorioDeAvisos(bancoDeTeste())
  const { id } = await repo.registrar(
    {
      provedor,
      idNoProvedor: `${aviso.idUnico}-${crypto.randomUUID()}`,
      instancia: aviso.instancia,
      tipo: aviso.tipo,
      corpo: aviso,
    },
    recebidoEm,
  )
  await repo.marcarIgnorado(id, motivo, recebidoEm + 1_000)
  return id
}

describe('limpeza dos avisos antigos de conversa pessoal', () => {
  it('esvazia o corpo dos ignorados por conversa pessoal e guarda o sinal de @lid', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeAvisos(d1)
    const telefone = '5511912345678'
    const comTelefone = await ignoradoAntigo(
      mensagem('ANTIGO-1', { telefone, jid: `${telefone}@s.whatsapp.net` }),
      'contato que nenhuma campanha abordou',
    )
    const soLid = await ignoradoAntigo(
      mensagem('ANTIGO-2', { telefone: null, jid: '111222333444555@lid' }, 'mensagem_enviada'),
      'conversa fora das campanhas',
    )
    const proprio = await ignoradoAntigo(
      mensagem('ANTIGO-3', { telefone, jid: `${telefone}@s.whatsapp.net` }),
      'conversa com o próprio número conectado',
    )

    expect(await limparAvisosDeConversaPessoal(d1, criarOrcamento())).toBeGreaterThanOrEqual(3)

    const limpo = await repo.obter(comTelefone)
    expect(limpo).toMatchObject({
      estado: 'ignorado',
      erro: 'contato que nenhuma campanha abordou',
      corpo: { tipo: 'mensagem_recebida' },
    })
    expect(JSON.stringify(limpo)).not.toContain('segredo')
    expect(JSON.stringify(limpo)).not.toContain(telefone)
    expect(JSON.stringify(limpo)).not.toContain('Dona Maria')

    const limpoComLid = await repo.obter(soLid)
    expect(limpoComLid).toMatchObject({
      erro: 'conversa fora das campanhas (lid)',
      corpo: { tipo: 'mensagem_enviada' },
    })
    expect(JSON.stringify(limpoComLid)).not.toContain('111222333444555')
    expect((await repo.obter(proprio))?.corpo).toEqual({ tipo: 'mensagem_recebida' })

    // Rodar de novo não mexe em nada: a linha limpa não volta a entrar.
    await limparAvisosDeConversaPessoal(d1, criarOrcamento())
    expect(await repo.obter(soLid)).toEqual(limpoComLid)
    expect(await repo.obter(comTelefone)).toEqual(limpo)
  })

  it('não toca no que não é conversa pessoal, no que ainda vai ser processado nem em outro provedor', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeAvisos(d1)
    const contato = { telefone: '5511987654321', jid: '5511987654321@s.whatsapp.net' }
    const deInstancia = await ignoradoAntigo(mensagem('FICA-1', contato), 'instância desconhecida')
    const eco = await ignoradoAntigo(mensagem('FICA-2', contato), 'eco de envio da plataforma')
    const dePagamento = await ignoradoAntigo(
      mensagem('FICA-3', contato),
      'contato que nenhuma campanha abordou',
      ANTES,
      'abacatepay',
    )
    const depoisDoPrazo = await ignoradoAntigo(
      mensagem('FICA-4', contato),
      'contato que nenhuma campanha abordou',
      RECEBIDOS_ATE + 1,
    )
    const pendente = await repo.registrar(
      {
        provedor: 'whatsmiau',
        idNoProvedor: `FICA-5-${crypto.randomUUID()}`,
        instancia: 'inst-limpeza',
        tipo: 'mensagem_recebida',
        corpo: mensagem('FICA-5', contato),
      },
      ANTES,
    )
    await repo.registrarFalha(pendente.id, 'contato que nenhuma campanha abordou')

    await limparAvisosDeConversaPessoal(d1, criarOrcamento())

    for (const id of [deInstancia, eco, dePagamento, depoisDoPrazo, pendente.id]) {
      expect(JSON.stringify((await repo.obter(id))?.corpo)).toContain('segredo de família')
    }
  })

  it('sem orçamento, não faz nada (fica para a próxima execução)', async () => {
    const d1 = bancoDeTeste()
    const contato = { telefone: '5511955554444', jid: '5511955554444@s.whatsapp.net' }
    const id = await ignoradoAntigo(mensagem('ESPERA-1', contato), 'conversa fora das campanhas')
    expect(await limparAvisosDeConversaPessoal(d1, criarOrcamento({ lotes: 0 }))).toBe(0)
    expect(JSON.stringify((await repositorioDeAvisos(d1).obter(id))?.corpo)).toContain('segredo')
    await limparAvisosDeConversaPessoal(d1, criarOrcamento())
    expect((await repositorioDeAvisos(d1).obter(id))?.corpo).toEqual({ tipo: 'mensagem_recebida' })
  })
})
