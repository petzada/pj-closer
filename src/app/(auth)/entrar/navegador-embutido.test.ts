import { describe, expect, it } from 'vitest'

import { navegadorEmbutido } from './navegador-embutido'

describe('navegador embutido', () => {
  it('reconhece o Instagram e o Facebook, no Android e no iPhone', () => {
    expect(
      navegadorEmbutido(
        'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 Instagram 359.0.0.59.89 Android (34/14; 450dpi)',
      ),
    ).toBe('Instagram')
    expect(
      navegadorEmbutido(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 [FBAN/FBIOS;FBAV/489.0.0.61.109;FBBV/1;FBDV/iPhone15,2]',
      ),
    ).toBe('Facebook')
    expect(
      navegadorEmbutido(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.50.80;]',
      ),
    ).toBe('Facebook')
  })

  it('navegador comum (ou sem user agent) entra normalmente', () => {
    expect(
      navegadorEmbutido(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      ),
    ).toBeNull()
    expect(
      navegadorEmbutido(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      ),
    ).toBeNull()
    expect(navegadorEmbutido(null)).toBeNull()
  })
})
