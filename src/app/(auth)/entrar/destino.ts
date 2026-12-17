// Para onde o login leva depois de entrar. `?destino=/assinar` manda a pessoa pagar logo depois de
// entrar; `?destino=/c/<código>` (link curto do aviso de interessado, aberto com a sessão vencida)
// leva à conversa; `?destino=/convite/<conta>/<token>` volta ao link do convite (E1.3). Só destinos
// da lista valem: nada de endereço livre na URL (redirecionamento aberto). Sem dependência de
// servidor, para ser testado em jsdom.
import { CAMINHO_DO_CONVITE } from '@shared/conta/convite'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'

const DESTINOS_PERMITIDOS: readonly string[] = [ROTA_DE_ASSINATURA]

/** O link curto de uma conversa: `/c/` e um código só de letras e números. */
const LINK_CURTO = /^\/c\/[0-9a-z]{1,32}$/i

/** Endereço do login que, depois de entrar, volta ao link curto da conversa. */
export function loginComLinkCurto(rotaDeLogin: string, codigo: string): string {
  const destino = `/c/${codigo}`
  return LINK_CURTO.test(destino)
    ? `${rotaDeLogin}?destino=${encodeURIComponent(destino)}`
    : rotaDeLogin
}

/** Endereço do login que, depois de entrar, volta ao link do convite (`/convite/<conta>/<token>`). */
export function loginComConvite(rotaDeLogin: string, caminho: string): string {
  return CAMINHO_DO_CONVITE.test(caminho)
    ? `${rotaDeLogin}?destino=${encodeURIComponent(caminho)}`
    : rotaDeLogin
}

/** O destino pedido na URL, se for um dos permitidos; senão `padrao` (o início da área logada). */
export function destinoDoLogin(pedido: string | string[] | undefined, padrao: string): string {
  const valor = Array.isArray(pedido) ? pedido[0] : pedido
  if (!valor) return padrao
  return DESTINOS_PERMITIDOS.includes(valor) ||
    LINK_CURTO.test(valor) ||
    CAMINHO_DO_CONVITE.test(valor)
    ? valor
    : padrao
}
