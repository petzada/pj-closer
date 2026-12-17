'use client'

// Busca do Google (RF10) no desenho do redesign (DESIGN.md, enquetes 9 e 10): o formulário abre
// com as empresas já buscadas e não abordadas em bloco de ouro, depois a busca nova (fonte, tipo
// de empresa, cidade e botão); o resultado é um número em ouro com "Abordar as N" fixo embaixo.
// A única chamada paga sai de um toque em "Buscar empresas" (ou em "Tentar de novo", depois de uma
// busca que falhou): nada busca sozinho.
import { useState } from 'react'
import Link from 'next/link'
import { ChevronRightIcon, FileSpreadsheetIcon, TriangleAlertIcon } from 'lucide-react'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import type { Municipio } from '@shared/contratos/receita'
import type { BuscaAnterior, BuscaNaTela, BuscasAnterioresNaTela } from '@/app/api/busca/tipos'
import type { SituacaoDaCota } from '@shared/cotas/busca'
import type { SituacaoDoEstoque } from '@shared/cotas/estoque'
import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, NumeroDeDestaque } from '@/components/base/blocos'
import type { BuscarNaApi } from '@/components/base/busca-em-etapas'
import { EsqueletoDeBloco, EstadoVazio } from '@/components/base/estados'
import { Ilustracao } from '@/components/base/ilustracao'
import { CabecalhoDePagina } from '@/components/base/pagina'
import { LINK_DO_SUPORTE } from '@/components/base/suporte'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { CabecalhoComVoltar } from './cabecalho-com-voltar'
import { IndicadorDaCota } from './cota'
import { AvisoDoEstoque } from './estoque'
import { FonteDaBusca } from './fonte-da-busca'
import { FormularioDaBusca } from './formulario-da-busca'
import {
  JanelaDeCampanha,
  type EnvioConcluido,
  type CampanhaParaEscolher,
  type VendedorParaEscolher,
} from './janela-de-campanha'
import { ErroDoPedido, mensagemDoErro, pedir } from './pedir'
import { ResultadoDaBusca } from './resultado-da-busca'
import {
  contextoDaCampanha,
  comNomeEditado,
  idsProntos,
  manterSoLivres,
  marcarUsadas,
  nomeSugerido,
  plural,
  resumoDoEnvio,
  semDonos,
} from './selecao'
import { TITULO_DA_BUSCA } from './textos'

/** Onde a pessoa está: o formulário da busca ou o resultado de uma. */
type Modo = 'formulario' | 'resultado'

const dia = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

/** As empresas já buscadas e ainda não abordadas da busca mais recente, em ouro. */
function EstoqueDaBusca({
  busca,
  abrindo,
  aoUsar,
}: {
  busca: BuscaAnterior
  abrindo: string | null
  aoUsar: () => void
}) {
  return (
    <BlocoDeOuro className="flex flex-col gap-3.5">
      <div>
        <NumeroDeDestaque>{busca.naoUsadas}</NumeroDeDestaque>
        <p className="mt-2 text-xl font-extrabold">
          {busca.naoUsadas === 1
            ? 'empresa buscada e ainda não abordada'
            : 'empresas buscadas e ainda não abordadas'}
        </p>
        <p className="mt-1">
          {nomeSugerido(busca.nicho, busca.cidade)}, busca de {dia.format(busca.feitaEm)}.
        </p>
      </div>
      <Button
        className="w-full"
        disabled={abrindo !== null}
        carregando={abrindo === busca.buscaId && 'Abrindo…'}
        onClick={aoUsar}
      >
        {busca.naoUsadas === 1 ? 'Usar esta empresa' : 'Usar estas empresas'}
      </Button>
    </BlocoDeOuro>
  )
}

