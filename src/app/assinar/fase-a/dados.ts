// O que o servidor decide para a /assinar da fase A: o vazio da assinatura em dia (quadro 06) ou o
// checkout (quadros 01 a 05, 07 e 08), com o pedido que abre marcado e quem paga.
//
// Só vale com o checkout liberado (`checkoutLiberado`: o dev, até o fundador liberar a produção);
// fora dele a página segue com a tela herdada. Quem já pagou pelo checkout está em dia: o próximo
// `iniciar` devolveria `ja_paga` (até a S7, #132, que encerra o pagamento com a assinatura).
import type { Ambiente } from '@/lib/ambiente'
import { somarUmMes } from '@shared/assinatura/plano'
import type { IdConta } from '@shared/contratos/conta'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { registroDoCheckout } from '@shared/db/repos/checkout/checkout'
import { repositorioDoCnpjDaConta } from '@shared/db/repos/conta/cnpj'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { celularValido } from '@shared/pagamento/abacatepay'
import { pedidoMarcado, type PedidoMarcado } from './fluxo'
import type { EmpresaQuePaga } from './tela-da-fase-a'

export type TelaDaFaseANoServidor =
  | { tipo: 'em_dia'; proximaCobrancaEm: number | null }
  | { tipo: 'checkout'; marcado: PedidoMarcado; empresa: EmpresaQuePaga }

export async function telaDaFaseANoServidor(
  ambiente: Pick<Ambiente, 'DB'>,
  contaId: IdConta,
  agora: number,
): Promise<TelaDaFaseANoServidor> {
  const assinaturas = repositorioDeAssinaturas(ambiente.DB, contaId)
  const [pagamentos, resumo, assinatura, cnpj, conta] = await Promise.all([
    registroDoCheckout(ambiente.DB, contaId).listar(),
    assinaturas.resumo(agora),
    assinaturas.obter(),
    repositorioDoCnpjDaConta(ambiente.DB, contaId).obter(),
    repositorioDeContas(ambiente.DB, contaId).obter(),
  ])

  if (resumo.situacao === 'isenta') return { tipo: 'em_dia', proximaCobrancaEm: null }
  if (resumo.situacao === 'ativa' || resumo.situacao === 'em_tentativa') {
    return {
      tipo: 'em_dia',
      proximaCobrancaEm:
        resumo.assinatura?.proximaCobrancaEm ?? resumo.assinatura?.periodoAte ?? null,
    }
  }
  const pago = pagamentos.find((p) => p.estado === 'paga')
  // O pagamento não guarda quando caiu; ele cai em até 30 minutos depois de aberto (Pix e cartão),
  // e a mensalidade seguinte vem um mês depois.
  if (pago) return { tipo: 'em_dia', proximaCobrancaEm: somarUmMes(pago.criadoEm) }

  const ultimo = pagamentos.filter((p) => p.estado !== 'descartada').at(-1) ?? null
  return {
    tipo: 'checkout',
    marcado: pedidoMarcado({
      // Só a assinatura que já foi paga alguma vez conta como "seu último plano".
      assinaturaPaga: assinatura && assinatura.iniciadaEm !== null ? assinatura : null,
      ultimoPedido: ultimo?.pedido ?? null,
    }),
    empresa: {
      razaoSocial: cnpj?.razaoSocial ?? null,
      cnpj: cnpj?.cnpj ?? null,
      celular: conta?.whatsappPessoal ? celularValido(conta.whatsappPessoal) : null,
    },
  }
}
