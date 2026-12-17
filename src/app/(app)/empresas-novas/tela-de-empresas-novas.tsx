'use client'

// A tela de empresas novas inteira: entrada, as 3 etapas e o resultado. O estado das etapas fica
// no endereço (`estado.ts`): cada avanço é um `pushState` (o "Voltar" do navegador volta uma etapa)
// e cada escolha dentro da etapa, um `replaceState` (a recarga não perde nada). O Next sincroniza
// os dois com `useSearchParams`, sem ir ao servidor.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  IndicadorDeEtapas,
  nomeDaCidade,
  ResumoDasEscolhas,
  RodapeDasEtapas,
} from '@/components/base/busca-em-etapas'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { avisar } from '@/components/base/aviso'
import { EsqueletoDeBloco, EstadoDeErro } from '@/components/base/estados'
import { Ilustracao } from '@/components/base/ilustracao'
import { Pagina } from '@/components/base/pagina'
import { CabecalhoComVoltar } from '@/app/(app)/buscar/cabecalho-com-voltar'
import type {
  CampanhaParaEscolher,
  VendedorParaEscolher,
} from '@/app/(app)/buscar/janela-de-campanha'
import type { SituacaoDoEstoque } from '@shared/cotas/estoque'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import type {
  Atividade,
  BuscaAnteriorDaReceita,
  CotaDaReceita,
  Municipio,
  PedidoDeBuscaDaReceita,
  RespostaDaBuscaDaReceita,
  RespostaDasEmpresasDaBusca,
} from '@shared/contratos/receita'
import type { Instante } from '@shared/contratos/tempo'
import { ErroDaReceitaNaTela, mensagemDaFalha, pedirReceita } from './api'
import { Entrada } from './entrada'
import {
  enderecoDa,
  ESCOLHAS_INICIAIS,
  escolhasDos,
  filtrosDas,
  janelaMaior,
  lerEscolhas,
  lerTela,
  NOMES_DAS_ETAPAS,
  ramoCompleto,
  type Escolhas,
  type Etapa,
  type Tela,
} from './estado'
import { cidadeSemEmpresas, EtapaLugar } from './etapa-lugar'
import { EtapaRamo } from './etapa-ramo'
import { EtapaRecorte } from './etapa-recorte'
import { Resultado, type ResultadoNaTela } from './resultado'
import { resumoDoRamo } from './textos'
import { respostaDa, useContagem } from './use-contagem'

export const CAMINHO = '/empresas-novas'

export interface DadosDeEmpresasNovas {
  cota: CotaDaReceita
  /** Quando a cota renova, "01/12". */
  renovaEm: string
  anteriores: BuscaAnteriorDaReceita[]
  estoque: SituacaoDoEstoque
  /** O número de WhatsApp da conta está conectado. */
  conectado: boolean
  campanhas: CampanhaParaEscolher[]
  /** Os vendedores em vigor, quando a conta tem mais de um (seção 16). */
  vendedores?: VendedorParaEscolher[]
  trilha: TrilhaDeOferta | null
  /** As atividades do endereço, com a descrição (para a recarga no meio das etapas). */
  atividades: Atividade[]
  /** A cidade do endereço, com nome e UF. */
  cidade: Municipio | null
  agora: Instante
}

const PERGUNTAS: Record<Etapa, { titulo: string; descricao: string }> = {
  ramo: {
    titulo: 'Que tipo de empresa você procura?',
    descricao:
      'Escreva como você falaria. O PJ Closer traduz para as atividades que a Receita usa.',
  },
  lugar: {
    titulo: 'Em que cidade?',
    descricao: 'Uma cidade por busca. Se preferir, digite um CEP e a cidade vem sozinha.',
  },
  recorte: {
    titulo: 'Quão novas e de que porte?',
    descricao: 'O número embaixo muda a cada escolha.',
  },
}

const INDICE: Record<Etapa, number> = { ramo: 0, lugar: 1, recorte: 2 }

function chaveDaTela(tela: Tela): string {
  if (tela.tipo === 'entrada') return 'entrada'
  if (tela.tipo === 'resultado') return `resultado:${tela.buscaId}`
  return `etapa:${tela.etapa}`
}

function resultadoDaBuscaNova(resposta: RespostaDaBuscaDaReceita): ResultadoNaTela {
  return {
    buscaId: resposta.buscaId,
    nicho: resposta.nicho,
    filtros: resposta.filtros,
    cidade: resposta.cidade,
    empresas: resposta.empresas,
    nova: {
      lidas: resposta.lidas,
      descartadas: resposta.descartadasSemWhatsapp,
      contouNaCota: resposta.contouNaCota,
    },
  }
}

