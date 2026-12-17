// Aceites do número principal por agente (RF16, E4.2), na tabela `aceites` com o tipo
// `numero_principal`, o agente, o usuário e o texto mostrado. Implementa
// `RegistroDeAceitesDoNumeroPrincipal` (`shared/contratos/agentes.ts`). Um aceite por agente e versão
// (`aceites_agente_tipo_versao_uq`): repetir não cria outra linha nem muda a data nem o usuário.
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, type SQL } from 'drizzle-orm'
import type {
  AceiteDoNumeroPrincipal,
  RegistroDeAceitesDoNumeroPrincipal,
} from '../../../contratos/agentes'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import { daConta, type Linha } from '../../dono'
import { aceites, usuariosDaConta, vendedores } from '../../esquema'

const TIPO = 'numero_principal' as const

function aceite(linha: Linha<typeof aceites>): AceiteDoNumeroPrincipal | null {
  if (!linha.vendedorId || !linha.usuarioId || linha.texto === null) return null
  return {
    vendedorId: linha.vendedorId,
    usuarioId: linha.usuarioId,
    versao: linha.versao,
    texto: linha.texto,
    aceitoEm: linha.aceitoEm,
  }
}

export function registroDeAceitesDoNumeroPrincipal(
  d1: D1Database,
  contaId: IdConta,
): RegistroDeAceitesDoNumeroPrincipal {
  const escopo = daConta(d1, contaId)
  const doAgente = (vendedorId: IdVendedor) =>
    and(eq(aceites.tipo, TIPO), eq(aceites.vendedorId, vendedorId)) as SQL

  return {
    async registrar(novo) {
      // Agente e usuário têm de ser desta conta: a chave estrangeira só confere que existem.
      const [vendedor, usuario] = await Promise.all([
        escopo.primeiro(vendedores, eq(vendedores.id, novo.vendedorId)),
        escopo.primeiro(usuariosDaConta, eq(usuariosDaConta.id, novo.usuarioId)),
      ])
      if (!vendedor || !usuario) throw new Error('Agente ou usuário fora da conta.')
      if (!novo.versao.trim()) throw new Error('Aceite sem a versão do texto.')
      await escopo
        .inserir(aceites, {
          id: crypto.randomUUID(),
          tipo: TIPO,
          versao: novo.versao,
          aceitoEm: novo.aceitoEm,
          vendedorId: novo.vendedorId,
          usuarioId: novo.usuarioId,
          texto: novo.texto,
        })
        .onConflictDoNothing()
      const gravado = await escopo.primeiro(
        aceites,
        and(doAgente(novo.vendedorId), eq(aceites.versao, novo.versao)) as SQL,
      )
      const lido = gravado && aceite(gravado)
      if (!lido) throw new Error('Não foi possível registrar o aceite do número principal.')
      return lido
    },

    async doAgente(vendedorId) {
      const [linha] = await escopo
        .selecionar(aceites, doAgente(vendedorId))
        .orderBy(desc(aceites.aceitoEm), desc(aceites.id))
        .limit(1)
      return linha ? aceite(linha) : null
    },
  }
}
