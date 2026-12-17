import {
  BotIcon,
  CircleHelpIcon,
  CircleUserIcon,
  HouseIcon,
  MegaphoneIcon,
  MessageSquareIcon,
  SearchIcon,
  SmartphoneIcon,
  type LucideIcon,
} from 'lucide-react'

export interface ItemDeNavegacao {
  rotulo: string
  href: string
  icone: LucideIcon
  /** Outras rotas que também acendem este item. */
  tambem?: string[]
  /** Aparece na barra de baixo do celular. Os demais ficam na folha "Mais". */
  principal: boolean
}

/**
 * A navegação da área logada. Os quatro principais seguem o caminho do usuário: ver o resultado,
 * buscar, pôr para rodar, conversar. O funil é um modo de ver as conversas (/funil), por isso não
 * tem item próprio. "Buscar" é a entrada das duas buscas: a escolha entre o Google Maps e as
 * empresas recém-abertas (/empresas-novas) fica na tela, não no menu.
 *
 * Os demais estão na ordem da folha "Mais" do celular: Agente, Conta, Número e Suporte. No
 * computador, Agente e Número entram no menu da barra lateral, logo abaixo de "Conversas"; no pé
 * dela ficam o Suporte e a conta (o menu do usuário).
 */
export const NAVEGACAO: ItemDeNavegacao[] = [
  { rotulo: 'Início', href: '/inicio', icone: HouseIcon, principal: true },
  {
    rotulo: 'Buscar',
    href: '/buscar',
    icone: SearchIcon,
    tambem: ['/empresas-novas'],
    principal: true,
  },
  { rotulo: 'Campanhas', href: '/campanhas', icone: MegaphoneIcon, principal: true },
  {
    rotulo: 'Conversas',
    href: '/conversas',
    icone: MessageSquareIcon,
    tambem: ['/funil'],
    principal: true,
  },
  // O agente de IA: instruções, qualificação e aprovação das 20 primeiras (E5).
  { rotulo: 'Agente', href: '/agente', icone: BotIcon, principal: false },
  { rotulo: 'Conta', href: '/conta', icone: CircleUserIcon, principal: false },
  { rotulo: 'Número', href: '/numero', icone: SmartphoneIcon, principal: false },
  // A tela de suporte (o chat e as dúvidas comuns) mora em /ajuda.
  { rotulo: 'Suporte', href: '/ajuda', icone: CircleHelpIcon, principal: false },
]

/** Os itens principais: os quatro da barra de baixo. */
export function itensPrincipais(): ItemDeNavegacao[] {
  return NAVEGACAO.filter((item) => item.principal)
}

/**
 * O menu da barra lateral do computador: os principais e, logo abaixo deles, "Agente" e "Número"
 * (decisão do fundador, 11/12/2026). O Suporte fica no pé da barra.
 */
export function itensDaLateral(): ItemDeNavegacao[] {
  const abaixo = NAVEGACAO.filter((item) => ['/agente', '/numero'].includes(item.href))
  return [...itensPrincipais(), ...abaixo]
}

function dentroDe(caminho: string, rota: string) {
  return caminho === rota || caminho.startsWith(`${rota}/`)
}

/** Diz se o item deve aparecer aceso no endereço atual. */
export function itemEstaAtivo(item: ItemDeNavegacao, caminho: string) {
  return [item.href, ...(item.tambem ?? [])].some((rota) => dentroDe(caminho, rota))
}

/** Quantas conversas esperam o usuário, do jeito que o selo mostra: até 99, depois "99+". */
export function textoDoSelo(quantidade: number) {
  return quantidade > 99 ? '99+' : String(quantidade)
}
