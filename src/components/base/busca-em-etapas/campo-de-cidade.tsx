'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { CheckIcon, Loader2Icon, MapPinIcon } from 'lucide-react'

import { CLASSES_DO_CAMPO } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import type {
  Municipio,
  RespostaDaUltimaCidade,
  RespostaDasCidades,
  RespostaDoCep,
} from '@shared/contratos/receita'
import { digitosDoCep, formatarCep, nomeDaCidade } from './formatar'

/** Como o campo fala com o servidor. Nos testes, um fetch simulado. */
export type BuscarNaApi = (url: string) => Promise<Response>

const buscarDeVerdade: BuscarNaApi = (url) =>
  fetch(url, { headers: { accept: 'application/json' } })

/** Espera entre a última tecla e a busca no autocompletar. */
const ESPERA_DO_AUTOCOMPLETAR_MS = 250
const MINIMO_DE_LETRAS = 2

type Aba = 'cidade' | 'cep'

type EstadoDaLista =
  | { tipo: 'fechada' }
  | { tipo: 'buscando' }
  | { tipo: 'cidades'; cidades: Municipio[] }
  | { tipo: 'nenhuma' }
  | { tipo: 'erro' }

type EstadoDoCep =
  | { tipo: 'vazio' }
  | { tipo: 'buscando' }
  | { tipo: 'encontrado'; cidade: Municipio }
  | { tipo: 'nao_encontrado' }

