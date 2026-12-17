'use client'

// Câmbio do custo (reais por dólar), mudado pelo fundador sem deploy (`/api/admin/cambio`).
import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'

import { avisar } from '@/components/base/aviso'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function FormularioDoCambio({
  valor,
  minimo,
  maximo,
}: {
  valor: number
  minimo: number
  maximo: number
}) {
  const router = useRouter()
  const [texto, setTexto] = useState(String(valor).replace('.', ','))
  const [gravando, setGravando] = useState(false)

  async function gravar(evento: FormEvent) {
    evento.preventDefault()
    const numero = Number(texto.trim().replace(',', '.'))
    if (!Number.isFinite(numero) || numero < minimo || numero > maximo) {
      avisar.erro('Câmbio inválido.', `Use um valor entre ${minimo} e ${maximo}.`)
      return
    }
    setGravando(true)
    let falha: string | null = null
    try {
      const resposta = await fetch('/api/admin/cambio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ valor: numero }),
      })
      if (!resposta.ok) {
        const lido = (await resposta.json().catch(() => null)) as { erro?: string } | null
        falha = lido?.erro ?? 'Tente de novo em instantes.'
      }
    } catch {
      falha = 'Confira sua internet e tente de novo.'
    }
    setGravando(false)
    if (falha) {
      avisar.erro('O câmbio não mudou.', falha)
      return
    }
    avisar.sucesso('Câmbio gravado.', 'O custo de todos os meses já usa o valor novo.')
    router.refresh()
  }

  return (
    <form onSubmit={gravar} className="flex flex-wrap items-end gap-2">
      <div className="grid gap-1.5">
        <Label htmlFor="cambio">Câmbio (reais por dólar)</Label>
        <Input
          id="cambio"
          inputMode="decimal"
          autoComplete="off"
          className="w-32"
          value={texto}
          onChange={(evento) => setTexto(evento.target.value)}
        />
      </div>
      <Button type="submit" variant="outline" disabled={gravando}>
        {gravando ? 'Gravando...' : 'Gravar câmbio'}
      </Button>
    </form>
  )
}
