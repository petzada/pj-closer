import type { Metadata } from 'next'
import Link from 'next/link'

import { EstadoVazio } from '@/components/base/estados'
import { TelaCentral } from '@/components/base/tela-central'
import { buttonVariants } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Página não encontrada' }

export default function NaoEncontrada() {
  return (
    <TelaCentral>
      <EstadoVazio
        ilustracao="espiando"
        titulo={<span className="text-2xl">Não achamos esta página</span>}
        descricao="O endereço pode estar errado ou a página mudou de lugar. Nada foi perdido: é só voltar."
        acao={
          <Link href="/" className={buttonVariants({ size: 'lg' })}>
            Voltar para o início
          </Link>
        }
      />
    </TelaCentral>
  )
}
