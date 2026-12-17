'use client'

import { useId } from 'react'

import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import {
  MOTIVOS_DE_SAIDA,
  ROTULOS_DOS_MOTIVOS_DE_SAIDA,
  type MotivoDeSaida,
} from '@shared/contratos/assinatura'

/**
 * Lista com os motivos de saída (opções fixas), sempre opcional: a primeira opção é "não dizer".
 * Usada na janela de cancelamento da conta e no reembolso do painel.
 */
export function CampoDoMotivo({
  rotulo,
  valor,
  aoMudar,
  disabled,
}: {
  rotulo: string
  valor: MotivoDeSaida | ''
  aoMudar: (valor: MotivoDeSaida | '') => void
  disabled?: boolean
}) {
  const campo = useId()
  return (
    <div>
      <Label htmlFor={campo}>{rotulo}</Label>
      <Select
        id={campo}
        value={valor}
        disabled={disabled}
        onChange={(evento) => aoMudar(evento.target.value as MotivoDeSaida | '')}
        className="mt-1.5"
      >
        <option value="">Prefiro não dizer</option>
        {MOTIVOS_DE_SAIDA.map((motivo) => (
          <option key={motivo} value={motivo}>
            {ROTULOS_DOS_MOTIVOS_DE_SAIDA[motivo]}
          </option>
        ))}
      </Select>
    </div>
  )
}
