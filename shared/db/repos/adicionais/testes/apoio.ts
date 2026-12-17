// Apoio dos testes: um vendedor adicional com a vaga e, na paga, um pagamento confirmado.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../../contratos/conta'
import {
  idVendedor,
  PRECO_DO_ADICIONAL_CENTAVOS,
  type EstadoDoAdicional,
  type IdVendedor,
  type OrigemDoAdicional,
} from '../../../../contratos/vendedor'
import { daConta } from '../../../dono'
import { adicionais, pagamentosDeAdicionais, vendedores } from '../../../esquema'

export interface VagaDeTeste {
  origem?: OrigemDoAdicional
  estado?: EstadoDoAdicional
  /** Criação da vaga (e do vendedor). */
  criadoEm: number
  /** Só na paga: o pagamento confirmado e o fim do período dele. */
  pagoEm?: number
  periodoAte?: number
  encerradoEm?: number | null
  nome?: string
}

/** Cria um vendedor adicional ativo com a vaga. Devolve o id do vendedor. */
export async function criarAdicional(
  d1: D1Database,
  contaId: IdConta,
  vaga: VagaDeTeste,
): Promise<IdVendedor> {
  const escopo = daConta(d1, contaId)
  const vendedorId = idVendedor(`${contaId}-v-${crypto.randomUUID().slice(0, 8)}`)
  const adicionalId = crypto.randomUUID()
  const origem = vaga.origem ?? 'paga'
  await escopo.lote([
    escopo.inserir(vendedores, {
      id: vendedorId,
      papel: 'adicional',
      nome: vaga.nome ?? 'Tráfego pago',
      estado: 'ativo',
      criadoEm: vaga.criadoEm,
      atualizadoEm: vaga.criadoEm,
    }),
    escopo.inserir(adicionais, {
      id: adicionalId,
      vendedorId,
      origem,
      estado: vaga.estado ?? 'ativo',
      meio: origem === 'paga' ? 'cartao' : null,
      provedor: origem === 'paga' ? 'abacatepay' : null,
      precoCentavos: origem === 'paga' ? PRECO_DO_ADICIONAL_CENTAVOS : 0,
      periodoAte: vaga.periodoAte ?? null,
      encerradoEm: vaga.encerradoEm ?? null,
      criadoEm: vaga.criadoEm,
      atualizadoEm: vaga.criadoEm,
    }),
  ])
  if (origem === 'paga' && vaga.pagoEm !== undefined) {
    await escopo.inserir(pagamentosDeAdicionais, {
      id: crypto.randomUUID(),
      adicionalId,
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: `cobranca-${adicionalId}`,
      valorCentavos: PRECO_DO_ADICIONAL_CENTAVOS,
      estado: 'pago',
      periodoDe: vaga.pagoEm,
      periodoAte: vaga.periodoAte ?? null,
      pagoEm: vaga.pagoEm,
      criadoEm: vaga.pagoEm,
      atualizadoEm: vaga.pagoEm,
    })
  }
  return vendedorId
}
