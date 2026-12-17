// Recursos e variáveis do Worker "pj-closer-web" (ver wrangler.jsonc). O OpenNext lê esta interface
// global em `getCloudflareContext().env`. A lista em si fica em `shared/contratos/ambiente.ts`.
import type { Fetcher } from '@cloudflare/workers-types'
import type { AmbienteDaInterface } from './shared/contratos/ambiente'

declare global {
  interface CloudflareEnv extends AmbienteDaInterface {
    ASSETS: Fetcher
  }
}

export {}
