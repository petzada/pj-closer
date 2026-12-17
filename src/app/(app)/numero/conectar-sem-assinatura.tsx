import Link from 'next/link'

import { buttonVariants } from '@/components/ui/button'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'

/**
 * "Conectar meu WhatsApp" para quem ainda não assina: leva a `/assinar`. A conexão no provedor só
 * é criada depois do pagamento. O risco do número fica nos Termos (decisão do fundador, 27/11/2026),
 * não nas telas.
 */
export function ConectarSemAssinatura() {
  return (
    <Link href={ROTA_DE_ASSINATURA} className={buttonVariants({ className: 'w-full' })}>
      Conectar meu WhatsApp
    </Link>
  )
}
