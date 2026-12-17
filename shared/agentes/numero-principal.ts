// Qualquer número, com aviso e aceite no principal (RF16, D2.2, D4.2). O gestor escolhe, por
// agente, entre um número dedicado (o recomendado) e o número principal da empresa. O principal só
// conecta depois do aviso específico e do aceite gravado com data, usuário e o texto mostrado.
//
// Textos e versão do aviso: quadro "onboarding 06" de `design/telas/onboarding.html`. MUDOU O
// TEXTO, MUDE A VERSÃO: o aceite guarda a versão e o texto que a pessoa viu.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, isNull, type SQL } from 'drizzle-orm'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { IdUsuarioDaConta } from '../contratos/usuarios-da-conta'
import type { IdVendedor } from '../contratos/vendedor'
import { daConta } from '../db/dono'
import { vendedores } from '../db/esquema'
import { repositorioDeUsuariosDaConta } from '../db/repos/conta/usuarios'
import { repositorioDeVendedores } from '../db/repos/vendedores/vendedores'

/** O número que o gestor escolhe conectar no agente. */
export const ESCOLHAS_DE_NUMERO = ['dedicado', 'principal'] as const
export type EscolhaDeNumero = (typeof ESCOLHAS_DE_NUMERO)[number]

/** A escolha que a tela recomenda, com a nota "Recomendado." (RF16): o número dedicado. */
export const ESCOLHA_RECOMENDADA: EscolhaDeNumero = 'dedicado'

/**
 * A escolha que a tela já traz marcada, como no mockup aprovado ("onboarding 06"): o número
 * principal, com o aviso à mostra e a caixa do aceite desmarcada. O continuar só libera com o
 * aceite marcado ou com a troca para o dedicado.
 */
export const ESCOLHA_MARCADA_NA_TELA: EscolhaDeNumero = 'principal'

/** Os textos da escolha e do aviso, na versão em vigor. */
export const AVISO_DO_NUMERO_PRINCIPAL = {
  versao: '2026-12-17',
  dedicado: { titulo: 'Número dedicado', nota: 'Recomendado.' },
  principal: { titulo: 'Meu número principal' },
  aviso: 'Número principal pode ser bloqueado. Se cair, você fica sem ele.',
  aceite: 'Entendo o risco e quero usar o principal.',
} as const

/** O texto mostrado que o aceite guarda: o aviso e a frase marcada, como a tela mostra. */
export function textoDoAvisoDoNumeroPrincipal(): string {
  return `${AVISO_DO_NUMERO_PRINCIPAL.aviso}\n${AVISO_DO_NUMERO_PRINCIPAL.aceite}`
}

/** O registro do aceite do número principal de um agente. */
export interface AceiteDoNumeroPrincipal {
  vendedorId: IdVendedor
  /** Quem aceitou: a linha do gestor em `usuarios_da_conta`. */
  usuarioId: IdUsuarioDaConta
  versao: string
  /** O texto mostrado no aceite, por extenso. */
  texto: string
  aceitoEm: Instante
}

/**
 * Onde os aceites do número principal ficam guardados, com usuário e texto. O esquema de hoje só
 * tem a data no agente (`vendedores.numero_principal_aceito_em`); usuário, versão e texto pedem
 * colunas novas (pendência `serial`). Até lá, use `aceitesDoNumeroPrincipalEmMemoria`.
 */
export interface RegistroDeAceitesDoNumeroPrincipal {
  /**
   * Grava o aceite. Repetir com o mesmo agente e a mesma versão devolve o primeiro, sem mudar a
   * data nem o usuário.
   */
  registrar(aceite: AceiteDoNumeroPrincipal): Promise<AceiteDoNumeroPrincipal>
  /** O aceite mais recente do agente, ou `null`. */
  doAgente(vendedorId: IdVendedor): Promise<AceiteDoNumeroPrincipal | null>
}

/**
 * Dublê do registro, em memória: uma instância por conta (até a pendência `serial` criar as
 * colunas).
 */
export function aceitesDoNumeroPrincipalEmMemoria(): RegistroDeAceitesDoNumeroPrincipal & {
  gravados: AceiteDoNumeroPrincipal[]
} {
  const gravados: AceiteDoNumeroPrincipal[] = []
  return {
    gravados,
    async registrar(aceite) {
      const existente = gravados.find(
        (a) => a.vendedorId === aceite.vendedorId && a.versao === aceite.versao,
      )
      if (existente) return existente
      gravados.push({ ...aceite })
      return aceite
    },
    async doAgente(vendedorId) {
      const doAgente = gravados.filter((a) => a.vendedorId === vendedorId)
      return doAgente.sort((a, b) => b.aceitoEm - a.aceitoEm)[0] ?? null
    },
  }
}

