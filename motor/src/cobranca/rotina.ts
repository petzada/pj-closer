// Rotina de cobrança (de hora em hora, ver `ROTINAS` no registro). Ordem:
// 1. prazos da T15 (`aplicarPrazos`): vencimentos, fim das novas tentativas, fim dos 3 dias de leitura;
// 2. conciliação das cobranças no cartão sem resposta;
// 3. cobranças devidas no cartão (renovação e novas tentativas);
// 4. conexões de WhatsApp a remover (7 dias depois do vencimento).
// Os vendedores adicionais (seção 16) entram depois dos prazos da assinatura: prazos deles, cascata
// da assinatura fora do dia, compras do Pix sem aviso, recorrências a cancelar na Woovi e, com o
// cartão, as renovações deles (a conciliação do cartão já cobre as duas chaves).
// Um passo que falha não impede os outros; no fim, o erro sobe para o motor registrar.
// Sem `ABACATEPAY_API_KEY`, os passos 2 e 3 não rodam (e o erro aparece em `rotinas`). No dev o
// cartão fica desligado por decisão (`semCartao`): os passos são pulados sem virar erro.
import type { D1Database } from '@cloudflare/workers-types'
import type { Instante } from '../../../shared/contratos/tempo'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import {
  aplicarPrazos,
  cobrancasDevidas,
  conexoesDeContasEstornadas,
  conexoesParaRemover,
  repositorioDeAssinaturas,
} from '../../../shared/db/repos/assinaturas/assinaturas'
import {
  aplicarPrazosDosAdicionais,
  cobrancasDevidasDosAdicionais,
  comprasDoPixAbertas,
  contasComAdicionaisSemAssinatura,
} from '../../../shared/db/repos/adicionais/cobranca'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { cancelarAdicionaisDaConta } from '../../../shared/pagamento/adicionais'
import { encerrarRecorrenciasDosAdicionais } from '../../../shared/pagamento/woovi/adicional'
import type { ClienteWoovi } from '../../../shared/pagamento/woovi/cliente'
import { conferirParcelasDoAdicional } from '../../../shared/pagamento/woovi/conferencia'
import { enfileirarSemFalhar } from '../../../shared/db/repos/emails/emails'
import {
  AbacatePayNaoConfigurada,
  cobrarRenovacao,
  cobrarRenovacaoDoAdicional,
  type ApiDaAbacatePay,
} from '../../../shared/pagamento/abacatepay'
import { conciliarPendentes } from './conciliacao'
import { removerConexaoDaContaEncerrada } from './conexao'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

export interface ResumoDaRotina {
  mudancasDePrazo: number
  conciliadas: number
  cobradas: number
  recusadas: number
  semResposta: number
  conexoesRemovidas: number
  adicionais: {
    mudancasDePrazo: number
    cancelados: number
    pixConferidos: number
    cobrados: number
    recusados: number
  }
  erros: string[]
}