function resultadoDaBuscaAnterior({
  busca,
  empresas,
}: RespostaDasEmpresasDaBusca): ResultadoNaTela {
  return {
    buscaId: busca.id,
    nicho: busca.nicho,
    filtros: busca.filtros,
    cidade: busca.cidade,
    empresas,
    nova: null,
  }
}

export function TelaDeEmpresasNovas(dados: DadosDeEmpresasNovas) {
  const router = useRouter()
  const parametros = useSearchParams()
  const tela = lerTela(parametros)
  const escolhas = lerEscolhas(parametros)

  const [atividadesConhecidas, setAtividades] = useState<ReadonlyMap<string, Atividade>>(
    () => new Map(),
  )
  const [cidadesConhecidas, setCidades] = useState<ReadonlyMap<string, Municipio>>(() => new Map())
  const [resultados, setResultados] = useState<ReadonlyMap<string, ResultadoNaTela>>(
    () => new Map(),
  )
  const [falhasDosResultados, setFalhasDosResultados] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  )
  const [campanhasNovas, setCampanhasNovas] = useState<CampanhaParaEscolher[]>([])
  const [buscando, setBuscando] = useState<'nova' | string | null>(null)
  const [erroDaBusca, setErroDaBusca] = useState<string | null>(null)

  // O que veio do servidor (a recarga no meio das etapas) junto com o que a pessoa já escolheu.
  const atividades = useMemo(
    () => new Map([...dados.atividades.map((a) => [a.cnae, a] as const), ...atividadesConhecidas]),
    [dados.atividades, atividadesConhecidas],
  )
  const cidades = useMemo(
    () =>
      new Map([
        ...(dados.cidade ? [[dados.cidade.codigo, dados.cidade] as const] : []),
        ...cidadesConhecidas,
      ]),
    [dados.cidade, cidadesConhecidas],
  )
  const cidade = escolhas.municipio ? (cidades.get(escolhas.municipio) ?? null) : null
  const campanhas = [...dados.campanhas, ...campanhasNovas]

  function conhecerAtividades(lista: Atividade[]) {
    if (lista.length === 0) return
    setAtividades((atual) => new Map([...atual, ...lista.map((a) => [a.cnae, a] as const)]))
  }

  function conhecerCidade(nova: Municipio) {
    setCidades((atual) => new Map(atual).set(nova.codigo, nova))
  }

  function navegar(destino: Tela, novas: Escolhas, modo: 'avancar' | 'trocar' = 'avancar') {
    const consulta = enderecoDa(destino, novas)
    const url = consulta ? `${CAMINHO}?${consulta}` : CAMINHO
    if (modo === 'avancar') window.history.pushState(null, '', url)
    else window.history.replaceState(null, '', url)
  }

  /** Uma escolha dentro da etapa: troca o endereço sem criar um passo no histórico. */
  function mudarEscolhas(parcial: Partial<Escolhas>) {
    // As escolhas do endereço de agora (duas mudanças seguidas não se atropelam).
    const atuais = lerEscolhas(new URLSearchParams(window.location.search))
    navegar(
      lerTela(new URLSearchParams(window.location.search)),
      { ...atuais, ...parcial },
      'trocar',
    )
  }

  function irParaEtapa(etapa: Etapa, novas: Escolhas = escolhas) {
    setErroDaBusca(null)
    navegar({ tipo: 'etapa', etapa }, novas)
  }

  // Ao trocar de tela, o foco vai para o título (quem usa leitor de tela sabe onde está).
  const chave = chaveDaTela(tela)
  const area = useRef<HTMLDivElement>(null)
  const primeira = useRef(true)
  useEffect(() => {
    if (primeira.current) {
      primeira.current = false
      return
    }
    area.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
    window.scrollTo({ top: 0 })
  }, [chave])

  // "Ver empresas" (ou a recarga no resultado): a busca anterior vem do servidor.
  const buscaAberta = tela.tipo === 'resultado' ? tela.buscaId : null
  useEffect(() => {
    if (!buscaAberta || resultados.has(buscaAberta)) return
    let cancelado = false
    pedirReceita<RespostaDasEmpresasDaBusca>(
      `/api/receita/buscas/${encodeURIComponent(buscaAberta)}`,
    )
      .then((resposta) => {
        if (cancelado) return
        setResultados((atual) =>
          new Map(atual).set(buscaAberta, resultadoDaBuscaAnterior(resposta)),
        )
      })
      .catch((falha) => {
        if (cancelado) return
        setFalhasDosResultados((atual) => new Map(atual).set(buscaAberta, mensagemDaFalha(falha)))
      })
    return () => {
      cancelado = true
    }
  }, [buscaAberta, resultados])

  async function buscar(pedido: PedidoDeBuscaDaReceita, quem: 'nova' | string) {
    if (buscando) return
    setBuscando(quem)
    setErroDaBusca(null)
    try {
      const resposta = await pedirReceita<RespostaDaBuscaDaReceita>('/api/receita/busca', {
        metodo: 'POST',
        corpo: pedido,
      })
      conhecerCidade(resposta.cidade)
      setResultados((atual) => new Map(atual).set(resposta.buscaId, resultadoDaBuscaNova(resposta)))
      navegar({ tipo: 'resultado', buscaId: resposta.buscaId }, ESCOLHAS_INICIAIS)
      // A cota, as buscas anteriores e o estoque da entrada vêm de novo do servidor.
      router.refresh()
    } catch (falha) {
      const mensagem = mensagemDaFalha(falha)
      if (quem === 'nova') setErroDaBusca(mensagem)
      else avisar.erro('Não deu para buscar as próximas 60.', mensagem)
      if (falha instanceof ErroDaReceitaNaTela && falha.codigo) router.refresh()
    } finally {
      setBuscando(null)
    }
  }

  // As contagens de cada etapa (só leitura, sem cota). Só a etapa aberta pede a sua.
  const contagemDoLugar = useContagem(
    tela.tipo === 'etapa' && tela.etapa === 'lugar' && escolhas.municipio
      ? { cnaes: escolhas.cnaes, municipio: escolhas.municipio }
      : null,
  )
  const contagemDoRecorte = useContagem(
    tela.tipo === 'etapa' && tela.etapa === 'recorte' && escolhas.municipio
      ? { cnaes: escolhas.cnaes, municipio: escolhas.municipio, portes: escolhas.portes }
      : null,
  )

  if (tela.tipo === 'entrada') {
    return (
      <Pagina largura="estreita">
        <div ref={area}>
          <Entrada
            cota={dados.cota}
            renovaEm={dados.renovaEm}
            anteriores={dados.anteriores}
            estoque={dados.estoque}
            conectado={dados.conectado}
            repetindo={buscando && buscando !== 'nova' ? buscando : null}
            aoComecar={() => irParaEtapa('ramo', ESCOLHAS_INICIAIS)}
            aoVerEmpresas={(busca) => {
              conhecerCidade(busca.cidade)
              navegar({ tipo: 'resultado', buscaId: busca.id }, ESCOLHAS_INICIAIS)
            }}
            aoBuscarProximas={(busca) => void buscar({ repetirDe: busca.id }, busca.id)}
          />
        </div>
      </Pagina>
    )
  }

  if (tela.tipo === 'resultado') {
    const resultado = resultados.get(tela.buscaId)
    const falha = falhasDosResultados.get(tela.buscaId)
    return (
      <Pagina largura="estreita">
        <div ref={area}>
          {resultado ? (
            <Resultado
              key={resultado.buscaId}
              resultado={resultado}
              cota={dados.cota}
              campanhas={campanhas}
              vendedores={dados.vendedores}
              trilha={dados.trilha}
              agora={dados.agora}
              buscando={buscando === resultado.buscaId}
              aoBuscarProximas={() =>
                void buscar({ repetirDe: resultado.buscaId }, resultado.buscaId)
              }
              aoAmpliar={() => {
                const maior = janelaMaior(resultado.filtros.janelaDias)
                if (!maior) return
                conhecerCidade(resultado.cidade)
                irParaEtapa('recorte', {
                  ...escolhasDos(resultado.nicho, resultado.filtros),
                  janela: maior,
                })
              }}
              aoMudarCidade={() => {
                conhecerCidade(resultado.cidade)
                irParaEtapa('lugar', escolhasDos(resultado.nicho, resultado.filtros))
              }}
              aoCriarCampanha={(nova) => setCampanhasNovas((atuais) => [...atuais, nova])}
            />
          ) : falha ? (
            <>
              <CabecalhoComVoltar
                titulo="Empresas da busca"
                rotulo="Voltar às buscas"
                href={CAMINHO}
              />
              <EstadoDeErro
                titulo="Não conseguimos abrir esta busca"
                descricao={falha}
                aoTentarDeNovo={() =>
                  setFalhasDosResultados((atual) => {
                    const nova = new Map(atual)
                    nova.delete(tela.buscaId)
                    return nova
                  })
                }
              />
            </>
          ) : (
            // O esqueleto do resultado: o título, o bloco do número e a linha do que ficou de fora.
            <div role="status" aria-label="Carregando as empresas da busca" className="grid gap-4">
              <EsqueletoDeBloco className="h-8 w-2/3 rounded-lg" />
              <EsqueletoDeBloco className="h-[200px] rounded-2xl" />
              <EsqueletoDeBloco className="h-[76px]" />
            </div>
          )}
        </div>
      </Pagina>
    )
  }

  const { etapa } = tela
  const pergunta = PERGUNTAS[etapa]
  const resumo = [
    ...(etapa !== 'ramo' ? [resumoDoRamo(escolhas.nicho, escolhas.cnaes.length)] : []),
    ...(etapa === 'recorte' && cidade ? [nomeDaCidade(cidade)] : []),
  ]
  const semEmpresasNaCidade = cidadeSemEmpresas(respostaDa(contagemDoLugar))

  return (
    <Pagina largura="estreita">
      <div ref={area}>
        <IndicadorDeEtapas etapas={NOMES_DAS_ETAPAS} atual={INDICE[etapa]} />
        <ResumoDasEscolhas itens={resumo} />
        <h1 tabIndex={-1} className="outline-none">
          {pergunta.titulo}
        </h1>
        <p className="text-muted-foreground mt-1.5 mb-5 leading-snug">{pergunta.descricao}</p>

        {etapa === 'ramo' ? (
          <EtapaRamo
            escolhas={escolhas}
            atividades={atividades}
            aoMudar={mudarEscolhas}
            aoConhecerAtividades={conhecerAtividades}
          />
        ) : etapa === 'lugar' ? (
          <EtapaLugar
            cidade={cidade}
            contagem={contagemDoLugar}
            aoMudarCidade={(nova) => {
              conhecerCidade(nova)
              mudarEscolhas({ municipio: nova.codigo })
            }}
            aoVoltarAoRamo={() => irParaEtapa('ramo')}
          />
        ) : (
          <EtapaRecorte
            escolhas={escolhas}
            cidade={cidade}
            contagem={contagemDoRecorte}
            cota={dados.cota}
            aoMudar={mudarEscolhas}
          />
        )}

        {etapa === 'recorte' && erroDaBusca ? (
          <AvisoFixo tom="atencao" titulo="A busca não deu certo" className="mt-4">
            {erroDaBusca}
          </AvisoFixo>
        ) : null}
        {etapa === 'recorte' && buscando === 'nova' ? (
          // Espera longa com texto: a assistente buscando em cima dele (quadro 06 da folha da assistente).
          <div className="mt-4 flex flex-col items-center gap-2.5 text-center">
            <Ilustracao pose="buscando" tamanho="g" movimento="flutua" sombra />
            <p role="status" className="text-muted-foreground">
              Conferindo o WhatsApp das empresas. Isso leva alguns segundos.
            </p>
          </div>
        ) : null}
      </div>

      {etapa === 'ramo' ? (
        <RodapeDasEtapas
          hrefVoltar={CAMINHO}
          textoVoltar="Cancelar"
          aoContinuar={() => irParaEtapa('lugar')}
          continuarDesligado={!ramoCompleto(escolhas)}
        />
      ) : etapa === 'lugar' ? (
        <RodapeDasEtapas
          aoVoltar={() => irParaEtapa('ramo')}
          aoContinuar={() => irParaEtapa('recorte')}
          continuarDesligado={!cidade || semEmpresasNaCidade}
        />
      ) : (
        <RodapeDasEtapas
          aoVoltar={() => irParaEtapa('lugar')}
          textoContinuar="Buscar empresas"
          continuando={buscando === 'nova' && 'Buscando…'}
          continuarDesligado={!filtrosDas(escolhas) || buscando !== null}
          aoContinuar={() => {
            const filtros = filtrosDas(escolhas)
            if (filtros) void buscar({ nicho: escolhas.nicho.trim(), filtros }, 'nova')
          }}
        />
      )}
    </Pagina>
  )
}
