// Campanhas para quem ainda não assina (novo onboarding, 26/11/2026): a campanha montada no fim do
// onboarding, com "Iniciar campanha", que leva ao número (aviso de risco e aceite) e, de lá, à
// assinatura. Nada aqui muda a campanha: pausar, reordenar e buscar mais exigem assinatura.
import Link from 'next/link'
import { MegaphoneIcon } from 'lucide-react'

import { estiloPorId } from '@shared/agente/estilos'
import type { CampanhaNaTela } from '@/app/api/busca/tipos'
import { EstadoVazio } from '@/components/base/estados'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'

export function CampanhasSemAssinatura({ campanhas }: { campanhas: CampanhaNaTela[] }) {
  if (campanhas.length === 0) {
    return (
      <EstadoVazio
        icone={MegaphoneIcon}
        titulo="Você ainda não tem campanhas"
        descricao="Assine o PJ Closer para buscar empresas e montar a sua primeira campanha."
        acao={
          <Link href={ROTA_DE_ASSINATURA} className={buttonVariants()}>
            Assinar o PJ Closer
          </Link>
        }
      />
    )
  }
  return (
    <ul className="grid max-w-2xl gap-2">
      {campanhas.map((campanha) => (
        <li key={campanha.id} className={cardVariants()}>
          <Badge variant="neutro">
            {campanha.emFoco ? 'Em foco · Pronta para iniciar' : 'Pronta para iniciar'}
          </Badge>
          <h2 className="mt-2 text-xl font-extrabold wrap-anywhere">{campanha.nome}</h2>
          <p className="text-muted-foreground mt-1">
            {campanha.andamento.naFila === 1
              ? '1 empresa pronta'
              : `${campanha.andamento.naFila} empresas prontas`}{' '}
            ·{' '}
            {campanha.mensagemPropria
              ? 'Primeira mensagem escrita por você'
              : `Estilo ${estiloPorId(campanha.estilo).nome.toLowerCase()}`}
          </p>
          <Link href="/numero" className={buttonVariants({ className: 'mt-4 w-full sm:w-auto' })}>
            Iniciar campanha
          </Link>
        </li>
      ))}
    </ul>
  )
}
