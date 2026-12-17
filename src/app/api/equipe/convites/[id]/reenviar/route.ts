// POST /api/equipe/convites/<id>/reenviar: link novo e mais 7 dias (RF3, E1.3). Só o gestor; o id
// vem da URL, mas o repositório só acha convite da conta da sessão. Contrato em
// `../../../_lib/tratadores.ts`.
import { comGestor } from '@/lib/sessao'
import { dependenciasDoConvite } from '../../../_lib/dependencias'
import { reenviar } from '../../../_lib/tratadores'

type Contexto = { params: Promise<{ id: string }> }

export const POST = comGestor<Contexto>(
  async (_requisicao, sessao, { params }) =>
    reenviar((await params).id, dependenciasDoConvite(sessao)),
  'login',
)
