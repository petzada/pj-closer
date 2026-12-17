'use client'

// Quadro 02 (site), o carregando do quadro 10 ("Lendo seu site") e o erro do quadro 09 ("Não deu
// para ler seu site", com "Tentar de novo" e "Preencher à mão"). "Preencher à mão" troca o campo do
// site pelas perguntas curtas (o que vende e para quem), no mesmo desenho do quadro 02: é o caminho
// do site fora do ar ou sem texto (RF4). Tudo vai a `POST /api/onboarding/site`.
import { useState, type FormEvent } from 'react'

import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import type { PerfilNaTela } from '@/app/api/onboarding/_lib/perfil-do-site'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { TelaDoPasso, TituloDoPasso } from './pecas'

/** Códigos em que a saída é tentar de novo ou preencher à mão (quadro 09). */
const COM_SAIDA_A_MAO = new Set(['site_ilegivel', 'ia_falhou', 'teto', 'sem_chave'])

type Estado =
  { tela: 'site' } | { tela: 'perguntas' } | { tela: 'lendo'; pelo: 'site' | 'perguntas' }

export function QuadroDoSite({
  inicial,
  aoMontar,
}: {
  inicial: string | null
  aoMontar(perfil: PerfilNaTela): void
}) {
  const [estado, setEstado] = useState<Estado>({ tela: 'site' })
  const [site, setSite] = useState(inicial ?? '')
  const [oferta, setOferta] = useState('')
  const [clientes, setClientes] = useState('')
  const [erro, setErro] = useState<{ mensagem: string; aMao: boolean } | null>(null)

  async function montar(pelo: 'site' | 'perguntas') {
    setEstado({ tela: 'lendo', pelo })
    setErro(null)
    try {
      const corpo = pelo === 'site' ? { site } : { oferta, clientes }
      aoMontar(await pedir<PerfilNaTela>('/api/onboarding/site', 'POST', corpo))
    } catch (falha) {
      const codigo =
        falha instanceof ErroDoPedido && typeof falha.corpo.codigo === 'string'
          ? falha.corpo.codigo
          : null
      setErro({
        mensagem: falha instanceof ErroDoPedido ? falha.message : mensagemDoErro(falha),
        aMao: pelo === 'site' && codigo !== null && COM_SAIDA_A_MAO.has(codigo),
      })
      setEstado({ tela: pelo })
    }
  }

  function enviar(evento: FormEvent, pelo: 'site' | 'perguntas') {
    evento.preventDefault()
    void montar(pelo)
  }

  if (estado.tela === 'lendo') {
    return (
      <TelaDoPasso quadro="perfil">
        <div className="grid gap-1">
          <TituloDoPasso>
            {estado.pelo === 'site' ? 'Lendo seu site' : 'Montando seu perfil'}
          </TituloDoPasso>
          <p className="text-muted-foreground" role="status">
            Leva menos de um minuto.
          </p>
        </div>
        <div className="grid gap-3" aria-hidden="true">
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 w-[70%] rounded-xl" />
        </div>
        <div>
          <Button carregando="Montando perfil">Montar meu perfil</Button>
        </div>
      </TelaDoPasso>
    )
  }

  const aviso = erro ? (
    erro.aMao ? (
      <AvisoFixo
        tom="perigo"
        titulo={erro.mensagem}
        acao={
          <>
            <Button size="sm" onClick={() => void montar('site')}>
              Tentar de novo
            </Button>
            <Button
              size="sm"
              variant="branco"
              onClick={() => {
                setErro(null)
                setEstado({ tela: 'perguntas' })
              }}
            >
              Preencher à mão
            </Button>
          </>
        }
      />
    ) : (
      <AvisoFixo tom="perigo" titulo={erro.mensagem} />
    )
  ) : null

  if (estado.tela === 'perguntas') {
    return (
      <TelaDoPasso quadro="site">
        <TituloDoPasso>Conte sobre sua empresa</TituloDoPasso>
        <form className="grid gap-6" onSubmit={(evento) => enviar(evento, 'perguntas')}>
          <div className="grid gap-2">
            <Label htmlFor="oferta">O que você vende?</Label>
            <Input
              id="oferta"
              value={oferta}
              maxLength={200}
              onChange={(evento) => setOferta(evento.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="clientes">Para que tipo de empresa?</Label>
            <Input
              id="clientes"
              value={clientes}
              maxLength={200}
              onChange={(evento) => setClientes(evento.target.value)}
            />
            <p className="text-muted-foreground text-base">
              A IA monta seu perfil com isso. Você corrige depois.
            </p>
          </div>
          {aviso}
          <div>
            <Button type="submit" disabled={oferta.trim().length < 3 || clientes.trim().length < 3}>
              Montar meu perfil
            </Button>
          </div>
        </form>
      </TelaDoPasso>
    )
  }

  return (
    <TelaDoPasso quadro="site">
      <TituloDoPasso>Cole o site da sua empresa</TituloDoPasso>
      <form className="grid gap-6" onSubmit={(evento) => enviar(evento, 'site')}>
        <div className="grid gap-2">
          <Label htmlFor="site">Site ou Instagram</Label>
          <Input
            id="site"
            // Texto, não `url`: o navegador recusaria "exemplo.com.br" e "@perfil".
            type="text"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="url"
            value={site}
            onChange={(evento) => setSite(evento.target.value)}
            aria-describedby="site-ajuda"
          />
          <p id="site-ajuda" className="text-muted-foreground text-base">
            A IA lê e monta seu perfil. Você corrige depois.
          </p>
        </div>
        {aviso}
        <div>
          <Button type="submit" disabled={!site.trim()}>
            Montar meu perfil
          </Button>
        </div>
      </form>
    </TelaDoPasso>
  )
}
