'use client'

// Importar clientes atuais (`design/telas/clientes-atuais.html`, quadros 01 a 04, 08 e 09): subir a
// planilha, escolher as colunas, conferir a prévia e importar. A planilha é lida no navegador pelo
// mesmo leitor da importação de empresas; só as linhas vão ao servidor, que confere tudo de novo.
import { useEffect, useId, useMemo, useRef, useState, type DragEvent } from 'react'
import { FileSpreadsheetIcon, UploadIcon } from 'lucide-react'
import {
  CLIENTES_POR_PEDIDO,
  COLUNAS_DOS_CLIENTES_ATUAIS,
  MAXIMO_DE_CLIENTES_POR_IMPORTACAO,
  palpiteDasColunasDosClientes,
  TEXTO_DO_MOTIVO_DO_CLIENTE,
  type ColunaDosClientesAtuais,
  type LinhaDeClienteAtual,
} from '@shared/base/clientes-atuais'
import { EXTENSOES_DA_PLANILHA } from '@shared/contratos/planilha'
import type { ResultadoDosClientesAtuais } from '@/app/api/importacao/clientes-atuais/tratadores'
import { mensagemDoErro, pedir } from '@/app/(app)/buscar/pedir'
import { nomesDasColunas } from '@/app/(app)/campanhas/importar/colunas'
import {
  ErroDeLeitura,
  lerArquivo,
  type MotivoDaLeitura,
  type PlanilhaLida,
} from '@/app/(app)/campanhas/importar/leitura'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import {
  clientesNaPlanilha,
  montarLinhasDosClientes,
  previaDosClientes,
  semTitulosNaPlanilha,
  type MapaDosClientes,
} from './linhas'

const ROTA = '/api/importacao/clientes-atuais'
const milhar = (numero: number) => numero.toLocaleString('pt-BR')
const MAXIMO = milhar(MAXIMO_DE_CLIENTES_POR_IMPORTACAO)
/** Quantas linhas de fora a prévia mostra: é para corrigir na planilha, não para ler tudo. */
const LINHAS_A_MOSTRAR = 3

// TODO(#124): com a coluna de e-mail, "Cada linha precisa de um CNPJ, um telefone do Brasil ou um
// e-mail."
const O_QUE_CADA_LINHA_PRECISA = 'Cada linha precisa de um CNPJ ou de um telefone do Brasil.'

const ROTULO: Record<ColunaDosClientesAtuais, string> = {
  nome: 'Nome da empresa',
  cnpj: 'CNPJ',
  telefone: 'Telefone',
  email: 'E-mail',
}

type Recusa =
  { motivo: MotivoDaLeitura } | { motivo: 'muitas'; linhas: number } | { motivo: 'sem_chave' }

function textoDaRecusa(recusa: Recusa): { titulo: string; texto: string } {
  switch (recusa.motivo) {
    case 'muitas':
      return {
        titulo: `Essa planilha tem ${milhar(recusa.linhas)} linhas.`,
        texto: `O limite é ${MAXIMO} por vez. Divida em partes e suba uma de cada vez.`,
      }
    case 'tipo':
      return {
        titulo: 'Esse arquivo não é uma planilha .csv ou .xlsx.',
        texto: 'Salve a planilha como .csv ou .xlsx e escolha de novo.',
      }
    case 'grande_demais':
      return {
        titulo: 'Esse arquivo é grande demais.',
        texto: `Divida a planilha em partes de até ${MAXIMO} linhas.`,
      }
    case 'vazia':
      return {
        titulo: 'Essa planilha está vazia.',
        texto: 'Confira se escolheu o arquivo certo.',
      }
    case 'sem_chave':
      return {
        titulo: 'Nenhuma linha tem CNPJ ou telefone.',
        texto: `${O_QUE_CADA_LINHA_PRECISA} Confira as colunas escolhidas.`,
      }
    default:
      return {
        titulo: 'Não conseguimos ler essa planilha.',
        texto: 'Ela pode estar corrompida ou com senha. Abra, salve de novo e escolha outra vez.',
      }
  }
}

