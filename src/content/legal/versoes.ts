// Versões dos textos que o usuário aceita. MUDOU O TEXTO DE FORMA QUE IMPORTE, MUDE A VERSÃO: quem
// aceitou a versão antiga precisa aceitar de novo antes de voltar a usar a área logada (termos e
// política) ou ao rever o perfil (responsabilidade pela oferta). Correção de vírgula não precisa.
// Sem dependências de servidor: serve às páginas, ao onboarding e à guarda da sessão.
//
// TODO(E10.4): dublê. Os Termos e a política do PJ Closer ainda não existem; o E10.4 redige os
// provisórios (com a revisão dupla do jurídico, D24.1) e acerta as versões e as datas.
import type { TipoDeAceite } from '@shared/contratos/assinatura'

export const VERSAO_DOS_TERMOS = '2026-12-17'
/** Versões dos termos cujo aceite continua valendo com a atual. */
export const TERMOS_ANTERIORES_VALIDOS: readonly string[] = []

export const VERSAO_DA_POLITICA = '2026-12-17'
/** Versões da política cujo aceite continua valendo com a atual. */
export const POLITICAS_ANTERIORES_VALIDAS: readonly string[] = []
export const VERSAO_DA_RESPONSABILIDADE = '2026-12-17'

/** Data em que a versão atual passou a valer, como aparece no topo de cada texto. */
export const VIGENCIA_DOS_TERMOS = '17 de dezembro de 2026'
export const VIGENCIA_DA_POLITICA = '17 de dezembro de 2026'

export interface Exigencia {
  tipo: TipoDeAceite
  versao: string
  versoesAnterioresValidas?: readonly string[]
}

/**
 * O que a conta precisa ter aceito, na versão atual, para usar a área logada. O aceite de
 * responsabilidade pela oferta é cobrado no onboarding, na etapa do perfil; o de risco de
 * banimento, na tela Número, na hora de conectar o WhatsApp.
 */
export const EXIGENCIAS_DOS_TERMOS: readonly Exigencia[] = [
  {
    tipo: 'termos',
    versao: VERSAO_DOS_TERMOS,
    versoesAnterioresValidas: TERMOS_ANTERIORES_VALIDOS,
  },
  {
    tipo: 'privacidade',
    versao: VERSAO_DA_POLITICA,
    versoesAnterioresValidas: POLITICAS_ANTERIORES_VALIDAS,
  },
]

export const EXIGENCIA_DA_RESPONSABILIDADE: Exigencia = {
  tipo: 'responsabilidade_pela_oferta',
  versao: VERSAO_DA_RESPONSABILIDADE,
}

/**
 * Aceite da importação de planilha: pedido só na primeira importação da conta e gravado junto com
 * ela. Mudou o texto de forma que importe, mude a versão: a próxima importação pede o aceite de novo.
 */
export const VERSAO_DA_IMPORTACAO_DE_PLANILHA = '2026-12-17'

export const EXIGENCIA_DA_IMPORTACAO_DE_PLANILHA: Exigencia = {
  tipo: 'importacao_de_planilha',
  versao: VERSAO_DA_IMPORTACAO_DE_PLANILHA,
}

/** Texto do aceite da primeira importação de planilha. */
export const ACEITE_DA_IMPORTACAO_DE_PLANILHA =
  'Tenho direito de contatar estas empresas e respondo pela origem da lista.'

/** Texto do aceite de responsabilidade pela oferta, na etapa do perfil. */
export const ACEITE_DA_RESPONSABILIDADE =
  'Eu respondo pelo que ofereço e pelo que este perfil diz. Não ofereço nada ilegal e cumpro o que combinar com as empresas.'

/** Erro de quem tenta confirmar o perfil sem marcar a responsabilidade (tela e rota). */
export const MARQUE_A_RESPONSABILIDADE = 'Marque que você responde pelo que oferece para continuar.'

/** Texto do aceite dos termos e da política, no primeiro passo do onboarding. */
export const ACEITE_DOS_TERMOS =
  'Tenho 18 anos ou mais e li e aceito os Termos de uso e a Política de privacidade do PJ Closer.'
