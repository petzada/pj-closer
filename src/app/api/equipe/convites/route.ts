// POST /api/equipe/convites `{ email }`: o gestor convida um responsável (RF3, E1.3). Só o gestor,
// com login (`comGestor`, nível `login`: o onboarding também convida para conectar a agenda).
// Contrato em `../_lib/tratadores.ts`.
import { comGestor } from '@/lib/sessao'
import { dependenciasDoConvite } from '../_lib/dependencias'
import { convidar } from '../_lib/tratadores'

export const POST = comGestor(
  (requisicao, sessao) => convidar(requisicao, dependenciasDoConvite(sessao)),
  'login',
)
