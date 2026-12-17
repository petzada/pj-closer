import { defineCloudflareConfig } from '@opennextjs/cloudflare'

const config = {
  ...defineCloudflareConfig(),
  // O script `build` do pacote já é o build completo do OpenNext; sem isto ele chamaria a si mesmo.
  buildCommand: 'npx next build',
}

export default config
