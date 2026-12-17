'use client'

import { Children, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRightIcon } from 'lucide-react'

import { useHidratado } from '@/components/base/formulario'
import { useSair } from '@/components/base/hooks/use-sair'
import { LINK_DO_WHATSAPP_DE_SUPORTE } from '@/components/base/suporte'
import { Bloco } from '@/components/entrada/blocos'
import { Botao } from '@/components/entrada/botoes'
import { Toque, Toques } from '@/components/entrada/campos'
import {
  BarraDeEnvio,
  Conversa,
  FalaDaAssistente,
  FalaSua,
  MensagemPronta,
} from '@/components/entrada/conversa'
import { Doca, PeDaTela, TelaDeEntrada, TopoDaConversa } from '@/components/entrada/tela'
import {
  MINIMO_DE_EMPRESAS_NA_PREVIA,
  podeBuscarAPrevia,
  previaComResultado,
  previaEmAndamento,
  type PreviaDoOnboarding,
} from '@/app/api/onboarding/_lib/previa'
import type { SituacaoDoOnboarding } from '@/app/api/onboarding/_lib/situacao'
import type { OfertaDoComecoGravada } from '@/app/api/onboarding/_lib/tratadores'
import { descreverJanela, formatarTelefone } from '@/app/api/numero/_lib/textos'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { VERSAO_DA_RESPONSABILIDADE } from '@/content/legal/versoes'
import {
  ESTILO_PADRAO,
  ESTILOS_DE_ABORDAGEM,
  IDS_DOS_ESTILOS,
  ehIdDeEstilo,
  type IdDoEstilo,
} from '@shared/agente/estilos'
import type { JanelaDeEnvio } from '@shared/contratos/conta'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import type { Municipio, RespostaDasCidades, RespostaDoCep } from '@shared/contratos/receita'
import { normalizarCelular } from '@shared/regras/telefone'
import { exemploDoEstilo } from './passos/estilos'
import {
  ehCep,
  noPlural,
  PROGRESSO_DA_ETAPA,
  resolverCidade,
  rotuloDaOferta,
  SUGESTOES_DE_OFERTA,
  SUGESTOES_DE_TIPO,
  type CidadeResolvida,
  type EtapaDaConversa,
} from './roteiro'
import { EscolhaDaJanela } from './telas/contato'
import { aceitarOsTermos, BlocoDoAchado, LinkNoBalao } from './telas/empresas'

/** De quanto em quanto tempo a conversa confere se a busca em andamento já terminou. */
export const INTERVALO_DA_BUSCA_EM_ANDAMENTO_MS = 4_000

/** O balão vermelho do quadro 07, quando a busca não respondeu. */
const BUSCA_FALHOU = 'Não consegui buscar agora. Vamos tentar de novo?'

/** O que fica no pé da conversa: a barra de escrever, o botão da etapa ou nada (a assistente trabalha). */
type Pe =
  | {
      tipo: 'barra'
      placeholder: string
      rotulo: string
      aoEnviar: (texto: string) => void
      telefone?: boolean
      desligada?: boolean
    }
  | { tipo: 'botao'; botao: ReactNode }
  | null

/** O "?" do topo: o suporte no WhatsApp (o chat de suporte só abre com o cadastro pronto). */
function abrirSuporte() {
  window.open(LINK_DO_WHATSAPP_DE_SUPORTE, '_blank', 'noopener,noreferrer')
}

/** Lê o texto da barra, limpa o campo e entrega o texto (vazio não vai). */
function enviarDaBarra(aoEnviar: (texto: string) => void) {
  return (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault()
    const formulario = evento.currentTarget
    const campo = formulario.elements.namedItem('resposta')
    if (!(campo instanceof HTMLInputElement)) return
    const texto = campo.value.trim()
    if (!texto) return
    campo.value = ''
    aoEnviar(texto)
  }
}

/** A espera dentro de um balão da assistente (`.load` do quadro 03). */
function EsperaNoBalao() {
  return (
    <span
      aria-hidden="true"
      className="mt-2.5 block h-1.5 w-[150px] overflow-hidden rounded-full bg-(--entrada-petroleo-3)"
    >
      <span className="block h-full w-[45%] rounded-full bg-(--entrada-ouro) motion-safe:animate-pulse" />
    </span>
  )
}

/** Linha pequena dentro do balão da assistente, embaixo da pergunta. */
function NotaNoBalao({ children }: { children: ReactNode }) {
  return (
    <span className="mt-1.5 block text-sm leading-[19px] text-(--entrada-apoio-no-escuro)">
      {children}
    </span>
  )
}

/**
 * "Sair da conta", discreto, no alto da conversa: quem entrou com a conta errada (ou quer continuar
 * depois) não fica preso no começo. Alvo de 44 px de altura, em texto de apoio, para não competir
 * com a pergunta.
 */
function SairDaConta() {
  const { sair, saindo } = useSair()
  return (
    <button
      type="button"
      onClick={() => void sair()}
      disabled={saindo}
      className="min-h-11 cursor-pointer text-sm text-(--entrada-apoio) underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-3 focus-visible:outline-(--entrada-ouro) disabled:cursor-default"
    >
      {saindo ? 'Saindo…' : 'Sair da conta'}
    </button>
  )
}

/**
 * A moldura da conversa: no celular, o topo escuro com a assistente, o "?" e a barra fina de avanço; no
 * computador (quadro 09), o lado escuro com a assistente buscando e a conversa numa coluna de 520 px.
 * O pé (barra de escrever ou botão) fica grudado embaixo enquanto a conversa rola.
 */
