'use client'

// Tela do agente (`design/telas/agente.html`, quadros 02 a 08): as abas Perguntas, Base aprovada,
// Temas proibidos e Aprovação, do vendedor escolhido no seletor. Cada aba grava pela própria rota
// (`/api/agente/...`; a base aprovada pela rota do ensino da Conta), sempre com `?vendedor=`, que o
// servidor confere contra a conta da sessão. Não deu para salvar: o recado fica na aba e o agente
// segue com a versão anterior.
import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { PlusIcon, Trash2Icon, XIcon } from 'lucide-react'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EstadoVazio } from '@/components/base/estados'
import { BarraDeProgresso } from '@/components/base/pecas'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import type { AprovacaoNaTela, PendenteNaTela } from '@/app/api/agente/_lib/servico'
import {
  MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO,
  MINIMO_DE_PERGUNTAS_DE_QUALIFICACAO,
} from '@shared/agente/qualificacao'
import { MAXIMO_DE_TEMAS_PROIBIDOS } from '@shared/agente/temas-proibidos'
import type { PerguntaFrequente } from '@shared/contratos/agente'
import { MAXIMO_DE_PERGUNTAS_FREQUENTES } from '@shared/contratos/agente'
import type { PerguntaDeQualificacao } from '@shared/contratos/agentes'
import { ABAS_DO_AGENTE, type AbaDoAgente } from './abas'

const NAO_SALVOU = 'Não deu para salvar.'
const SEGUE_A_ANTERIOR = 'O agente segue com a versão anterior.'
/** A partir daqui a pendente aparece como atrasada (o gestor recebe um aviso novo a cada 15 min). */
const ATRASO_MS = 15 * 60 * 1000

const comVendedor = (caminho: string, vendedorId: string) =>
  `${caminho}?vendedor=${encodeURIComponent(vendedorId)}`

export function TelaDoAgente({
  aba,
  vendedorId,
  nome,
  perguntas,
  base,
  temas,
  aprovacao,
  agora,
}: {
  aba: AbaDoAgente
  vendedorId: string
  nome: string
  perguntas: PerguntaDeQualificacao[]
  base: PerguntaFrequente[]
  temas: string[]
  aprovacao: AprovacaoNaTela
  agora: number
}) {
  return (
    <div className="grid gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1>Agente {nome}</h1>
        <Badge variant="sucesso">ativo</Badge>
      </header>
      <nav aria-label="Partes do agente" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {ABAS_DO_AGENTE.map((item) => (
          <Link
            key={item.id}
            href={`/agente/${item.id}`}
            aria-current={item.id === aba ? 'page' : undefined}
            className={cn(
              'focus-visible:ring-ring inline-flex h-11 shrink-0 items-center rounded-full px-4 font-semibold whitespace-nowrap outline-none focus-visible:ring-2',
              item.id === aba ? 'bg-petroleo text-white' : 'bg-pedra text-foreground',
            )}
          >
            {item.rotulo}
          </Link>
        ))}
      </nav>
      {aba === 'perguntas' ? <AbaPerguntas vendedorId={vendedorId} inicial={perguntas} /> : null}
      {aba === 'base' ? <AbaBase vendedorId={vendedorId} inicial={base} /> : null}
      {aba === 'temas' ? <AbaTemas vendedorId={vendedorId} inicial={temas} /> : null}
      {aba === 'aprovacao' ? (
        <AbaAprovacao vendedorId={vendedorId} inicial={aprovacao} agora={agora} />
      ) : null}
    </div>
  )
}

/** O recado de "não salvou", com a saída. */
function RecadoDeErro({ mensagem, aoTentar }: { mensagem: string; aoTentar: () => void }) {
  return (
    <AvisoFixo
      tom="perigo"
      titulo={NAO_SALVOU}
      acao={
        <Button variant="branco" size="sm" type="button" onClick={aoTentar}>
          Tentar de novo
        </Button>
      }
    >
      {mensagem} {SEGUE_A_ANTERIOR}
    </AvisoFixo>
  )
}

// ---------------------------------------------------------------------------------------------
// Perguntas de qualificação (quadro 02)
// ---------------------------------------------------------------------------------------------

