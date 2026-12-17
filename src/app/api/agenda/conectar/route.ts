// GET /api/agenda/conectar?voltar=/caminho: começa o OAuth do Google Agenda do usuário da sessão
// (`ROTA_PARA_CONECTAR_A_AGENDA`, E6 → E1 e E2). Gestor e responsável conectam a própria agenda.
import { comConta } from '@/lib/sessao'
import { conectar } from '../_lib/tratadores'

export const dynamic = 'force-dynamic'

export const GET = comConta(conectar, { papeis: ['gestor', 'responsavel'] })