/** As outras buscas já feitas: uma linha por busca, que reabre sem gastar busca nova. */
function BuscasAnteriores({
  buscas,
  abrindo,
  aoReabrir,
}: {
  buscas: BuscaAnterior[]
  abrindo: string | null
  aoReabrir: (busca: BuscaAnterior) => void
}) {
  if (buscas.length === 0) return null
  return (
    <section className="grid gap-2">
      <h2>Buscas anteriores</h2>
      <p className="text-muted-foreground -mt-1 mb-1">Reabrir uma busca não gasta busca nova.</p>
      <ul className="grid gap-2">
        {buscas.map((busca) => (
          <li key={busca.buscaId}>
            <button
              type="button"
              disabled={abrindo !== null}
              aria-busy={abrindo === busca.buscaId || undefined}
              aria-label={`Ver empresas de ${nomeSugerido(busca.nicho, busca.cidade)}`}
              onClick={() => aoReabrir(busca)}
              className={cardVariants({
                variante: 'clicavel',
                espaco: 'compacto',
                className:
                  'flex w-full cursor-pointer items-center gap-3 text-left disabled:cursor-default disabled:opacity-60',
              })}
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold wrap-anywhere">
                  {nomeSugerido(busca.nicho, busca.cidade)}
                </span>
                <span className="text-muted-foreground block">
                  {dia.format(busca.feitaEm)} ·{' '}
                  {plural(busca.naoUsadas, 'empresa não abordada', 'empresas não abordadas')}
                </span>
              </span>
              <ChevronRightIcon aria-hidden="true" className="text-muted-foreground size-5" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * Enquanto o Google responde: a assistente buscando com o texto embaixo dela e, depois, o esqueleto do
 * resultado, com o tamanho dos blocos dele (`design/telas/ilustracao-no-app.html`, quadro 06).
 */
function Buscando({ titulo, nicho }: { titulo: string; nicho: string }) {
  return (
    <div className="grid gap-4">
      <h1 className="wrap-anywhere">{titulo}</h1>
      <div className="flex flex-col items-center gap-2.5 pt-1.5 text-center">
        <Ilustracao pose="buscando" tamanho="g" movimento="flutua" sombra prioridade />
        <p role="status" className="text-muted-foreground">
          Procurando {nicho.trim().toLocaleLowerCase('pt-BR')} no Google Maps, conferindo quem tem
          WhatsApp e se é mesmo o tipo de empresa que você pediu. Pode levar até um minuto…
        </p>
      </div>
      <div aria-hidden="true" className="grid gap-4">
        <EsqueletoDeBloco className="h-[200px] rounded-2xl" />
        <EsqueletoDeBloco className="h-[76px]" />
      </div>
    </div>
  )
}

/** Tela de busca: formulário, resultado com seleção, envio para campanha e histórico. */
export function TelaDeBusca({
  conectado,
  anteriores: anterioresIniciais,
  campanhas: campanhasIniciais,
  cota: cotaInicial,
  estoque: estoqueInicial,
  sugestao = null,
  semSite: semSiteInicial = false,
  trilha = null,
  receitaLigada = false,
  vendedores = [],
  buscarNaApi,
}: {
  /**
   * Os vendedores em vigor, quando a conta tem mais de um (seção 16): a empresa de outro vendedor
   * fica de fora e a folha de campanha pergunta qual vendedor aborda. Vazio: tudo como sempre.
   */
  vendedores?: VendedorParaEscolher[]
  conectado: boolean
  anteriores: BuscaAnterior[]
  campanhas: CampanhaParaEscolher[]
  cota: SituacaoDaCota
  /** Estoque de empresas: com a fila cheia para os próximos dias, a busca nova trava. */
  estoque: SituacaoDoEstoque
  /**
   * Tipo de empresa da prévia do onboarding, para a primeira busca já vir preenchida. A cidade da
   * prévia é texto livre (pode haver cidades de mesmo nome): o campo de cidade pede a escolha na lista.
   */
  sugestao?: { nicho: string } | null
  /**
   * Como a opção "Só empresas sem site" abre (`semSitePadrao`): a última escolha da conta ou, sem
   * nenhuma, ligada para quem vende site, landing page ou presença online.
   */
  semSite?: boolean
  /** Trilha da conta, para o estilo sugerido na folha de campanha. */
  trilha?: TrilhaDeOferta | null
  /** Chave `receita_ligada`: o topo mostra a escolha entre o Google Maps e as recém-abertas. */
  receitaLigada?: boolean
  /** Só nos testes: o fetch do campo de cidade. */
  buscarNaApi?: BuscarNaApi
}) {
  const [cota, setCota] = useState(cotaInicial)
  const [estoque, setEstoque] = useState(estoqueInicial)
  const [modo, setModo] = useState<Modo>('formulario')
  const [nicho, setNicho] = useState(sugestao?.nicho ?? '')
  const [semSite, setSemSite] = useState(semSiteInicial)
  const [cidade, setCidade] = useState<Municipio | null>(null)
  const [busca, setBusca] = useState<BuscaNaTela | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [falha, setFalha] = useState<ErroDoPedido | null>(null)
  const [selecao, setSelecao] = useState<Set<string>>(new Set())
  /** Empresas que a folha de campanha vai levar. `null`: folha fechada. */
  const [paraCampanha, setParaCampanha] = useState<string[] | null>(null)
  /** Último envio para campanha, para o recado no topo do resultado. */
  const [envio, setEnvio] = useState<EnvioConcluido | null>(null)
  const [anteriores, setAnteriores] = useState(anterioresIniciais)
  const [campanhas, setCampanhas] = useState(campanhasIniciais)
  const [abrindo, setAbrindo] = useState<string | null>(null)
  /** Empresas que a pessoa excluiu desta busca, para o vazio dizer por que não sobrou nenhuma. */
  const [excluidas, setExcluidas] = useState(0)
  const varios = vendedores.length > 1

  function irPara(proximo: Modo) {
    setModo(proximo)
    requestAnimationFrame(() => window.scrollTo({ top: 0 }))
  }

  function mostrar(recebida: BuscaNaTela) {
    // Com um vendedor só, o dono da empresa é sempre ele: a marca não muda nada na tela.
    const nova = varios ? recebida : { ...recebida, empresas: semDonos(recebida.empresas) }
    setBusca(nova)
    // As livres já vêm marcadas (enquete 10), menos as que o PJ Closer separou por não parecerem do
    // tipo pedido: essas ficam à vista, desmarcadas (melhorias do feedback, tema 2).
    setSelecao(new Set(idsProntos(nova.empresas)))
    setExcluidas(0)
    setEnvio(null)
    setFalha(null)
    irPara('resultado')
  }

  async function atualizarAnteriores() {
    try {
      const atuais = await pedir<BuscasAnterioresNaTela>('/api/busca')
      setAnteriores(atuais.buscas)
      setEstoque(atuais.estoque)
    } catch {
      // A lista de buscas anteriores é um atalho: se não atualizar agora, atualiza na próxima visita.
    }
  }

  async function buscar(digitado: string, soSemSite: boolean) {
    if (!cidade || buscando) return
    setNicho(digitado)
    setSemSite(soSemSite)
    setBuscando(true)
    setFalha(null)
    setEnvio(null)
    requestAnimationFrame(() => window.scrollTo({ top: 0 }))
    try {
      const nova = await pedir<BuscaNaTela>('/api/busca', {
        metodo: 'POST',
        corpo: { nicho: digitado, municipio: cidade.codigo, semSite: soSemSite },
      })
      if (nova.cota) setCota(nova.cota)
      mostrar(nova)
      void atualizarAnteriores()
    } catch (erro) {
      if (erro instanceof ErroDoPedido && erro.codigo === 'cota_esgotada') {
        setCota((atual) => ({ ...atual, nivel: 'esgotada', podeBuscar: false }))
      }
      if (erro instanceof ErroDoPedido && erro.codigo === 'estoque_cheio') {
        // A fila encheu desde que a tela abriu: o recado explica, com os números de agora.
        void atualizarAnteriores()
        setEstoque((atual) => ({ ...atual, travada: true }))
      }
      setFalha(erro instanceof ErroDoPedido ? erro : new ErroDoPedido(mensagemDoErro(erro), 0))
    } finally {
      setBuscando(false)
    }
  }

  async function reabrir(anterior: BuscaAnterior) {
    setAbrindo(anterior.buscaId)
    try {
      mostrar(await pedir<BuscaNaTela>(`/api/busca/${anterior.buscaId}`))
    } catch (erro) {
      avisar.erro('Não foi possível abrir esta busca.', mensagemDoErro(erro))
    } finally {
      setAbrindo(null)
    }
  }

  function aoConcluir(feito: EnvioConcluido, criouCampanha: boolean, vendedorId?: string) {
    const enviadas = new Set(paraCampanha ?? [])
    // Entraram ou foram ignoradas por já estarem em uso: nos dois casos não dá para escolher de novo.
    setBusca((atual) =>
      atual ? { ...atual, empresas: marcarUsadas(atual.empresas, enviadas) } : atual,
    )
    setSelecao((atual) => new Set([...atual].filter((id) => !enviadas.has(id))))
    setEnvio(feito)
    if (criouCampanha) {
      setCampanhas((atuais) => [
        ...atuais,
        { id: feito.campanhaId, nome: feito.nomeDaCampanha, vendedorId },
      ])
    }
    avisar.sucesso(
      `Campanha "${feito.nomeDaCampanha}"`,
      // Campanha nova: a confirmação já diz quando sai a primeira mensagem (ou por que espera).
      [resumoDoEnvio(feito.adicionados, feito.ignorados), feito.comeco].filter(Boolean).join(' '),
    )
    requestAnimationFrame(() => window.scrollTo({ top: 0 }))
    void atualizarAnteriores()
  }

  function aoEditarNome(id: string, nomeNaConversa: string) {
    setBusca((atual) =>
      atual ? { ...atual, empresas: comNomeEditado(atual.empresas, id, nomeNaConversa) } : atual,
    )
  }

  /** A empresa excluída some da lista e da seleção; as buscas anteriores recontam o que sobrou. */
  function aoExcluir(id: string) {
    setBusca((atual) =>
      atual ? { ...atual, empresas: atual.empresas.filter((empresa) => empresa.id !== id) } : atual,
    )
    setSelecao((atual) => new Set([...atual].filter((marcada) => marcada !== id)))
    setExcluidas((quantas) => quantas + 1)
    void atualizarAnteriores()
  }

  const semNumero = !conectado || falha?.codigo === 'sem_conexao'
  const campanhaNova = paraCampanha && busca ? contextoDaCampanha(busca) : null
  // Cota, estoque e número têm recado próprio; o resto é a busca que não deu certo.
  const falhaDaBusca =
    falha &&
    falha.codigo !== 'sem_conexao' &&
    falha.codigo !== 'cota_esgotada' &&
    falha.codigo !== 'estoque_cheio'
      ? falha
      : null

  const folhaDeCampanha =
    paraCampanha && campanhaNova ? (
      <JanelaDeCampanha
        aberta
        aoMudar={(aberta) => (aberta ? undefined : setParaCampanha(null))}
        leadIds={paraCampanha}
        nomeInicial={campanhaNova.nome}
        nicho={campanhaNova.nicho}
        cidade={campanhaNova.cidade}
        campanhas={campanhas}
        aoConcluir={aoConcluir}
        trilha={trilha}
        vendedores={vendedores}
      />
    ) : null

  if (buscando && cidade) {
    return <Buscando titulo={nomeSugerido(nicho, cidade.nome)} nicho={nicho} />
  }

  if (falhaDaBusca && cidade) {
    return (
      <>
        <CabecalhoComVoltar
          titulo={nomeSugerido(nicho, cidade.nome)}
          rotulo="Mudar a busca"
          aoVoltar={() => setFalha(null)}
        />
        <EstadoVazio
          icone={TriangleAlertIcon}
          titulo="A busca não deu certo"
          descricao={
            <>
              {falhaDaBusca.message}
              {/* O Google falhou: a rota devolve a reserva da cota (`cota.workers.test.ts`). */}
              {falhaDaBusca.status >= 500 ? ' Esta busca não foi descontada do seu mês.' : null}
            </>
          }
          acao={
            <>
              <Button onClick={() => void buscar(nicho, semSite)}>Tentar de novo</Button>
              <a href={LINK_DO_SUPORTE} className={buttonVariants({ variant: 'secondary' })}>
                Falar com o suporte
              </a>
            </>
          }
        />
      </>
    )
  }

  if (modo === 'resultado' && busca) {
    return (
      <>
        <ResultadoDaBusca
          busca={busca}
          selecao={manterSoLivres(selecao, busca.empresas)}
          aoMudarSelecao={setSelecao}
          envio={envio}
          aoNovaBusca={() => irPara('formulario')}
          aoAbordar={setParaCampanha}
          aoEditarNome={aoEditarNome}
          aoExcluir={aoExcluir}
          excluidas={excluidas}
        />
        {folhaDeCampanha}
      </>
    )
  }

  // O formulário. O bloco de ouro é da busca mais recente que ainda tem empresa parada.
  const comEstoque = anteriores.find((anterior) => anterior.naoUsadas > 0) ?? null
  const outras = anteriores.filter((anterior) => anterior !== comEstoque)
  const travada = !cota.podeBuscar || estoque.travada

  return (
    <div className="grid gap-4">
      <CabecalhoDePagina titulo={TITULO_DA_BUSCA} className="mb-0 lg:mb-0" />

      {semNumero ? (
        <AvisoFixo
          tom="atencao"
          titulo={varios ? 'Nenhum vendedor está conectado' : 'Conecte o seu número para buscar'}
          acao={
            <Link href="/numero" className={buttonVariants({ variant: 'branco' })}>
              {varios ? 'Conectar um número' : 'Conectar meu número'}
            </Link>
          }
        >
          {varios
            ? `A busca confere quais empresas têm WhatsApp, e quem faz isso é um número conectado. Basta um dos seus ${vendedores.length} vendedores.`
            : 'A busca confere quais empresas têm WhatsApp, e quem faz essa conferência é o seu número conectado. Sem ele, a busca não roda.'}
        </AvisoFixo>
      ) : null}

      {comEstoque ? (
        <EstoqueDaBusca
          busca={comEstoque}
          abrindo={abrindo}
          aoUsar={() => void reabrir(comEstoque)}
        />
      ) : null}

      {/* Buscas do mês acabadas ou fila cheia: o recado fica no lugar da busca nova. */}
      {travada && !semNumero ? (
        <>
          {receitaLigada ? <FonteDaBusca atual="google" /> : null}
          {cota.podeBuscar ? null : <IndicadorDaCota cota={cota} />}
          <AvisoDoEstoque estoque={estoque} />
        </>
      ) : (
        <>
          {comEstoque ? <h2 className="mt-1 -mb-1">Ou faça uma busca nova</h2> : null}
          {receitaLigada ? <FonteDaBusca atual="google" /> : null}
          <FormularioDaBusca
            nicho={nicho}
            semSite={semSite}
            cidade={cidade}
            aoMudarCidade={setCidade}
            cota={cota}
            travado={semNumero}
            secundario={comEstoque !== null}
            aoBuscar={buscar}
            buscarNaApi={buscarNaApi}
          />
        </>
      )}

      {/* O outro caminho para criar campanha: a lista que a pessoa já tem (tema 7). */}
      <Link
        href="/campanhas/importar"
        className={cardVariants({
          variante: 'clicavel',
          espaco: 'compacto',
          className: 'flex items-center gap-3',
        })}
      >
        <span
          aria-hidden="true"
          className="bg-pedra grid size-10 shrink-0 place-items-center rounded-full"
        >
          <FileSpreadsheetIcon className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block leading-snug font-semibold">Já tem uma lista de empresas?</span>
          <span className="text-muted-foreground block">Importe a sua planilha</span>
        </span>
        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
      </Link>

      {busca ? (
        <Button variant="link" className="w-fit" onClick={() => irPara('resultado')}>
          Voltar a {nomeSugerido(busca.nicho, busca.cidade)}
        </Button>
      ) : null}

      {/* Destino do atalho "Ver buscas anteriores" do recado de busca travada. */}
      <div id="buscas-anteriores" className="scroll-mt-20 empty:hidden">
        <BuscasAnteriores buscas={outras} abrindo={abrindo} aoReabrir={reabrir} />
      </div>
    </div>
  )
}
