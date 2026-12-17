// Quem abre o PJ Closer por um anúncio cai no navegador embutido do Instagram ou do Facebook, e o
// Google recusa o login ali dentro (erro "disallowed_useragent"). A tela de entrar reconhece esses
// navegadores pelo user agent e pede para abrir no navegador do aparelho.

export type AppComNavegadorEmbutido = 'Instagram' | 'Facebook'

/** O aplicativo dono do navegador embutido, ou `null` num navegador comum. */
export function navegadorEmbutido(
  userAgent: string | null | undefined,
): AppComNavegadorEmbutido | null {
  if (!userAgent) return null
  if (/\bInstagram\b/i.test(userAgent)) return 'Instagram'
  // Facebook e Messenger: "[FBAN/FBIOS;FBAV/...]" no iPhone, "[FB_IAB/FB4A;FBAV/...]" no Android.
  if (/FBAN\/|FBAV\/|FB_IAB\//.test(userAgent)) return 'Facebook'
  return null
}
