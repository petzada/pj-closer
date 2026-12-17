'use client'

// Quadro 03 (perfil gerado): oferta, quem abordar, perguntas e temas proibidos, cada um com
// "Editar" no próprio cartão, e "Está certo" grava tudo por `PUT /api/onboarding/proposta`. O setor
// e o playbook, que a IA também propõe (RF4), ficam no cartão da oferta.
import { useState } from 'react'

import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import type { PerfilNaTela } from '@/app/api/onboarding/_lib/perfil-do-site'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO } from '@shared/agente/qualificacao'
import { NOME_DO_PORTE, PORTES_DA_RECEITA, type PorteDaReceita } from '@shared/contratos/receita'
import { NOME_DO_PLAYBOOK, PLAYBOOKS, type Playbook } from '@shared/onboarding/playbooks'
import {
  ALCANCES,
  LIMITE_DA_OFERTA,
  LIMITE_DE_QUEM_ABORDAR,
  LIMITE_DO_SETOR,
  NOME_DO_ALCANCE,
  type Alcance,
  type PropostaDoPerfil,
} from '@shared/onboarding/proposta'
import { CartaoDoPerfil, TelaDoPasso, TituloDoPasso } from './pecas'

type Cartao = 'oferta' | 'quem' | 'perguntas' | 'temas'

/** Os temas como a pessoa digita: separados por vírgula. */
function temasDoTexto(texto: string): string[] {
  return texto
    .split(',')
    .map((tema) => tema.trim())
    .filter(Boolean)
}

