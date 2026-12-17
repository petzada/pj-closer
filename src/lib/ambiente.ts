import 'server-only'
import { getCloudflareContext } from '@opennextjs/cloudflare'

export type Ambiente = CloudflareEnv

/** Recursos e variáveis do Worker da interface (D1, fila de avisos, segredos). Só no servidor. */
export function ambiente(): Ambiente {
  return getCloudflareContext().env
}
