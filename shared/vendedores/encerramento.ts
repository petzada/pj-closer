// Fim do vendedor adicional (decisões, seção 16, "Instâncias e remoção", regras 3, 4, 5 e 6), na
// ordem da regra 6:
// 1. o vendedor é encerrado: o agendador para e a fila pendente é cancelada;
// 2. a instância sai no WhatsMiau e só então a conexão é marcada como removida, pelo id;
// 3. as campanhas são arquivadas (as empresas nunca abordadas voltam para a lista);
// 4. o perfil e as conversas sem abordagem são apagados;
// 5. o vendedor fica marcado como apagado.
// Falha do provedor no passo 2: o vendedor fica encerrado e a rotina de manutenção tenta de novo
// (`vendedoresParaEncerrar` devolve o encerrado não apagado). Todo passo aguenta repetição.
//
// Quem chama: a rotina de manutenção do motor (vencimento, fim do período, vaga encerrada) e,
// quando precisar ser na hora, a cobrança ou o painel (reembolso do adicional, vaga liberada
// removida), com o provedor de WhatsApp.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { IdVendedor } from '../contratos/vendedor'
import { repositorioDeCampanhas } from '../db/repos/campanhas/campanhas'
import { repositorioDeEnvio } from '../db/repos/campanhas/envio'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { repositorioDeEncerramento } from '../db/repos/vendedores/encerramento'

/** Remove a instância no provedor de WhatsApp (`ProvedorWhatsApp.removerConexao`). */
export type RemoverInstancia = (instancia: string) => Promise<void>

export type ResultadoDoEncerramento =
  /** Terminou: o vendedor está apagado. */
  | 'apagado'
  /** O provedor falhou ao remover a instância: o vendedor ficou encerrado e a rotina tenta de novo. */
  | 'pendente'
  /** Não é um vendedor adicional desta conta (o principal nunca é encerrado). */
  | 'ignorado'

export async function encerrarVendedorAdicional(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  removerInstancia: RemoverInstancia,
  agora: Instante,
): Promise<ResultadoDoEncerramento> {
  const dados = repositorioDeEncerramento(d1, contaId, vendedorId)
  // 1.
  if (!(await dados.marcarEncerrado(agora))) return 'ignorado'
  await repositorioDeEnvio(d1, contaId, vendedorId).encerrarFila(agora)

  // 2.
  const conexoes = repositorioDeConexoes(d1, contaId, vendedorId)
  const viva = await conexoes.obterAtiva()
  if (viva) {
    try {
      await removerInstancia(viva.instancia)
    } catch (falha) {
      console.error('vendedor encerrado: a instância não saiu do provedor; nova tentativa depois', {
        evento: 'vendedor_encerrado_instancia_pendente',
        contaId,
        vendedorId,
        erro: falha instanceof Error ? falha.message.slice(0, 300) : String(falha),
      })
      return 'pendente'
    }
    await conexoes.marcarRemovida(viva.id, agora)
  }

  // 3.
  const campanhas = repositorioDeCampanhas(d1, contaId)
  for (const campanhaId of await dados.campanhasParaArquivar()) {
    await campanhas.arquivar(campanhaId, agora)
  }

  // 4. e 5.
  await dados.apagarPerfilEConversasSemAbordagem()
  await dados.marcarApagado(agora)
  console.info('vendedor adicional encerrado e apagado', {
    evento: 'vendedor_adicional_apagado',
    contaId,
    vendedorId,
  })
  return 'apagado'
}