export function QuadroDoPerfil({
  inicial,
  aoConfirmar,
}: {
  inicial: PropostaDoPerfil
  aoConfirmar(): void
}) {
  const [proposta, setProposta] = useState<PropostaDoPerfil>(inicial)
  const [aberto, setAberto] = useState<Cartao | null>(null)
  const [temas, setTemas] = useState(inicial.temasProibidos.join(', '))
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const mudar = (parte: Partial<PropostaDoPerfil>) =>
    setProposta((atual) => ({ ...atual, ...parte }))
  const alternar = (cartao: Cartao) => setAberto((atual) => (atual === cartao ? null : cartao))

  function mudarPergunta(indice: number, parte: { pergunta?: string; corte?: string }) {
    mudar({
      perguntas: proposta.perguntas.map((item, i) =>
        i === indice
          ? {
              pergunta: parte.pergunta ?? item.pergunta,
              corte: parte.corte === undefined ? item.corte : parte.corte || null,
            }
          : item,
      ),
    })
  }

  function marcarPorte(porte: PorteDaReceita, marcado: boolean) {
    mudar({
      portes: PORTES_DA_RECEITA.filter((p) =>
        p === porte ? marcado : proposta.portes.includes(p),
      ),
    })
  }

  async function confirmar() {
    setEnviando(true)
    setErro(null)
    try {
      await pedir<PerfilNaTela>('/api/onboarding/proposta', 'PUT', {
        ...proposta,
        temasProibidos: temasDoTexto(temas),
      })
      aoConfirmar()
    } catch (falha) {
      setErro(falha instanceof ErroDoPedido ? falha.message : mensagemDoErro(falha))
      setEnviando(false)
    }
  }

  return (
    <TelaDoPasso quadro="perfil">
      <div className="flex items-center justify-between gap-3">
        <TituloDoPasso>Confere?</TituloDoPasso>
        <Badge variant="ouro">gerado pela IA</Badge>
      </div>

      <CartaoDoPerfil
        titulo="Oferta"
        editando={aberto === 'oferta'}
        aoAlternar={() => alternar('oferta')}
      >
        {aberto === 'oferta' ? (
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="oferta">O que você vende e para quem</Label>
              <Textarea
                id="oferta"
                rows={3}
                maxLength={LIMITE_DA_OFERTA}
                value={proposta.oferta}
                onChange={(evento) => mudar({ oferta: evento.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="setor">Seu setor</Label>
              <Input
                id="setor"
                maxLength={LIMITE_DO_SETOR}
                value={proposta.setor}
                onChange={(evento) => mudar({ setor: evento.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="playbook">Playbook</Label>
              <Select
                id="playbook"
                value={proposta.playbook}
                onChange={(evento) => mudar({ playbook: evento.target.value as Playbook })}
              >
                {PLAYBOOKS.map((playbook) => (
                  <option key={playbook} value={playbook}>
                    {NOME_DO_PLAYBOOK[playbook]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        ) : (
          <div className="grid gap-1">
            <p>{proposta.oferta}</p>
            <p className="text-muted-foreground">
              {proposta.setor} · playbook {NOME_DO_PLAYBOOK[proposta.playbook].toLowerCase()}
            </p>
          </div>
        )}
      </CartaoDoPerfil>

      <CartaoDoPerfil
        titulo="Quem abordar"
        editando={aberto === 'quem'}
        aoAlternar={() => alternar('quem')}
      >
        {aberto === 'quem' ? (
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="quem">Tipo de empresa</Label>
              <Input
                id="quem"
                maxLength={LIMITE_DE_QUEM_ABORDAR}
                value={proposta.quemAbordar}
                onChange={(evento) => mudar({ quemAbordar: evento.target.value })}
              />
            </div>
            <fieldset className="grid gap-3">
              <legend className="mb-2 font-semibold">Porte</legend>
              {PORTES_DA_RECEITA.map((porte) => (
                <label key={porte} className="flex items-center gap-3">
                  <Checkbox
                    checked={proposta.portes.includes(porte)}
                    onCheckedChange={(marcado) => marcarPorte(porte, marcado === true)}
                  />
                  {NOME_DO_PORTE[porte]}
                </label>
              ))}
            </fieldset>
            <div className="grid gap-2">
              <Label htmlFor="alcance">Até onde</Label>
              <Select
                id="alcance"
                value={proposta.alcance}
                onChange={(evento) => mudar({ alcance: evento.target.value as Alcance })}
              >
                {ALCANCES.map((alcance) => (
                  <option key={alcance} value={alcance}>
                    {NOME_DO_ALCANCE[alcance]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Badge>{proposta.quemAbordar}</Badge>
            {proposta.portes.map((porte) => (
              <Badge key={porte}>{NOME_DO_PORTE[porte]}</Badge>
            ))}
            <Badge>{NOME_DO_ALCANCE[proposta.alcance]}</Badge>
          </div>
        )}
      </CartaoDoPerfil>

      <CartaoDoPerfil
        titulo="Perguntas"
        editando={aberto === 'perguntas'}
        aoAlternar={() => alternar('perguntas')}
      >
        {aberto === 'perguntas' ? (
          <div className="grid gap-5">
            {proposta.perguntas.map((item, indice) => (
              <div key={indice} className="grid gap-2">
                <Label htmlFor={`pergunta-${indice}`}>Pergunta {indice + 1}</Label>
                <Input
                  id={`pergunta-${indice}`}
                  value={item.pergunta}
                  onChange={(evento) => mudarPergunta(indice, { pergunta: evento.target.value })}
                />
                <Input
                  aria-label={`Quando não seguir, na pergunta ${indice + 1}`}
                  placeholder="Quando não seguir (opcional)"
                  value={item.corte ?? ''}
                  onChange={(evento) => mudarPergunta(indice, { corte: evento.target.value })}
                />
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              {proposta.perguntas.length < MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    mudar({ perguntas: [...proposta.perguntas, { pergunta: '', corte: null }] })
                  }
                >
                  Mais uma pergunta
                </Button>
              ) : null}
              {proposta.perguntas.length > 3 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => mudar({ perguntas: proposta.perguntas.slice(0, -1) })}
                >
                  Tirar a última
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <ol className="grid list-decimal gap-1 pl-5">
            {proposta.perguntas.map((item, indice) => (
              <li key={indice}>{item.pergunta}</li>
            ))}
          </ol>
        )}
      </CartaoDoPerfil>

      <CartaoDoPerfil
        titulo="Temas proibidos"
        editando={aberto === 'temas'}
        aoAlternar={() => alternar('temas')}
      >
        {aberto === 'temas' ? (
          <div className="grid gap-2">
            <Label htmlFor="temas">Assuntos que o agente passa para você</Label>
            <Input id="temas" value={temas} onChange={(evento) => setTemas(evento.target.value)} />
            <p className="text-muted-foreground text-base">Separe por vírgula.</p>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {temasDoTexto(temas).map((tema) => (
              <Badge key={tema}>{tema}</Badge>
            ))}
          </div>
        )}
      </CartaoDoPerfil>

      {erro ? <AvisoFixo tom="perigo" titulo={erro} /> : null}
      <div>
        <Button onClick={() => void confirmar()} carregando={enviando && 'Salvando…'}>
          Está certo
        </Button>
      </div>
    </TelaDoPasso>
  )
}
