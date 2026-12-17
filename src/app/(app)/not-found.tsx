// Página não encontrada dentro da área logada (endereço de campanha ou guia que não existe, tela
// desligada). Fica dentro da casca, sem repetir a marca, com a volta ao início e a saída para o
// Suporte: a de fora (`src/app/not-found.tsx`) é uma tela avulsa, com o logo próprio.
import type { Metadata } from 'next'
import Link from 'next/link'

import { EstadoVazio } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'
import { LINK_DO_SUPORTE } from '@/components/base/suporte'
import { buttonVariants } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Página não encontrada' }

export default function NaoEncontradaNaAreaLogada() {
  return (
    <Pagina largura="estreita">
      <EstadoVazio
        ilustracao="espiando"
        titulo="Não achamos esta página"
        descricao="O endereço pode estar errado ou a página mudou de lugar. Nada foi perdido: é só voltar."
        acao={
          <>
            <Link href="/inicio" className={buttonVariants()}>
              Voltar para o início
            </Link>
            {/* `#suporte` abre o chat (o chat intercepta o link). */}
            <a href={LINK_DO_SUPORTE} className={buttonVariants({ variant: 'link' })}>
              Falar com o suporte
            </a>
          </>
        }
      />
    </Pagina>
  )
}
