// Módulo `manutencao` do motor (T43). Rotina de hora em hora (ver `ROTINAS` no registro), em seis
// tarefas na mesma execução, com um orçamento comum de tempo e de lotes (`orcamento.ts`):
// 1. volta do pedido de apagamento de quem ganhou trial depois de cancelar e não pagou
//    (`fim-do-trial.ts`): uma consulta só, antes de tudo, para nunca ficar sem orçamento;
// 2. remoção das instâncias paradas no WhatsMiau (`instancias-paradas.ts`): quem cancelou e não usa
//    há 3 dias e conexão fora do ar há 7 dias. Vem antes dos laços que gastam o orçamento inteiro
//    (o expurgo dos leads roda enquanto houver orçamento): no fim, ela nunca chegava a rodar e cada
//    instância parada é cobrada pelo WhatsMiau. Tem teto próprio (20 por regra);
// 3. ciclo de vida das reservas vencidas (`reservas.ts`);
// 4. expurgo das empresas buscadas e nunca abordadas há 30 dias (`expurgo.ts`);
// 5. apagamento das contas canceladas pelo usuário na data marcada (30 dias depois do fim do
//    período pago, do pedido se não havia período em curso, ou do fim do trial que suspendeu o
//    pedido), preservando bloqueios e o cache de WhatsApp;
// 6. limpeza do corpo dos avisos antigos de conversa pessoal (`avisos-pessoais.ts`);
// 7. retenção de 30 dias dos CNPJs vistos nas buscas da Receita (R6.1, `empresas_vistas`).
// Cada execução registra quantos itens saíram. A cota de busca não precisa de rotina: ela é
// calculada na hora a partir do uso do mês (`shared/cotas`).
import type { D1Database } from '@cloudflare/workers-types'
import type { Instante } from '../../../shared/contratos/tempo'
import type { ModuloDoMotor } from '../modulo'
import { provedorDoAmbiente } from '../../../shared/whatsapp'
import {
  apagarContasCanceladas,
  expurgarLeadsNuncaAbordados,
  type EncerrarRecorrencia,
  type RemoverInstancia,
} from './expurgo'
import { clienteDoAmbiente, WooviNaoConfigurada } from '../../../shared/pagamento/woovi'
import { encerrarRecorrenciaAntiga } from '../../../shared/pagamento/woovi/encerrar'
import { limparAvisosDeConversaPessoal } from './avisos-pessoais'
import { reporApagamentoDepoisDoTrial } from './fim-do-trial'
import { criarOrcamento, type Orcamento } from './orcamento'
import { removerInstanciasParadas, type ProvedorDasInstancias } from './instancias-paradas'
import { reverReservasVencidas } from './reservas'
import { avisarCapacidadeDasInstancias, encerrarVendedoresAdicionais } from './vendedores'
import { expurgarEmpresasVistas } from '../../../shared/db/repos/receita/empresas-vistas'

export async function rotinaDeManutencao(
  d1: D1Database,
  agora: Instante,
  orcamento: Orcamento = criarOrcamento(),
  removerInstancia?: RemoverInstancia,
  /** Sem ele (testes das outras tarefas), as instâncias paradas não são conferidas. */
  whatsapp?: () => ProvedorDasInstancias,
  /** Encerra na Woovi a recorrência do Pix da assinatura da conta que vai ser apagada. */
  encerrarRecorrencia?: EncerrarRecorrencia,
) {
  const apagamentosRepostos = await reporApagamentoDepoisDoTrial(d1, agora, orcamento)
  const instanciasParadas = whatsapp
    ? await removerInstanciasParadas(d1, agora, orcamento, whatsapp)
    : null
  // Fim dos vendedores adicionais (seção 16, regra 6): precisa do provedor para tirar a instância.
  const vendedores = removerInstancia
    ? await encerrarVendedoresAdicionais(d1, agora, orcamento, removerInstancia)
    : null
  const avisoDeCapacidade = await avisarCapacidadeDasInstancias(d1, agora)
  const reservas = await reverReservasVencidas(d1, agora, orcamento)
  const leads = await expurgarLeadsNuncaAbordados(d1, agora, orcamento)
  const contas = await apagarContasCanceladas(
    d1,
    agora,
    orcamento,
    removerInstancia,
    encerrarRecorrencia,
  )
  // Por último: é a única tarefa que pode esperar sem prejuízo de ninguém.
  const avisosPessoaisLimpos = await limparAvisosDeConversaPessoal(d1, orcamento)
  // Uma consulta só, indexada pela data; não depende do orçamento.
  const empresasVistasApagadas = await expurgarEmpresasVistas(d1, agora)
  const resumo = {
    apagamentosRepostos,
    reservas,
    leadsApagados: leads,
    contas,
    instanciasParadas,
    vendedores,
    avisoDeCapacidade,
    avisosPessoaisLimpos,
    empresasVistasApagadas,
    orcamentoAcabou: !orcamento.resta(),
  }
  console.log(JSON.stringify({ rotina: 'manutencao', ...resumo }))
  return resumo
}

export const modulo: ModuloDoMotor = {
  nome: 'manutencao',
  async rotina({ ambiente, agora }) {
    // O provedor só nasce se alguma conta apagada ou instância parada precisar dele.
    await rotinaDeManutencao(
      ambiente.DB,
      agora,
      criarOrcamento(),
      (instancia) => provedorDoAmbiente(ambiente).removerConexao(instancia),
      () => provedorDoAmbiente(ambiente),
      async (idRecorrencia) => {
        const woovi = clienteDoAmbiente(ambiente)
        if (!woovi) throw new WooviNaoConfigurada()
        await encerrarRecorrenciaAntiga(woovi, idRecorrencia)
      },
    )
  },
}
