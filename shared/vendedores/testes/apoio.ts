// Apoio dos testes de vendedores adicionais (seção 16): cria o vendedor, a vaga e a conexão dele
// direto no banco de teste, sem passar pela cobrança (V3).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../contratos/conta'
import {
  idVendedor,
  PRECO_DO_ADICIONAL_CENTAVOS,
  type EstadoDoVendedor,
  type IdVendedor,
} from '../../contratos/vendedor'
import { daConta, type Linha } from '../../db/dono'
import { adicionais, conexoes, vendedores } from '../../db/esquema'

type Vaga = Partial<
  Pick<
    Linha<typeof adicionais>,
    'estado' | 'origem' | 'periodoAte' | 'canceladoEm' | 'vencidoEm' | 'encerradoEm'
  >
>

/** Vendedor adicional com a vaga (por padrão ativo, vaga paga ativa e sem período). */
export async function criarAdicional(
  d1: D1Database,
  contaId: IdConta,
  opcoes: { nome?: string; estado?: EstadoDoVendedor; vaga?: Vaga; agora?: number } = {},
): Promise<IdVendedor> {
  const agora = opcoes.agora ?? 1
  const vendedorId = idVendedor(`${contaId.slice(0, 40)}-${crypto.randomUUID().slice(0, 8)}`)
  const escopo = daConta(d1, contaId)
  await escopo.lote([
    escopo.inserir(vendedores, {
      id: vendedorId,
      papel: 'adicional',
      nome: opcoes.nome ?? 'Marketing',
      estado: opcoes.estado ?? 'ativo',
      criadoEm: agora,
      atualizadoEm: agora,
    }),
    escopo.inserir(adicionais, {
      id: crypto.randomUUID(),
      vendedorId,
      origem: 'paga',
      estado: 'ativo',
      meio: 'cartao',
      provedor: 'abacatepay',
      precoCentavos: PRECO_DO_ADICIONAL_CENTAVOS,
      criadoEm: agora,
      atualizadoEm: agora,
      ...opcoes.vaga,
    }),
  ])
  return vendedorId
}

/** Conexão viva do vendedor, conectada com o número dado (ou sem número). */
export async function conectarVendedor(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  dados: { instancia: string; numero?: string | null; agora?: number; criadaEm?: number },
): Promise<string> {
  const id = crypto.randomUUID()
  const agora = dados.agora ?? 1
  await daConta(d1, contaId).inserir(conexoes, {
    id,
    vendedorId,
    instancia: dados.instancia,
    estado: 'conectada',
    numero: dados.numero ?? null,
    conectadaEm: agora,
    criadoEm: dados.criadaEm ?? agora,
    atualizadoEm: agora,
  })
  return id
}
