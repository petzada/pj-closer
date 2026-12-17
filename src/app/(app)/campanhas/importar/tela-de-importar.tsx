'use client'

// Importar planilha (melhorias do feedback, tema 7; mockup em
// docs/telas/melhorias-feedback/importar-planilha): quatro passos numa tela só, uma decisão por
// passo. O arquivo é lido no navegador e fica na memória da tela até o fim: voltar um passo, errar o
// aceite ou ficar sem conexão não faz a pessoa escolher o arquivo de novo.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { ArrowLeftIcon } from 'lucide-react'
import { ESTILO_PADRAO } from '@shared/agente/estilos'
import { INICIO_PADRAO_DA_CAMPANHA } from '@shared/contratos/campanha'
import type { SituacaoDaImportacao } from '@/app/api/importacao/tratadores'
import type { VendedorParaEscolher } from '@/app/(app)/buscar/janela-de-campanha'
import { pedir } from '@/app/(app)/buscar/pedir'
import { rascunhoInicial } from '@/app/(app)/campanhas/escolha-da-abordagem'
import { EstadoVazio } from '@/components/base/estados'
import { buttonVariants } from '@/components/ui/button'
import {
  conferir,
  empresasNaPlanilha,
  MAPA_VAZIO,
  montarLinhas,
  nomeSugeridoDaCampanha,
  palpiteDasColunas,
  pareceSemTitulos,
  type MapaDeColunas,
} from './colunas'
import type { PlanilhaLida } from './leitura'
import {
  PassoDaCampanha,
  ResultadoDaImportacao,
  type EscolhasDaCampanha,
  type ImportacaoFeita,
} from './passo-da-campanha'
import { PassoDaConferencia, PassoDasColunas, PassoDoArquivo } from './passos'
import { normalizarTelefone } from '@shared/places/telefone'

/** Para onde o "voltar" do primeiro passo e os links de saída levam: a aba das planilhas. */
export const ROTA_DAS_PLANILHAS = '/campanhas?origem=planilha'

type Passo = 'arquivo' | 'colunas' | 'conferencia' | 'campanha' | 'resultado'
const NUMERO_DO_PASSO: Record<Exclude<Passo, 'resultado'>, number> = {
  arquivo: 1,
  colunas: 2,
  conferencia: 3,
  campanha: 4,
}

const CLASSES_DO_VOLTAR =
  'text-muted-foreground hover:text-foreground active:text-foreground focus-visible:ring-ring mb-1 -ml-1 inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-md px-1 text-base font-medium outline-none focus-visible:ring-2'

/**
 * Cabeçalho de cada passo: o voltar de 44 px, "Passo N de 4" e o título, que recebe o foco quando
 * o passo muda (quem usa leitor de tela ouve onde está).
 */
function CabecalhoDoPasso({
  passo,
  titulo,
  voltar,
  referencia,
}: {
  passo?: number
  titulo: ReactNode
  voltar?: { rotulo: string; href?: string; aoVoltar?: () => void }
  referencia: RefObject<HTMLHeadingElement | null>
}) {
  const miolo = voltar ? (
    <>
      <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
      {voltar.rotulo}
    </>
  ) : null
  return (
    <header className="min-w-0">
      {voltar?.href ? (
        <Link href={voltar.href} className={CLASSES_DO_VOLTAR}>
          {miolo}
        </Link>
      ) : voltar ? (
        <button type="button" onClick={voltar.aoVoltar} className={CLASSES_DO_VOLTAR}>
          {miolo}
        </button>
      ) : null}
      {passo ? (
        <p className="text-muted-foreground mb-1 text-sm font-semibold tracking-wide uppercase">
          Passo {passo} de 4
        </p>
      ) : null}
      <h1 ref={referencia} tabIndex={-1} className="wrap-anywhere outline-none">
        {titulo}
      </h1>
    </header>
  )
}

