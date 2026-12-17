'use client'
// "Buscar mais empresas sozinho" (#675, design/telas/fila-automatica.html, quadros 01 a 03): o
// interruptor do reabastecimento automático da fila. Na criação, ligado por padrão; na campanha,
// num cartão abaixo do resumo, que grava na hora pela rota da campanha.
import { useId, useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { avisar } from '@/components/base/aviso'
import { mensagemDoErro, pedir } from '@/app/(app)/buscar/pedir'

const TITULO = 'Buscar mais empresas sozinho'

function doNicho(nicho: string, cidade: string): string {
  return `empresas de ${nicho.trim().toLocaleLowerCase('pt-BR')} em ${cidade.trim()}`
}

export function apoioDaBuscaAutomatica(
  ligada: boolean,
  nicho: string,
  cidade: string,
  na: 'criacao' | 'campanha',
): string {
  if (na === 'criacao') {
    return `Quando a fila acabar, o PJ Closer busca mais ${doNicho(nicho, cidade)} e depois nas cidades vizinhas, dentro da sua cota.`
  }
  return ligada
    ? `Busca mais ${doNicho(nicho, cidade)} e, quando acabarem, nas cidades vizinhas.`
    : 'Desligado. Quando a fila acabar, o vendedor para até você buscar mais.'
}

/** A linha com o interruptor (título, apoio e o botão à direita). */
export function ChaveDaBuscaAutomatica({
  ligada,
  aoMudar,
  nicho,
  cidade,
  na,
  desligada = false,
}: {
  ligada: boolean
  aoMudar: (ligada: boolean) => void
  nicho: string
  cidade: string
  na: 'criacao' | 'campanha'
  desligada?: boolean
}) {
  const id = useId()
  const idDoApoio = useId()
  return (
    <div className="flex min-h-11 items-start gap-3.5">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="leading-snug font-bold">
          {TITULO}
        </label>
        <p id={idDoApoio} className="text-muted-foreground mt-0.5 text-sm">
          {apoioDaBuscaAutomatica(ligada, nicho, cidade, na)}
        </p>
      </div>
      <Switch
        id={id}
        checked={ligada}
        disabled={desligada}
        aria-describedby={idDoApoio}
        onCheckedChange={(valor) => aoMudar(valor)}
      />
    </div>
  )
}

/** O cartão da campanha (quadros 02 e 03): grava na hora e desfaz se a rota recusar. */
export function CartaoDaBuscaAutomatica({
  campanhaId,
  ligadaNoInicio,
  nicho,
  cidade,
  trouxe,
}: {
  campanhaId: string
  ligadaNoInicio: boolean
  nicho: string
  cidade: string
  /** Empresas que o automático já pôs nesta campanha (0: a linha não aparece). */
  trouxe: number
}) {
  const [ligada, setLigada] = useState(ligadaNoInicio)
  const [trabalhando, setTrabalhando] = useState(false)

  async function mudar(valor: boolean) {
    setLigada(valor)
    setTrabalhando(true)
    try {
      await pedir(`/api/campanhas/${campanhaId}/reabastecimento`, {
        metodo: 'PUT',
        corpo: { ligado: valor },
      })
      avisar.sucesso(valor ? 'Busca automática ligada.' : 'Busca automática desligada.')
    } catch (erro) {
      setLigada(!valor)
      avisar.erro(mensagemDoErro(erro))
    } finally {
      setTrabalhando(false)
    }
  }

  return (
    <section
      id="busca-automatica"
      className="bg-card border-border mt-4 scroll-mt-20 rounded-[20px] border p-[18px]"
    >
      <ChaveDaBuscaAutomatica
        ligada={ligada}
        aoMudar={mudar}
        nicho={nicho}
        cidade={cidade}
        na="campanha"
        desligada={trabalhando}
      />
      {ligada && trouxe > 0 ? (
        <p className="text-muted-foreground mt-1 flex items-center gap-1.5 text-sm">
          <span aria-hidden="true" className="bg-sinal-verde size-2 rounded-full" />
          {trouxe === 1 ? 'Já trouxe 1 empresa' : `Já trouxe ${trouxe} empresas`}
        </p>
      ) : null}
    </section>
  )
}
