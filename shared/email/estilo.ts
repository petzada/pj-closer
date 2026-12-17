// Cores, fonte e formas dos e-mails: as do redesign de 10/12/2026 (`design/telas/emails.html` e as
// peças `.em`, `.eh`, `.eb`, `.ef` de `design/telas/app.css`), em hex, porque cliente de e-mail não
// entende OKLCH nem variável de CSS. Valem para o modelo único (`./modelo-html.ts`).
//
// Papéis: fundo claro, cartão branco, faixa petróleo com a assistente no topo, botão de ouro nos avisos
// comuns e, quando o envio parou ou o dinheiro não passou, selo vermelho e botão escuro.

export const CORES_DO_EMAIL = {
  /** Fundo da página (`--d-canvas`). */
  fundo: '#e9ebe8',
  cartao: '#ffffff',
  /** Petróleo escuro (`--d-ink`): faixa do topo, título, texto e o botão escuro. */
  tinta: '#0c2226',
  /** Texto de apoio (`--d-muted`): o rodapé. */
  apoio: '#5d6f70',
  /** Cinza suave (`--d-soft`): o bloco de destaque. */
  suave: '#dfe3e0',
  /** Ouro da marca: `oklch(0.82 0.155 84)`. */
  ouro: '#f3ba32',
  /** O mesmo ouro mais escuro (`oklch(0.74 0.145 84)`): só a linha entre os números do bloco. */
  ouroEscuro: '#d6a21e',
  /** Texto sobre o ouro (`--site-on-gold`). */
  textoNoOuro: '#1b2a2c',
  /** Vermelho (`--d-red`): só o selo do que parou. */
  vermelho: '#d9574a',
  branco: '#ffffff',
} as const

/** Fonte do aparelho: cliente de e-mail não carrega fonte de fora (e o e-mail não troca de fonte). */
export const FONTE_DO_EMAIL =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"

/** Largura do cartão (px) no computador; no celular ele ocupa a tela. */
export const LARGURA_PX = 600
/** Canto do cartão e da faixa do topo (px). Botão e selo são pílula. */
export const CANTO_PX = 28
/** Canto dos blocos dentro do cartão (números e destaque). */
export const CANTO_DO_BLOCO_PX = 24
export const PILULA = '999px'

/**
 * Endereço público e fixo das imagens da assistente dos e-mails (PNG pequeno, porque muito cliente de
 * e-mail não mostra WebP). Sempre o domínio de produção: o e-mail fica na caixa de entrada por
 * anos e o dev fica atrás do Cloudflare Access.
 */
export const ENDERECO_DA_ILUSTRACAO = 'https://pjcloser.com/ilustracao/email'

/** As poses da assistente que os e-mails usam, com a altura (px) para 46 px de largura. */
export const POSES_DA_ILUSTRACAO = {
  /** Avisos comuns. */
  espiando: 28,
  /** Envio parado ou dinheiro que não passou. */
  preocupada: 35,
  /** E-mails em nome do Marcio. */
  curiosa: 48,
} as const
export type PoseDaIlustracao = keyof typeof POSES_DA_ILUSTRACAO
export const LARGURA_DA_ILUSTRACAO_PX = 46