export type ConferenciaDaConexao =
  | { pode: true }
  /** O principal sem aceite da versão em vigor: a tela mostra o aviso e pede o aceite. */
  | { pode: false; motivo: 'falta_aceite' }

/**
 * Pode conectar o número escolhido no agente `vendedorId`? O dedicado, sempre. O principal, só com
 * o aceite DESTE agente na versão em vigor (aceite de texto antigo não vale: o aviso mudou e a
 * pessoa precisa ver de novo; aceite de outro agente também não).
 *
 * Confira sempre pelo registro completo (`RegistroDeAceitesDoNumeroPrincipal.doAgente`), nunca só
 * pela data em `vendedores.numero_principal_aceito_em`: ela marca só o primeiro aceite e não diz a
 * versão do texto aceito.
 */
export function conferirConexao(
  vendedorId: IdVendedor,
  escolha: EscolhaDeNumero,
  aceite: Pick<AceiteDoNumeroPrincipal, 'vendedorId' | 'versao'> | null,
): ConferenciaDaConexao {
  if (escolha === 'dedicado') return { pode: true }
  if (aceite?.vendedorId === vendedorId && aceite.versao === AVISO_DO_NUMERO_PRINCIPAL.versao)
    return { pode: true }
  return { pode: false, motivo: 'falta_aceite' }
}

export type MotivoDoAceiteRecusado =
  /** A caixa "Entendo o risco" não veio marcada. */
  | 'sem_marcar'
  /** A tela mostrou outra versão do aviso: recarrega e mostra o texto em vigor. */
  | 'versao_antiga'
  /** Só o gestor ativo da conta escolhe o número (RF16). */
  | 'nao_e_gestor'
  /** O agente não existe nesta conta. */
  | 'agente_inexistente'

export type ResultadoDoAceite =
  | { aceito: true; aceite: AceiteDoNumeroPrincipal }
  | { aceito: false; motivo: MotivoDoAceiteRecusado }

/**
 * Grava o aceite do número principal do agente: o registro completo (data, usuário, versão e texto)
 * e a data no agente. `vendedores.numero_principal_aceito_em` marca só o PRIMEIRO aceite do agente:
 * um aceite de versão nova não a muda. Para saber se o aceite vale agora, use o registro completo.
 * O `usuarioId` vem da sessão de quem chama, nunca do corpo do pedido.
 */
export async function aceitarNumeroPrincipal(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    vendedorId: IdVendedor
    usuarioId: IdUsuarioDaConta
    /** A caixa do aceite estava marcada. */
    marcado: boolean
    /** A versão do aviso que a tela mostrou. */
    versao: string
    agora: Instante
  },
  registro: RegistroDeAceitesDoNumeroPrincipal,
): Promise<ResultadoDoAceite> {
  if (!dados.marcado) return { aceito: false, motivo: 'sem_marcar' }
  if (dados.versao !== AVISO_DO_NUMERO_PRINCIPAL.versao)
    return { aceito: false, motivo: 'versao_antiga' }

  const [usuario, vendedor] = await Promise.all([
    repositorioDeUsuariosDaConta(d1, contaId).obter(dados.usuarioId),
    repositorioDeVendedores(d1, contaId).obter(dados.vendedorId),
  ])
  if (!usuario || usuario.papel !== 'gestor' || usuario.estado !== 'ativo')
    return { aceito: false, motivo: 'nao_e_gestor' }
  if (!vendedor || vendedor.apagadoEm !== null || vendedor.estado === 'encerrado')
    return { aceito: false, motivo: 'agente_inexistente' }

  const aceite = await registro.registrar({
    vendedorId: vendedor.id,
    usuarioId: usuario.id,
    versao: AVISO_DO_NUMERO_PRINCIPAL.versao,
    texto: textoDoAvisoDoNumeroPrincipal(),
    aceitoEm: dados.agora,
  })
  await daConta(d1, contaId).atualizar(
    vendedores,
    { numeroPrincipalAceitoEm: aceite.aceitoEm, atualizadoEm: dados.agora },
    and(eq(vendedores.id, vendedor.id), isNull(vendedores.numeroPrincipalAceitoEm)) as SQL,
  )
  return { aceito: true, aceite }
}
