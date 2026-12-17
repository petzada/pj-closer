'use client'

// A lista da Equipe (`equipe.html`, quadro 01): avatar, nome, e-mail ou WhatsApp e os selos. O
// convite pendente (ou vencido) tem "Reenviar".
import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { avisar } from '@/components/base/aviso'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import type { MembroDaEquipe } from '@shared/conta/equipe'
import { formatarTelefone } from '@shared/places/telefone'

function iniciais(membro: MembroDaEquipe): string {
  if (!membro.nome) return '?'
  const partes = membro.nome.trim().split(/\s+/)
  return (
    (partes[0]?.[0] ?? '') + (partes.length > 1 ? (partes.at(-1)?.[0] ?? '') : '')
  ).toLocaleUpperCase('pt-BR')
}

function haQuanto(dias: number | null): string {
  if (dias === null) return 'Convite enviado'
  if (dias <= 0) return 'Convite enviado hoje'
  return dias === 1 ? 'Convite enviado há 1 dia' : `Convite enviado há ${dias} dias`
}

function Linha({ membro }: { membro: MembroDaEquipe }) {
  const router = useRouter()
  const [reenviando, setReenviando] = useState(false)
  const convite = membro.situacao !== 'ativo'

  async function reenviar() {
    setReenviando(true)
    try {
      const { emailEnviado } = await pedir<{ emailEnviado: boolean }>(
        `/api/equipe/convites/${encodeURIComponent(membro.id)}/reenviar`,
        'POST',
      )
      if (emailEnviado) avisar.sucesso('Convite reenviado.', 'Ele vale por mais 7 dias.')
      else avisar.atencao('Convite renovado, mas o e-mail não saiu.', 'Tente reenviar mais tarde.')
      router.refresh()
    } catch (erro) {
      avisar.erro('Não deu para reenviar.', mensagemDoErro(erro))
    } finally {
      setReenviando(false)
    }
  }

  const apoio = convite
    ? membro.situacao === 'convite_vencido'
      ? 'Convite vencido'
      : haQuanto(membro.diasDoConvite)
    : membro.papel === 'responsavel' && membro.whatsapp
      ? formatarTelefone(membro.whatsapp)
      : membro.email

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <span
        aria-hidden="true"
        className={`grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${
          membro.papel === 'gestor' ? 'bg-petroleo text-background' : 'bg-pedra'
        }`}
      >
        {convite ? '?' : iniciais(membro)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">
          {convite ? membro.email : membro.nome || membro.email}
        </p>
        <p className="text-muted-foreground truncate text-base">{apoio}</p>
        {membro.responsavelNaoAvisado ? (
          <p className="text-atencao text-base">A agenda caiu e o responsável não foi avisado.</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {membro.agendaConectada === true && <Badge variant="sucesso">agenda conectada</Badge>}
        {membro.agendaConectada === false && <Badge variant="atencao">agenda desconectada</Badge>}
        {convite ? (
          <>
            <Badge variant={membro.situacao === 'convite_vencido' ? 'perigo' : 'neutro'}>
              {membro.situacao === 'convite_vencido' ? 'convite vencido' : 'convite pendente'}
            </Badge>
            <Button variant="ghost" size="sm" onClick={reenviar} disabled={reenviando}>
              {reenviando ? 'Reenviando…' : 'Reenviar'}
            </Button>
          </>
        ) : (
          <Badge variant={membro.papel === 'gestor' ? 'ouro' : 'neutro'}>
            {membro.papel === 'gestor' ? 'gestor' : 'responsável'}
          </Badge>
        )}
      </div>
    </li>
  )
}

export function ListaDaEquipe({ membros }: { membros: MembroDaEquipe[] }) {
  return (
    <ul className="border-border divide-border divide-y rounded-xl border">
      {membros.map((membro) => (
        <Linha key={membro.id} membro={membro} />
      ))}
    </ul>
  )
}
