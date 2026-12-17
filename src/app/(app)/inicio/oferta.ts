// A oferta de mais um vendedor no Início (seção 16; prancha 11 de docs/telas/vendedores). Só
// constantes: o servidor decide se o cartão aparece e o navegador grava o "Agora não".

/** Cookie que tira o cartão da oferta do Início depois de "Agora não". Não é segredo. */
export const COOKIE_DA_OFERTA = 'pj_closer_oferta_vendedor'

/** Por quantos dias o "Agora não" tira o cartão. */
export const DIAS_SEM_A_OFERTA = 30

/** A página de contratar mais um vendedor (a mesma da folha "Seus vendedores" e da Conta). */
export { ROTA_DE_CONTRATAR as ROTA_DE_CONTRATAR_VENDEDOR } from '@/lib/vendedores'