function MolduraDaConversa({
  etapa,
  doca,
  pe,
  hidratado,
  children,
}: {
  etapa: EtapaDaConversa
  doca: { titulo: string; texto: string }
  pe: Pe
  hidratado: boolean
  children: ReactNode
}) {
  // A fala nova fica à vista: a conversa desce até o fim a cada etapa e a cada fala nova (um recado
  // ou um balão de erro na mesma etapa ficaria escondido atrás do pé).
  const falas = Children.count(children)
  useEffect(() => {
    window.scrollTo({ top: document.documentElement.scrollHeight })
  }, [etapa, falas])

  return (
    <TelaDeEntrada doca={<Doca pose="buscando" titulo={doca.titulo} texto={doca.texto} />}>
      <div className="lg:hidden">
        <TopoDaConversa progresso={PROGRESSO_DA_ETAPA[etapa]} aoPedirSuporte={abrirSuporte} />
      </div>
      <div className="flex flex-1 flex-col lg:mx-auto lg:w-full lg:max-w-[520px] lg:py-[30px]">
        <div className="flex justify-end px-[22px] lg:px-0">
          <SairDaConta />
        </div>
        <Conversa>{children}</Conversa>
        {pe && (
          <div className="sticky bottom-0 bg-(--entrada-fundo) pt-1">
            {pe.tipo === 'barra' ? (
              <BarraDeEnvio
                // Uma barra por pergunta: o que ficou escrito numa não passa para a outra.
                key={`${etapa}-${pe.placeholder}`}
                rotulo={pe.rotulo}
                placeholder={pe.placeholder}
                desligada={pe.desligada || !hidratado}
                onSubmit={enviarDaBarra(pe.aoEnviar)}
                campo={
                  pe.telefone
                    ? { type: 'tel', inputMode: 'tel', autoComplete: 'tel-national' }
                    : undefined
                }
              />
            ) : (
              <PeDaTela className="pt-3 lg:px-0 lg:pb-0">{pe.botao}</PeDaTela>
            )}
          </div>
        )}
      </div>
    </TelaDeEntrada>
  )
}

/**
 * O começo em conversa com a assistente (`design/telas/comecar.html`). Antes de pagar: o tipo de
 * empresa, a cidade, a busca grátis dentro da conversa, o aceite dos termos, o que você vende e a
 * primeira mensagem pronta, com "Ver minha campanha" (leva a Campanhas; o pagamento só é pedido
 * ao conectar o número). Depois de pagar, a mesma conversa continua
 * com o que faltou: onde avisar, os dias e o horário e conectar o número.
 */
export function ConversaDoComeco({ inicial }: { inicial: SituacaoDoOnboarding }) {
  return inicial.concluido ? (
    <DepoisDePagar inicial={inicial} />
  ) : (
    <AntesDePagar inicial={inicial} />
  )
}

// ---------------------------------------------------------------------------------------------
// Antes de pagar (quadros 01 a 07 e 09)
// ---------------------------------------------------------------------------------------------

