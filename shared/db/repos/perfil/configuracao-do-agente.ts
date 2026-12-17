// Configuração do agente que a tela "Agente" grava (E5): as perguntas de qualificação (RF27) e os
// temas proibidos (RF28), no perfil do vendedor (`perfis_dos_vendedores`). Arquivo à parte do
// `perfil.ts` para não disputar o mesmo arquivo com outros épicos. A conferência (quantidade,
// tamanho, repetidos) é de quem chama: `problemasDasPerguntasDeQualificacao` e
// `problemasDosTemasProibidos` (`shared/agente`). Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import type { PerguntaDeQualificacao } from '../../../contratos/agentes'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { perfisDosVendedores, vendedores } from '../../esquema'

export interface ConfiguracaoDoAgente {
  perguntasDeQualificacao: PerguntaDeQualificacao[]
  temasProibidos: string[]
}

export function repositorioDaConfiguracaoDoAgente(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
) {
  const escopo = daConta(d1, contaId)
  const doVendedor = eq(perfisDosVendedores.vendedorId, vendedorId)

  /** Grava os campos presentes. `false`: o vendedor não é da conta. */
  async function gravar(alteracao: Partial<ConfiguracaoDoAgente>, agora: number): Promise<boolean> {
    if (!(await escopo.primeiro(vendedores, eq(vendedores.id, vendedorId)))) return false
    await escopo
      .inserir(perfisDosVendedores, { vendedorId, criadoEm: agora, atualizadoEm: agora })
      .onConflictDoNothing()
    await escopo.atualizar(perfisDosVendedores, { ...alteracao, atualizadoEm: agora }, doVendedor)
    return true
  }

  return {
    async obter(): Promise<ConfiguracaoDoAgente> {
      const perfil = await escopo.primeiro(perfisDosVendedores, doVendedor)
      return {
        perguntasDeQualificacao: perfil?.perguntasDeQualificacao ?? [],
        temasProibidos: perfil?.temasProibidos ?? [],
      }
    },

    salvarPerguntas(perguntas: PerguntaDeQualificacao[], agora: number): Promise<boolean> {
      return gravar({ perguntasDeQualificacao: perguntas }, agora)
    },

    salvarTemas(temas: string[], agora: number): Promise<boolean> {
      return gravar({ temasProibidos: temas }, agora)
    },
  }
}
