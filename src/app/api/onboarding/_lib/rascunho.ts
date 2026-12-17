// Chaves internas guardadas junto das respostas da entrevista (`perfis_dos_vendedores.respostas`, um
// objeto de texto para texto). O esquema não tem coluna para elas:
//
// - `_rascunho`: o último texto que a IA redigiu e o usuário ainda não confirmou;
// - `_previa`: a prévia do onboarding (busca curta e primeira mensagem), em JSON (`previa.ts`).
//
// Nenhuma das duas é identificador de pergunta. Toda leitura das respostas passa por `semRascunho`
// antes de ir para a tela, para a validação ou para a IA; toda gravação feita no onboarding leva a
// prévia junto (`soAPrevia`), para editar uma resposta não apagar a prévia já feita. Arquivo puro.
import type { RespostasDaEntrevista } from '@shared/agente/entrevista'

/** Chave reservada dentro de `respostas`. Não é pergunta: não renomeie sem migrar os dados. */
export const RASCUNHO_DO_PERFIL = '_rascunho'
/** Chave reservada da prévia do onboarding. Não renomeie sem migrar os dados. */
export const PREVIA_DO_ONBOARDING = '_previa'

/** As respostas como a entrevista as conhece, sem as chaves internas. */
export function semRascunho(respostas: Record<string, string>): RespostasDaEntrevista {
  const limpas: Record<string, string> = { ...respostas }
  delete limpas[RASCUNHO_DO_PERFIL]
  delete limpas[PREVIA_DO_ONBOARDING]
  return limpas
}

/** Só a prévia guardada (ou nada), para levar junto numa nova gravação das respostas. */
export function soAPrevia(respostas: Record<string, string>): Record<string, string> {
  const previa = respostas[PREVIA_DO_ONBOARDING]
  return previa ? { [PREVIA_DO_ONBOARDING]: previa } : {}
}

/**
 * As respostas com o rascunho guardado junto. Texto vazio ou `null` tira o rascunho. A prévia que
 * vier em `respostas` é mantida.
 */
export function comRascunho(
  respostas: Record<string, string>,
  rascunho: string | null,
): Record<string, string> {
  const limpas: Record<string, string> = { ...semRascunho(respostas), ...soAPrevia(respostas) }
  return rascunho?.trim() ? { ...limpas, [RASCUNHO_DO_PERFIL]: rascunho.trim() } : limpas
}