function AntesDePagar({ inicial }: { inicial: SituacaoDoOnboarding }) {
  const roteador = useRouter()
  const hidratado = useHidratado()
  const [dados, setDados] = useState(inicial)
  const salvar = (parcial: Partial<SituacaoDoOnboarding>) =>
    setDados((atuais) => ({ ...atuais, ...parcial }))

  const [agora, setAgora] = useState(() => Date.now())
  /** "Mudar o tipo": a conversa recomeça do tipo de empresa, sem apagar a busca já feita. */
  const [refazendo, setRefazendo] = useState(false)
  const [nichoNovo, setNichoNovo] = useState<string | null>(null)
  const [recadoDoTipo, setRecadoDoTipo] = useState<string | null>(null)
  /** A cidade escrita enquanto a assistente confere na lista. */
  const [cidadeEscrita, setCidadeEscrita] = useState<string | null>(null)
  const [conferindo, setConferindo] = useState(false)
  const [opcoesDeCidade, setOpcoesDeCidade] = useState<Municipio[] | null>(null)
  const [recadoDaCidade, setRecadoDaCidade] = useState<string | null>(null)
  const [buscando, setBuscando] = useState<{ cidade: string } | null>(null)
  const [falhaDaBusca, setFalhaDaBusca] = useState<{
    mensagem: string
    /** A cidade da tentativa que falhou, para o balão branco continuar na conversa. */
    cidade: string
    repetir: () => void
  } | null>(null)
  /** "Seguir com 4": fica com as poucas que vieram. */
  const [seguiu, setSeguiu] = useState(false)
  const [pulando, setPulando] = useState(false)
  const [aceitouAgora, setAceitouAgora] = useState(false)
  const [aceitando, setAceitando] = useState(false)
  const [falhaDoAceite, setFalhaDoAceite] = useState<string | null>(null)
  /** O que você vende já foi gravado (com o perfil e o estilo padrão). */
  const [ofertaSalva, setOfertaSalva] = useState(inicial.passo === 'estilo')
  const [respostaDaOferta, setRespostaDaOferta] = useState<string | null>(null)
  const [pedindoTextoDaOferta, setPedindoTextoDaOferta] = useState(false)
  /** A oferta esperando o nome (o login não trouxe um nome que sirva). */
  const [ofertaSemNome, setOfertaSemNome] = useState<{
    trilha: TrilhaDeOferta | null
    oferta: string | null
  } | null>(null)
  const [salvandoOferta, setSalvandoOferta] = useState(false)
  const [falhaDaOferta, setFalhaDaOferta] = useState<string | null>(null)
  /**
   * "Mudar" na mensagem pronta: a assistente pergunta o que mudar (`escolher`), o tom (outro estilo) ou o
   * que você vende com outras palavras (`oferta`).
   */
  const [mudando, setMudando] = useState<'escolher' | 'oferta' | null>(null)
  /** O tom escolhido no "Mudar", enquanto é gravado. */
  const [tomEscolhido, setTomEscolhido] = useState<IdDoEstilo | null>(null)
  const [semMensagem, setSemMensagem] = useState(false)
  const [montando, setMontando] = useState(false)
  const [falhaDoMontar, setFalhaDoMontar] = useState<string | null>(null)

  const previa = refazendo ? null : dados.previa
  const nicho = refazendo ? nichoNovo : (dados.previa?.nicho ?? nichoNovo)
  const emAndamento = !refazendo && previaEmAndamento(dados.previa, agora)
  const empresas = previa?.empresas ?? []
  const achadas = Math.max(previa?.paraAbordar ?? 0, empresas.length)
  const comResultado = previaComResultado(previa)
  const podeBuscar = podeBuscarAPrevia(previa)
  /** Achou menos que o mínimo e ainda dá para tentar outra cidade (quadro 06). */
  const poucasAchadas =
    comResultado &&
    empresas.length < MINIMO_DE_EMPRESAS_NA_PREVIA &&
    podeBuscar &&
    !dados.aceitouOsTermos
  const resultadoServe =
    Boolean(previa) && (previa!.pulada || (comResultado && (!poucasAchadas || seguiu)))
  const estilo = dados.estilos.find(ehIdDeEstilo) ?? ESTILO_PADRAO
  const nome = dados.nomeDeApresentacao ?? dados.respostas.apresentacao ?? 'você'
  const mensagem =
    previa?.mensagem?.texto ?? (semMensagem ? exemploDoEstilo(estilo, nome, dados.trilha) : null)

  const etapa: EtapaDaConversa = !nicho
    ? 'tipo'
    : buscando || emAndamento
      ? 'buscando'
      : !previa && !falhaDaBusca
        ? 'cidade'
        : !resultadoServe
          ? 'resultado'
          : !dados.aceitouOsTermos
            ? 'termos'
            : !ofertaSalva
              ? 'oferta'
              : 'mensagem'

  // Busca rodando (a pessoa recarregou no meio): confere de tempos em tempos até o resultado chegar.
  useEffect(() => {
    if (!emAndamento) return
    const consultar = () => {
      if (document.hidden) return
      setAgora(Date.now())
      roteador.refresh()
    }
    const relogio = setInterval(consultar, INTERVALO_DA_BUSCA_EM_ANDAMENTO_MS)
    document.addEventListener('visibilitychange', consultar)
    return () => {
      clearInterval(relogio)
      document.removeEventListener('visibilitychange', consultar)
    }
  }, [emAndamento, roteador])

  // A primeira mensagem, escrita para a primeira empresa da busca, assim que a oferta é gravada.
  const precisaDaMensagem =
    etapa === 'mensagem' && comResultado && !previa?.mensagem && !semMensagem && !mudando
  useEffect(() => {
    if (!precisaDaMensagem) return
    let cancelado = false
    pedir<{ previa: PreviaDoOnboarding }>('/api/onboarding/previa', 'POST', {
      acao: 'mensagem',
      estilo,
    })
      .then(({ previa: nova }) => {
        if (cancelado) return
        if (nova.mensagem) setDados((atuais) => ({ ...atuais, previa: nova }))
        else setSemMensagem(true)
      })
      .catch(() => {
        // Sem a mensagem da IA, fica o exemplo do estilo: a conversa não trava por isso.
        if (!cancelado) setSemMensagem(true)
      })
    return () => {
      cancelado = true
    }
  }, [precisaDaMensagem, estilo])

  function responderTipo(texto: string) {
    setRecadoDoTipo(null)
    setNichoNovo(texto)
    setOpcoesDeCidade(null)
    setRecadoDaCidade(null)
    setFalhaDaBusca(null)
  }

  async function buscar(tipo: string, cidade: Municipio | string) {
    setFalhaDaBusca(null)
    setRecadoDaCidade(null)
    setOpcoesDeCidade(null)
    setBuscando({ cidade: typeof cidade === 'string' ? cidade : cidade.nome })
    try {
      const { previa: nova } = await pedir<{ previa: PreviaDoOnboarding }>(
        '/api/onboarding/previa',
        'POST',
        { acao: 'buscar', fonte: 'google', nicho: tipo, cidade },
      )
      setRefazendo(false)
      setSeguiu(false)
      salvar({ previa: nova })
    } catch (erro) {
      const campos = erro instanceof ErroDoPedido ? erro.campos : {}
      const status = erro instanceof ErroDoPedido ? erro.status : 0
      if (campos.nicho) {
        setRefazendo(true)
        setNichoNovo(null)
        setRecadoDoTipo(campos.nicho)
      } else if (campos.cidade) {
        setRecadoDaCidade(campos.cidade)
      } else {
        setFalhaDaBusca({
          cidade: typeof cidade === 'string' ? cidade : cidade.nome,
          // Recusa com motivo (4xx): a assistente diz o motivo. Fora do ar ou sem internet: o quadro 07.
          mensagem: status >= 400 && status < 500 ? mensagemDoErro(erro) : BUSCA_FALHOU,
          repetir: () => void buscar(tipo, cidade),
        })
      }
      if (status === 409) roteador.refresh()
    } finally {
      setBuscando(null)
      setCidadeEscrita(null)
    }
  }

  async function responderCidade(texto: string) {
    if (!nicho) return
    setFalhaDaBusca(null)
    setRecadoDaCidade(null)
    setOpcoesDeCidade(null)
    setCidadeEscrita(texto)
    setConferindo(true)
    let resolvida: CidadeResolvida
    try {
      if (ehCep(texto)) {
        const resposta = await pedir<RespostaDoCep>(
          `/api/cidades/cep?cep=${texto.replace(/\D/g, '')}`,
        )
        if (!resposta.encontrado) {
          setRecadoDaCidade('Não achei esse CEP. Me diga o nome da cidade.')
          return
        }
        resolvida = { tipo: 'cidade', cidade: resposta.cidade }
      } else {
        const nome = texto.replace(/[\s,/-]+[A-Za-z]{2}$/, '').trim() || texto
        const resposta = await pedir<RespostaDasCidades>(
          `/api/cidades?q=${encodeURIComponent(nome)}`,
        )
        resolvida = resolverCidade(texto, resposta.cidades ?? [])
      }
    } catch {
      // A lista de cidades não respondeu: a busca vai com o nome escrito.
      resolvida = { tipo: 'texto', texto }
    } finally {
      setConferindo(false)
    }
    if (resolvida.tipo === 'escolher') {
      setOpcoesDeCidade(resolvida.opcoes)
      return
    }
    await buscar(nicho, resolvida.tipo === 'cidade' ? resolvida.cidade : resolvida.texto)
  }

  async function seguirSemEmpresas() {
    setFalhaDaBusca(null)
    setPulando(true)
    try {
      const { previa: pulada } = await pedir<{ previa: PreviaDoOnboarding }>(
        '/api/onboarding/previa',
        'POST',
        { acao: 'pular' },
      )
      setRefazendo(false)
      salvar({ previa: pulada })
    } catch (erro) {
      setFalhaDaBusca({
        mensagem: mensagemDoErro(erro),
        cidade: dados.previa?.cidade ?? '',
        repetir: () => void seguirSemEmpresas(),
      })
    } finally {
      setPulando(false)
    }
  }

  async function aceitar() {
    setFalhaDoAceite(null)
    setAceitando(true)
    try {
      await aceitarOsTermos()
      setAceitouAgora(true)
      salvar({ aceitouOsTermos: true, jaAceitouOsTermos: true })
    } catch (erro) {
      setFalhaDoAceite(mensagemDoErro(erro))
    } finally {
      setAceitando(false)
    }
  }

  async function enviarOferta({
    trilha,
    oferta,
    rotulo,
    apresentacao,
  }: {
    trilha: TrilhaDeOferta | null
    oferta: string | null
    rotulo: string
    apresentacao?: string
  }) {
    setFalhaDaOferta(null)
    setRespostaDaOferta(rotulo)
    setSalvandoOferta(true)
    try {
      const salvo = await pedir<OfertaDoComecoGravada>('/api/onboarding/oferta', 'PUT', {
        ...(trilha ? { trilha } : {}),
        ...(oferta ? { oferta } : {}),
        ...(apresentacao ? { apresentacao } : {}),
        // A resposta vale como aceite da responsabilidade pela oferta (a linha no balão).
        ...(dados.aceitouAResponsabilidade
          ? {}
          : { responsabilidade: { aceito: true, versao: VERSAO_DA_RESPONSABILIDADE } }),
      })
      const mudou =
        salvo.oferta !== dados.respostas.oferta ||
        salvo.trilha !== dados.trilha ||
        salvo.nomeDeApresentacao !== dados.nomeDeApresentacao
      salvar({
        trilha: salvo.trilha,
        respostas: { ...dados.respostas, oferta: salvo.oferta },
        nomeDeApresentacao: salvo.nomeDeApresentacao,
        textoDoPerfil: salvo.textoDoPerfil,
        estilos: salvo.estilos.filter(ehIdDeEstilo),
        aceitouAResponsabilidade: true,
        // A mensagem escrita para a oferta antiga saiu no servidor: a assistente escreve outra.
        ...(mudou && dados.previa?.mensagem ? { previa: { ...dados.previa, mensagem: null } } : {}),
      })
      if (mudou) setSemMensagem(false)
      setOfertaSalva(true)
      setPedindoTextoDaOferta(false)
      setOfertaSemNome(null)
      setMudando(null)
    } catch (erro) {
      const campos = erro instanceof ErroDoPedido ? erro.campos : {}
      if (campos.apresentacao) {
        setOfertaSemNome({ trilha, oferta })
      } else if (campos.oferta) {
        setFalhaDaOferta(campos.oferta)
        setPedindoTextoDaOferta(true)
      } else {
        setFalhaDaOferta(mensagemDoErro(erro))
      }
      if (erro instanceof ErroDoPedido && erro.status === 409) roteador.refresh()
    } finally {
      setSalvandoOferta(false)
    }
  }

  function responderOferta(texto: string) {
    if (ofertaSemNome) {
      void enviarOferta({
        ...ofertaSemNome,
        rotulo: respostaDaOferta ?? texto,
        apresentacao: texto,
      })
      return
    }
    // Escrita (ou "Mudar"): mantém a trilha já escolhida; sem ela, a rota usa a de "outra oferta".
    void enviarOferta({
      trilha: mudando === 'oferta' ? dados.trilha : null,
      oferta: texto,
      rotulo: texto,
    })
  }

  /** Outro tom no "Mudar": grava o estilo (o preço fica como está) e a assistente escreve de novo. */
  async function trocarTom(novo: IdDoEstilo) {
    setFalhaDaOferta(null)
    setTomEscolhido(novo)
    try {
      const salvo = await pedir<{ estilos: string[] }>('/api/onboarding/estilos', 'PUT', {
        estilos: [novo],
      })
      salvar({
        estilos: salvo.estilos.filter(ehIdDeEstilo),
        // A mensagem do tom antigo sai: a assistente escreve outra no tom novo.
        ...(dados.previa?.mensagem ? { previa: { ...dados.previa, mensagem: null } } : {}),
      })
      setSemMensagem(false)
      setMudando(null)
    } catch (erro) {
      setFalhaDaOferta(mensagemDoErro(erro))
    } finally {
      setTomEscolhido(null)
    }
  }

  async function montar() {
    setFalhaDoMontar(null)
    setMontando(true)
    try {
      const { destino } = await pedir<{ destino: string }>('/api/onboarding/concluir', 'POST')
      // Quem já assina (isenta, pagou antes) segue nesta conversa, com o que falta depois de pagar.
      // Sem assinatura, o destino é Campanhas (14/12/2026): o pagamento só é pedido ao conectar o
      // número, em `/numero`.
      if (destino === '/comecar') roteador.refresh()
      else roteador.push(destino)
    } catch (erro) {
      setFalhaDoMontar(mensagemDoErro(erro))
      setMontando(false)
    }
  }

  // ---- As falas, na ordem do roteiro ----
  const falas: ReactNode[] = []
  let pe: Pe = null

  falas.push(
    <FalaDaAssistente key="tipo">
      Oi! Eu sou a assistente do PJ Closer. Que tipo de empresa você quer como cliente?
    </FalaDaAssistente>,
  )
  if (recadoDoTipo)
    falas.push(<FalaDaAssistente key="recado-tipo">{recadoDoTipo}</FalaDaAssistente>)
  if (etapa === 'tipo') {
    falas.push(
      <Toques key="toques-tipo" rotulo="Tipos de empresa">
        {SUGESTOES_DE_TIPO.map((tipo) => (
          <Toque key={tipo} onClick={() => responderTipo(tipo)}>
            {tipo}
          </Toque>
        ))}
      </Toques>,
    )
    pe = {
      tipo: 'barra',
      rotulo: 'Tipo de empresa',
      placeholder: 'Ou escreva o tipo',
      aoEnviar: responderTipo,
    }
  } else {
    falas.push(<FalaSua key="nicho">{nicho}</FalaSua>)
    falas.push(<FalaDaAssistente key="cidade">Em que cidade?</FalaDaAssistente>)
  }

  const barraDaCidade = (placeholder = 'Cidade ou CEP'): Pe => ({
    tipo: 'barra',
    rotulo: 'Cidade ou CEP',
    placeholder,
    aoEnviar: (texto) => void responderCidade(texto),
    desligada: conferindo || pulando,
  })

  if (etapa !== 'tipo') {
    // A última busca que terminou (com resultado, sem nada ou com falha), com a resposta da assistente.
    const cidadeDaUltima = falhaDaBusca?.cidade ?? (previa && !emAndamento ? previa.cidade : null)
    /** A pessoa já respondeu outra cidade depois dela: os toques da resposta antiga somem. */
    const respondeuDeNovo = Boolean(cidadeEscrita || buscando)
    const naVez = etapa === 'resultado' && !respondeuDeNovo
    if (cidadeDaUltima) falas.push(<FalaSua key="cidade-anterior">{cidadeDaUltima}</FalaSua>)
    if (falhaDaBusca) {
      falas.push(
        <FalaDaAssistente key="falhou" erro>
          {falhaDaBusca.mensagem}
        </FalaDaAssistente>,
      )
      if (naVez) {
        falas.push(
          <Toques key="toques-falhou">
            <Toque onClick={falhaDaBusca.repetir}>Tentar de novo</Toque>
          </Toques>,
        )
      }
    } else if (previa && !emAndamento && !comResultado) {
      falas.push(
        <FalaDaAssistente key="nenhuma">
          {podeBuscar
            ? 'Não achei nenhuma com telefone por lá. Quer tentar outra cidade ou outro tipo de empresa?'
            : 'Não achei nenhuma com telefone nas buscas grátis. Depois de assinar, você busca quantas vezes quiser.'}
        </FalaDaAssistente>,
      )
      if (naVez && !previa.pulada) {
        falas.push(
          <Toques key="toques-nenhuma">
            {podeBuscar && (
              <Toque
                onClick={() => {
                  setRefazendo(true)
                  setNichoNovo(null)
                }}
              >
                Mudar o tipo
              </Toque>
            )}
            <Toque onClick={() => void seguirSemEmpresas()} disabled={pulando}>
              Seguir sem empresas
            </Toque>
          </Toques>,
        )
      }
    } else if (previa && !emAndamento && poucasAchadas) {
      falas.push(
        <FalaDaAssistente key="poucas">
          Achei só {empresas.length} por lá. Quer tentar uma cidade maior por perto?
        </FalaDaAssistente>,
      )
      if (naVez && !seguiu) {
        falas.push(
          <Toques key="toques-poucas">
            <Toque onClick={() => setSeguiu(true)}>Seguir com {empresas.length}</Toque>
          </Toques>,
        )
      }
    }

    // A resposta nova (ou a primeira): a cidade escrita, o que a assistente achou dela e a busca.
    if (cidadeEscrita) falas.push(<FalaSua key="cidade-escrita">{cidadeEscrita}</FalaSua>)
    else if (emAndamento && dados.previa?.cidade) {
      falas.push(<FalaSua key="cidade-escrita">{dados.previa.cidade}</FalaSua>)
    }
    if (recadoDaCidade)
      falas.push(<FalaDaAssistente key="recado-cidade">{recadoDaCidade}</FalaDaAssistente>)
    if (opcoesDeCidade) {
      falas.push(
        <FalaDaAssistente key="qual-cidade">Achei mais de uma. Qual delas?</FalaDaAssistente>,
      )
      falas.push(
        <Toques key="toques-cidade" rotulo="Cidades">
          {opcoesDeCidade.map((cidade) => (
            <Toque
              key={cidade.codigo}
              onClick={() => {
                setCidadeEscrita(`${cidade.nome}, ${cidade.uf}`)
                void buscar(nicho!, cidade)
              }}
            >
              {cidade.nome}, {cidade.uf}
            </Toque>
          ))}
        </Toques>,
      )
    }
    if (etapa === 'buscando') {
      const onde = buscando?.cidade ?? dados.previa?.cidade ?? ''
      falas.push(
        <FalaDaAssistente key="buscando">
          Procurando {noPlural(nicho ?? '')} em {onde}…
          <EsperaNoBalao />
        </FalaDaAssistente>,
      )
    }
    if (etapa === 'cidade') pe = barraDaCidade()
    if (etapa === 'resultado') {
      // Falhou: a barra aceita outra cidade ("Escreva aqui"). Sem nada e sem tentativa: só seguir.
      if (falhaDaBusca) pe = barraDaCidade('Escreva aqui')
      else if (podeBuscar) pe = barraDaCidade()
    }
  }

  const chegouAoResultado = etapa === 'termos' || etapa === 'oferta' || etapa === 'mensagem'
  if (chegouAoResultado && previa) {
    if (seguiu) falas.push(<FalaSua key="seguiu">Seguir com {empresas.length}</FalaSua>)
    if (previa.pulada || !comResultado) {
      if (previa.pulada) {
        falas.push(<FalaSua key="pulou">Seguir sem empresas</FalaSua>)
      }
      falas.push(
        <FalaDaAssistente key="sem-empresas">
          Tudo bem. Depois de assinar, você busca as empresas que quiser.
        </FalaDaAssistente>,
      )
    } else {
      falas.push(
        <BlocoDoAchado key="achei" quantas={achadas} nicho={previa.nicho} cidade={previa.cidade} />,
      )
    }
  }
  if (etapa === 'termos') {
    falas.push(
      <FalaDaAssistente key="termos">
        Antes de eu falar com elas: você tem 18 anos ou mais e aceita os{' '}
        <LinkNoBalao href="/termos">Termos de uso</LinkNoBalao> e a{' '}
        <LinkNoBalao href="/privacidade">Política de privacidade</LinkNoBalao>?
      </FalaDaAssistente>,
    )
    if (falhaDoAceite) {
      falas.push(
        <FalaDaAssistente key="falha-aceite" erro>
          {falhaDoAceite}
        </FalaDaAssistente>,
      )
    }
    falas.push(
      <Toques key="toques-termos">
        <Toque onClick={() => void aceitar()} disabled={aceitando}>
          Aceito
        </Toque>
      </Toques>,
    )
  } else if (aceitouAgora) {
    falas.push(<FalaSua key="aceito">Aceito</FalaSua>)
  }

  if (etapa === 'oferta' || etapa === 'mensagem') {
    falas.push(
      <FalaDaAssistente key="oferta">
        O que você vende para elas?
        {!inicial.aceitouAResponsabilidade && (
          <NotaNoBalao>
            Respondendo, você confirma que responde pelo que oferece e não oferece nada ilegal.{' '}
            <LinkNoBalao href="/termos">Ver a regra</LinkNoBalao>
          </NotaNoBalao>
        )}
      </FalaDaAssistente>,
    )
  }

  if (etapa === 'oferta') {
    const outraCoisa = pedindoTextoDaOferta && respostaDaOferta === 'Outra coisa'
    if (respostaDaOferta) falas.push(<FalaSua key="resposta-oferta">{respostaDaOferta}</FalaSua>)
    if (outraCoisa || (pedindoTextoDaOferta && !respostaDaOferta)) {
      falas.push(
        <FalaDaAssistente key="outra-coisa">
          Me conta em poucas palavras o que você vende.
        </FalaDaAssistente>,
      )
    }
    if (falhaDaOferta) {
      falas.push(
        <FalaDaAssistente key="falha-oferta" erro>
          {falhaDaOferta}
        </FalaDaAssistente>,
      )
    }
    if (ofertaSemNome) {
      falas.push(
        <FalaDaAssistente key="nome">
          E como você se apresenta para as empresas? Só o seu nome.
        </FalaDaAssistente>,
      )
      pe = {
        tipo: 'barra',
        rotulo: 'Seu nome',
        placeholder: 'Seu nome',
        aoEnviar: responderOferta,
        desligada: salvandoOferta,
      }
    } else {
      if (!pedindoTextoDaOferta && !salvandoOferta) {
        falas.push(
          <Toques key="toques-oferta" rotulo="O que você vende">
            {SUGESTOES_DE_OFERTA.map((sugestao) => (
              <Toque
                key={sugestao.rotulo}
                onClick={() => {
                  if (sugestao.trilha === null) {
                    setFalhaDaOferta(null)
                    setRespostaDaOferta(sugestao.rotulo)
                    setPedindoTextoDaOferta(true)
                    return
                  }
                  void enviarOferta({
                    trilha: sugestao.trilha,
                    oferta: null,
                    rotulo: sugestao.rotulo,
                  })
                }}
              >
                {sugestao.rotulo}
              </Toque>
            ))}
          </Toques>,
        )
      }
      pe = {
        tipo: 'barra',
        rotulo: 'O que você vende',
        placeholder: pedindoTextoDaOferta ? 'O que você vende' : 'Ou escreva',
        aoEnviar: responderOferta,
        desligada: salvandoOferta,
      }
    }
  }

  if (etapa === 'mensagem') {
    falas.push(
      <FalaSua key="resposta-oferta">
        {respostaDaOferta ?? rotuloDaOferta(dados.trilha, dados.respostas.oferta)}
      </FalaSua>,
    )
    if (comResultado) {
      falas.push(
        <FalaDaAssistente key="pronto">
          Pronto. É assim que vou abordar as {achadas}:
        </FalaDaAssistente>,
      )
      falas.push(
        mensagem ? (
          <MensagemPronta
            key="mensagem"
            texto={mensagem}
            aoMudar={
              mudando
                ? undefined
                : () => {
                    setFalhaDaOferta(null)
                    setMudando('escolher')
                  }
            }
          />
        ) : (
          <FalaDaAssistente key="escrevendo">
            Escrevendo a primeira mensagem…
            <EsperaNoBalao />
          </FalaDaAssistente>
        ),
      )
    } else {
      falas.push(
        <FalaDaAssistente key="pronto">
          Pronto. No painel você escolhe as empresas e eu começo a abordar.
        </FalaDaAssistente>,
      )
    }
    if (mudando === 'escolher') {
      falas.push(
        <FalaDaAssistente key="mudar">
          O que você quer mudar? Posso escrever em outro tom.
        </FalaDaAssistente>,
      )
      if (tomEscolhido) {
        falas.push(
          <FalaSua key="tom-escolhido">
            Tom {ESTILOS_DE_ABORDAGEM[tomEscolhido].nome.toLowerCase()}
          </FalaSua>,
        )
      }
      if (falhaDaOferta) {
        falas.push(
          <FalaDaAssistente key="falha-tom" erro>
            {falhaDaOferta}
          </FalaDaAssistente>,
        )
      }
      if (!tomEscolhido) {
        falas.push(
          <Toques key="toques-mudar" rotulo="O que mudar">
            {IDS_DOS_ESTILOS.filter((id) => id !== estilo).map((id) => (
              <Toque key={id} onClick={() => void trocarTom(id)}>
                Tom {ESTILOS_DE_ABORDAGEM[id].nome.toLowerCase()}
              </Toque>
            ))}
            <Toque
              onClick={() => {
                setFalhaDaOferta(null)
                setMudando('oferta')
              }}
            >
              O que eu vendo
            </Toque>
            <Toque onClick={() => setMudando(null)}>Deixar assim</Toque>
          </Toques>,
        )
      }
    } else if (mudando === 'oferta') {
      falas.push(
        <FalaDaAssistente key="mudar">
          Me conta com outras palavras o que você vende, que eu escrevo de novo.
        </FalaDaAssistente>,
      )
      if (falhaDaOferta) {
        falas.push(
          <FalaDaAssistente key="falha-mudar" erro>
            {falhaDaOferta}
          </FalaDaAssistente>,
        )
      }
      pe = {
        tipo: 'barra',
        rotulo: 'O que você vende',
        placeholder: 'O que você vende',
        aoEnviar: responderOferta,
        desligada: salvandoOferta,
      }
    } else {
      if (falhaDoMontar) {
        falas.push(
          <FalaDaAssistente key="falha-montar" erro>
            {falhaDoMontar}
          </FalaDaAssistente>,
        )
      }
      pe = {
        tipo: 'botao',
        botao: (
          <Botao
            tom="ouro"
            largura="cheia"
            onClick={() => void montar()}
            esperando={montando && 'Abrindo…'}
            disabled={!hidratado}
          >
            {falhaDoMontar
              ? 'Tentar de novo'
              : dados.assinaturaPaga
                ? 'Continuar'
                : comResultado
                  ? 'Ver minha campanha'
                  : 'Ir para o painel'}
            <ArrowRightIcon aria-hidden="true" />
          </Botao>
        ),
      }
    }
  }

  return (
    <MolduraDaConversa
      etapa={etapa}
      hidratado={hidratado}
      pe={pe}
      doca={{
        titulo: 'Vamos achar seus primeiros clientes',
        texto: 'Três perguntas e a assistente já mostra quem dá para abordar.',
      }}
    >
      {falas}
    </MolduraDaConversa>
  )
}

