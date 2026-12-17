// GET /api/onboarding/proposta: o perfil proposto pela IA. PUT: "Está certo", com as correções da
// pessoa (RF4, E2.1). Contrato em `../_lib/perfil-do-site.ts`.
import { comConta } from '@/lib/sessao'
import {
  confirmarPerfilProposto,
  dependenciasDaMontagem,
  lerPerfilProposto,
} from '../_lib/perfil-do-site'

export const GET = comConta((requisicao, sessao) =>
  lerPerfilProposto(dependenciasDaMontagem(requisicao, sessao)),
)

export const PUT = comConta((requisicao, sessao) =>
  confirmarPerfilProposto(requisicao, dependenciasDaMontagem(requisicao, sessao)),
)
