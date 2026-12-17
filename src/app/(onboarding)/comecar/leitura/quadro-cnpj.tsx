'use client'

// Quadro 01 (CNPJ) e o erro do quadro 09: grava por `PUT /api/conta/cnpj` (E1.1), que confere os
// dígitos e a Receita (empresa ativa) e recusa o CNPJ que já tem conta. Com a empresa achada,
// mostra o cartão de conferência (razão social, cidade e "ativa").
import { useState, type FormEvent } from 'react'

import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import type { CnpjNaTela } from '@/app/api/conta/cnpj/_lib/tratadores'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { TelaDoPasso, TituloDoPasso } from './pecas'

export function QuadroDoCnpj({
  inicial,
  aoConcluir,
}: {
  /** O CNPJ já gravado, formatado, se houver. */
  inicial: string | null
  aoConcluir(): void
}) {
  const [cnpj, setCnpj] = useState(inicial ?? '')
  const [gravado, setGravado] = useState<CnpjNaTela | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  async function continuar(evento: FormEvent) {
    evento.preventDefault()
    if (gravado?.cnpjFormatado === cnpj) {
      aoConcluir()
      return
    }
    setEnviando(true)
    setErro(null)
    try {
      const resposta = await pedir<CnpjNaTela>('/api/conta/cnpj', 'PUT', { cnpj })
      setGravado(resposta)
      if (resposta.cnpjFormatado) setCnpj(resposta.cnpjFormatado)
      // Sem a Receita para conferir, não há cartão a mostrar: segue direto.
      if (!resposta.empresa) aoConcluir()
    } catch (falha) {
      setErro(falha instanceof ErroDoPedido ? falha.message : mensagemDoErro(falha))
    } finally {
      setEnviando(false)
    }
  }

  const empresa = gravado?.empresa
  return (
    <TelaDoPasso quadro="cnpj">
      <TituloDoPasso>Qual é o CNPJ da sua empresa?</TituloDoPasso>
      <form className="grid gap-6" onSubmit={continuar} noValidate>
        <div className="grid gap-2">
          <Label htmlFor="cnpj">CNPJ</Label>
          <Input
            id="cnpj"
            name="cnpj"
            inputMode="numeric"
            autoComplete="off"
            value={cnpj}
            onChange={(evento) => {
              setCnpj(evento.target.value)
              setGravado(null)
              setErro(null)
            }}
            aria-invalid={erro ? true : undefined}
            aria-describedby={erro ? 'cnpj-erro' : undefined}
          />
          {erro ? (
            <p id="cnpj-erro" className="text-destructive text-base">
              {erro}
            </p>
          ) : null}
        </div>
        {empresa ? (
          <div
            className={cn(
              cardVariants({ variante: 'plano', espaco: 'compacto' }),
              'flex items-center justify-between gap-3',
            )}
          >
            <div className="min-w-0">
              <p className="truncate font-bold">{empresa.razaoSocial}</p>
              {empresa.municipio ? (
                <p className="text-muted-foreground">
                  {empresa.municipio}
                  {empresa.uf ? `, ${empresa.uf}` : ''}
                </p>
              ) : null}
            </div>
            <Badge variant="sucesso">ativa</Badge>
          </div>
        ) : null}
        <div>
          <Button type="submit" carregando={enviando && 'Conferindo…'} disabled={!cnpj.trim()}>
            Continuar
          </Button>
        </div>
      </form>
    </TelaDoPasso>
  )
}
