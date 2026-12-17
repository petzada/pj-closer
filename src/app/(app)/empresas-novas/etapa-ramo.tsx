'use client'

// Etapa 1, Ramo (mockup 02): o tipo de empresa em texto livre, as atividades da Receita sugeridas
// pela IA (até 6, todas já marcadas, como os portes do recorte) e quantas empresas desse ramo
// abriram no último ano no Brasil. A sugestão do mesmo nicho fica guardada no servidor: digitar de
// novo um tipo de empresa já visto não chama a IA.
import { useEffect, useId, useRef, useState } from 'react'
import { CheckIcon, Loader2Icon, PlusIcon, SparklesIcon } from 'lucide-react'
import { CartaoDeGanho } from '@/components/base/busca-em-etapas'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import {
  MAXIMO_DE_CNAES_POR_BUSCA,
  type Atividade,
  type RespostaDaSugestao,
  type RespostaDosCnaes,
} from '@shared/contratos/receita'
import { pedirReceita } from './api'
import type { Escolhas } from './estado'
import { formatarCnae } from './textos'
import { respostaDa, useContagem } from './use-contagem'

const ESPERA_DA_SUGESTAO_MS = 900
const ESPERA_DA_LISTA_MS = 250

type Sugestao = 'parada' | 'sugerindo' | 'sem_sugestao'