type Etapa =
  | { passo: 'arquivo'; recusa?: Recusa }
  | { passo: 'colunas'; planilha: PlanilhaLida; mapa: MapaDosClientes; semTitulos: boolean }
  | { passo: 'previa'; planilha: PlanilhaLida; mapa: MapaDosClientes; semTitulos: boolean }
  | { passo: 'feito'; novos: number }

function Cabecalho({ titulo, texto }: { titulo: string; texto?: string }) {
  return (
    <header className="grid gap-1">
      <h1>{titulo}</h1>
      {texto ? <p className="text-muted-foreground">{texto}</p> : null}
    </header>
  )
}

function PassoDoArquivo({
  recusa,
  aoLer,
  aoSair,
}: {
  recusa?: Recusa
  aoLer: (planilha: PlanilhaLida) => void
  aoSair: () => void
}) {
  const campo = useRef<HTMLInputElement>(null)
  const [lendo, setLendo] = useState<string | null>(null)
  const [falha, setFalha] = useState<Recusa | null>(null)
  const [sobre, setSobre] = useState(false)
  const dita = (falha ?? recusa) ? textoDaRecusa((falha ?? recusa)!) : null

  async function ler(arquivo: File | undefined) {
    if (!arquivo || lendo) return
    setLendo(arquivo.name)
    setFalha(null)
    try {
      aoLer(await lerArquivo(arquivo))
    } catch (erro) {
      setFalha({ motivo: erro instanceof ErroDeLeitura ? erro.motivo : 'ilegivel' })
      setLendo(null)
    } finally {
      if (campo.current) campo.current.value = ''
    }
  }

  if (lendo) {
    return (
      <div className="grid gap-4">
        <header className="grid gap-1">
          <h1>Lendo a planilha</h1>
          <p className="text-muted-foreground" role="status">
            {lendo} · leva alguns segundos.
          </p>
        </header>
        <div aria-hidden="true" className="grid gap-2">
          <span className="bg-muted h-4 w-full animate-pulse rounded" />
          <span className="bg-muted h-4 w-2/3 animate-pulse rounded" />
          <span className="bg-muted h-4 w-1/3 animate-pulse rounded" />
        </div>
        <div>
          <Button carregando="Lendo">Lendo</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-4">
      <Cabecalho titulo="Importar seus clientes" texto="Quem já é seu cliente nunca é abordado." />
      {dita ? (
        <AvisoFixo tom="perigo" titulo={dita.titulo}>
          {dita.texto}
        </AvisoFixo>
      ) : null}
      <div
        onDragOver={(evento) => {
          evento.preventDefault()
          setSobre(true)
        }}
        onDragLeave={() => setSobre(false)}
        onDrop={(evento: DragEvent) => {
          evento.preventDefault()
          setSobre(false)
          void ler(evento.dataTransfer.files[0])
        }}
        className={cardVariants({
          variante: 'plano',
          className: `border-input flex flex-col items-center gap-3 border-[1.5px] border-dashed py-6 text-center ${sobre ? 'bg-pedra' : ''}`,
        })}
      >
        <span aria-hidden="true" className="bg-card grid size-12 place-items-center rounded-full">
          <UploadIcon className="size-5.5" />
        </span>
        <h2 className="text-lg">Solte a planilha aqui</h2>
        <p className="text-muted-foreground">.csv ou .xlsx, com até {MAXIMO} linhas.</p>
        <input
          ref={campo}
          type="file"
          accept={[...EXTENSOES_DA_PLANILHA, 'text/csv'].join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(evento) => void ler(evento.target.files?.[0])}
        />
        <Button onClick={() => campo.current?.click()}>
          {dita ? 'Escolher outro arquivo' : 'Escolher arquivo'}
        </Button>
      </div>
      <p className="text-muted-foreground">{O_QUE_CADA_LINHA_PRECISA}</p>
      <div>
        <Button variant="ghost" onClick={aoSair}>
          Voltar à lista
        </Button>
      </div>
    </div>
  )
}

function PassoDasColunas({
  planilha,
  mapa,
  semTitulos,
  aoMudar,
  aoTrocar,
  aoSeguir,
}: {
  planilha: PlanilhaLida
  mapa: MapaDosClientes
  semTitulos: boolean
  aoMudar: (mapa: MapaDosClientes) => void
  aoTrocar: () => void
  aoSeguir: () => void
}) {
  const id = useId()
  const nomes = nomesDasColunas(planilha, semTitulos)
  const linhas = clientesNaPlanilha(planilha, semTitulos)
  const primeira = montarLinhasDosClientes(planilha, mapa, semTitulos)[0]
  const exemplo = primeira
    ? [primeira.nome, primeira.cnpj, primeira.telefone, primeira.email].filter(Boolean).join(' · ')
    : ''
  const semChave = mapa.cnpj === null && mapa.telefone === null

  return (
    <div className="grid gap-4">
      <Cabecalho titulo="Qual coluna é qual?" />
      <div className={cardVariants({ espaco: 'compacto', className: 'flex items-center gap-3' })}>
        <span
          aria-hidden="true"
          className="bg-pedra grid size-10 shrink-0 place-items-center rounded-full"
        >
          <FileSpreadsheetIcon className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{planilha.nomeDoArquivo}</span>
          <span className="text-muted-foreground block">{milhar(linhas)} linhas</span>
        </span>
        <Button variant="ghost" size="sm" onClick={aoTrocar}>
          Trocar
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {COLUNAS_DOS_CLIENTES_ATUAIS.map((campo) => (
          <div key={campo} className="grid gap-1.5">
            <Label htmlFor={`${id}-${campo}`}>{ROTULO[campo]}</Label>
            <Select
              id={`${id}-${campo}`}
              value={mapa[campo] === null ? '' : String(mapa[campo])}
              onChange={(evento) =>
                aoMudar({
                  ...mapa,
                  [campo]: evento.target.value === '' ? null : Number(evento.target.value),
                })
              }
            >
              <option value="">Não tem</option>
              {nomes.map((nome, indice) => (
                <option key={indice} value={indice}>
                  {nome}
                </option>
              ))}
            </Select>
          </div>
        ))}
      </div>
      {exemplo ? <p className="text-muted-foreground wrap-anywhere">1ª linha: {exemplo}</p> : null}
      {semChave ? (
        <p role="alert" className="text-destructive font-medium">
          Escolha a coluna do CNPJ ou a do telefone.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={semChave} onClick={aoSeguir}>
          Ver prévia
        </Button>
        <Button variant="ghost" onClick={aoTrocar}>
          Voltar
        </Button>
      </div>
    </div>
  )
}

/** Manda as linhas em partes de `CLIENTES_POR_PEDIDO`, a partir de `desde`, e soma os resultados. */
async function emPartes(
  linhas: LinhaDeClienteAtual[],
  conferir: boolean,
  desde: number,
  aoAvancar: (enviadas: number, parcial: { novos: number; jaNaLista: number }) => void,
): Promise<void> {
  for (let i = desde; i < linhas.length; i += CLIENTES_POR_PEDIDO) {
    const resultado = await pedir<ResultadoDosClientesAtuais>(ROTA, {
      metodo: 'POST',
      corpo: { conferir, linhas: linhas.slice(i, i + CLIENTES_POR_PEDIDO) },
    })
    aoAvancar(Math.min(i + CLIENTES_POR_PEDIDO, linhas.length), resultado)
  }
}

function PassoDaPrevia({
  planilha,
  mapa,
  semTitulos,
  aoVoltar,
  aoImportar,
}: {
  planilha: PlanilhaLida
  mapa: MapaDosClientes
  semTitulos: boolean
  aoVoltar: () => void
  aoImportar: (novos: number) => void
}) {
  const linhas = useMemo(
    () => montarLinhasDosClientes(planilha, mapa, semTitulos),
    [planilha, mapa, semTitulos],
  )
  const previa = useMemo(() => previaDosClientes(linhas), [linhas])
  // Só as linhas aceitas vão ao servidor (ele confere de novo).
  const aceitas = useMemo(() => {
    const deFora = new Set(previa.deFora.map(({ linha }) => linha))
    return linhas.filter(({ linha }) => !deFora.has(linha))
  }, [linhas, previa])
  const [naLista, setNaLista] = useState<{ novos: number; jaNaLista: number } | null>(null)
  const [enviadas, setEnviadas] = useState(0)
  const [novos, setNovos] = useState(0)
  const [enviando, setEnviando] = useState(false)
  const [falha, setFalha] = useState<string | null>(null)
  const [tentativa, setTentativa] = useState(0)
  const restantes = previa.deFora.length - LINHAS_A_MOSTRAR

  // A prévia confere no servidor quem já está na lista, sem gravar.
  useEffect(() => {
    let valida = true
    const soma = { novos: 0, jaNaLista: 0 }
    emPartes(aceitas, true, 0, (_, parcial) => {
      soma.novos += parcial.novos
      soma.jaNaLista += parcial.jaNaLista
    })
      .then(() => valida && setNaLista(soma))
      .catch((erro) => valida && setFalha(mensagemDoErro(erro)))
    return () => {
      valida = false
    }
  }, [aceitas, tentativa])

  async function importar() {
    setEnviando(true)
    setFalha(null)
    let soma = novos
    try {
      // Continua de onde parou: repetir uma parte já gravada não duplica.
      await emPartes(aceitas, false, enviadas, (feitas, parcial) => {
        soma += parcial.novos
        setNovos(soma)
        setEnviadas(feitas)
      })
      aoImportar(soma)
    } catch (erro) {
      setFalha(mensagemDoErro(erro))
      setEnviando(false)
    }
  }

  if (!naLista) {
    return (
      <div className="grid gap-4">
        <Cabecalho titulo="Confira antes de importar" />
        {falha ? (
          <AvisoFixo tom="perigo" titulo="Não deu para conferir a planilha">
            {falha}
          </AvisoFixo>
        ) : (
          <p className="text-muted-foreground" role="status">
            Conferindo quem já está na sua lista…
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {falha ? (
            <Button
              onClick={() => {
                setFalha(null)
                setTentativa((n) => n + 1)
              }}
            >
              Tentar de novo
            </Button>
          ) : null}
          <Button variant="ghost" onClick={aoVoltar}>
            Voltar
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-4">
      <Cabecalho titulo="Confira antes de importar" />
      <div className="grid grid-cols-3 gap-2">
        {[
          { numero: naLista.novos, legenda: 'aceitas' },
          {
            numero: previa.porMotivo.sem_chave + previa.porMotivo.cnpj_invalido,
            legenda: 'sem chave',
          },
          { numero: previa.porMotivo.repetido + naLista.jaNaLista, legenda: 'repetidas' },
        ].map(({ numero, legenda }) => (
          <div key={legenda} className={cardVariants({ espaco: 'compacto' })}>
            <p className="text-2xl font-extrabold">{milhar(numero)}</p>
            <p className="text-muted-foreground">{legenda}</p>
          </div>
        ))}
      </div>
      {naLista.jaNaLista > 0 ? (
        <p className="text-muted-foreground">
          {naLista.jaNaLista === 1
            ? '1 já estava na sua lista.'
            : `${milhar(naLista.jaNaLista)} já estavam na sua lista.`}
        </p>
      ) : null}
      {previa.deFora.length > 0 ? (
        <section className="grid gap-2">
          <h2 className="text-lg">Ficam de fora</h2>
          <ul className="grid gap-2">
            {previa.deFora.slice(0, LINHAS_A_MOSTRAR).map(({ linha, motivo, nome }) => (
              <li key={linha} className="flex items-center gap-3">
                <span className="text-muted-foreground shrink-0">linha {linha}</span>
                <span className="min-w-0 flex-1 truncate font-semibold">{nome || '—'}</span>
                <Badge>{TEXTO_DO_MOTIVO_DO_CLIENTE[motivo]}</Badge>
              </li>
            ))}
          </ul>
          {restantes > 0 ? (
            <p className="text-muted-foreground">
              E mais {milhar(restantes)} {restantes === 1 ? 'linha' : 'linhas'}.
            </p>
          ) : null}
        </section>
      ) : null}
      {enviando ? (
        <p className="text-muted-foreground" role="status">
          Importando: {milhar(enviadas)} de {milhar(aceitas.length)} linhas enviadas.
        </p>
      ) : null}
      {falha ? (
        <AvisoFixo tom="perigo" titulo="Não deu para importar tudo">
          {falha}
          {enviadas > 0
            ? ` ${milhar(enviadas)} de ${milhar(aceitas.length)} linhas já entraram; tente de novo para o resto.`
            : null}
        </AvisoFixo>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={naLista.novos === 0}
          carregando={enviando && 'Importando…'}
          onClick={() => void importar()}
        >
          {naLista.novos === 0
            ? 'Nenhum cliente novo'
            : `Importar ${milhar(naLista.novos)} ${naLista.novos === 1 ? 'cliente' : 'clientes'}`}
        </Button>
        <Button variant="ghost" disabled={enviando} onClick={aoVoltar}>
          Voltar
        </Button>
      </div>
    </div>
  )
}

export function ImportarClientes({
  aoSair,
  aoVerLista,
}: {
  aoSair: () => void
  aoVerLista: () => void
}) {
  const [etapa, setEtapa] = useState<Etapa>({ passo: 'arquivo' })

  function aoLer(planilha: PlanilhaLida) {
    const semTitulos = semTitulosNaPlanilha(planilha.linhas[0] ?? [])
    const linhas = clientesNaPlanilha(planilha, semTitulos)
    if (linhas === 0) return setEtapa({ passo: 'arquivo', recusa: { motivo: 'vazia' } })
    if (linhas > MAXIMO_DE_CLIENTES_POR_IMPORTACAO) {
      return setEtapa({ passo: 'arquivo', recusa: { motivo: 'muitas', linhas } })
    }
    const mapa = semTitulos
      ? { nome: null, cnpj: null, telefone: null, email: null }
      : palpiteDasColunasDosClientes(planilha.linhas[0] ?? [])
    setEtapa({ passo: 'colunas', planilha, mapa, semTitulos })
  }

  switch (etapa.passo) {
    case 'arquivo':
      return <PassoDoArquivo recusa={etapa.recusa} aoLer={aoLer} aoSair={aoSair} />
    case 'colunas':
      return (
        <PassoDasColunas
          {...etapa}
          aoMudar={(mapa) => setEtapa({ ...etapa, mapa })}
          aoTrocar={() => setEtapa({ passo: 'arquivo' })}
          aoSeguir={() => {
            const previa = previaDosClientes(
              montarLinhasDosClientes(etapa.planilha, etapa.mapa, etapa.semTitulos),
            )
            if (previa.aceitas === 0 && previa.porMotivo.repetido === 0) {
              return setEtapa({ passo: 'arquivo', recusa: { motivo: 'sem_chave' } })
            }
            setEtapa({ ...etapa, passo: 'previa' })
          }}
        />
      )
    case 'previa':
      return (
        <PassoDaPrevia
          {...etapa}
          aoVoltar={() => setEtapa({ ...etapa, passo: 'colunas' })}
          aoImportar={(novos) => setEtapa({ passo: 'feito', novos })}
        />
      )
    case 'feito':
      return (
        <div className="grid gap-4">
          <div className="grid gap-2">
            <div>
              <Badge variant="sucesso">importado</Badge>
            </div>
            <h1>
              {milhar(etapa.novos)}{' '}
              {etapa.novos === 1 ? 'cliente nunca será abordado' : 'clientes nunca serão abordados'}
            </h1>
            <p className="text-muted-foreground">
              Vale para todos os seus agentes, a partir de agora.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={aoVerLista}>Ver clientes atuais</Button>
            <Button variant="ghost" onClick={() => setEtapa({ passo: 'arquivo' })}>
              Importar outra planilha
            </Button>
          </div>
        </div>
      )
  }
}
