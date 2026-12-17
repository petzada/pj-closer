// Instâncias paradas no WhatsMiau (decisão do fundador, 27/11/2026): o provedor cobra por instância
// existente, então a que não tem uso sai. Regras por conexão e por vendedor (decisões, seção 16;
// `shared/db/repos/conexoes/paradas.ts`):
// - quem cancelou e ainda está no período pago, 3 dias depois do cancelamento e 3 dias sem uso
//   (só a conexão do principal; as exceções da conta valem só para ele);
// - vendedor adicional cancelado no período pago: 3 dias depois do cancelamento e 3 dias sem uso
//   DAQUELE vendedor (login e os outros vendedores não contam);
// - conexão fora do ar há 7 dias, de qualquer conta e vendedor (confirmado com o provedor antes).
// Sem aviso ao usuário: quem voltar conecta de novo em `/numero`, numa instância nova (o nome sai de
// `instanciaDaVez`, com o histórico). A conexão só é marcada como removida depois que o provedor
// confirma; se ele falhar, a conta fica para a próxima execução.
import type { D1Database } from '@cloudflare/workers-types'
import type { Instante } from '../../../shared/contratos/tempo'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import {
  conexoesForaDoAr,
  conexoesOciosasDeAdicionalCancelado,
  conexoesOciosasDeQuemCancelou,
  type ConexaoParada,
} from '../../../shared/db/repos/conexoes/paradas'
import type { Orcamento } from './orcamento'
import type { IdVendedor } from '../../../shared/contratos/vendedor'
import { desfazerNumeroRepetido } from '../../../shared/vendedores/numero-repetido'

export type ProvedorDasInstancias = Pick<ProvedorWhatsApp, 'removerConexao' | 'estadoDaConexao'>

export interface ResultadoDasInstanciasParadas {
  /** Removidas de quem cancelou e não usava havia 3 dias. */
  deQuemCancelou: number
  /** Removidas de vendedor adicional cancelado e sem uso havia 3 dias. */
  deAdicionalCancelado: number
  /** Removidas por estarem fora do ar havia 7 dias. */
  foraDoAr: number
  /** Fora do ar no banco, mas abertas no provedor: o estado foi acertado e ficaram. */
  abertasNoProvedor: number
  /** Falhas do provedor (ficam para a próxima execução). */
  falhas: number
}

/** Remoções por execução, por regra: cada uma faz uma ou duas chamadas ao provedor. */
const POR_EXECUCAO = 20

function erroCurto(falha: unknown): string {
  return falha instanceof Error ? falha.message.slice(0, 300) : String(falha)
}

function vendedorDaParada(parada: ConexaoParada): IdVendedor {
  return parada.vendedorId
}

/**
 * Remove no provedor e marca como removida, se a conexão viva DO VENDEDOR dela ainda é a mesma (a
 * remoção é pelo id: nunca "a conexão viva da conta").
 */
async function remover(
  d1: D1Database,
  parada: ConexaoParada,
  provedor: ProvedorDasInstancias,
  agora: Instante,
): Promise<boolean> {
  const conexoes = repositorioDeConexoes(d1, parada.contaId, vendedorDaParada(parada))
  const viva = await conexoes.obterAtiva()
  if (!viva || viva.id !== parada.conexaoId) return false
  await provedor.removerConexao(parada.instancia)
  await conexoes.marcarRemovida(viva.id, agora)
  return true
}

export async function removerInstanciasParadas(
  d1: D1Database,
  agora: Instante,
  orcamento: Orcamento,
  whatsapp: () => ProvedorDasInstancias,
): Promise<ResultadoDasInstanciasParadas> {
  const resultado: ResultadoDasInstanciasParadas = {
    deQuemCancelou: 0,
    deAdicionalCancelado: 0,
    foraDoAr: 0,
    abertasNoProvedor: 0,
    falhas: 0,
  }
  if (!orcamento.resta()) return resultado

  const ociosas = await conexoesOciosasDeQuemCancelou(d1, agora, { limite: POR_EXECUCAO })
  const deAdicionais = await conexoesOciosasDeAdicionalCancelado(d1, agora, {
    limite: POR_EXECUCAO,
  })
  const foraDoAr = await conexoesForaDoAr(d1, agora, POR_EXECUCAO)
  if (ociosas.length === 0 && deAdicionais.length === 0 && foraDoAr.length === 0) return resultado
  // O provedor só nasce se houver o que remover. Sem ele (chave ausente), as outras tarefas seguem.
  let provedor: ProvedorDasInstancias
  try {
    provedor = whatsapp()
  } catch (falha) {
    resultado.falhas += 1
    console.error('instâncias paradas: provedor indisponível', { erro: erroCurto(falha) })
    return resultado
  }

  for (const parada of ociosas) {
    if (!orcamento.resta()) return resultado
    orcamento.gastar()
    try {
      // Confere de novo, só esta conta: uso novo entre a lista e agora mantém a instância.
      const [ainda] = await conexoesOciosasDeQuemCancelou(d1, agora, {
        limite: 1,
        contaId: parada.contaId,
      })
      if (!ainda || ainda.conexaoId !== parada.conexaoId) continue
      if (await remover(d1, parada, provedor, agora)) resultado.deQuemCancelou += 1
    } catch (falha) {
      resultado.falhas += 1
      console.error('instâncias paradas: remover a de quem cancelou', {
        contaId: parada.contaId,
        erro: erroCurto(falha),
      })
    }
  }

  for (const parada of deAdicionais) {
    if (!orcamento.resta()) return resultado
    orcamento.gastar()
    try {
      // Confere de novo, só esta conexão: uso novo do vendedor entre a lista e agora a mantém.
      const [ainda] = await conexoesOciosasDeAdicionalCancelado(d1, agora, {
        limite: 1,
        conexaoId: parada.conexaoId,
      })
      if (!ainda) continue
      if (await remover(d1, parada, provedor, agora)) resultado.deAdicionalCancelado += 1
    } catch (falha) {
      resultado.falhas += 1
      console.error('instâncias paradas: remover a de vendedor adicional cancelado', {
        contaId: parada.contaId,
        vendedorId: parada.vendedorId,
        erro: erroCurto(falha),
      })
    }
  }

  for (const parada of foraDoAr) {
    if (!orcamento.resta()) return resultado
    orcamento.gastar()
    try {
      const situacao = await provedor.estadoDaConexao(parada.instancia)
      if (situacao.estado === 'conectada') {
        // O banco estava atrasado: acerta o estado e a instância fica.
        const depois = await repositorioDeConexoes(
          d1,
          parada.contaId,
          vendedorDaParada(parada),
        ).registrarEstado({ estado: 'conectada', numero: situacao.numero }, agora)
        // Seção 16: o mesmo número em dois vendedores da conta é recusado (sai a mais nova).
        if (depois)
          await desfazerNumeroRepetido(
            d1,
            depois,
            (instancia) => provedor.removerConexao(instancia),
            agora,
          )
        resultado.abertasNoProvedor += 1
        continue
      }
      // `conectando` também sai: o WhatsMiau responde assim a instância que espera o QR code
      // e ninguém leu. Quem está lendo o QR code agora pediu a conexão em `/numero`, o que regrava
      // `atualizado_em` e a tira desta lista.
      if (await remover(d1, parada, provedor, agora)) resultado.foraDoAr += 1
    } catch (falha) {
      resultado.falhas += 1
      console.error('instâncias paradas: remover a fora do ar', {
        contaId: parada.contaId,
        erro: erroCurto(falha),
      })
    }
  }
  return resultado
}