function AbaPerguntas({
  vendedorId,
  inicial,
}: {
  vendedorId: string
  inicial: PerguntaDeQualificacao[]
}) {
  const [perguntas, setPerguntas] = useState(
    inicial.length ? inicial : [{ pergunta: '', corte: null }],
  )
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const trocar = (i: number, campo: 'pergunta' | 'corte', valor: string) =>
    setPerguntas((lista) => lista.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)))

  async function salvar(evento?: FormEvent) {
    evento?.preventDefault()
    setSalvando(true)
    setErro(null)
    try {
      const { perguntas: gravadas } = await pedir<{ perguntas: PerguntaDeQualificacao[] }>(
        comVendedor('/api/agente/perguntas', vendedorId),
        'PUT',
        { perguntas },
      )
      setPerguntas(gravadas)
      avisar.sucesso('Perguntas salvas.')
    } catch (falha) {
      setErro(mensagemDoErro(falha))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <form className="grid gap-4" onSubmit={salvar} noValidate>
      <p className="text-muted-foreground">
        O agente faz estas perguntas antes de oferecer a reunião. Com o critério de corte, quem não
        passa vai para você.
      </p>
      {erro ? <RecadoDeErro mensagem={erro} aoTentar={() => void salvar()} /> : null}
      <ol className={cardVariants({ className: 'grid gap-4' })}>
        {perguntas.map((item, i) => (
          <li key={i} className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`pergunta-${i}`} className="font-bold">
                Pergunta {i + 1}
              </label>
              {perguntas.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPerguntas((lista) => lista.filter((_, j) => j !== i))}
                  aria-label={`Remover a pergunta ${i + 1}`}
                >
                  <Trash2Icon aria-hidden="true" />
                </Button>
              ) : null}
            </div>
            <Input
              id={`pergunta-${i}`}
              value={item.pergunta}
              placeholder="Ex.: Quantos funcionários vocês têm?"
              onChange={(e) => trocar(i, 'pergunta', e.target.value)}
            />
            <label htmlFor={`corte-${i}`} className="text-muted-foreground">
              Critério de corte (vazio: segue com qualquer resposta)
            </label>
            <Input
              id={`corte-${i}`}
              value={item.corte ?? ''}
              placeholder="Ex.: Corta abaixo de 10"
              onChange={(e) => trocar(i, 'corte', e.target.value)}
            />
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={perguntas.length >= MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO}
          onClick={() => setPerguntas((lista) => [...lista, { pergunta: '', corte: null }])}
        >
          <PlusIcon aria-hidden="true" />
          Adicionar pergunta
        </Button>
        <span className="text-muted-foreground">
          {perguntas.length} de {MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO}. São de{' '}
          {MINIMO_DE_PERGUNTAS_DE_QUALIFICACAO} a {MAXIMO_DE_PERGUNTAS_DE_QUALIFICACAO}; a reunião
          só sai com todas respondidas.
        </span>
      </div>
      <div>
        <Button type="submit" aria-disabled={salvando}>
          {salvando ? 'Salvando' : 'Salvar perguntas'}
        </Button>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------------------------
// Base aprovada (quadros 03 e 06)
// ---------------------------------------------------------------------------------------------

function AbaBase({ vendedorId, inicial }: { vendedorId: string; inicial: PerguntaFrequente[] }) {
  const [pares, setPares] = useState(inicial)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const trocar = (i: number, campo: keyof PerguntaFrequente, valor: string) =>
    setPares((lista) => lista.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)))
  const adicionar = () => setPares((lista) => [...lista, { pergunta: '', resposta: '' }])

  async function salvar(evento?: FormEvent) {
    evento?.preventDefault()
    setSalvando(true)
    setErro(null)
    try {
      const { perguntasFrequentes } = await pedir<{ perguntasFrequentes: PerguntaFrequente[] }>(
        comVendedor('/api/conta/ensino', vendedorId),
        'PUT',
        { perguntasFrequentes: pares },
      )
      setPares(perguntasFrequentes)
      avisar.sucesso('Base salva.')
    } catch (falha) {
      setErro(mensagemDoErro(falha))
    } finally {
      setSalvando(false)
    }
  }

  if (!pares.length)
    return (
      <div className={cardVariants()}>
        <EstadoVazio
          titulo="Nenhuma resposta aprovada"
          descricao="Sem base, o agente só qualifica e passa as dúvidas para você."
          acao={
            <Button type="button" onClick={adicionar}>
              Adicionar resposta
            </Button>
          }
        />
      </div>
    )

  return (
    <form className="grid gap-4" onSubmit={salvar} noValidate>
      <p className="text-muted-foreground">O agente só responde com o que está aqui.</p>
      {erro ? <RecadoDeErro mensagem={erro} aoTentar={() => void salvar()} /> : null}
      <ul className={cardVariants({ className: 'grid gap-5' })}>
        {pares.map((par, i) => (
          <li key={i} className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`base-pergunta-${i}`} className="font-bold">
                Pergunta
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPares((lista) => lista.filter((_, j) => j !== i))}
                aria-label={`Remover a resposta ${i + 1}`}
              >
                <Trash2Icon aria-hidden="true" />
              </Button>
            </div>
            <Input
              id={`base-pergunta-${i}`}
              value={par.pergunta}
              placeholder="Ex.: Atendem empresa do Simples?"
              onChange={(e) => trocar(i, 'pergunta', e.target.value)}
            />
            <label htmlFor={`base-resposta-${i}`} className="text-muted-foreground">
              Resposta
            </label>
            <Textarea
              id={`base-resposta-${i}`}
              value={par.resposta}
              placeholder="Ex.: Sim, do Simples ao Lucro Real."
              onChange={(e) => trocar(i, 'resposta', e.target.value)}
            />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={pares.length >= MAXIMO_DE_PERGUNTAS_FREQUENTES}
          onClick={adicionar}
        >
          <PlusIcon aria-hidden="true" />
          Adicionar resposta
        </Button>
        <Button type="submit" aria-disabled={salvando}>
          {salvando ? 'Salvando' : 'Salvar base'}
        </Button>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------------------------
// Temas proibidos (quadro 04)
// ---------------------------------------------------------------------------------------------

function AbaTemas({ vendedorId, inicial }: { vendedorId: string; inicial: string[] }) {
  const [temas, setTemas] = useState(inicial)
  const [novo, setNovo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<{ mensagem: string; lista: string[] } | null>(null)

  async function gravar(lista: string[]) {
    setSalvando(true)
    setErro(null)
    try {
      const { temas: gravados } = await pedir<{ temas: string[] }>(
        comVendedor('/api/agente/temas', vendedorId),
        'PUT',
        { temas: lista },
      )
      setTemas(gravados)
      return true
    } catch (falha) {
      setErro({ mensagem: mensagemDoErro(falha), lista })
      return false
    } finally {
      setSalvando(false)
    }
  }

  async function adicionar(evento: FormEvent) {
    evento.preventDefault()
    if (!novo.trim()) return
    if (await gravar([...temas, novo.trim()])) setNovo('')
  }

  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground">
        Se a empresa tocar nisso, o agente passa a conversa para o responsável, sem falar do
        assunto.
      </p>
      {erro ? (
        <RecadoDeErro mensagem={erro.mensagem} aoTentar={() => void gravar(erro.lista)} />
      ) : null}
      {temas.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Temas proibidos">
          {temas.map((tema) => (
            <li
              key={tema}
              className="bg-pedra inline-flex h-11 items-center gap-1 rounded-full pr-1 pl-4 font-semibold"
            >
              {tema}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-9"
                aria-label={`Remover ${tema}`}
                aria-disabled={salvando}
                onClick={() => !salvando && void gravar(temas.filter((t) => t !== tema))}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p>Nenhum tema proibido. O agente usa só o que está no perfil e na base aprovada.</p>
      )}
      <form className="grid max-w-sm gap-2" onSubmit={adicionar} noValidate>
        <label htmlFor="novo-tema" className="font-bold">
          Novo tema
        </label>
        <Input
          id="novo-tema"
          value={novo}
          placeholder="Ex.: contrato"
          onChange={(e) => setNovo(e.target.value)}
        />
        <div>
          <Button
            type="submit"
            variant="secondary"
            aria-disabled={salvando}
            disabled={temas.length >= MAXIMO_DE_TEMAS_PROIBIDOS}
          >
            Adicionar
          </Button>
        </div>
      </form>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Aprovação das 20 primeiras (quadro 05)
// ---------------------------------------------------------------------------------------------

function AbaAprovacao({
  vendedorId,
  inicial,
  agora,
}: {
  vendedorId: string
  inicial: AprovacaoNaTela
  agora: number
}) {
  const [aprovacao, setAprovacao] = useState(inicial)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const esperando = aprovacao.pendentes.length
  const liberado = aprovacao.liberadaEm !== null || aprovacao.aprovadas >= aprovacao.limite

  async function agir(chave: string, caminho: string, corpo?: unknown) {
    setOcupado(chave)
    setErro(null)
    try {
      setAprovacao(
        await pedir<AprovacaoNaTela>(comVendedor(caminho, vendedorId), 'POST', corpo ?? {}),
      )
      return true
    } catch (falha) {
      setErro(mensagemDoErro(falha))
      return false
    } finally {
      setOcupado(null)
    }
  }

  return (
    <div className="grid gap-4">
      <div className={cardVariants({ className: 'grid gap-3' })}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">
            {Math.min(aprovacao.aprovadas, aprovacao.limite)} de {aprovacao.limite} conversas
            aprovadas
          </h2>
          {esperando ? (
            <Badge variant="ouro">
              {esperando === 1 ? '1 esperando você' : `${esperando} esperando você`}
            </Badge>
          ) : null}
        </div>
        <BarraDeProgresso
          valor={aprovacao.aprovadas}
          maximo={aprovacao.limite}
          rotulo="Conversas aprovadas"
        />
        <p className="text-muted-foreground">
          {aprovacao.ligada
            ? 'Nada sai sem o seu ok. As pendentes também chegam no seu WhatsApp.'
            : liberado
              ? 'O agente está liberado: responde sem pedir aprovação.'
              : 'Por enquanto as respostas saem sem pedir aprovação.'}
        </p>
      </div>
      {erro ? (
        <AvisoFixo tom="perigo" titulo="Não deu para fazer isso agora.">
          {erro}
        </AvisoFixo>
      ) : null}
      {esperando ? (
        <ul className={cardVariants({ className: 'grid gap-5' })}>
          {aprovacao.pendentes.map((pendente) => (
            <Pendente
              key={pendente.id}
              pendente={pendente}
              agora={agora}
              ocupado={ocupado !== null}
              aoDecidir={(decisao, texto) =>
                agir(pendente.id, `/api/agente/aprovacao/${encodeURIComponent(pendente.id)}`, {
                  decisao,
                  ...(texto === undefined ? {} : { texto }),
                })
              }
            />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">Nenhuma resposta esperando você.</p>
      )}
      <label className="flex items-start gap-3">
        <Switch
          checked={liberado}
          disabled={liberado || ocupado !== null}
          onCheckedChange={(marcado) => {
            if (marcado) void agir('liberar', '/api/agente/aprovacao/liberar')
          }}
          className="mt-1"
        />
        <span>
          <span className="font-bold">Liberar o agente agora</span>
          <br />
          <span className="text-muted-foreground">Ele passa a responder sem pedir aprovação.</span>
        </span>
      </label>
    </div>
  )
}

function Pendente({
  pendente,
  agora,
  ocupado,
  aoDecidir,
}: {
  pendente: PendenteNaTela
  agora: number
  ocupado: boolean
  aoDecidir: (decisao: 'aprovada' | 'editada' | 'recusada', texto?: string) => Promise<boolean>
}) {
  const [editando, setEditando] = useState(false)
  const [texto, setTexto] = useState(pendente.proposta)
  const minutos = Math.floor((agora - pendente.criadoEm) / 60_000)

  return (
    <li className="grid gap-3">
      <div className="grid gap-1">
        <p className="text-muted-foreground">
          {pendente.mensagemDoLead
            ? `${pendente.empresa} escreveu: “${pendente.mensagemDoLead}”`
            : pendente.empresa}
        </p>
        {pendente.tipo === 'despedida' ? (
          <p className="text-muted-foreground">A empresa recusou. O agente quer se despedir:</p>
        ) : pendente.tipo === 'passagem' ? (
          <p className="text-muted-foreground">
            O agente vai passar a conversa para a pessoa responsável e quer dizer antes:
          </p>
        ) : null}
        {editando ? (
          <>
            <label htmlFor={`edicao-${pendente.id}`} className="sr-only">
              Texto que vai para {pendente.empresa}
            </label>
            <Textarea
              id={`edicao-${pendente.id}`}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
            />
          </>
        ) : (
          <p className="font-bold">“{pendente.proposta}”</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {agora - pendente.criadoEm >= ATRASO_MS ? (
          <Badge variant="atencao">há {minutos} min</Badge>
        ) : null}
        {editando ? (
          <>
            <Button
              type="button"
              size="sm"
              aria-disabled={ocupado}
              onClick={() => !ocupado && void aoDecidir('editada', texto)}
            >
              Enviar este texto
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditando(false)
                setTexto(pendente.proposta)
              }}
            >
              Agora não
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              size="sm"
              aria-disabled={ocupado}
              onClick={() => !ocupado && void aoDecidir('aprovada')}
            >
              Aprovar
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setEditando(true)}>
              Editar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-disabled={ocupado}
              onClick={() => !ocupado && void aoDecidir('recusada')}
            >
              Descartar
            </Button>
          </>
        )}
      </div>
    </li>
  )
}
