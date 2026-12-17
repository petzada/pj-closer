'use client'

// A fonte da busca: o seletor de duas posições no topo de Buscar (DESIGN.md, enquete 9). Google
// Maps mora em `/buscar` e as recém-abertas em `/empresas-novas`: cada fonte tem a sua tela, a sua
// cota e as suas buscas anteriores, então trocar de posição troca de página. Só aparece com a
// chave `receita_ligada` ligada (R7.9). Trocar a fonte nunca dispara busca.
import { useRouter } from 'next/navigation'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export type FonteDaTela = 'google' | 'receita'

const FONTES: { id: FonteDaTela; rotulo: string; href: string }[] = [
  { id: 'google', rotulo: 'Google Maps', href: '/buscar' },
  { id: 'receita', rotulo: 'Recém-abertas', href: '/empresas-novas' },
]

export function FonteDaBusca({ atual, className }: { atual: FonteDaTela; className?: string }) {
  const router = useRouter()
  return (
    <Tabs
      value={atual}
      onValueChange={(nova) => {
        const destino = FONTES.find((fonte) => fonte.id === nova)
        if (destino && destino.id !== atual) router.push(destino.href)
      }}
      className={className}
    >
      <TabsList aria-label="Onde buscar" className="grid w-full grid-cols-2 sm:w-full">
        {FONTES.map((fonte) => (
          <TabsTrigger key={fonte.id} value={fonte.id} className="px-2 sm:flex-1">
            {fonte.rotulo}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
