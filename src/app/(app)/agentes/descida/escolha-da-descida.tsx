'use client'

// A escolha dos agentes que ficam na descida de plano: escolher (quadro 02), conferir (03), salva
// (04), nada a escolher (05) e o erro do servidor (06). Nada muda antes da data; a escolha pode
// ser refeita até a véspera.
import { useState } from 'react'
import Link from 'next/link'
import type { AgenteNaDescida, VisaoDaDescida } from '@shared/agentes/descida'
import { formatarTelefone } from '@shared/places/telefone'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EstadoVazio } from '@/components/base/estados'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { caixaTravada, dataLonga, marcadosDeInicio, mesEAno, vagasParaEscolher } from './regras'

type Passo = 'escolher' | 'conferir' | 'salva'

function numero(agente: AgenteNaDescida): string {
  return agente.numero ? formatarTelefone(agente.numero) : 'sem número conectado'
}

function agentes(n: number): string {
  return n === 1 ? '1 agente' : `${n} agentes`
}

/** "Marina, Bruno e Clara". */
function nomes(lista: readonly AgenteNaDescida[]): string {
  const n = lista.map((a) => a.nome)
  return n.length <= 1 ? (n[0] ?? '') : `${n.slice(0, -1).join(', ')} e ${n.at(-1)}`
}

function Principal({ agente }: { agente: AgenteNaDescida }) {
  return (
    <div className="bg-pedra flex items-center gap-3 rounded-lg px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{agente.nome}</p>
        <p className="text-muted-foreground">{numero(agente)} · sempre fica</p>
      </div>
      <Badge variant="ouro">principal</Badge>
    </div>
  )
}

