// POST /api/onboarding/site: lê o site (ou recebe as perguntas curtas), a IA propõe o perfil e ele
// fica gravado para a pessoa conferir (RF4, E2.1). Contrato em `../_lib/perfil-do-site.ts`.
import { comConta } from '@/lib/sessao'
import { dependenciasDaMontagem, montarPerfilPeloSite } from '../_lib/perfil-do-site'

export const POST = comConta((requisicao, sessao) =>
  montarPerfilPeloSite(requisicao, dependenciasDaMontagem(requisicao, sessao)),
)
