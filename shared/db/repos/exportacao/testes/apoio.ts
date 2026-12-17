// Apoio dos testes da exportação: grava uma empresa abordada (lead, conversa e, se pedir,
// campanha) direto no banco da conta.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../../contratos/conta'
import { vendedorPrincipalDa, type IdVendedor } from '../../../../contratos/vendedor'
import { daConta } from '../../../dono'
import { campanhas, conversas, leads } from '../../../esquema'

export const T0 = Date.UTC(2026, 11, 8, 15, 30, 0)

/** Uma empresa abordada: lead, conversa e (opcional) campanha, direto no banco da conta. */
export async function abordada(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    nome: string
    telefone: string
    ultimaMensagemEm: number
    estagio?: 'abordado' | 'respondeu' | 'interessado' | 'fechado' | 'perdido'
    origem?: 'bot' | 'externa'
    campanha?: string
    valorDaVendaCentavos?: number
    fatosDoLead?: string[]
    precisaDoUsuario?: boolean
    /** Sem ele: o vendedor principal. */
    vendedorId?: IdVendedor
    /** Padrão: "Padaria". `null`: lead sem categoria do Google (planilha, Receita). */
    categoria?: string | null
    nichoDaBusca?: string | null
  },
): Promise<void> {
  const escopo = daConta(d1, contaId)
  const vendedorId = dados.vendedorId ?? vendedorPrincipalDa(contaId)
  let campanhaId: string | null = null
  if (dados.campanha) {
    campanhaId = crypto.randomUUID()
    await escopo.inserir(campanhas, {
      id: campanhaId,
      vendedorId,
      nome: dados.campanha,
      estilo: 'direto',
      criadoEm: T0,
      atualizadoEm: T0,
    })
  }
  const leadId = crypto.randomUUID()
  await escopo.inserir(leads, {
    id: leadId,
    lugarId: `lugar-${leadId}`,
    nome: dados.nome,
    telefone: dados.telefone,
    categoria: dados.categoria === undefined ? 'Padaria' : dados.categoria,
    nichoDaBusca: dados.nichoDaBusca ?? null,
    cidade: 'São Paulo',
    criadoEm: T0,
  })
  await escopo.inserir(conversas, {
    id: crypto.randomUUID(),
    vendedorId,
    leadId,
    campanhaId,
    telefone: dados.telefone,
    origem: dados.origem ?? 'bot',
    estagio: dados.origem === 'externa' ? null : (dados.estagio ?? 'abordado'),
    abordadoEm: T0,
    ultimaMensagemEm: dados.ultimaMensagemEm,
    valorDaVendaCentavos: dados.valorDaVendaCentavos ?? null,
    fatosDoLead: dados.fatosDoLead ?? null,
    precisaDoUsuario: dados.precisaDoUsuario ?? false,
    criadoEm: T0,
    atualizadoEm: T0,
  })
}
