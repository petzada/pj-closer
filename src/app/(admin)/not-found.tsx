// Página não encontrada dentro do painel do fundador (conta que não existe em /admin/contas/<id>).
// Fica dentro da casca do painel e sem a assistente: o painel do fundador não tem ilustração (decisão do
// fundador, 10/12/2026). Quem não é o fundador nem chega aqui: o layout responde com a 404 de fora.
import type { Metadata } from 'next'
import Link from 'next/link'
import { CompassIcon } from 'lucide-react'

import { EstadoVazio } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'
import { buttonVariants } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Página não encontrada' }

export default function NaoEncontradaNoPainel() {
  return (
    <Pagina largura="estreita">
      <EstadoVazio
        icone={CompassIcon}
        titulo="Não achamos esta página"
        descricao="O endereço pode estar errado ou o que você procurava não existe mais."
        acao={
          <Link href="/admin" className={buttonVariants()}>
            Voltar ao painel
          </Link>
        }
      />
    </Pagina>
  )
}
