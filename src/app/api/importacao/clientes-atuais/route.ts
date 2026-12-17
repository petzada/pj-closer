// Clientes atuais (RF13): só o gestor, com a conta pronta (o padrão das guardas). Não exige
// assinatura ativa: tirar alguém da abordagem nunca deve ficar travado.
import { comContaPronta } from '@/lib/sessao'
import { importarOsClientesAtuais, listarClientesAtuais, removerOClienteAtual } from './tratadores'

export const GET = comContaPronta((requisicao, { contaId, ambiente }) =>
  listarClientesAtuais(requisicao, { d1: ambiente.DB, contaId }),
)

export const POST = comContaPronta((requisicao, { contaId, ambiente }) =>
  importarOsClientesAtuais(requisicao, { d1: ambiente.DB, contaId }),
)

export const DELETE = comContaPronta((requisicao, { contaId, ambiente }) =>
  removerOClienteAtual(requisicao, { d1: ambiente.DB, contaId }),
)