// ---------------------------------------------------------------------------------------------
// Depois de pagar (quadro 08): conectar o número e, com ele conectado, onde avisar e os dias e o
// horário
// ---------------------------------------------------------------------------------------------

/** "De segunda a sexta, das 9h às 18h": a janela como resposta de um toque. */
function janelaEmFrase(janela: JanelaDeEnvio): string {
  const frase = descreverJanela(janela)
  return frase.charAt(0).toUpperCase() + frase.slice(1)
}

/**
 * A ordem do desenho: primeiro o número (vai a `/numero`, que devolve a pessoa para cá assim que o
 * número conecta), depois onde avisar e os dias e o horário, gravados juntos. Com o contato gravado,
 * a conversa termina no Início.
 */
function DepoisDePagar({ inicial }: { inicial: SituacaoDoOnboarding }) {
  const roteador = useRouter()
  const hidratado = useHidratado()
  /** O WhatsApp de aviso respondido (`null`: só no e-mail), com o que o balão branco mostra. */
  const [aviso, setAviso] = useState<{ whatsapp: string | null; resposta: string } | null>(null)
  const [recadoDoAviso, setRecadoDoAviso] = useState<string | null>(null)
  const [escolhendoJanela, setEscolhendoJanela] = useState(false)
  const [respostaDaJanela, setRespostaDaJanela] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [falha, setFalha] = useState<{ mensagem: string; janela: JanelaDeEnvio } | null>(null)
  const [salvo, setSalvo] = useState(false)
  const [abrindo, setAbrindo] = useState(false)

  const etapa: EtapaDaConversa = !inicial.numeroConectado
    ? 'numero'
    : !aviso
      ? 'aviso'
      : !salvo
        ? 'janela'
        : 'pronto'

  function responderAviso(texto: string) {
    if (normalizarCelular(texto) === null) {
      setRecadoDoAviso(
        `“${texto}” não parece um celular. Mande com DDD, por exemplo (11) 91234-5678.`,
      )
      return
    }
    setRecadoDoAviso(null)
    setAviso({ whatsapp: texto, resposta: formatarTelefone(normalizarCelular(texto)) || texto })
  }

  async function salvarContato(janela: JanelaDeEnvio, resposta: string) {
    if (!aviso) return
    setFalha(null)
    setRespostaDaJanela(resposta)
    setSalvando(true)
    try {
      await pedir('/api/onboarding/contato', 'PUT', { whatsappPessoal: aviso.whatsapp, janela })
      setSalvo(true)
      setEscolhendoJanela(false)
    } catch (erro) {
      const campos = erro instanceof ErroDoPedido ? erro.campos : {}
      if (campos.whatsappPessoal) {
        setAviso(null)
        setRespostaDaJanela(null)
        setRecadoDoAviso(campos.whatsappPessoal)
      } else {
        setFalha({ mensagem: campos.janela ?? mensagemDoErro(erro), janela })
      }
    } finally {
      setSalvando(false)
    }
  }

  function irPara(caminho: string) {
    setAbrindo(true)
    roteador.push(caminho)
  }

  const falas: ReactNode[] = []
  let pe: Pe = null

  // A conta isenta (e a do teste grátis) não pagou: o balão não fala em pagamento.
  const abertura = inicial.pagou ? 'Pagamento confirmado!' : 'Tudo certo por aqui!'

  if (etapa === 'numero') {
    falas.push(
      <FalaDaAssistente key="numero">
        {abertura} Falta só conectar o seu WhatsApp.
      </FalaDaAssistente>,
      <Bloco
        key="bloco-numero"
        tom="escuro"
        titulo="Seu número"
        frase="Conecte o WhatsApp"
        legenda="leva um minuto"
        pose="espiando"
      />,
    )
    pe = {
      tipo: 'botao',
      botao: (
        <Botao
          tom="ouro"
          largura="cheia"
          esperando={abrindo && 'Abrindo…'}
          disabled={!hidratado}
          onClick={() => irPara('/numero')}
        >
          Conectar agora
          <ArrowRightIcon aria-hidden="true" />
        </Botao>
      ),
    }
    return (
      <MolduraDaDepois etapa={etapa} hidratado={hidratado} pe={pe}>
        {falas}
      </MolduraDaDepois>
    )
  }

  falas.push(
    <FalaDaAssistente key="aviso">
      Número conectado! Onde te aviso quando uma empresa se interessar?
      <NotaNoBalao>
        No seu WhatsApp pessoal, com DDD. Também aviso no e-mail
        {inicial.emailDoLogin ? ` ${inicial.emailDoLogin}` : ''}.
      </NotaNoBalao>
    </FalaDaAssistente>,
  )
  if (etapa === 'aviso') {
    if (recadoDoAviso)
      falas.push(<FalaDaAssistente key="recado-aviso">{recadoDoAviso}</FalaDaAssistente>)
    falas.push(
      <Toques key="toques-aviso" rotulo="Onde avisar">
        {inicial.whatsappPessoal && (
          <Toque
            onClick={() => {
              setRecadoDoAviso(null)
              setAviso({
                whatsapp: inicial.whatsappPessoal,
                resposta: formatarTelefone(inicial.whatsappPessoal),
              })
            }}
          >
            {formatarTelefone(inicial.whatsappPessoal)}
          </Toque>
        )}
        <Toque
          onClick={() => {
            setRecadoDoAviso(null)
            setAviso({ whatsapp: null, resposta: 'Só no e-mail' })
          }}
        >
          Só no e-mail
        </Toque>
      </Toques>,
    )
    pe = {
      tipo: 'barra',
      rotulo: 'Seu WhatsApp com DDD',
      placeholder: 'Seu WhatsApp com DDD',
      aoEnviar: responderAviso,
      telefone: true,
    }
  } else {
    falas.push(<FalaSua key="resposta-aviso">{aviso!.resposta}</FalaSua>)
    falas.push(
      <FalaDaAssistente key="janela">
        Em que dias e horário eu posso puxar conversa?
      </FalaDaAssistente>,
    )
  }

  if (etapa === 'janela') {
    if (respostaDaJanela) falas.push(<FalaSua key="resposta-janela">{respostaDaJanela}</FalaSua>)
    if (falha) {
      falas.push(
        <FalaDaAssistente key="falha" erro>
          {falha.mensagem}
        </FalaDaAssistente>,
        <Toques key="toques-falha">
          <Toque
            disabled={salvando}
            onClick={() => void salvarContato(falha.janela, respostaDaJanela ?? '')}
          >
            Tentar de novo
          </Toque>
          <Toque
            disabled={salvando}
            onClick={() => {
              setFalha(null)
              setRespostaDaJanela(null)
              setEscolhendoJanela(true)
            }}
          >
            Escolher outros
          </Toque>
        </Toques>,
      )
    } else if (escolhendoJanela) {
      falas.push(
        <EscolhaDaJanela
          key="escolha"
          inicial={inicial.janela}
          desligada={salvando}
          aoEscolher={(janela) => void salvarContato(janela, janelaEmFrase(janela))}
        />,
      )
    } else if (!respostaDaJanela) {
      falas.push(
        <Toques key="toques-janela" rotulo="Dias e horário">
          <Toque onClick={() => void salvarContato(inicial.janela, janelaEmFrase(inicial.janela))}>
            {janelaEmFrase(inicial.janela)}
          </Toque>
          <Toque onClick={() => setEscolhendoJanela(true)}>Escolher outros</Toque>
        </Toques>,
      )
    }
  }

  if (etapa === 'pronto') {
    falas.push(<FalaSua key="resposta-janela">{respostaDaJanela}</FalaSua>)
    falas.push(
      <FalaDaAssistente key="pronto">
        Pronto. Agora é comigo: eu puxo conversa e te aviso quando alguém se interessar.
      </FalaDaAssistente>,
    )
    pe = {
      tipo: 'botao',
      botao: (
        <Botao
          tom="ouro"
          largura="cheia"
          esperando={abrindo && 'Abrindo…'}
          onClick={() => irPara('/inicio')}
        >
          Ir para o Início
          <ArrowRightIcon aria-hidden="true" />
        </Botao>
      ),
    }
  }

  return (
    <MolduraDaDepois etapa={etapa} hidratado={hidratado} pe={pe}>
      {falas}
    </MolduraDaDepois>
  )
}

function MolduraDaDepois({
  etapa,
  hidratado,
  pe,
  children,
}: {
  etapa: EtapaDaConversa
  hidratado: boolean
  pe: Pe
  children: ReactNode
}) {
  return (
    <MolduraDaConversa
      etapa={etapa}
      hidratado={hidratado}
      pe={pe}
      doca={{
        titulo: 'Falta pouco para começar',
        texto:
          'O número conectado e duas perguntas, e a assistente já pode puxar conversa por você.',
      }}
    >
      {children}
    </MolduraDaConversa>
  )
}
