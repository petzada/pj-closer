'use client'

// O botão "Ações" da conta no painel (`design/telas/admin-novo.html`, quadros 14 a 16): um menu só
// com o lado que vale agora (pausar ou retomar, dar ou encerrar o trial, isentar ou tirar, marcar
// ou desmarcar teste, liberar vaga) e, separadas no fim e em vermelho, as sem volta (remover uma
// vaga liberada, reembolsar). Cada item abre a mesma janela de confirmação de antes (`acoes.tsx`):
// as regras e as rotas não mudam.
import { useState } from 'react'
import { ChevronDownIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { MotivoDePausa } from '@shared/contratos/campanha'
import {
  AcoesDeEnvio,
  AcoesDeIsencao,
  AcoesDeReembolso,
  AcoesDeTrial,
  LiberarVaga,
  MarcarTeste,
  RemoverVaga,
  type AlvoDoReembolso,
} from './acoes'

export interface AcoesDaConta {
  contaId: string
  nome: string
  pausa: { motivo: MotivoDePausa | null } | null
  /** Trial: dar, dar outro ou encerrar (`null` quando não cabe: pagante, isenta ou fundador). */
  trial: { trialAte: number | null; agora: number } | null
  /** Isenção: isentar ou tirar (`null` quando não cabe). */
  isencao: {
    isenta: boolean
    pedidoQueVolta: { canceladaEm: number; apagarEm: number } | null
  } | null
  /** Marcar ou desmarcar teste (`null` na conta do fundador). */
  teste: boolean | null
  /** Há vaga livre para liberar sem cobrança. */
  podeLiberarVaga: boolean
  /** Vagas liberadas pelo fundador que ainda ocupam vaga (dá para remover). */
  vagasLiberadas: { adicionalId: string; nome: string }[]
  /** O que dá para reembolsar (vazio: sem pagamento para devolver). */
  alvosDoReembolso: AlvoDoReembolso[]
}

function rotuloDoEnvio(pausa: AcoesDaConta['pausa']): string {
  if (pausa === null) return 'Pausar envios'
  return pausa.motivo === 'administracao' ? 'Retomar envios' : 'Pausar pela administração'
}

function rotuloDoTrial(trial: NonNullable<AcoesDaConta['trial']>): string {
  if (trial.trialAte !== null && trial.trialAte > trial.agora) return 'Encerrar trial'
  return trial.trialAte !== null ? 'Dar outro trial' : 'Dar trial'
}

export function MenuDeAcoes({ acoes }: { acoes: AcoesDaConta }) {
  const [aberta, setAberta] = useState<string | null>(null)
  const controle = (chave: string) => ({
    aberta: aberta === chave,
    aoMudar: (abrir: boolean) => setAberta(abrir ? chave : null),
  })
  const reembolsavel = acoes.alvosDoReembolso.some((alvo) => alvo.valor !== null)
  const semVolta = acoes.vagasLiberadas.length > 0 || reembolsavel

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" />}>
          Ações
          <ChevronDownIcon aria-hidden className="size-[18px]" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[300px] rounded-[20px] p-2">
          <DropdownMenuItem onClick={() => setAberta('envio')}>
            {rotuloDoEnvio(acoes.pausa)}
          </DropdownMenuItem>
          {acoes.trial ? (
            <DropdownMenuItem onClick={() => setAberta('trial')}>
              {rotuloDoTrial(acoes.trial)}
            </DropdownMenuItem>
          ) : null}
          {acoes.isencao ? (
            <DropdownMenuItem onClick={() => setAberta('isencao')}>
              {acoes.isencao.isenta ? 'Tirar a isenção' : 'Isentar da cobrança'}
            </DropdownMenuItem>
          ) : null}
          {acoes.teste !== null ? (
            <DropdownMenuItem onClick={() => setAberta('teste')}>
              {acoes.teste ? 'Desmarcar teste' : 'Marcar como teste'}
            </DropdownMenuItem>
          ) : null}
          {acoes.podeLiberarVaga ? (
            <DropdownMenuItem onClick={() => setAberta('vaga')}>
              Liberar vaga sem cobrança
            </DropdownMenuItem>
          ) : null}
          {semVolta ? <DropdownMenuSeparator /> : null}
          {acoes.vagasLiberadas.map((vaga) => (
            <DropdownMenuItem
              key={vaga.adicionalId}
              variant="destructive"
              onClick={() => setAberta(`remover:${vaga.adicionalId}`)}
            >
              {acoes.vagasLiberadas.length === 1
                ? 'Remover vaga'
                : `Remover a vaga de ${vaga.nome}`}
            </DropdownMenuItem>
          ))}
          {reembolsavel ? (
            <DropdownMenuItem variant="destructive" onClick={() => setAberta('reembolso')}>
              Reembolsar
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <AcoesDeEnvio
        contaId={acoes.contaId}
        nome={acoes.nome}
        pausa={acoes.pausa}
        controle={controle('envio')}
      />
      {acoes.trial ? (
        <AcoesDeTrial
          contaId={acoes.contaId}
          nome={acoes.nome}
          trialAte={acoes.trial.trialAte}
          agora={acoes.trial.agora}
          controle={controle('trial')}
        />
      ) : null}
      {acoes.isencao ? (
        <AcoesDeIsencao
          contaId={acoes.contaId}
          nome={acoes.nome}
          isenta={acoes.isencao.isenta}
          pedidoQueVolta={acoes.isencao.pedidoQueVolta}
          controle={controle('isencao')}
        />
      ) : null}
      {acoes.teste !== null ? (
        <MarcarTeste
          contaId={acoes.contaId}
          nome={acoes.nome}
          teste={acoes.teste}
          controle={controle('teste')}
        />
      ) : null}
      {acoes.podeLiberarVaga ? (
        <LiberarVaga
          contaId={acoes.contaId}
          nome={acoes.nome}
          noTeto={false}
          controle={controle('vaga')}
        />
      ) : null}
      {acoes.vagasLiberadas.map((vaga) => (
        <RemoverVaga
          key={vaga.adicionalId}
          contaId={acoes.contaId}
          adicionalId={vaga.adicionalId}
          nome={vaga.nome}
          controle={controle(`remover:${vaga.adicionalId}`)}
        />
      ))}
      {reembolsavel ? (
        <AcoesDeReembolso
          contaId={acoes.contaId}
          alvos={acoes.alvosDoReembolso}
          justificativaObrigatoria
          controle={controle('reembolso')}
        />
      ) : null}
    </>
  )
}