export async function rotinaDeCobranca(
  deps: {
    d1: D1Database
    /** Lança se a AbacatePay não estiver configurada. */
    api: () => ApiDaAbacatePay
    whatsapp: () => ProvedorWhatsApp
    /**
     * Ambiente sem cartão por decisão (dev, ver AGENTS.md): a falta de `ABACATEPAY_API_KEY` é
     * esperada e não vira erro. Em produção fica falso, e a falta da chave continua sendo erro.
     */
    semCartao?: boolean
    /** Cliente da Woovi, ou `null` sem `WOOVI_APP_ID` (os passos do Pix dos adicionais pulam). */
    woovi?: () => ClienteWoovi | null
  },
  agora: Instante,
): Promise<ResumoDaRotina> {
  const { d1 } = deps
  const resumo: ResumoDaRotina = {
    mudancasDePrazo: 0,
    conciliadas: 0,
    cobradas: 0,
    recusadas: 0,
    semResposta: 0,
    conexoesRemovidas: 0,
    adicionais: { mudancasDePrazo: 0, cancelados: 0, pixConferidos: 0, cobrados: 0, recusados: 0 },
    erros: [],
  }
  const comCuidado = async (passo: string, fazer: () => Promise<void>) => {
    try {
      await fazer()
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro)
      resumo.erros.push(`${passo}: ${mensagem}`.slice(0, 300))
      console.error(`cobrança: ${passo}`, { erro: mensagem })
    }
  }

  await comCuidado('prazos', async () => {
    const mudancas = await aplicarPrazos(d1, agora)
    resumo.mudancasDePrazo = mudancas.length
    for (const mudanca of mudancas) {
      // Os avisos por e-mail (vencimento) já entraram na fila em `aplicarPrazos` (T47).
      console.log('assinatura mudou por prazo', mudanca)
    }
  })

  let woovi: ClienteWoovi | null = null
  try {
    woovi = deps.woovi?.() ?? null
  } catch {
    woovi = null
  }
  await comCuidado('prazos dos adicionais', async () => {
    const mudancas = await aplicarPrazosDosAdicionais(d1, agora)
    resumo.adicionais.mudancasDePrazo = mudancas.length
    for (const mudanca of mudancas) console.log('vendedor adicional mudou por prazo', mudanca)
  })
  await comCuidado('adicionais de assinaturas fora do dia', async () => {
    for (const contaId of await contasComAdicionaisSemAssinatura(d1)) {
      await comCuidado(`cancelar adicionais de ${contaId}`, async () => {
        resumo.adicionais.cancelados += 1
        await cancelarAdicionaisDaConta({ d1, woovi }, contaId, agora)
      })
    }
  })
  if (woovi) {
    const cliente = woovi
    await comCuidado('compras de adicional pelo Pix', async () => {
      for (const compra of await comprasDoPixAbertas(d1, agora)) {
        await comCuidado(`conferir Pix do adicional ${compra.adicionalId}`, async () => {
          const r = await conferirParcelasDoAdicional(
            { d1, woovi: cliente },
            { contaId: compra.contaId, adicionalId: compra.adicionalId },
            compra.idRecorrencia,
            agora,
          )
          resumo.adicionais.pixConferidos += r.aplicadas
        })
      }
    })
    await comCuidado('recorrências de adicionais encerrados', async () => {
      await encerrarRecorrenciasDosAdicionais({ d1, woovi: cliente })
    })
  }

  let pronta: ApiDaAbacatePay | null
  try {
    pronta = deps.api()
  } catch (erro) {
    pronta = null
    if (!(deps.semCartao && erro instanceof AbacatePayNaoConfigurada)) {
      const mensagem = erro instanceof Error ? erro.message : String(erro)
      resumo.erros.push(`abacatepay: ${mensagem}`.slice(0, 300))
      console.error('cobrança: AbacatePay indisponível', { erro: mensagem })
    }
  }

  if (pronta) {
    const api = pronta
    await comCuidado('conciliação', async () => {
      const r = await conciliarPendentes({ d1, api }, agora)
      resumo.conciliadas = r.conciliadas + r.falhas
    })

    await comCuidado('cobranças devidas', async () => {
      for (const devida of await cobrancasDevidas(d1, agora, 'cartao')) {
        await comCuidado(`cobrar ${devida.assinaturaId}`, async () => {
          const r = await cobrarRenovacao({ d1, api }, devida, agora)
          if (r === 'pago') resumo.cobradas += 1
          else if (r === 'recusado') resumo.recusadas += 1
          else if (r === 'desconhecido') resumo.semResposta += 1
        })
      }
    })

    await comCuidado('cobranças devidas dos adicionais', async () => {
      for (const devida of await cobrancasDevidasDosAdicionais(d1, agora)) {
        await comCuidado(`cobrar adicional ${devida.adicionalId}`, async () => {
          const r = await cobrarRenovacaoDoAdicional({ d1, api }, devida, agora)
          if (r === 'pago') resumo.adicionais.cobrados += 1
          else if (r === 'recusado') resumo.adicionais.recusados += 1
          else if (r === 'desconhecido') resumo.semResposta += 1
        })
      }
    })
  }

  // Estorno não tem carência: a instância sai já (refaz a remoção que falhou no reembolso pelo
  // painel ou no aviso do provedor).
  await comCuidado('conexões de contas estornadas', async () => {
    for (const contaId of await conexoesDeContasEstornadas(d1)) {
      await comCuidado(`remover conexão estornada de ${contaId}`, async () => {
        if (await removerConexaoDaContaEncerrada(d1, contaId, deps.whatsapp, agora)) {
          resumo.conexoesRemovidas += 1
        }
      })
    }
  })

  await comCuidado('conexões', async () => {
    const contas = await conexoesParaRemover(d1, agora)
    if (contas.length === 0) return
    const whatsapp = deps.whatsapp()
    for (const contaId of contas) {
      await comCuidado(`remover conexão de ${contaId}`, async () => {
        // Assinatura encerrada: saem as conexões de todos os vendedores da conta.
        const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
        const vivas = await conexoes.vivasDaConta()
        if (vivas.length === 0) return
        // Confere de novo com a regra da T15 antes de desfazer (nunca remover quem voltou a pagar).
        const { permissoes } = await repositorioDeAssinaturas(d1, contaId).resumo(agora)
        if (permissoes.manterConexao) return
        for (const viva of vivas) {
          await whatsapp.removerConexao(viva.instancia)
          await conexoes.marcarRemovida(viva.id, agora)
        }
        const viva = vivas[0]!
        // Aviso de acesso encerrado, um por conta, com a conexão que saiu primeiro (melhor-esforço).
        await enfileirarSemFalhar(
          d1,
          contaId,
          {
            tipo: 'acesso_encerrado',
            chave: `acesso_encerrado:${viva.id}`,
            dados: { conexaoId: viva.id },
          },
          agora,
        )
        resumo.conexoesRemovidas += 1
      })
    }
  })

  return resumo
}