export function EscolhaDaDescida({ inicial }: { inicial: VisaoDaDescida }) {
  const [visao, setVisao] = useState(inicial)
  const [passo, setPasso] = useState<Passo>(inicial.escolheu ? 'salva' : 'escolher')
  const [marcados, setMarcados] = useState<string[]>(() => marcadosDeInicio(inicial))
  const [erro, setErro] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  const data = dataLonga(visao.em)
  const vagas = vagasParaEscolher(visao)
  const principal = visao.agentes.find((a) => a.principal)
  const outros = visao.agentes.filter((a) => !a.principal)

  if (!visao.precisaEscolher) {
    return (
      <EstadoVazio
        titulo="Todos os seus agentes ficam"
        descricao={`O plano novo, em ${data}, tem ${agentes(visao.vagas)} e você tem ${visao.agentes.length}. Não há nada a escolher.`}
        acao={
          <Link href="/inicio" className={buttonVariants()}>
            Voltar ao início
          </Link>
        }
      />
    )
  }

  function alternar(id: string, marcar: boolean) {
    setErro(null)
    setMarcados((atuais) => (marcar ? [...atuais, id] : atuais.filter((m) => m !== id)))
  }

  async function confirmar() {
    setSalvando(true)
    setErro(null)
    try {
      const resposta = await fetch('/api/vendedores/descida', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ficam: marcados }),
      })
      const corpo = (await resposta.json().catch(() => null)) as
        (VisaoDaDescida & { erro?: undefined }) | { erro: string; codigo?: string } | null
      if (!resposta.ok || !corpo || 'erro' in corpo) {
        setErro(
          corpo && 'erro' in corpo && corpo.erro
            ? corpo.erro
            : 'Não deu para salvar a escolha. Tente de novo.',
        )
        // Erro das vagas (quadro 06): as vagas podem ter mudado. Lê a descida de novo e volta à
        // lista para desmarcar.
        if (corpo && 'codigo' in corpo && corpo.codigo === 'passa_das_vagas') {
          const atual = await fetch('/api/vendedores/descida').catch(() => null)
          if (atual?.ok) setVisao((await atual.json()) as VisaoDaDescida)
        }
        setPasso('escolher')
        return
      }
      setVisao(corpo as VisaoDaDescida)
      setPasso('salva')
    } catch {
      setErro('Não deu para salvar a escolha. Confira a internet e tente de novo.')
    } finally {
      setSalvando(false)
    }
  }

  if (passo === 'salva') {
    const ficam = visao.agentes.filter((a) => a.fica)
    return (
      <div className="grid gap-4">
        <h1>Agentes</h1>
        <AvisoFixo
          tom="sucesso"
          titulo="Escolha salva."
          acao={
            <Button
              variant="branco"
              size="sm"
              onClick={() => {
                setMarcados(marcadosDeInicio(visao))
                setPasso('escolher')
              }}
            >
              Mudar escolha
            </Button>
          }
        >
          Em {data} ficam {nomes(ficam)}. Você pode mudar até {dataLonga(visao.mudarAte)}.
        </AvisoFixo>
        <ul className="bg-card divide-y rounded-lg border">
          {visao.agentes.map((agente) => (
            <li key={agente.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{agente.nome}</p>
                <p className="text-muted-foreground">
                  {numero(agente)} · desde {mesEAno(agente.desde)}
                </p>
              </div>
              {agente.principal ? (
                <Badge variant="ouro">principal</Badge>
              ) : agente.fica ? (
                <Badge variant="sucesso">fica</Badge>
              ) : (
                <Badge>para em {data.slice(0, 5)}</Badge>
              )}
            </li>
          ))}
        </ul>
      </div>
    )
  }

  if (passo === 'conferir') {
    const ficam = visao.agentes.filter((a) => a.principal || marcados.includes(a.id))
    const param = outros.filter((a) => !marcados.includes(a.id))
    return (
      <div className="grid gap-4">
        <h1>Confira a escolha</h1>
        <section className="bg-card grid gap-2 rounded-lg border px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h2>Ficam</h2>
            <Badge variant="sucesso">{agentes(ficam.length)}</Badge>
          </div>
          <ul className="divide-y">
            {ficam.map((agente) => (
              <li key={agente.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{agente.nome}</p>
                  <p className="text-muted-foreground">{numero(agente)}</p>
                </div>
                {agente.principal ? <Badge variant="ouro">principal</Badge> : null}
              </li>
            ))}
          </ul>
        </section>
        {param.length > 0 ? (
          <section className="bg-card grid gap-2 rounded-lg border px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <h2>Param em {data}</h2>
              <Badge>{agentes(param.length)}</Badge>
            </div>
            <ul className="divide-y">
              {param.map((agente) => (
                <li key={agente.id} className="py-2">
                  <p className="font-semibold">{agente.nome}</p>
                  <p className="text-muted-foreground">{numero(agente)}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <p className="text-muted-foreground">
          Você pode mudar a escolha até {dataLonga(visao.mudarAte)}.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={confirmar} disabled={salvando}>
            {salvando ? 'Salvando…' : 'Confirmar escolha'}
          </Button>
          <Button variant="ghost" onClick={() => setPasso('escolher')} disabled={salvando}>
            Voltar
          </Button>
        </div>
      </div>
    )
  }

  const passou = marcados.length > vagas
  // Só segue com as vagas cheias (ou com todos marcados, se cabem): o que a tela de conferir mostra
  // é o que acontece na data. Para trocar, desmarque um antes.
  const completa = marcados.length === Math.min(vagas, outros.length)
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <h1>Quais agentes ficam?</h1>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground">
            O plano novo, em {data}, tem {agentes(visao.vagas)}.
          </p>
          <Badge variant={passou ? 'perigo' : 'contorno'}>
            {marcados.length + 1} de {visao.vagas} vagas
          </Badge>
        </div>
      </div>
      {principal ? <Principal agente={principal} /> : null}
      <div
        role="group"
        aria-label="Agentes que ficam"
        aria-describedby={erro ? 'erro-da-descida' : undefined}
        className="grid gap-2"
      >
        {outros.map((agente) => {
          const marcado = marcados.includes(agente.id)
          const travada = caixaTravada(marcados, agente.id, vagas)
          return (
            <label
              key={agente.id}
              className="bg-card flex min-h-16 cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 has-data-disabled:opacity-60"
            >
              <Checkbox
                checked={marcado}
                disabled={travada}
                onCheckedChange={(valor) => alternar(agente.id, valor === true)}
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{agente.nome}</span>
                <span className="text-muted-foreground block">{numero(agente)}</span>
              </span>
              <span className="text-muted-foreground shrink-0 text-sm">
                desde {mesEAno(agente.desde)}
              </span>
            </label>
          )
        })}
      </div>
      {erro ? (
        <div id="erro-da-descida" role="alert">
          <AvisoFixo tom="perigo">{erro}</AvisoFixo>
        </div>
      ) : (
        <p className="text-muted-foreground">
          Para trocar, desmarque um antes. Quem não fica para de abordar em {data}, termina as
          conversas em andamento, e nada é apagado.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => {
            setErro(null)
            setPasso('conferir')
          }}
          disabled={!completa}
        >
          Continuar
        </Button>
        {visao.escolheu ? (
          <Button variant="ghost" onClick={() => setPasso('salva')}>
            Voltar
          </Button>
        ) : (
          <Link href="/inicio" className={buttonVariants({ variant: 'ghost' })}>
            Voltar
          </Link>
        )}
      </div>
    </div>
  )
}