/** Procura na lista de atividades da Receita, para adicionar à mão. */
function AdicionarAtividade({
  jaEscolhidas,
  aoEscolher,
  aoFechar,
  focar,
}: {
  /** Aberta por um toque em "Adicionar": o campo recebe o foco. Aberta sozinha, não. */
  focar: boolean
  jaEscolhidas: string[]
  aoEscolher: (atividade: Atividade) => void
  aoFechar: () => void
}) {
  const id = useId()
  const [texto, setTexto] = useState('')
  const [lista, setLista] = useState<Atividade[] | null>(null)
  const [falhou, setFalhou] = useState(false)
  const pedido = useRef(0)

  useEffect(() => {
    const consulta = texto.trim()
    const numero = ++pedido.current
    if (consulta.length < 2) return
    const espera = setTimeout(() => {
      pedirReceita<RespostaDosCnaes>(`/api/receita/cnaes?q=${encodeURIComponent(consulta)}`)
        .then(({ atividades }) => {
          if (numero !== pedido.current) return
          setFalhou(false)
          setLista(atividades)
        })
        .catch(() => {
          if (numero === pedido.current) setFalhou(true)
        })
    }, ESPERA_DA_LISTA_MS)
    return () => clearTimeout(espera)
  }, [texto])

  const visiveis = texto.trim().length < 2 ? null : lista
  return (
    <div className="grid gap-2">
      <Label htmlFor={`${id}-busca`}>Procurar atividade</Label>
      <div className="flex gap-2">
        <Input
          id={`${id}-busca`}
          type="search"
          autoFocus={focar}
          autoComplete="off"
          enterKeyHint="search"
          placeholder="Ex.: estética, pet shop, oficina"
          value={texto}
          onChange={(evento) => setTexto(evento.target.value)}
          onKeyDown={(evento) => {
            if (evento.key === 'Escape') aoFechar()
          }}
        />
        <button
          type="button"
          onClick={aoFechar}
          className="focus-visible:ring-ring active:bg-pedra min-h-11 shrink-0 cursor-pointer rounded-full px-3 font-semibold underline underline-offset-4 outline-none focus-visible:ring-2"
        >
          Fechar
        </button>
      </div>
      {falhou ? (
        <p className="text-muted-foreground">
          Não deu para procurar as atividades agora. Tente de novo em instantes.
        </p>
      ) : visiveis && visiveis.length === 0 ? (
        <p className="text-muted-foreground">Nenhuma atividade com esse nome.</p>
      ) : visiveis ? (
        <ul aria-label="Atividades encontradas" className="grid max-h-72 gap-1 overflow-y-auto">
          {visiveis.map((atividade) => {
            const escolhida = jaEscolhidas.includes(atividade.cnae)
            return (
              <li key={atividade.cnae}>
                <button
                  type="button"
                  disabled={escolhida}
                  onClick={() => aoEscolher(atividade)}
                  className="hover:bg-pedra active:bg-pedra focus-visible:ring-ring flex min-h-11 w-full cursor-pointer items-baseline justify-between gap-3 rounded-lg px-3 py-2.5 text-left outline-none focus-visible:ring-2 disabled:cursor-default disabled:opacity-50"
                >
                  <span>{atividade.descricao}</span>
                  <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
                    {formatarCnae(atividade.cnae)}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}

export function EtapaRamo({
  escolhas,
  atividades,
  aoMudar,
  aoConhecerAtividades,
}: {
  escolhas: Escolhas
  /** Descrição das atividades conhecidas, pelo CNAE. */
  atividades: ReadonlyMap<string, Atividade>
  aoMudar: (parcial: Partial<Escolhas>) => void
  aoConhecerAtividades: (lista: Atividade[]) => void
}) {
  const id = useId()
  const [nicho, setNicho] = useState(escolhas.nicho)
  const [sugestao, setSugestao] = useState<Sugestao>('parada')
  const [adicionando, setAdicionando] = useState(false)
  /** A procura foi aberta por um toque (e não sozinha, por falta de sugestão). */
  const [abertaPorToque, setAbertaPorToque] = useState(false)
  // As atividades na tela, marcadas ou não (a última sugestão e as adicionadas à mão). As marcadas
  // são `escolhas.cnaes`; desmarcar deixa a atividade na tela, para marcar de novo.
  const [opcoes, setOpcoes] = useState<string[]>(escolhas.cnaes)
  // O nicho que já tem atividades (vindo do endereço) não é sugerido de novo ao abrir a etapa.
  const ultimoSugerido = useRef(escolhas.cnaes.length > 0 ? escolhas.nicho.trim() : '')
  const aoMudarAtual = useRef(aoMudar)
  const aoConhecerAtual = useRef(aoConhecerAtividades)
  useEffect(() => {
    aoMudarAtual.current = aoMudar
    aoConhecerAtual.current = aoConhecerAtividades
  })

  // A sugestão sai quando a pessoa para de digitar e troca as atividades da lista.
  useEffect(() => {
    const limpo = nicho.trim()
    if (limpo.length < 2 || limpo === ultimoSugerido.current) return
    const controle = new AbortController()
    const espera = setTimeout(() => {
      setSugestao('sugerindo')
      pedirReceita<RespostaDaSugestao>('/api/receita/sugestao', {
        metodo: 'POST',
        corpo: { nicho: limpo },
        sinal: controle.signal,
      })
        .then(({ atividades: sugeridas }) => {
          ultimoSugerido.current = limpo
          const codigos = sugeridas.map((atividade) => atividade.cnae)
          aoConhecerAtual.current(sugeridas)
          setOpcoes(codigos)
          aoMudarAtual.current({ cnaes: codigos })
          setSugestao(sugeridas.length > 0 ? 'parada' : 'sem_sugestao')
          if (sugeridas.length === 0) setAdicionando(true)
        })
        .catch(() => {
          if (controle.signal.aborted) return
          setSugestao('sem_sugestao')
          setAdicionando(true)
        })
    }, ESPERA_DA_SUGESTAO_MS)
    return () => {
      clearTimeout(espera)
      controle.abort()
    }
  }, [nicho])

  const contagem = useContagem(escolhas.cnaes.length > 0 ? { cnaes: escolhas.cnaes } : null)
  const resposta = respostaDa(contagem)
  const cheio = escolhas.cnaes.length >= MAXIMO_DE_CNAES_POR_BUSCA

  const naTela = [...opcoes, ...escolhas.cnaes.filter((cnae) => !opcoes.includes(cnae))]

  /** Marca ou desmarca, na ordem da tela. */
  function alternar(cnae: string) {
    const marcada = escolhas.cnaes.includes(cnae)
    if (!marcada && cheio) return
    const cnaes = marcada
      ? escolhas.cnaes.filter((codigo) => codigo !== cnae)
      : naTela.filter((codigo) => codigo === cnae || escolhas.cnaes.includes(codigo))
    aoMudar({ cnaes })
  }

  function adicionar(atividade: Atividade) {
    aoConhecerAtividades([atividade])
    if (!naTela.includes(atividade.cnae)) setOpcoes([...naTela, atividade.cnae])
    const cnaes = escolhas.cnaes.includes(atividade.cnae)
      ? escolhas.cnaes
      : [...escolhas.cnaes, atividade.cnae].slice(0, MAXIMO_DE_CNAES_POR_BUSCA)
    aoMudar({ cnaes })
    if (cnaes.length >= MAXIMO_DE_CNAES_POR_BUSCA) setAdicionando(false)
  }

  return (
    <>
      <div className="grid gap-5">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-nicho`}>Tipo de empresa</Label>
          <Input
            id={`${id}-nicho`}
            autoComplete="off"
            autoCapitalize="none"
            enterKeyHint="done"
            maxLength={80}
            placeholder="Ex.: clínica de estética"
            value={nicho}
            // O campo não está num formulário: o "Enter" do teclado do celular fecha o teclado,
            // que cobria o "Continuar" do rodapé.
            onKeyDown={(evento) => {
              if (evento.key === 'Enter') evento.currentTarget.blur()
            }}
            onChange={(evento) => {
              setNicho(evento.target.value)
              aoMudar({ nicho: evento.target.value })
            }}
          />
        </div>

        <div className="grid gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id={`${id}-atividades`} className="text-base font-semibold">
              Atividades na Receita
            </h2>
            <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm font-semibold">
              {sugestao === 'sugerindo' ? (
                <Loader2Icon aria-hidden="true" className="size-4 motion-safe:animate-spin" />
              ) : (
                <SparklesIcon aria-hidden="true" className="text-ouro-escuro size-4" />
              )}
              {sugestao === 'sugerindo'
                ? 'Procurando atividades…'
                : 'Sugeridas pelo que você digitou'}
            </span>
          </div>

          <ul aria-labelledby={`${id}-atividades`} className="flex flex-wrap gap-2">
            {naTela.map((cnae) => {
              const descricao = atividades.get(cnae)?.descricao ?? `Atividade ${formatarCnae(cnae)}`
              const marcada = escolhas.cnaes.includes(cnae)
              return (
                <li key={cnae}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={marcada}
                    disabled={!marcada && cheio}
                    onClick={() => alternar(cnae)}
                    className={cn(
                      // Cantos de campo, não de pílula: a descrição da Receita quebra em 2 ou 3 linhas.
                      // A escolhida fica em petróleo, como toda escolha do app.
                      'focus-visible:ring-ring inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-default disabled:opacity-50',
                      marcada ? 'bg-petroleo text-white' : 'bg-pedra text-foreground',
                    )}
                  >
                    {marcada ? <CheckIcon aria-hidden="true" className="size-4 shrink-0" /> : null}
                    <span>
                      {descricao}{' '}
                      <small
                        className={cn(
                          'text-sm font-medium tabular-nums',
                          marcada ? 'text-petroleo-apoio' : 'text-muted-foreground',
                        )}
                      >
                        {formatarCnae(cnae)}
                      </small>
                    </span>
                  </button>
                </li>
              )
            })}
            {!cheio && !adicionando ? (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setAbertaPorToque(true)
                    setAdicionando(true)
                  }}
                  className="border-input focus-visible:ring-ring active:bg-pedra inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] border-dashed px-3.5 font-semibold outline-none focus-visible:ring-2"
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                  Adicionar
                </button>
              </li>
            ) : null}
          </ul>

          {sugestao === 'sem_sugestao' && naTela.length === 0 ? (
            <p role="status" className="text-muted-foreground">
              Não achamos atividades para esse tipo de empresa. Procure na lista da Receita.
            </p>
          ) : null}

          {adicionando && !cheio ? (
            <AdicionarAtividade
              focar={abertaPorToque}
              jaEscolhidas={escolhas.cnaes}
              aoEscolher={adicionar}
              aoFechar={() => {
                setAbertaPorToque(false)
                setAdicionando(false)
              }}
            />
          ) : null}

          <p className="text-muted-foreground text-base">
            Todas já vêm marcadas. Desmarque o que não serve ou adicione outras, até{' '}
            {MAXIMO_DE_CNAES_POR_BUSCA} marcadas.
          </p>
        </div>
      </div>

      {resposta ? (
        <CartaoDeGanho
          className="mt-4"
          numero={resposta.brasil}
          titulo="empresas desse tipo abriram no último ano no Brasil"
          nota="Na próxima etapa, a gente chega na sua cidade."
          carregando={contagem.tipo === 'contando'}
        />
      ) : null}
    </>
  )
}