/** Planilha sem títulos: o palpite sai do conteúdo (a coluna com telefone e a primeira com texto). */
function palpiteSemTitulos(primeiraLinha: readonly string[]): MapaDeColunas {
  const telefone = primeiraLinha.findIndex((celula) => normalizarTelefone(celula) !== null)
  const nome = primeiraLinha.findIndex((celula, i) => i !== telefone && /\p{L}/u.test(celula))
  return { ...MAPA_VAZIO, telefone: telefone >= 0 ? telefone : null, nome: nome >= 0 ? nome : null }
}

function palpite(planilha: PlanilhaLida, semTitulos: boolean): MapaDeColunas {
  const primeira = planilha.linhas[0] ?? []
  return semTitulos ? palpiteSemTitulos(primeira) : palpiteDasColunas(primeira)
}

export function TelaDeImportar({
  situacao: situacaoInicial,
  vendedores,
}: {
  /** Aceite e tetos da conta, como o `GET /api/importacao` devolve. */
  situacao: SituacaoDaImportacao
  /** Os vendedores em vigor (quem pode receber empresas). Vazio: ninguém pode agora. */
  vendedores: VendedorParaEscolher[]
}) {
  const titulo = useRef<HTMLHeadingElement>(null)
  const [situacao, setSituacao] = useState(situacaoInicial)
  const [passo, setPasso] = useState<Passo>('arquivo')
  const [planilha, setPlanilha] = useState<PlanilhaLida | null>(null)
  const [semTitulos, setSemTitulos] = useState(false)
  const [mapa, setMapa] = useState<MapaDeColunas>(MAPA_VAZIO)
  const [escolhas, setEscolhas] = useState<EscolhasDaCampanha>(() => escolhasIniciais(''))
  const [feita, setFeita] = useState<ImportacaoFeita | null>(null)

  function escolhasIniciais(nome: string): EscolhasDaCampanha {
    return {
      nome,
      vendedorId: vendedores[0]?.id ?? '',
      inicio: INICIO_PADRAO_DA_CAMPANHA,
      rascunho: rascunhoInicial(ESTILO_PADRAO),
      aceite: false,
    }
  }

  const montadas = useMemo(
    () => (planilha ? montarLinhas(planilha, mapa, semTitulos) : { linhas: [], semNome: [] }),
    [planilha, mapa, semTitulos],
  )
  const conferencia = useMemo(() => conferir(montadas), [montadas])

  // Passo novo: a tela volta ao topo e o título recebe o foco.
  const primeiro = useRef(true)
  useEffect(() => {
    if (primeiro.current) {
      primeiro.current = false
      return
    }
    window.scrollTo({ top: 0 })
    titulo.current?.focus({ preventScroll: true })
  }, [passo])

  /** Os tetos e o aceite de agora (depois de uma importação, a fila e o aceite mudaram). */
  async function atualizarSituacao() {
    try {
      setSituacao(await pedir<SituacaoDaImportacao>('/api/importacao'))
    } catch {
      // Fica com o que a tela já sabia: o servidor confere de novo ao importar.
    }
  }

  function aoLer(lida: PlanilhaLida, veioSemTitulos: boolean) {
    setPlanilha(lida)
    setSemTitulos(veioSemTitulos)
    setMapa(palpite(lida, veioSemTitulos))
    setEscolhas((atuais) => ({ ...atuais, nome: nomeSugeridoDaCampanha(lida.nomeDoArquivo) }))
    setPasso('colunas')
  }

  function mudarTitulos(sem: boolean) {
    if (!planilha) return
    setSemTitulos(sem)
    setMapa(palpite(planilha, sem))
  }

  function recomecar() {
    setPlanilha(null)
    setMapa(MAPA_VAZIO)
    setFeita(null)
    setEscolhas((atuais) => ({ ...escolhasIniciais(''), vendedorId: atuais.vendedorId }))
    setPasso('arquivo')
    void atualizarSituacao()
  }

  if (vendedores.length === 0) {
    return (
      <div className="grid gap-4">
        <CabecalhoDoPasso
          titulo="Importar planilha"
          voltar={{ rotulo: 'Campanhas', href: ROTA_DAS_PLANILHAS }}
          referencia={titulo}
        />
        <EstadoVazio
          titulo="Nenhum vendedor pode receber empresas agora"
          descricao="Para importar uma lista, um vendedor precisa estar com o pagamento em dia. Veja a sua assinatura e volte aqui."
          acao={
            <Link href="/conta" className={buttonVariants()}>
              Ver a assinatura
            </Link>
          }
        />
      </div>
    )
  }

  if (passo === 'resultado' && feita) {
    return (
      <div className="grid gap-4">
        <CabecalhoDoPasso
          titulo={
            feita.resumo.campanhaId
              ? 'Planilha importada'
              : feita.resumo.campanhaJaImportada
                ? 'Planilha já importada'
                : 'Nenhuma empresa entrou'
          }
          referencia={titulo}
        />
        <ResultadoDaImportacao feita={feita} aoRecomecar={recomecar} />
      </div>
    )
  }

  if (passo === 'arquivo' || !planilha) {
    return (
      <div className="grid gap-4">
        <CabecalhoDoPasso
          passo={NUMERO_DO_PASSO.arquivo}
          titulo="Importar planilha"
          voltar={{ rotulo: 'Campanhas', href: ROTA_DAS_PLANILHAS }}
          referencia={titulo}
        />
        <PassoDoArquivo
          situacao={situacao}
          aoLer={(lida) => {
            const sem = pareceSemTitulos(lida.linhas[0] ?? [])
            const empresas = empresasNaPlanilha(lida, sem)
            if (empresas <= situacao.maximoPorPlanilha && empresas > 0) aoLer(lida, sem)
            return empresas
          }}
        />
      </div>
    )
  }

  if (passo === 'colunas') {
    return (
      <div className="grid gap-4">
        <CabecalhoDoPasso
          passo={NUMERO_DO_PASSO.colunas}
          titulo="Qual coluna é o quê?"
          voltar={{ rotulo: 'Trocar o arquivo', aoVoltar: () => setPasso('arquivo') }}
          referencia={titulo}
        />
        <PassoDasColunas
          planilha={planilha}
          mapa={mapa}
          aoMudarMapa={setMapa}
          semTitulos={semTitulos}
          aoMudarTitulos={mudarTitulos}
          maximo={situacao.maximoPorPlanilha}
          aoContinuar={() => setPasso('conferencia')}
        />
      </div>
    )
  }

  if (passo === 'conferencia') {
    return (
      <div className="grid gap-4">
        <CabecalhoDoPasso
          passo={NUMERO_DO_PASSO.conferencia}
          titulo="Confira antes de importar"
          voltar={{ rotulo: 'Mudar as colunas', aoVoltar: () => setPasso('colunas') }}
          referencia={titulo}
        />
        <PassoDaConferencia
          conferencia={conferencia}
          empresas={empresasNaPlanilha(planilha, semTitulos)}
          situacao={situacao}
          aoContinuar={() => setPasso('campanha')}
          aoMudarColunas={() => setPasso('colunas')}
          aoTrocarArquivo={() => setPasso('arquivo')}
        />
      </div>
    )
  }

  const prontas = conferencia.prontas.length
  return (
    <div className="grid gap-4">
      <CabecalhoDoPasso
        passo={NUMERO_DO_PASSO.campanha}
        titulo={
          prontas === 1 ? 'Como abordar esta empresa?' : `Como abordar estas ${prontas} empresas?`
        }
        voltar={{ rotulo: 'Voltar à conferência', aoVoltar: () => setPasso('conferencia') }}
        referencia={titulo}
      />
      <PassoDaCampanha
        vendedores={vendedores}
        situacao={situacao}
        linhas={montadas.linhas}
        conferencia={conferencia}
        escolhas={escolhas}
        aoMudar={setEscolhas}
        aoFaltarOAceite={() => setSituacao((atual) => ({ ...atual, aceitou: false }))}
        aoEncherAFila={atualizarSituacao}
        aoTrocarArquivo={() => setPasso('arquivo')}
        aoImportar={(importacao) => {
          setFeita(importacao)
          setPasso('resultado')
        }}
      />
    </div>
  )
}
