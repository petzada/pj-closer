// Tela Equipe (RF2, RF3, E1.3; `design/telas/equipe.html`, quadros 01, 04 e 06): quem está na conta,
// o papel, a agenda do responsável e os convites pendentes com "Reenviar". Só o gestor. O quadro
// "Roleta" (03) é do E7 (`./roleta/`).
import type { Metadata } from 'next'
import Link from 'next/link'

import { EstadoVazio } from '@/components/base/estados'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { buttonVariants } from '@/components/ui/button'
import { exigirGestor } from '@/lib/sessao'
import { lerEquipe } from '@shared/conta/equipe'
import { ListaDaEquipe } from './lista'

export const metadata: Metadata = { title: 'Equipe' }

export default async function Equipe() {
  const { ambiente, contaId } = await exigirGestor({ voltar: '/equipe' })
  const equipe = await lerEquipe(ambiente.DB, contaId)
  const convidar = (
    <Link href="/equipe/convidar" className={buttonVariants()}>
      Convidar
    </Link>
  )
  const soOGestor = equipe.every((membro) => membro.papel === 'gestor')

  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina titulo="Equipe" acoes={soOGestor ? null : convidar} />
      {soOGestor ? (
        <div className="border-border rounded-xl border">
          <EstadoVazio
            titulo="Só você por enquanto"
            descricao="As reuniões caem na sua agenda. Convide quem vai atender."
            acao={convidar}
          />
        </div>
      ) : (
        <ListaDaEquipe membros={equipe} />
      )}
      <p className="text-muted-foreground mt-4 text-base">
        Usuários incluídos no plano. Você não paga por pessoa.
      </p>
    </Pagina>
  )
}