async function lerJson<T>(resposta: Response): Promise<T> {
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`)
  return (await resposta.json()) as T
}

/**
 * Cidade ou CEP, em abas (mockups 03, 06B, 08 e 09). Controlado: recebe a cidade escolhida e
 * avisa a troca. Fala só com `/api/cidades` (autocompletar), `/api/cidades/cep` (CEP → cidade) e
 * `/api/cidades/ultima` (vem preenchido com a cidade da última busca, se ainda não houver uma).
 * O CEP nunca sai do componente: só a cidade que ele achou (R6.3c).
 *
 *   const [cidade, setCidade] = useState<Municipio | null>(null)
 *   <CampoDeCidade valor={cidade} aoMudar={setCidade} />
 *
 * Teclado no autocompletar: setas para escolher, Enter confirma, Esc fecha.
 */
export function CampoDeCidade({
  valor,
  aoMudar,
  rotulo = 'Cidade',
  ajuda = 'Vem preenchida com a cidade da sua última busca.',
  usarUltimaCidade = true,
  buscar = buscarDeVerdade,
  desligado = false,
  className,
}: {
  valor: Municipio | null
  aoMudar: (cidade: Municipio) => void
  /** Nome do campo para leitores de tela (as abas já dizem "Cidade" e "CEP"). */
  rotulo?: string
  /** Texto embaixo do campo, na aba Cidade. */
  ajuda?: string | null
  /** Busca a cidade da última busca ao abrir, quando `valor` vem vazio. */
  usarUltimaCidade?: boolean
  buscar?: BuscarNaApi
  desligado?: boolean
  className?: string
}) {
  const id = useId()
  const idDaLista = `${id}-lista`
  const idDaAjuda = `${id}-ajuda`
  const idDoAvisoDoCep = `${id}-cep-aviso`

  const [aba, setAba] = useState<Aba>('cidade')
  const [texto, setTexto] = useState(valor ? nomeDaCidade(valor) : '')
  const [editando, setEditando] = useState(false)
  const [lista, setLista] = useState<EstadoDaLista>({ tipo: 'fechada' })
  const [ativa, setAtiva] = useState(-1)
  const [cep, setCep] = useState('')
  const [estadoDoCep, setEstadoDoCep] = useState<EstadoDoCep>({ tipo: 'vazio' })

  const campoDaCidade = useRef<HTMLInputElement>(null)
  // A pessoa já mexeu: a cidade da última busca não pode chegar depois e passar por cima.
  const mexeu = useRef(false)
  const pedidoDaLista = useRef(0)
  const pedidoDoCep = useRef(0)
  // `aoMudar` e `buscar` mudam a cada render da tela; o efeito da última cidade usa a mais nova.
  const aoMudarAtual = useRef(aoMudar)
  const buscarAtual = useRef(buscar)
  useEffect(() => {
    aoMudarAtual.current = aoMudar
    buscarAtual.current = buscar
  })

  // Fora da edição, o campo mostra a cidade escolhida.
  const textoMostrado = editando ? texto : valor ? nomeDaCidade(valor) : texto

  // Cidade da última busca.
  useEffect(() => {
    if (!usarUltimaCidade || valor) return
    let cancelado = false
    buscarAtual
      .current('/api/cidades/ultima')
      .then((resposta) => lerJson<RespostaDaUltimaCidade>(resposta))
      .then(({ cidade }) => {
        if (!cancelado && cidade && !mexeu.current) aoMudarAtual.current(cidade)
      })
      .catch(() => {
        // Sem a última cidade, o campo só começa vazio.
      })
    return () => {
      cancelado = true
    }
    // Só ao abrir: depois disso quem manda é a pessoa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Autocompletar: espera a pessoa parar de digitar e descarta respostas fora de ordem.
  const esperaDaLista = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(esperaDaLista.current), [])

  function procurarCidades(consulta: string) {
    clearTimeout(esperaDaLista.current)
    const pedido = ++pedidoDaLista.current
    if (consulta.length < MINIMO_DE_LETRAS) {
      setLista({ tipo: 'fechada' })
      setAtiva(-1)
      return
    }
    setLista((anterior) => (anterior.tipo === 'cidades' ? anterior : { tipo: 'buscando' }))
    esperaDaLista.current = setTimeout(() => {
      buscar(`/api/cidades?q=${encodeURIComponent(consulta)}`)
        .then((resposta) => lerJson<RespostaDasCidades>(resposta))
        .then(({ cidades }) => {
          if (pedido !== pedidoDaLista.current) return
          setLista(cidades.length > 0 ? { tipo: 'cidades', cidades } : { tipo: 'nenhuma' })
          setAtiva(cidades.length > 0 ? 0 : -1)
        })
        .catch(() => {
          if (pedido === pedidoDaLista.current) setLista({ tipo: 'erro' })
        })
    }, ESPERA_DO_AUTOCOMPLETAR_MS)
  }

  function escolher(cidade: Municipio) {
    mexeu.current = true
    fecharLista()
    setTexto(nomeDaCidade(cidade))
    aoMudar(cidade)
  }

  function fecharLista() {
    clearTimeout(esperaDaLista.current)
    pedidoDaLista.current++
    setEditando(false)
    setLista({ tipo: 'fechada' })
    setAtiva(-1)
  }

  function aoDigitarCidade(novo: string) {
    mexeu.current = true
    setEditando(true)
    setTexto(novo)
    procurarCidades(novo.trim())
  }

  function aoTeclarNaCidade(evento: KeyboardEvent<HTMLInputElement>) {
    const cidades = lista.tipo === 'cidades' ? lista.cidades : []
    switch (evento.key) {
      case 'ArrowDown':
        if (cidades.length === 0) return
        evento.preventDefault()
        setAtiva((i) => (i + 1) % cidades.length)
        break
      case 'ArrowUp':
        if (cidades.length === 0) return
        evento.preventDefault()
        setAtiva((i) => (i <= 0 ? cidades.length - 1 : i - 1))
        break
      case 'Enter': {
        if (cidades.length === 0) return
        evento.preventDefault()
        escolher(cidades[Math.max(ativa, 0)])
        break
      }
      case 'Escape':
        if (lista.tipo === 'fechada' && !editando) return
        evento.preventDefault()
        fecharLista()
        break
    }
  }

  async function procurarCep(digitos: string) {
    const pedido = ++pedidoDoCep.current
    setEstadoDoCep({ tipo: 'buscando' })
    try {
      const resposta = await lerJson<RespostaDoCep>(await buscar(`/api/cidades/cep?cep=${digitos}`))
      if (pedido !== pedidoDoCep.current) return
      if (resposta.encontrado) {
        setEstadoDoCep({ tipo: 'encontrado', cidade: resposta.cidade })
        mexeu.current = true
        setEditando(false)
        setTexto(nomeDaCidade(resposta.cidade))
        aoMudar(resposta.cidade)
      } else {
        setEstadoDoCep({ tipo: 'nao_encontrado' })
      }
    } catch {
      // Serviço fora conta como não encontrado: a saída é a mesma (escolher na lista).
      if (pedido === pedidoDoCep.current) setEstadoDoCep({ tipo: 'nao_encontrado' })
    }
  }

  function aoDigitarCep(novo: string) {
    mexeu.current = true
    const digitos = digitosDoCep(novo)
    setCep(formatarCep(digitos))
    if (digitos.length === 8) {
      void procurarCep(digitos)
    } else {
      pedidoDoCep.current++
      setEstadoDoCep({ tipo: 'vazio' })
    }
  }

  function irParaALista() {
    setAba('cidade')
    // A aba nova monta o campo no próximo quadro.
    requestAnimationFrame(() => campoDaCidade.current?.focus())
  }

  const listaAberta = lista.tipo !== 'fechada'
  const cidades = lista.tipo === 'cidades' ? lista.cidades : []
  const idDaAtiva = ativa >= 0 && cidades[ativa] ? `${id}-opcao-${ativa}` : undefined

  return (
    <div data-slot="campo-de-cidade" className={cn('grid gap-2', className)}>
      <Tabs value={aba} onValueChange={(nova) => setAba(nova as Aba)} className="gap-2">
        <TabsList aria-label="Procurar por" className="w-fit">
          <TabsTrigger value="cidade">Cidade</TabsTrigger>
          <TabsTrigger value="cep">CEP</TabsTrigger>
        </TabsList>
      </Tabs>

      {aba === 'cidade' ? (
        <div>
          <div className="relative">
            <MapPinIcon
              aria-hidden="true"
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2"
            />
            <input
              ref={campoDaCidade}
              id={`${id}-cidade`}
              type="text"
              role="combobox"
              aria-label={rotulo}
              aria-autocomplete="list"
              aria-expanded={listaAberta}
              aria-controls={idDaLista}
              aria-activedescendant={idDaAtiva}
              aria-describedby={ajuda ? idDaAjuda : undefined}
              autoComplete="off"
              autoCapitalize="words"
              autoCorrect="off"
              enterKeyHint="search"
              spellCheck={false}
              placeholder="Digite a cidade"
              disabled={desligado}
              value={textoMostrado}
              onChange={(evento) => aoDigitarCidade(evento.target.value)}
              onKeyDown={aoTeclarNaCidade}
              onFocus={(evento) => evento.target.select()}
              onBlur={fecharLista}
              className={cn(CLASSES_DO_CAMPO, 'h-13 py-2 pr-10 pl-11')}
            />
            {lista.tipo === 'buscando' ? (
              <Loader2Icon
                aria-hidden="true"
                className="text-muted-foreground absolute top-1/2 right-3.5 size-4.5 -translate-y-1/2 animate-spin"
              />
            ) : null}

            {listaAberta ? (
              <ul
                id={idDaLista}
                role="listbox"
                aria-label="Cidades encontradas"
                className="bg-card border-input absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-lg border-[1.5px] py-1"
              >
                {cidades.map((cidade, i) => (
                  <li
                    key={cidade.codigo}
                    id={`${id}-opcao-${i}`}
                    role="option"
                    aria-selected={i === ativa}
                    // `mousedown` para escolher antes do `blur` do campo fechar a lista.
                    onMouseDown={(evento) => {
                      evento.preventDefault()
                      escolher(cidade)
                    }}
                    onMouseMove={() => setAtiva(i)}
                    className={cn(
                      'active:bg-pedra flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 py-2.5',
                      i === ativa && 'bg-pedra font-semibold',
                    )}
                  >
                    <span>{cidade.nome}</span>
                    <span className="text-muted-foreground">{cidade.uf}</span>
                  </li>
                ))}
                {lista.tipo === 'buscando' ? (
                  <li role="presentation" className="text-muted-foreground px-4 py-2.5">
                    Procurando…
                  </li>
                ) : null}
                {lista.tipo === 'nenhuma' ? (
                  <li role="presentation" className="text-muted-foreground px-4 py-2.5">
                    Nenhuma cidade com esse nome. Confira a grafia ou use o CEP.
                  </li>
                ) : null}
                {lista.tipo === 'erro' ? (
                  <li role="presentation" className="text-muted-foreground px-4 py-2.5">
                    Não deu para buscar as cidades agora. Digite de novo em instantes.
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>

          {ajuda ? (
            <p id={idDaAjuda} className="text-muted-foreground mt-2 text-base">
              {ajuda}
            </p>
          ) : null}
        </div>
      ) : (
        <div>
          <input
            id={`${id}-cep`}
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            enterKeyHint="done"
            aria-label="CEP"
            aria-describedby={estadoDoCep.tipo === 'vazio' ? undefined : idDoAvisoDoCep}
            aria-invalid={estadoDoCep.tipo === 'nao_encontrado' || undefined}
            placeholder="00000-000"
            maxLength={9}
            disabled={desligado}
            value={cep}
            onChange={(evento) => aoDigitarCep(evento.target.value)}
            className={cn(
              CLASSES_DO_CAMPO,
              'h-13 py-2',
              estadoDoCep.tipo === 'nao_encontrado' &&
                'border-atencao aria-invalid:border-atencao aria-invalid:ring-0',
            )}
          />
          <p
            id={idDoAvisoDoCep}
            role="status"
            className={cn(
              'mt-2 min-h-6 text-base',
              estadoDoCep.tipo === 'encontrado' && 'text-sucesso font-semibold',
              estadoDoCep.tipo !== 'encontrado' && 'text-muted-foreground',
            )}
          >
            {estadoDoCep.tipo === 'vazio' ? 'Digite os 8 números do CEP.' : null}
            {estadoDoCep.tipo === 'buscando' ? 'Procurando o CEP…' : null}
            {estadoDoCep.tipo === 'encontrado' ? (
              <span className="inline-flex items-center gap-1.5">
                <CheckIcon aria-hidden="true" className="size-4" />
                {nomeDaCidade(estadoDoCep.cidade)}
              </span>
            ) : null}
            {estadoDoCep.tipo === 'nao_encontrado' ? (
              <>
                Não achamos esse CEP agora.{' '}
                <button
                  type="button"
                  onClick={irParaALista}
                  className="text-foreground focus-visible:ring-ring inline-flex min-h-11 cursor-pointer items-center rounded-md font-semibold underline underline-offset-4 outline-none focus-visible:ring-2"
                >
                  Escolha a cidade na lista
                </button>
                .
              </>
            ) : null}
          </p>
        </div>
      )}
    </div>
  )
}
