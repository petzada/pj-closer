// /manifest.webmanifest: nome, cores e ícones do PJ Closer para "adicionar à tela inicial". A cor
// do tema é a mesma do `viewport` do layout raiz.
// TODO(M0.5): os ícones (`/icone-192.png` e `/icone-512.png`) chegam com a marca.
import type { MetadataRoute } from 'next'

const COR_DO_TEMA = '#fefefe'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'PJ Closer',
    short_name: 'PJ Closer',
    description: 'Um vendedor que prospecta por você no WhatsApp.',
    lang: 'pt-BR',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: COR_DO_TEMA,
    background_color: COR_DO_TEMA,
    icons: [],
  }
}
