'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowRightIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  CreditCardIcon,
  LoaderCircleIcon,
  LockIcon,
  QrCodeIcon,
  ShieldCheckIcon,
} from 'lucide-react'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, BlocoEscuro } from '@/components/base/blocos'
import { BotaoDeEnviar, CampoDeTexto, Formulario } from '@/components/base/formulario'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TITULO_EM_PERGUNTA, TelaCentral, TopoComVolta } from '@/components/base/tela-central'
import { cn } from '@/lib/utils'
import { formatarReais } from '@shared/agente/regras'
import {
  PARCELAS_DO_ANUAL,
  PRECO_ANUAL_CENTAVOS,
  descontoDoAnual,
  precoRiscadoDoAnual,
  somarUmAno,
  totalDoAnual,
  type ParcelasDoAnual,
} from '@shared/assinatura/anual'
import { CAPACIDADES_DOS_PLANOS, type PlanoDaTrocaHerdada } from '@shared/assinatura/planos'
import type {
  CicloDaAssinatura,
  PassoDoPagamento,
  PlanoDaAssinatura,
} from '@shared/contratos/assinatura'
import { COTA_MENSAL_DA_RECEITA } from '@shared/contratos/receita'
import type { OfertaDeAssinatura } from '@/app/api/assinatura/_lib/tratadores'
import {
  NOME_DO_MEIO,
  formatarData,
  formatarDiaEHora,
  reaisComCentavos,
  textoDasParcelas,
  type MeioNaTela,
  type SituacaoNaTela,
} from '@/app/api/assinatura/_lib/visao'
import type { ResumoDaPrevia } from '@/app/api/onboarding/_lib/previa'
import { CNPJ, NOME_DA_AGENCIA } from '@/content/legal/empresa'
import {
  PLANOS_NA_VITRINE,
  TEXTOS_DO_ASSINAR,
  VENDEDOR_ADICIONAL,
  precoDaContaNoCartao,
  totalDoAnualNoCartao,
  type PrecosDaConta,
} from './vitrine'
import { AceiteAoPagar } from './aceite'
import { CartaoSeguro } from './cartao-seguro'
import {
  NUMERO_NAO_INFORMADO,
  textosDoCartao,
  useFormularioDoCartao,
  useFormularioDoPix,
  type DadosDoCartaoParaEnviar,
  type DadosDoPixParaEnviar,
} from './logica-do-pagamento'
import { MEDIDOR_DESLIGADO, medidorDasRotas, type Medidor } from './medicao'
import { Bloco } from '@/components/entrada/blocos'
import { Botao } from '@/components/entrada/botoes'
import { Toque, Toques } from '@/components/entrada/campos'
import { Nota } from '@/components/entrada/tela'
import {
  FormularioDoCartaoDeEntrada,
  FormularioDoPixDeEntrada,
  SaidaPeloCartao,
} from './formularios-de-entrada'
import { RecadoClaro, TelaClaraDoAssinar } from './tela-clara'
import { BUSCAS_DO_GOOGLE_POR_MES, TelaDoPlano } from './tela-do-plano'
import { usePaginaDoProvedor } from './pagina-do-provedor'
import { ConfirmandoOPagamento, PixAbertoEscuro, TelaEscura } from './telas-escuras'
import {
  portaDasRotas,
  type PixParaAutorizar,
  type PortaDePagamento,
  type SemPagamento,
} from './pagamento'
import type { EnderecoDoCep } from './cep'

/** De quanto em quanto tempo a tela confere se o pagamento já foi confirmado. */
const INTERVALO_DA_CONSULTA_MS = 5_000
/** Depois do pagamento confirmado, quanto tempo a tela espera antes de seguir sozinha. */
export const ESPERA_ANTES_DE_SEGUIR_MS = 4_000
/** Com o Pix aberto, depois de quanto tempo sem confirmação a tela diz o que fazer. */
const DEMORA_DO_BANCO_MS = 3 * 60_000

/** Para onde a pessoa vai depois de pagar: o resto da configuração ou o PJ Closer pronto. */
export type DestinoDepoisDoPagamento = '/comecar' | '/numero' | '/inicio'

/** O nome do meio no meio de uma frase ("Pix" é nome próprio; "cartão" não). */
const NA_FRASE: Record<MeioNaTela, string> = {
  pix_automatico: 'Pix Automático',
  cartao: 'cartão de crédito',
}

// A ordem conta: o resultado abre a lista e o suporte direto fecha (o primeiro e o último item são
// os que ficam na memória). `destaque` sai em negrito.
const INCLUIDO: { texto: string; destaque?: boolean }[] = [
  {
    texto: 'Conversas com donos de empresa, abertas pelo PJ Closer em seu nome',
    destaque: true,
  },
  { texto: 'Aviso na hora quando alguém pede proposta' },
  { texto: 'Busca de empresas da sua cidade no Google Maps' },
  { texto: 'Caixa de conversas e funil para acompanhar cada negócio' },
  { texto: 'Ritmo de envio controlado, para proteger o seu número' },
  { texto: 'Suporte direto com a equipe PJ Closer, pelo WhatsApp', destaque: true },
]

/**
 * Com a chave `receita_ligada` ligada (R6.11), a busca do Google ganha a quantidade e entra, logo
 * depois dela, a busca de empresas novas na Receita, com a cota própria.
 */
export function incluidoNaAssinatura(
  receitaLigada: boolean,
  /** Com os planos à venda (seção 20), o plano marcado: as cotas do Google e da Receita são as dele. */
  plano: PlanoDaAssinatura | null = null,
): typeof INCLUIDO {
  if (!receitaLigada) return INCLUIDO
  // O mesmo multiplicador de `cotaDoPlano` (`shared/cotas/busca.ts`): o triplo no Completo.
  const multiplicador = plano ? CAPACIDADES_DOS_PLANOS[plano].multiplicadorDeBusca : 1
  const buscasDoGoogle = BUSCAS_DO_GOOGLE_POR_MES * multiplicador
  return INCLUIDO.flatMap((item) =>
    item.texto === 'Busca de empresas da sua cidade no Google Maps'
      ? [
          {
            texto: `Cerca de ${buscasDoGoogle} buscas por mês de empresas da sua cidade no Google Maps`,
          },
          {
            texto: `${COTA_MENSAL_DA_RECEITA * multiplicador} buscas de empresas novas na Receita por mês`,
          },
        ]
      : [item],
  )
}

/**
 * Selo da oferta no celular: o texto quebra em duas linhas em vez de passar da largura do cartão
 * (o selo padrão não quebra nem encolhe).
 */
const SELO_QUE_QUEBRA = 'max-w-full shrink rounded-2xl text-left whitespace-normal'

/** O passo medido quando cada etapa aparece (`escolha` e `ja_assinante` não contam). */
const PASSO_DA_ETAPA: Record<string, PassoDoPagamento | undefined> = {
  dados_pix_automatico: 'pix_formulario',
  dados_cartao: 'cartao_formulario',
  pix: 'pix_codigo',
  processando: 'cartao_processando',
  confirmado: 'confirmado',
}

/** A etapa do cartão aberto, com o valor reservado. */
type EtapaDoCartao = Extract<Etapa, { nome: 'dados'; meio: 'cartao' }>

type Etapa =
  | { nome: 'escolha' }
  | { nome: 'dados'; meio: 'pix_automatico' }
  /**
   * Vaga reservada no cartão; `valorCentavos` é o que o servidor vai cobrar (no anual, o total das
   * parcelas). `anual`: as parcelas escolhidas e até quando o ano pago vale.
   */
  | { nome: 'dados'; meio: 'cartao'; valorCentavos: number; anual?: PlanoAnualEscolhido }
  | { nome: 'pix'; pix: PixParaAutorizar }
  /** Cartão enviado; o banco ainda não respondeu. */
  | { nome: 'processando' }
  | { nome: 'confirmado' }
  /** `anual`: a recusa veio do plano anual, que é só para quem ainda não assina. */
  | { nome: 'ja_assinante'; anual?: boolean }

/** O anual como a pessoa escolheu: as parcelas e o dia em que o ano pago acaba (e renova). */
interface PlanoAnualEscolhido {
  parcelas: ParcelasDoAnual
  valeAte: number
  /** O preço da renovação, em 1x (o do plano escolhido). Sem ele, o do plano único. */
  renovaCentavos?: number
}

/**
 * Os dois planos à venda (decisões, seção 20): só chega com a chave `configuracoes.planos` ligada.
 * Os preços de cada plano para ESTA conta saem do servidor (a página do `/assinar`).
 */
export interface PlanosNoAssinar {
  /** O plano marcado ao abrir: o do cookie da página pública, o que a pessoa tinha, ou o Completo. */
  inicial: PlanoDaTrocaHerdada
  precos: Record<PlanoDaTrocaHerdada, PrecosDaConta>
}

/** O recado da escolha quando o servidor recusou o plano ou o valor. Nada foi cobrado. */
type RecadoDosPlanos = 'indisponivel' | 'invalido' | 'valor_mudou'

const TEXTO_DO_RECADO_DOS_PLANOS: Record<RecadoDosPlanos, { titulo: string; texto: string }> = {
  indisponivel: {
    titulo: 'Os planos mudaram',
    texto: 'Nada foi cobrado. Esta tela já mostra o que está à venda agora: confira e continue.',
  },
  invalido: {
    titulo: 'Não conseguimos continuar com esse plano',
    texto: 'Nada foi cobrado. Escolha o plano de novo.',
  },
  valor_mudou: {
    titulo: 'O valor mudou',
    texto: 'Nada foi cobrado. Confira o valor do plano e continue.',
  },
}

/** O anual pago, para o resumo da confirmação. */
interface CompraAnual extends PlanoAnualEscolhido {
  valorCentavos: number
  /** Os 4 últimos números do cartão, quando o formulário seguro informou. */
  final: string | null
}

export function TelaDeAssinar({
  oferta,
  situacao,
  email,
  nome = '',
  reservaAte = null,
  chavePublicaDoCartao = null,
  destinoDepois = '/inicio',
  primeiraAssinatura = true,
  previa = null,
  receitaLigada = false,
  vendedoresAdicionais = false,
  anualDisponivel = false,
  cicloInicial = 'mensal',
  voltarPara = null,
  pixCurto = true,
  planos = null,
  porta: portaRecebida,
  medir: medirRecebido,
}: {
  /**
   * Os planos Essencial e Completo (seção 20), com a chave `configuracoes.planos` ligada. `null`
   * (a chave desligada): a tela é a do plano único, sem tirar nem pôr.
   */
  planos?: PlanosNoAssinar | null
  /** Pix Automático só com CPF e CEP (#548, padrão desde 09/12). `false` volta ao formulário longo. */
  pixCurto?: boolean
  oferta: OfertaDeAssinatura
  situacao: SituacaoNaTela
  /** E-mail da conta: vai, com o nome, para o cartão. */
  email: string
  /** Nome da conta (login), que a AbacatePay pede junto com o cartão. */
  nome?: string
  reservaAte?: number | null
  /** `ABACATEPAY_PUBLIC_KEY`. Sem ela, o cartão aparece como indisponível. */
  chavePublicaDoCartao?: string | null
  /**
   * `/comecar` enquanto o onboarding não terminou; `/numero` depois dele, se o número ainda não foi
   * conectado; `/inicio` no resto.
   */
  destinoDepois?: DestinoDepoisDoPagamento
  /** Nenhum pagamento antes nesta conta: só aí vale a garantia de 7 dias. */
  primeiraAssinatura?: boolean
  /** A prévia do onboarding, quando deu resultado: a página fala das empresas que a pessoa viu. */
  previa?: ResumoDaPrevia | null
  /** Chave `receita_ligada`: ligada, a lista do que está incluído anuncia as empresas novas. */
  receitaLigada?: boolean
  /**
   * Chave `vendedores_adicionais` diferente de `desligado`: depois da lista do que está incluído,
   * uma linha conta que dá para contratar mais vendedores (sem garantia nem arrependimento aqui).
   */
  vendedoresAdicionais?: boolean
  /**
   * Plano anual à venda para esta conta (seção 17): chave `plano_anual` ligada e nenhuma assinatura
   * em vigor. Só aí aparece o seletor Mensal | Anual.
   */
  anualDisponivel?: boolean
  /** O ciclo marcado ao chegar (`?plano=anual`). Só vale com `anualDisponivel`. */
  cicloInicial?: CicloDaAssinatura
  /** Para onde o voltar da escolha do meio leva (o painel, para quem já passou do onboarding). */
  voltarPara?: string | null
  /** Só os testes e a prévia passam outra; o padrão fala com as rotas do servidor. */
  porta?: PortaDePagamento
  /**
   * Medição dos passos e dos erros da tela. Padrão: as rotas do servidor; com uma porta recebida
   * (testes e prévia), desligada.
   */
  medir?: Medidor
}) {
  const porta = useMemo(
    () => portaRecebida ?? portaDasRotas(chavePublicaDoCartao),
    [portaRecebida, chavePublicaDoCartao],
  )
  const medir = useMemo(
    () => medirRecebido ?? (portaRecebida ? MEDIDOR_DESLIGADO : medidorDasRotas()),
    [medirRecebido, portaRecebida],
  )
  const [etapa, setEtapa] = useState<Etapa>({ nome: 'escolha' })
  const [meio, setMeio] = useState<MeioNaTela>('pix_automatico')
  // Plano anual: o seletor some de vez quando a pessoa aceita seguir no mensal depois de o anual
  // sair do ar no meio da compra.
  const [anualNoAr, setAnualNoAr] = useState(anualDisponivel)
  const [ciclo, setCiclo] = useState<CicloDaAssinatura>(anualDisponivel ? cicloInicial : 'mensal')
  const [parcelas, setParcelas] = useState<ParcelasDoAnual>(1)
  /** A rota recusou o anual (chave desligada com a tela aberta). Nada foi cobrado. */
  const [anualSaiuDoAr, setAnualSaiuDoAr] = useState(false)
  /** O cartão foi recusado: o recado fica na tela, com a saída (Pix Automático ou parcelas). */
  const [recusaNoCartao, setRecusaNoCartao] = useState(false)
  /** O preço mudou com o cartão aberto: o valor novo é o de todo mês. */
  const [precoMudou, setPrecoMudou] = useState(false)
  const [compraAnual, setCompraAnual] = useState<CompraAnual | null>(null)
  const anual = anualNoAr && ciclo === 'anual'
  // Planos (seção 20): o plano marcado. Sem os planos à venda, não entra em nenhum pedido.
  const [plano, setPlano] = useState<PlanoDaTrocaHerdada>(planos?.inicial ?? 'inicial')
  const precosDoPlano = planos ? planos.precos[plano] : null
  const [recadoDosPlanos, setRecadoDosPlanos] = useState<RecadoDosPlanos | null>(null)
  /** "Completo · mensal · R$ 119,90": o plano escolhido, dito nas etapas seguintes. */
  const resumoDoPlano = (doCiclo: CicloDaAssinatura): string | null =>
    precosDoPlano
      ? `${PLANOS_NA_VITRINE[plano].nome} · ${doCiclo} · ${formatarReais(doCiclo === 'anual' ? precosDoPlano.anualCentavos : precosDoPlano.mensalCentavos)}`
      : null
  const [indisponivel, setIndisponivel] = useState<MeioNaTela | null>(null)
  const [conferindo, setConferindo] = useState(false)
  /** Falhas seguidas do Pix na Woovi (sem erro de campo): a partir de 2, a tela sugere o cartão. */
  const [falhasDoPix, setFalhasDoPix] = useState(0)
  /** Quem volta (vencida ou encerrada) já passou pela tela da assinatura vencida. */
  const [viuOVencimento, setViuOVencimento] = useState(false)
  /** No anual, a aba do Pix Automático aberta no pagamento (ele é só no mensal). */
  const [pixNoAnual, setPixNoAnual] = useState(false)
  const router = useRouter()

  // Medição: a visita, cada etapa que aparece e a saída da página sem pagar.
  const nomeDaEtapa = etapa.nome === 'dados' ? `dados_${etapa.meio}` : etapa.nome
  const etapaAtual = useRef(nomeDaEtapa)
  useEffect(() => {
    etapaAtual.current = nomeDaEtapa
  }, [nomeDaEtapa])
  useEffect(() => {
    medir.passo('visitou')
  }, [medir])
  useEffect(() => {
    const passo = PASSO_DA_ETAPA[nomeDaEtapa]
    if (passo) medir.passo(passo)
  }, [nomeDaEtapa, medir])
  useEffect(() => {
    function aoSair() {
      if (etapaAtual.current !== 'confirmado') medir.passo('saiu', etapaAtual.current)
    }
    window.addEventListener('pagehide', aoSair)
    return () => window.removeEventListener('pagehide', aoSair)
  }, [medir])

  // As etapas desta tela não mudam o endereço. Sem uma entrada própria no histórico, o voltar do
  // navegador nos dados ou no Pix saía de `/assinar` (de volta ao onboarding, numa página velha).
  // Ao sair da escolha do meio, a tela grava uma entrada com o mesmo endereço; o voltar do navegador
  // consome essa entrada e devolve a pessoa à escolha, para trocar de Pix para cartão (ou o
  // contrário) sem sair daqui.
  const comVoltaParaAEscolha = etapa.nome === 'dados' || etapa.nome === 'pix'
  const entradaNoHistorico = useRef(false)
  useEffect(() => {
    if (!comVoltaParaAEscolha || entradaNoHistorico.current) return
    window.history.pushState(null, '', window.location.href)
    entradaNoHistorico.current = true
  }, [comVoltaParaAEscolha])
  useEffect(() => {
    function aoVoltarNoNavegador() {
      entradaNoHistorico.current = false
      if (etapaAtual.current.startsWith('dados') || etapaAtual.current === 'pix') {
        medir.passo('voltou', `${etapaAtual.current} (navegador)`)
      }
      // Pagamento enviado (processando, confirmado): a etapa fica; voltar não desfaz a cobrança.
      setEtapa((atual) =>
        atual.nome === 'dados' || atual.nome === 'pix' ? { nome: 'escolha' } : atual,
      )
    }
    window.addEventListener('popstate', aoVoltarNoNavegador)
    return () => window.removeEventListener('popstate', aoVoltarNoNavegador)
  }, [medir])
  /** O "Voltar" da tela: volta à escolha e devolve a entrada do histórico que a etapa gravou. */
  function voltarParaAEscolha() {
    medir.passo('voltou', etapaAtual.current)
    setEtapa({ nome: 'escolha' })
    if (entradaNoHistorico.current) {
      entradaNoHistorico.current = false
      window.history.back()
    }
  }

  /** Trata o que vale para os dois meios. Devolve a mensagem por campo quando é erro de formulário. */
  function tratar(resultado: SemPagamento, doMeio: MeioNaTela): Record<string, string> {
    switch (resultado.tipo) {
      case 'indisponivel':
        medir.passo('meio_indisponivel', doMeio)
        setIndisponivel(doMeio)
        setEtapa({ nome: 'escolha' })
        return {}
      case 'anual_indisponivel':
        setAnualSaiuDoAr(true)
        // Com os planos, a saída já é a própria tela no mensal do plano marcado.
        if (planos) {
          setCiclo('mensal')
          setAnualNoAr(false)
        }
        setEtapa({ nome: 'escolha' })
        return {}
      case 'plano_indisponivel':
        // A chave dos planos saiu do ar com a tela aberta: a página é lida de novo e passa a
        // mostrar o que está à venda. O recado fica na tela.
        setRecadoDosPlanos(resultado.invalido ? 'invalido' : 'indisponivel')
        setEtapa({ nome: 'escolha' })
        router.refresh()
        return {}
      case 'ja_assinante':
        setEtapa({ nome: 'ja_assinante', anual: resultado.anual })
        return {}
      case 'isenta':
        setEtapa({ nome: 'ja_assinante' })
        return {}
      case 'recusado':
        medir.passo(
          doMeio === 'pix_automatico' ? 'pix_recusado' : 'cartao_recusado',
          Object.keys(resultado.campos).join(', ') || resultado.mensagem,
        )
        if (Object.keys(resultado.campos).length === 0) {
          // Só a recusa da operadora (nada foi cobrado) vira recado fixo na tela do cartão.
          // Rede, pagamento em andamento e teto de tentativas seguem como aviso, com a mensagem.
          if (resultado.doCartao && etapa.nome === 'dados' && etapa.meio === 'cartao') {
            setRecusaNoCartao(true)
          } else {
            avisar.erro('O pagamento não foi iniciado.', resultado.mensagem)
          }
        }
        return resultado.campos
    }
  }

  // No anual só há cartão (o Pix Automático cobra todo mês).
  async function continuar(
    escolhido: MeioNaTela = anual ? 'cartao' : meio,
    /** No anual, as parcelas (a troca de parcelas no cartão prepara de novo com o total novo). */
    vezes: ParcelasDoAnual = parcelas,
  ) {
    const noAnual = anual && escolhido === 'cartao'
    const escolheu = escolhido === 'pix_automatico' ? 'escolheu_pix' : 'escolheu_cartao'
    // Com os planos, o passo leva o plano e o ciclo escolhidos no detalhe.
    if (planos) medir.passo(escolheu, `${plano}, ${noAnual ? 'anual' : 'mensal'}`)
    else medir.passo(escolheu)
    setRecadoDosPlanos(null)
    setConferindo(true)
    try {
      if (!(await porta.disponivel(escolhido))) {
        medir.passo('meio_indisponivel', escolhido)
        setIndisponivel(escolhido)
        // Com os planos, a outra forma já fica marcada (no anual só há cartão).
        if (planos && !noAnual) setMeio(escolhido === 'cartao' ? 'pix_automatico' : 'cartao')
        // Veio do recado de recusa do cartão: a tela não muda, então o aviso diz por quê.
        if (etapa.nome === 'dados') {
          avisar.atencao(`O ${NA_FRASE[escolhido]} não está disponível agora.`, 'Nada foi cobrado.')
        }
        return
      }
      setIndisponivel(null)
      if (escolhido === 'pix_automatico') {
        setEtapa({ nome: 'dados', meio: escolhido })
        return
      }
      // Cartão: a vaga é reservada agora e o formulário seguro é montado com o valor do servidor.
      // No anual o valor é o total das parcelas: cada troca de parcelas prepara de novo.
      const preparo = noAnual
        ? await porta.prepararCartao({
            ciclo: 'anual',
            parcelas: vezes,
            ...(planos ? { plano } : {}),
          })
        : planos
          ? await porta.prepararCartao({ ciclo: 'mensal', parcelas: 1, plano })
          : await porta.prepararCartao()
      if (preparo.tipo === 'pronto') {
        // A reserva ficou em outro plano (cobrança anterior ainda sem resposta): não segue com um
        // plano que a pessoa não escolheu.
        if (planos && preparo.plano && preparo.plano !== plano) {
          avisar.erro(
            'Não conseguimos trocar de plano agora.',
            'Um pagamento seu ainda está sem resposta do banco. Espere alguns minutos e tente de novo.',
          )
          return
        }
        setRecusaNoCartao(false)
        // O valor é sempre o do servidor. Se não for o que o botão dizia, a tela avisa.
        const esperado = !precosDoPlano
          ? preparo.valorCentavos
          : noAnual
            ? totalDoAnualNoCartao(vezes, precosDoPlano)
            : precosDoPlano.mensalCentavos
        const outroValor = preparo.valorCentavos !== esperado
        setPrecoMudou(
          outroValor && !noAnual && preparo.valorCentavos !== precosDoPlano?.mensalCentavos,
        )
        if (outroValor) {
          avisar.atencao(
            `O valor agora é ${formatarReais(preparo.valorCentavos)}.`,
            'Nada foi cobrado. Confira o valor antes de pagar.',
          )
        }
        setEtapa({
          nome: 'dados',
          meio: 'cartao',
          valorCentavos: preparo.valorCentavos,
          ...(noAnual
            ? {
                anual: {
                  parcelas: vezes,
                  valeAte: somarUmAno(Date.now()),
                  ...(precosDoPlano ? { renovaCentavos: precosDoPlano.anualCentavos } : {}),
                },
              }
            : {}),
        })
      } else {
        tratar(preparo, 'cartao')
      }
    } catch (falha) {
      medir.erro(falha, { etapa: 'escolha', meio: escolhido })
      avisar.erro('Não conseguimos continuar agora.', 'Confira sua internet e tente de novo.')
    } finally {
      setConferindo(false)
    }
  }

  // Pagamento confirmado: segue sozinho para o resto da configuração (ou para o PJ Closer).
  useEffect(() => {
    if (etapa.nome !== 'confirmado') return
    const relogio = setTimeout(() => router.replace(destinoDepois), ESPERA_ANTES_DE_SEGUIR_MS)
    return () => clearTimeout(relogio)
  }, [etapa.nome, destinoDepois, router])

  // Enquanto o pagamento está em aberto, a tela pergunta ao servidor se ele já foi confirmado.
  const esperando = etapa.nome === 'pix' || etapa.nome === 'processando'
  useEffect(() => {
    if (!esperando) return
    let ativo = true
    async function consultar() {
      try {
        if ((await porta.jaConfirmou()) && ativo) setEtapa({ nome: 'confirmado' })
      } catch {
        // Falha passageira de rede: a próxima consulta tenta de novo.
      }
    }
    const relogio = setInterval(consultar, INTERVALO_DA_CONSULTA_MS)
    // Quem volta do aplicativo do banco não espera o próximo intervalo: a tela confere na hora.
    function aoVoltarParaATela() {
      if (!document.hidden) void consultar()
    }
    document.addEventListener('visibilitychange', aoVoltarParaATela)
    return () => {
      ativo = false
      clearInterval(relogio)
      document.removeEventListener('visibilitychange', aoVoltarParaATela)
    }
  }, [esperando, porta])

  // Barra fixa do celular na escolha do meio: aparece só enquanto o botão principal está fora da
  // tela. Sem IntersectionObserver (navegador antigo, testes), a barra não aparece.
  const botaoPrincipal = useRef<HTMLDivElement | null>(null)
  // Meio indisponível: o aviso nasce acima do botão principal, fora da tela de quem tocou na barra
  // fixa com a página rolada. A tela vai até ele.
  const avisoDeIndisponivel = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (indisponivel && etapa.nome === 'escolha') {
      avisoDeIndisponivel.current?.scrollIntoView?.({ block: 'center' })
    }
  }, [indisponivel, etapa.nome])
  // Recado do topo da escolha (os planos mudaram, o valor mudou, o anual saiu do ar): o botão fica
  // lá embaixo, então a tela sobe até o recado e põe o foco nele.
  const recadoDoTopo = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if ((recadoDosPlanos || anualSaiuDoAr) && etapa.nome === 'escolha') {
      recadoDoTopo.current?.scrollIntoView?.({ block: 'start' })
      recadoDoTopo.current?.focus?.({ preventScroll: true })
    }
  }, [recadoDosPlanos, anualSaiuDoAr, etapa.nome])
  // Cada etapa abre do topo (menos a primeira, ao carregar a página): quem tocou na barra fixa com
  // a página rolada não cai no meio do formulário.
  const primeiraEtapa = useRef(true)
  useEffect(() => {
    if (primeiraEtapa.current) {
      primeiraEtapa.current = false
      return
    }
    window.scrollTo({ top: 0 })
  }, [etapa.nome])
  const [botaoForaDaTela, setBotaoForaDaTela] = useState(false)
  useEffect(() => {
    const alvo = botaoPrincipal.current
    if (etapa.nome !== 'escolha' || !alvo || typeof IntersectionObserver === 'undefined') return
    const observador = new IntersectionObserver(([entrada]) => {
      setBotaoForaDaTela(!entrada?.isIntersecting)
    })
    observador.observe(alvo)
    return () => observador.disconnect()
  }, [etapa.nome])

  async function conferirAgora() {
    setConferindo(true)
    try {
      if (await porta.jaConfirmou()) setEtapa({ nome: 'confirmado' })
      else avisar.info('Ainda não recebemos a confirmação.', 'Costuma levar menos de um minuto.')
    } catch {
      avisar.erro('Não conseguimos conferir agora.', 'Confira sua internet e tente de novo.')
    } finally {
      setConferindo(false)
    }
  }

  /** O preço de todo mês desta conta: com os planos, o do plano marcado. */
  const precoMensalCentavos = precosDoPlano?.mensalCentavos ?? oferta.precoCentavos

  /** Envia os dados do Pix Automático e trata a resposta (as duas caras da tela usam). */
  async function enviarPix(dados: DadosDoPixParaEnviar): Promise<Record<string, string>> {
    medir.passo('pix_enviou')
    const resultado = planos ? await porta.iniciarPix(dados, plano) : await porta.iniciarPix(dados)
    // A reserva ficou em outro plano (cobrança anterior ainda sem resposta): o mesmo aviso do
    // cartão, e o código não é mostrado.
    if (planos && resultado.tipo === 'aguardando' && resultado.plano && resultado.plano !== plano) {
      avisar.erro(
        'Não conseguimos trocar de plano agora.',
        'Um pagamento seu ainda está sem resposta do banco. Espere alguns minutos e tente de novo.',
      )
      setEtapa({ nome: 'escolha' })
      return {}
    }
    if (resultado.tipo === 'aguardando') {
      setFalhasDoPix(0)
      // O valor do Pix é o do servidor. Se não for o que a tela dizia, ela avisa.
      if (planos && resultado.valorCentavos !== precoMensalCentavos) {
        avisar.atencao(
          `O valor agora é ${formatarReais(resultado.valorCentavos)} por mês.`,
          'Nada foi cobrado. Confira o valor antes de autorizar no banco.',
        )
      }
      setEtapa({ nome: 'pix', pix: resultado })
      return {}
    }
    // Recusa sem campo marcado é da Woovi (dados recusados ou Pix fora do ar).
    // Pix fora do ar: a porta já repetiu sozinha, então o cartão é sugerido na hora.
    if (resultado.tipo === 'recusado' && Object.keys(resultado.campos).length === 0) {
      const peso = resultado.foraDoAr ? FALHAS_DO_PIX_PARA_SUGERIR_O_CARTAO : 1
      setFalhasDoPix((n) => n + peso)
    }
    return tratar(resultado, 'pix_automatico')
  }

  /** Cobra no cartão com o token e trata a resposta (as duas caras da tela usam). */
  async function enviarCartao(
    doCartao: EtapaDoCartao,
    { token, cpf, celular, final }: DadosDoCartaoParaEnviar,
  ): Promise<Record<string, string>> {
    medir.passo('cartao_enviou')
    const doAnual = doCartao.anual
    setRecusaNoCartao(false)
    const resultado = await porta.assinarComCartao({
      token,
      cpf,
      celular,
      valorCentavos: doCartao.valorCentavos,
      ...(doAnual
        ? {
            escolha: {
              ciclo: 'anual' as const,
              parcelas: doAnual.parcelas,
              ...(planos ? { plano } : {}),
            },
          }
        : planos
          ? { escolha: { ciclo: 'mensal' as const, parcelas: 1 as const, plano } }
          : {}),
    })
    if (resultado.tipo === 'valor_mudou' && planos) {
      // Com os planos, a pessoa volta à escolha, que é lida de novo com os valores de agora.
      medir.passo('cartao_valor_mudou')
      setRecadoDosPlanos('valor_mudou')
      setEtapa({ nome: 'escolha' })
      router.refresh()
      return {}
    }
    if (resultado.tipo === 'valor_mudou') {
      medir.passo('cartao_valor_mudou')
      // O formulário seguro é montado de novo com o valor novo (o token leva o valor).
      setEtapa({ ...doCartao, valorCentavos: resultado.valorCentavos })
      setPrecoMudou(true)
      avisar.atencao(
        doAnual
          ? `O valor agora é ${formatarReais(resultado.valorCentavos)}.`
          : `O valor agora é ${formatarReais(resultado.valorCentavos)} por mês.`,
        `${resultado.mensagem} Digite o cartão de novo para confirmar.`,
      )
      return {}
    }
    if (resultado.tipo === 'pago' || resultado.tipo === 'processando') {
      if (doAnual) {
        setCompraAnual({ ...doAnual, valorCentavos: doCartao.valorCentavos, final })
      }
      setEtapa({ nome: resultado.tipo === 'pago' ? 'confirmado' : 'processando' })
      return {}
    }
    return tratar(resultado, 'cartao')
  }

  const sugerirCartao =
    falhasDoPix >= FALHAS_DO_PIX_PARA_SUGERIR_O_CARTAO &&
    Boolean(chavePublicaDoCartao) &&
    indisponivel !== 'cartao'
  function trocarParaOCartao() {
    medir.passo('pix_trocou_de_meio', `falhas_do_pix (${falhasDoPix})`)
    setMeio('cartao')
    void continuar('cartao')
  }
  function pagarComPixDepoisDaRecusa() {
    medir.passo('voltou', 'cartao recusado (para o Pix)')
    setMeio('pix_automatico')
    window.scrollTo?.({ top: 0 })
    void continuar('pix_automatico')
  }

  // "Voltando" é quem já pagou alguma vez. A reserva que encerrou sem nunca ser paga não é volta:
  // essa pessoa vê a tela de quem assina pela primeira vez, com a garantia.
  const voltando =
    situacao === 'vencida_leitura' || (situacao === 'encerrada' && !primeiraAssinatura)
  // Quem chega da prévia vê o que já tem pronto, e não uma página de venda genérica.
  const pronto = voltando ? null : previa
  // Plano anual: o total de cada número de parcelas sai das regras (`totalDoAnual`), nada fixo aqui.
  const totalNoAnual = totalDoAnual(parcelas)
  // O anual saiu do ar no meio da compra: a única saída da tela é seguir no mensal.
  const soOMensal = anual && anualSaiuDoAr
  function assinarNoMensal() {
    setCiclo('mensal')
    setAnualSaiuDoAr(false)
    setAnualNoAr(false)
  }
  function mudarCiclo(novo: CicloDaAssinatura) {
    setCiclo(novo)
    setAnualSaiuDoAr(false)
    setIndisponivel(null)
    setRecadoDosPlanos(null)
    // Quem estava no Pix e passa para o Anual vai para o cartão (o Pix Automático é só no mensal).
    if (novo === 'anual') setMeio('cartao')
  }

  // Planos Essencial e Completo (seção 20) nas telas de entrada (`design/telas/assinar.html`): a
  // escolha do plano, o pagamento com as abas e as telas escuras. Com a chave desligada, `planos` é
  // `null` e a tela segue no plano único, logo abaixo.
  if (planos && precosDoPlano) {
    const nomeDoPlano = PLANOS_NA_VITRINE[plano].nome

    if (etapa.nome === 'ja_assinante') {
      const configurar = destinoDepois === '/comecar'
      return (
        <TelaEscura
          pose="curiosa"
          titulo="Você já assina o PJ Closer"
          texto={`Não há nada para pagar agora. ${configurar ? 'Falta terminar a configuração.' : 'A situação da sua assinatura fica na tela Conta.'}${etapa.anual ? ' O plano anual é para quem ainda não assina.' : ''}`}
          acoes={
            configurar
              ? [{ rotulo: 'Continuar a configuração', href: '/comecar' }]
              : [
                  { rotulo: 'Ir para o PJ Closer', href: '/inicio' },
                  { rotulo: 'Ver minha assinatura', href: '/conta#assinatura', tom: 'contorno' },
                ]
          }
        />
      )
    }

    if (etapa.nome === 'confirmado') {
      const rotulo =
        destinoDepois === '/comecar'
          ? 'Continuar a configuração'
          : destinoDepois === '/numero'
            ? 'Conectar o número'
            : 'Ir para o PJ Closer'
      const texto =
        destinoDepois === '/comecar'
          ? 'Agora falta pouco: vamos terminar a configuração e conectar o seu número.'
          : destinoDepois === '/numero'
            ? 'Agora é só conectar o seu WhatsApp.'
            : 'Os detalhes da cobrança ficam na tela Conta.'
      return (
        <TelaEscura
          pose="comemorando"
          titulo={compraAnual ? 'Assinatura anual ativa' : 'Assinatura ativa'}
          texto={
            compraAnual
              ? `Seu PJ Closer está liberado até ${formatarData(compraAnual.valeAte)}. ${texto}`
              : texto
          }
          acoes={[{ rotulo, href: destinoDepois }]}
          rodape={
            <>
              <p>{resumoDoPlano(compraAnual ? 'anual' : 'mensal')}</p>
              {compraAnual ? (
                <p>
                  Pago{' '}
                  {compraAnual.parcelas === 1
                    ? formatarReais(compraAnual.valorCentavos)
                    : textoDasParcelas(compraAnual.parcelas, compraAnual.valorCentavos)}
                  {compraAnual.final ? ` no cartão final ${compraAnual.final}` : ''}. Renova em{' '}
                  {formatarData(compraAnual.valeAte)}, por{' '}
                  {formatarReais(compraAnual.renovaCentavos ?? PRECO_ANUAL_CENTAVOS)}.
                </p>
              ) : null}
            </>
          }
        />
      )
    }

    if (etapa.nome === 'processando') {
      return <ConfirmandoOPagamento conferindo={conferindo} aoConferir={conferirAgora} />
    }

    if (etapa.nome === 'pix') {
      return (
        <PixAbertoEscuro
          pix={etapa.pix}
          medir={medir}
          conferindo={conferindo}
          aoConferir={conferirAgora}
          // Fechar volta ao pagamento, na aba do Pix: de lá dá para trocar para o cartão.
          aoFechar={() => setEtapa({ nome: 'dados', meio: 'pix_automatico' })}
        />
      )
    }

    if (etapa.nome === 'dados') {
      const aba: MeioNaTela = anual && pixNoAnual ? 'pix_automatico' : etapa.meio
      const mudarAba = (nova: MeioNaTela) => {
        if (nova === aba || conferindo) return
        // Medição (#676): o toque na aba do cartão. Sem ele, quem só espiou parecia ter escolhido.
        if (nova === 'cartao') medir.passo('cartao_aba')
        // No anual só há cartão: a aba do Pix só diz isso (a reserva do cartão fica).
        if (anual) {
          setPixNoAnual(nova === 'pix_automatico')
          return
        }
        setMeio(nova)
        void continuar(nova)
      }
      const apoio = anual
        ? `${nomeDoPlano} · ${formatarReais(precosDoPlano.anualCentavos)} por ano`
        : `${nomeDoPlano} · ${formatarReais(precoMensalCentavos)} por mês`
      let conteudo: ReactNode = null
      if (aba === 'pix_automatico' && anual) {
        conteudo = (
          <>
            <Bloco
              titulo="Pix Automático"
              frase="Só no mensal"
              legenda={TEXTOS_DO_ASSINAR.anualSoNoCartao}
            />
            <Botao
              tom="escuro"
              largura="cheia"
              esperando={conferindo && 'Abrindo…'}
              onClick={() => {
                setPixNoAnual(false)
                mudarCiclo('mensal')
                setMeio('pix_automatico')
                // A tela sai do cartão do anual já reservado: se o Pix não abrir, a pessoa fica na
                // escolha do mensal (com o recado), e não num cartão do anual com o topo no mensal.
                setEtapa({ nome: 'escolha' })
                void continuar('pix_automatico')
              }}
            >
              Mudar para o mensal · {formatarReais(precosDoPlano.mensalCentavos)}
              <ArrowRightIcon aria-hidden="true" />
            </Botao>
          </>
        )
      } else if (etapa.meio === 'pix_automatico') {
        conteudo = (
          <FormularioDoPixDeEntrada
            curto={pixCurto}
            precoCentavos={precoMensalCentavos}
            buscarEndereco={porta.buscarEndereco}
            aoInvalido={(campos) => medir.passo('pix_campos_invalidos', campos.join(', '))}
            saidaPeloCartao={
              sugerirCartao ? (
                <SaidaPeloCartao trocando={conferindo} aoTrocar={trocarParaOCartao} />
              ) : null
            }
            aoEnviar={enviarPix}
          />
        )
      } else {
        const doCartao = etapa
        const anualNoCartao = doCartao.anual
        conteudo = (
          <FormularioDoCartaoDeEntrada
            valorCentavos={doCartao.valorCentavos}
            precoMensalCentavos={precoMudou ? doCartao.valorCentavos : precoMensalCentavos}
            chavePublica={chavePublicaDoCartao ?? ''}
            pagador={{ nome, email }}
            medir={medir}
            anual={anualNoCartao}
            recusa={recusaNoCartao}
            comSaidaNasParcelas={Boolean(anualNoCartao)}
            aoPagarComPix={
              anualNoCartao || indisponivel === 'pix_automatico'
                ? undefined
                : pagarComPixDepoisDaRecusa
            }
            trocandoParaOPix={conferindo}
            aoEnviar={(dados) => enviarCartao(doCartao, dados)}
            antesDoEnvio={
              anualNoCartao ? (
                <div className="grid gap-1.5 pt-1">
                  <Toques rotulo="Parcelas">
                    {PARCELAS_DO_ANUAL.filter(
                      (vezes) => vezes <= CAPACIDADES_DOS_PLANOS[plano].parcelasMaximasDoAnual,
                    ).map((vezes) => {
                      const escolhida = vezes === anualNoCartao.parcelas
                      const total = totalDoAnualNoCartao(vezes, precosDoPlano)
                      return (
                        <Toque
                          key={vezes}
                          escolhido={escolhida}
                          disabled={conferindo}
                          aria-label={
                            vezes === 1
                              ? `1x de ${formatarReais(total)}`
                              : textoDasParcelas(vezes, total)
                          }
                          onClick={() => {
                            if (escolhida) return
                            setParcelas(vezes)
                            void continuar('cartao', vezes)
                          }}
                        >
                          {vezes === 1
                            ? `1x ${formatarReais(total)}`
                            : escolhida
                              ? textoDasParcelas(vezes, total)
                              : `${vezes}x`}
                        </Toque>
                      )
                    })}
                  </Toques>
                  {anualNoCartao.parcelas > 1 ? (
                    <p className="px-1.5 text-sm text-(--entrada-apoio)">
                      Total {reaisComCentavos(doCartao.valorCentavos)}, com a taxa do parcelado.
                    </p>
                  ) : null}
                </div>
              ) : null
            }
          />
        )
      }
      return (
        <TelaClaraDoAssinar
          titulo="Pagamento"
          apoio={apoio}
          voltar={{ aoVoltar: voltarParaAEscolha }}
          abas={{
            rotulo: 'Forma de pagamento',
            valor: aba,
            aoEscolher: mudarAba,
            opcoes: [
              { valor: 'pix_automatico', rotulo: 'Pix Automático' },
              { valor: 'cartao', rotulo: 'Cartão' },
            ],
          }}
        >
          {conteudo}
          <Nota>
            Pagamento seguro · {NOME_DA_AGENCIA} · CNPJ {CNPJ}
          </Nota>
        </TelaClaraDoAssinar>
      )
    }

    // A escolha do plano. Quem volta (vencida ou encerrada) vê primeiro a tela escura do quadro 12.
    if (voltando && !viuOVencimento) {
      return (
        <TelaEscura
          pose="preocupada"
          titulo={situacao === 'encerrada' ? 'Sua assinatura terminou' : 'Sua assinatura venceu'}
          texto="Os envios pararam. Suas conversas continuam aqui."
          acoes={[{ rotulo: 'Voltar a assinar', aoTocar: () => setViuOVencimento(true) }]}
        />
      )
    }

    const apoio = pronto
      ? tituloComAsEmpresas(pronto)
      : voltando
        ? TEXTOS_DO_ASSINAR.voltar.frase
        : 'O PJ Closer começa hoje.'
    // Embaixo do botão: a oferta da conta, e a garantia.
    const sobOPreco = anual ? null : (precoDaContaNoCartao('mensal', precosDoPlano).sob ?? null)
    const outroMeio: MeioNaTela = indisponivel === 'cartao' ? 'pix_automatico' : 'cartao'
    return (
      <TelaDoPlano
        precos={planos.precos}
        plano={plano}
        aoEscolherPlano={(p) => {
          setPlano(p)
          setRecadoDosPlanos(null)
        }}
        ciclo={anual ? 'anual' : 'mensal'}
        aoMudarCiclo={mudarCiclo}
        comAnual={anualNoAr}
        apoio={apoio}
        voltar={voltarPara ? { href: voltarPara } : undefined}
        abrindo={conferindo}
        aoContinuar={() => {
          setPixNoAnual(false)
          void continuar()
        }}
        recados={
          <>
            {situacao === 'aguardando_pagamento' && reservaAte ? (
              <RecadoClaro titulo="Sua vaga está guardada">
                Conclua o pagamento até {formatarDiaEHora(reservaAte)}. Depois disso a vaga volta
                para a fila.
              </RecadoClaro>
            ) : null}
            {oferta.descontoVencido ? (
              <RecadoClaro titulo="A oferta de desconto venceu">
                A assinatura voltou ao preço normal.
              </RecadoClaro>
            ) : null}
            {recadoDosPlanos || anualSaiuDoAr ? (
              <div ref={recadoDoTopo} tabIndex={-1} className="grid scroll-mt-4 gap-3 outline-none">
                {recadoDosPlanos ? (
                  <RecadoClaro erro titulo={TEXTO_DO_RECADO_DOS_PLANOS[recadoDosPlanos].titulo}>
                    {TEXTO_DO_RECADO_DOS_PLANOS[recadoDosPlanos].texto}
                  </RecadoClaro>
                ) : null}
                {anualSaiuDoAr ? (
                  <RecadoClaro erro titulo="O plano anual não está disponível agora">
                    Nada foi cobrado. Você pode assinar no mensal agora.
                  </RecadoClaro>
                ) : null}
              </div>
            ) : null}
            {indisponivel ? (
              <div ref={avisoDeIndisponivel}>
                <RecadoClaro erro titulo={`O ${NA_FRASE[indisponivel]} não está disponível agora`}>
                  {anual
                    ? 'Nada foi cobrado. Você pode assinar no mensal, com o Pix Automático.'
                    : `Nada foi cobrado. Assine com o ${NA_FRASE[outroMeio]}.`}
                </RecadoClaro>
              </div>
            ) : null}
          </>
        }
        nota={
          <>
            {sobOPreco ? <Nota>{sobOPreco}</Nota> : null}
            <Nota>
              {TEXTOS_DO_ASSINAR.nota}
              {primeiraAssinatura ? ` ${TEXTOS_DO_ASSINAR.garantia}` : ''}
            </Nota>
          </>
        }
      />
    )
  }

  if (etapa.nome === 'ja_assinante') {
    return destinoDepois === '/comecar' ? (
      <Recado
        titulo="Você já assina o PJ Closer"
        texto={`Não há nada para pagar agora. Falta terminar a configuração.${etapa.anual ? ' O plano anual é para quem ainda não assina.' : ''}`}
        href="/comecar"
        rotulo="Continuar a configuração"
      />
    ) : (
      <Recado
        titulo="Você já assina o PJ Closer"
        texto={`Não há nada para pagar agora. A situação da sua assinatura fica na tela Conta.${etapa.anual ? ' O plano anual é para quem ainda não assina.' : ''}`}
        href="/inicio"
        rotulo="Ir para o PJ Closer"
        secundario={{ href: '/conta#assinatura', rotulo: 'Ver minha assinatura' }}
      />
    )
  }

  if (etapa.nome === 'confirmado') {
    const configurar = destinoDepois === '/comecar'
    const conectar = destinoDepois === '/numero'
    const rotuloDepois = configurar
      ? 'Continuar a configuração'
      : conectar
        ? 'Conectar meu WhatsApp'
        : 'Ir para o PJ Closer'
    if (compraAnual) {
      return (
        <Recado
          ouro
          titulo="Assinatura anual confirmada"
          texto={`Seu PJ Closer está liberado até ${formatarData(compraAnual.valeAte)}.`}
          href={destinoDepois}
          rotulo={rotuloDepois}
        >
          <Resumo
            linhas={[
              [
                'Pago',
                compraAnual.parcelas === 1
                  ? formatarReais(compraAnual.valorCentavos)
                  : textoDasParcelas(compraAnual.parcelas, compraAnual.valorCentavos),
              ],
              ...(compraAnual.final
                ? ([['Cartão', `final ${compraAnual.final}`]] as [string, string][])
                : []),
              [
                'Renova em',
                `${formatarData(compraAnual.valeAte)}, ${formatarReais(compraAnual.renovaCentavos ?? PRECO_ANUAL_CENTAVOS)}`,
              ],
            ]}
          />
          <ResumoDoPlano texto={resumoDoPlano('anual')} />
        </Recado>
      )
    }
    return (
      <Recado
        ouro
        titulo="Pagamento confirmado. Sua assinatura está ativa"
        texto={
          <>
            {configurar
              ? 'Agora falta pouco: vamos terminar a configuração e conectar o seu número. '
              : null}
            {conectar ? 'Agora é só conectar o WhatsApp do PJ Closer. ' : null}
            Os detalhes da cobrança ficam na tela Conta.
          </>
        }
        href={destinoDepois}
        rotulo={rotuloDepois}
      >
        <ResumoDoPlano texto={resumoDoPlano('mensal')} />
      </Recado>
    )
  }

  if (etapa.nome === 'processando') {
    // Tela inteira de espera: nenhum botão de pagar para tocar duas vezes.
    return (
      <TelaCentral semLink className="items-center gap-4 text-center">
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-11 animate-spin motion-reduce:animate-none"
        />
        <h1 className={TITULO_EM_PERGUNTA}>Estamos confirmando o pagamento</h1>
        <p role="status" className="text-muted-foreground">
          Isso costuma levar menos de um minuto. Pode deixar esta tela aberta: ela avisa sozinha
          quando o pagamento for confirmado. Não pague de novo.
        </p>
        <Button variant="link" onClick={conferirAgora} carregando={conferindo && 'Conferindo…'}>
          Conferir agora
        </Button>
      </TelaCentral>
    )
  }

  if (etapa.nome === 'pix') {
    return (
      <PixAberto
        pix={etapa.pix}
        medir={medir}
        conferindo={conferindo}
        aoConferir={conferirAgora}
        aoTrocarDeMeio={voltarParaAEscolha}
        resumo={resumoDoPlano('mensal')}
      />
    )
  }

  if (etapa.nome === 'dados') {
    const voltar = voltarParaAEscolha
    return etapa.meio === 'pix_automatico' ? (
      <DadosDoPix
        curto={pixCurto}
        resumo={resumoDoPlano('mensal')}
        precoCentavos={precoMensalCentavos}
        aoVoltar={voltar}
        buscarEndereco={porta.buscarEndereco}
        aoInvalido={(campos) => medir.passo('pix_campos_invalidos', campos.join(', '))}
        sugerirCartao={sugerirCartao}
        trocandoParaOCartao={conferindo}
        aoTrocarParaOCartao={trocarParaOCartao}
        aoEnviar={enviarPix}
      />
    ) : (
      <DadosDoCartao
        valorCentavos={etapa.valorCentavos}
        precoMensalCentavos={precoMudou ? etapa.valorCentavos : precoMensalCentavos}
        chavePublica={chavePublicaDoCartao ?? ''}
        pagador={{ nome, email }}
        aoVoltar={voltar}
        medir={medir}
        resumo={resumoDoPlano(etapa.anual ? 'anual' : 'mensal')}
        anual={etapa.anual}
        recusa={recusaNoCartao}
        aoMudarParcelas={voltar}
        trocandoParaOPix={conferindo}
        aoPagarComPix={
          etapa.anual || indisponivel === 'pix_automatico' ? undefined : pagarComPixDepoisDaRecusa
        }
        aoEnviar={(dados) => enviarCartao(etapa, dados)}
      />
    )
  }

  const acaoPrincipal = soOMensal ? assinarNoMensal : () => void continuar()
  const rotuloDoBotao = soOMensal
    ? 'Assinar no mensal'
    : anual
      ? parcelas === 1
        ? `Continuar: ${formatarReais(totalNoAnual)} no cartão`
        : `Continuar: ${textoDasParcelas(parcelas, totalNoAnual)}`
      : voltando
        ? `Continuar com ${NA_FRASE[meio]}`
        : `Ativar meu vendedor com ${NA_FRASE[meio]}`
  // O preço em destaque do bloco, repetido na barra do celular.
  const precoEmDestaque = anual
    ? { centavos: PRECO_ANUAL_CENTAVOS, periodo: 'por ano' }
    : { centavos: oferta.precoCentavos, periodo: 'por mês' }
  const precoRiscado = oferta.desconto?.precoSemDescontoCentavos ?? null
  const selo = oferta.desconto
    ? `${oferta.desconto.ultima ? 'Última oferta: ' : 'Oferta: '}${oferta.desconto.percentual}% de desconto`
    : null
  // Com título próprio no conteúdo (campanha montada, volta), o topo só diz onde a pessoa está.
  const comPergunta = voltando || Boolean(pronto)
  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      topo={
        <TopoComVolta
          titulo={comPergunta ? 'Assinar o PJ Closer' : 'Assine o PJ Closer'}
          comoTitulo={!comPergunta}
          href={voltarPara ?? undefined}
          rotuloDoVoltar="Voltar ao painel"
        />
      }
    >
      {comPergunta ? (
        <div className="grid gap-2">
          <h1 className={TITULO_EM_PERGUNTA}>
            {pronto ? tituloComAsEmpresas(pronto) : 'Volte a assinar o PJ Closer'}
          </h1>
          {pronto ? (
            <p>{nomesDasEmpresas(pronto)}</p>
          ) : (
            <p className="text-muted-foreground">
              Pague a assinatura e o PJ Closer volta a enviar de onde parou.
            </p>
          )}
        </div>
      ) : null}

      {situacao === 'aguardando_pagamento' && reservaAte ? (
        <AvisoFixo tom="info" titulo="Sua vaga está guardada">
          Conclua o pagamento até {formatarDiaEHora(reservaAte)}. Depois disso a vaga volta para a
          fila.
        </AvisoFixo>
      ) : null}

      {oferta.descontoVencido ? (
        <AvisoFixo tom="atencao" titulo="A oferta de desconto venceu">
          A assinatura voltou ao preço normal.
        </AvisoFixo>
      ) : null}

      {anualNoAr ? (
        <SeletorDeCiclo
          ciclo={ciclo}
          // O selo é sobre o mensal que ESTA pessoa pagaria (promoção, preço de quem volta).
          desconto={descontoDoAnual(oferta.precoCentavos)}
          aoMudar={mudarCiclo}
        />
      ) : null}

      {soOMensal ? (
        <AvisoFixo tom="atencao" titulo="O plano anual não está disponível agora">
          Nada foi cobrado. Você pode assinar no mensal.
        </AvisoFixo>
      ) : null}

      {/* Só aparece para quem estava com os dois planos na tela quando a chave deles saiu do ar. */}
      {recadoDosPlanos ? (
        <div ref={recadoDoTopo} tabIndex={-1} className="scroll-mt-4 outline-none">
          <AvisoFixo tom="atencao" titulo={TEXTO_DO_RECADO_DOS_PLANOS[recadoDosPlanos].titulo}>
            {TEXTO_DO_RECADO_DOS_PLANOS[recadoDosPlanos].texto}
          </AvisoFixo>
        </div>
      ) : null}

      {/* O preço em bloco escuro: o motivo do preço em cima, o número grande e a garantia. */}
      {anual ? (
        <BlocoEscuro className="gap-1.5" data-testid="bloco-do-anual">
          <p className="text-petroleo-apoio">Melhor preço, pago uma vez por ano</p>
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-[3.25rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums">
              {formatarReais(PRECO_ANUAL_CENTAVOS)}
            </span>
            <span className="text-petroleo-apoio text-lg font-medium">por ano</span>
            {precoRiscadoDoAnual(oferta.precoCentavos) > PRECO_ANUAL_CENTAVOS ? (
              <s className="text-petroleo-apoio">
                <span className="sr-only">em vez de </span>
                {formatarReais(precoRiscadoDoAnual(oferta.precoCentavos))}
              </s>
            ) : null}
          </p>
          <p>Equivale a {formatarReais(Math.round(PRECO_ANUAL_CENTAVOS / 12))} por mês.</p>
          {primeiraAssinatura ? (
            <p
              data-testid="garantia-resumida"
              className="mt-1 flex items-center gap-2 font-semibold"
            >
              <ShieldCheckIcon aria-hidden="true" className="text-petroleo-apoio size-5 shrink-0" />
              Garantia de 7 dias
            </p>
          ) : null}
        </BlocoEscuro>
      ) : (
        <BlocoEscuro className="gap-1.5">
          {selo ? (
            <Badge variant="ouro" className={cn(SELO_QUE_QUEBRA, 'mb-1 self-start')}>
              {selo}
            </Badge>
          ) : (
            <p className="text-petroleo-apoio">Preço único, igual para todo mundo.</p>
          )}
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-[3.25rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums">
              {formatarReais(precoEmDestaque.centavos)}
            </span>
            <span className="text-petroleo-apoio text-lg font-medium">
              {precoEmDestaque.periodo}
            </span>
            {precoRiscado !== null ? (
              <s className="text-petroleo-apoio">
                <span className="sr-only">em vez de </span>
                {formatarReais(precoRiscado)}
              </s>
            ) : null}
          </p>
          {oferta.desconto ? (
            <p>
              <strong>
                Desconto de {oferta.desconto.percentual}% até{' '}
                {formatarDiaEHora(oferta.desconto.validoAte)}.
              </strong>{' '}
              Assinando até lá, o preço fica travado em {formatarReais(oferta.precoCentavos)}{' '}
              enquanto você mantiver a assinatura.
            </p>
          ) : null}
          {/* A confiança em uma linha, antes da escolha do meio; a garantia por extenso e o que está
            incluído vêm depois do botão, para ele ficar perto do preço no celular. */}
          <p data-testid="garantia-resumida" className="mt-1 flex items-center gap-2 font-semibold">
            <ShieldCheckIcon aria-hidden="true" className="text-petroleo-apoio size-5 shrink-0" />
            {primeiraAssinatura ? 'Garantia de 7 dias' : 'Sem fidelidade'}
          </p>
        </BlocoEscuro>
      )}

      {soOMensal ? null : anual ? (
        <>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-lg leading-snug font-bold">Como você quer pagar?</legend>
            <OpcaoDeMeio
              meio="cartao"
              descricao="O Pix Automático é só no mensal"
              escolhido="cartao"
              aoEscolher={() => {}}
            />
          </fieldset>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-lg leading-snug font-bold">Em quantas vezes?</legend>
            {PARCELAS_DO_ANUAL.map((vezes) => (
              <OpcaoDeParcelas
                key={vezes}
                parcelas={vezes}
                escolhida={parcelas}
                aoEscolher={setParcelas}
              />
            ))}
          </fieldset>
        </>
      ) : (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-lg leading-snug font-bold">Como você quer pagar?</legend>
          <OpcaoDeMeio
            meio="pix_automatico"
            descricao="Você autoriza uma vez no aplicativo do banco e o valor sai todo mês."
            escolhido={meio}
            aoEscolher={setMeio}
          />
          <OpcaoDeMeio
            meio="cartao"
            descricao="Cobrado todo mês no cartão de crédito."
            escolhido={meio}
            aoEscolher={setMeio}
          />
        </fieldset>
      )}

      {indisponivel && !soOMensal ? (
        <div ref={avisoDeIndisponivel}>
          <AvisoFixo
            tom="atencao"
            titulo={`O pagamento por ${NA_FRASE[indisponivel]} ainda não está disponível`}
          >
            {anual
              ? 'Nada foi cobrado. Você pode assinar no mensal, com o Pix Automático, ou voltar mais tarde.'
              : 'Nada foi cobrado. Tente a outra forma de pagamento ou volte mais tarde.'}
          </AvisoFixo>
        </div>
      ) : null}

      {/* O texto do botão é longo: no celular ele quebra em duas linhas em vez de alargar a página. */}
      <div ref={botaoPrincipal} className="grid grid-cols-1">
        <Button
          onClick={acaoPrincipal}
          carregando={conferindo}
          className="h-auto min-h-12 w-full min-w-0 py-2.5 whitespace-normal"
        >
          {rotuloDoBotao}
        </Button>
      </div>

      <div className="text-muted-foreground grid justify-items-center gap-0.5 text-center text-sm">
        <p className="flex items-center gap-1.5">
          <LockIcon aria-hidden="true" className="size-4 shrink-0" />
          Pagamento seguro
        </p>
        <p>
          {NOME_DA_AGENCIA} · CNPJ {CNPJ}
        </p>
      </div>

      <section className="mt-2 grid gap-3">
        <h2 id="o-que-esta-incluido">O que está incluído</h2>
        <ul className="grid gap-2.5" aria-labelledby="o-que-esta-incluido">
          {incluidoNaAssinatura(receitaLigada, planos ? plano : null).map((item) => (
            <li key={item.texto} className={cn('flex gap-2.5', item.destaque && 'font-semibold')}>
              <CheckIcon
                aria-hidden="true"
                strokeWidth={3}
                className="text-sucesso mt-0.5 size-5 shrink-0"
              />
              {item.texto}
            </li>
          ))}
        </ul>
        {vendedoresAdicionais ? (
          <p className="text-muted-foreground">
            {VENDEDOR_ADICIONAL.gancho} {VENDEDOR_ADICIONAL.texto}
          </p>
        ) : null}
      </section>

      {/* A garantia por extenso (entrega 4.6, 26/11/2026). Só vale na primeira assinatura. */}
      <section aria-label="Garantia e cancelamento" className="bg-pedra rounded-xl p-4">
        <p className="font-bold">
          {primeiraAssinatura ? 'Garantia de 7 dias' : anual ? 'Sem multa' : 'Sem fidelidade'}
        </p>
        <p className="mt-1">
          {primeiraAssinatura
            ? 'Seu dinheiro de volta se pedir em até 7 dias do primeiro pagamento. '
            : ''}
          {anual
            ? 'A renovação é uma vez por ano, à vista. Cancele quando quiser, pela tela da Conta: o PJ Closer continua até o fim do ano pago.'
            : 'Preço travado enquanto mantiver a assinatura. Cancele quando quiser, pela tela da Conta.'}
        </p>
      </section>

      {/* Barra do celular: o preço e a mesma ação, só enquanto o botão principal está fora da tela
          (quem rolou até "O que está incluído"). Fica fora da leitura de tela e do Tab
          (`aria-hidden` e `tabIndex={-1}`): quem navega assim usa o botão principal, e a página não
          ganha dois botões com o mesmo nome. */}
      {botaoForaDaTela ? (
        <>
          <div aria-hidden="true" className="h-20 sm:hidden" />
          <div
            data-testid="barra-de-assinar"
            className="bg-card fixed inset-x-0 bottom-0 z-20 border-t sm:hidden"
          >
            <div className="mx-auto flex w-full max-w-md items-center gap-3 px-4.5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <p className="shrink-0 leading-tight">
                <span className="block text-xl font-extrabold tabular-nums">
                  {formatarReais(precoEmDestaque.centavos)}
                </span>
                <span className="text-muted-foreground block text-sm">
                  {precoEmDestaque.periodo}
                </span>
              </p>
              <Button
                tabIndex={-1}
                onClick={acaoPrincipal}
                carregando={conferindo}
                className="h-auto min-h-12 min-w-0 flex-1 py-2 whitespace-normal"
              >
                {rotuloDoBotao}
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </TelaCentral>
  )
}

/**
 * "Falta 1 passo para o PJ Closer falar com as 6 clínicas de estética de Santo André" (novo
 * onboarding, 26/11/2026): o contexto da campanha montada, com as empresas da busca grátis.
 */
export function tituloComAsEmpresas(
  previa: Pick<ResumoDaPrevia, 'nicho' | 'cidade' | 'empresas'>,
): string {
  const total = previa.empresas.length
  const cidade = previa.cidade.split(/[,-]/)[0]?.trim() || previa.cidade
  const nicho = previa.nicho.trim().toLowerCase()
  return total === 1
    ? `Falta 1 passo para o PJ Closer falar com a empresa de ${nicho} de ${cidade}`
    : `Falta 1 passo para o PJ Closer falar com as ${total} empresas de ${nicho} de ${cidade}`
}

/** "Bella Pele · Clínica Renova · Espaço Lumi +3". */
export function nomesDasEmpresas(previa: Pick<ResumoDaPrevia, 'empresas'>): string {
  const nomes = previa.empresas.slice(0, 3).map((empresa) => empresa.nome)
  const resto = previa.empresas.length - nomes.length
  return `${nomes.join(' · ')}${resto > 0 ? ` +${resto}` : ''}`
}

/** Linha de escolha da forma de pagamento: o nome, o que acontece e a bolinha à direita. */
function OpcaoDeMeio({
  meio,
  descricao,
  escolhido,
  aoEscolher,
  indisponivel = false,
}: {
  meio: MeioNaTela
  descricao: string
  escolhido: MeioNaTela
  aoEscolher: (meio: MeioNaTela) => void
  /** A forma está fora do ar: a linha fica apagada e não dá para marcar. */
  indisponivel?: boolean
}) {
  const marcado = escolhido === meio
  return (
    <label
      className={cardVariants({
        variante: 'selecionavel',
        espaco: 'nenhum',
        className: cn(
          'flex min-h-15 items-center gap-3 px-4 py-2.5',
          indisponivel && 'cursor-not-allowed opacity-50',
        ),
      })}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{NOME_DO_MEIO[meio]}</span>
        <span className="text-muted-foreground block">{descricao}</span>
      </span>
      <input
        type="radio"
        name="meio"
        value={meio}
        checked={marcado}
        disabled={indisponivel}
        onChange={() => aoEscolher(meio)}
        className="accent-petroleo size-5.5 shrink-0 outline-none"
      />
    </label>
  )
}

/**
 * O ciclo da assinatura: o seletor de duas posições de Buscar (`Tabs`, DESIGN.md), com o selo do
 * desconto do anual. Só aparece com o plano anual à venda para a conta.
 */
function SeletorDeCiclo({
  ciclo,
  desconto,
  aoMudar,
}: {
  ciclo: CicloDaAssinatura
  /** Percentual inteiro do selo (`descontoDoAnual`). Zero: sem selo. */
  desconto: number
  aoMudar: (ciclo: CicloDaAssinatura) => void
}) {
  return (
    <Tabs
      value={ciclo}
      onValueChange={(novo) => aoMudar(novo === 'anual' ? 'anual' : 'mensal')}
      className="gap-0"
    >
      <TabsList
        aria-label="Assinatura mensal ou anual"
        className="grid w-full grid-cols-2 sm:w-full"
      >
        <TabsTrigger value="mensal" className="px-2 sm:flex-1">
          Mensal
        </TabsTrigger>
        <TabsTrigger
          value="anual"
          // Sem o rótulo, o leitor de tela diria "Anual menos 70 por cento".
          aria-label={desconto > 0 ? `Anual, ${desconto}% de desconto` : undefined}
          className="px-2 sm:flex-1"
        >
          Anual
          {desconto > 0 ? (
            <Badge variant="ouro" className="font-extrabold">
              −{desconto}%
            </Badge>
          ) : null}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
}

/** Linha de escolha das parcelas do anual: a parcela, o total e a bolinha à direita. */
function OpcaoDeParcelas({
  parcelas,
  escolhida,
  aoEscolher,
  precoCentavos = PRECO_ANUAL_CENTAVOS,
  semAcrescimo = 'Sem acréscimo',
  aVistaSemCentavos = false,
}: {
  parcelas: ParcelasDoAnual
  escolhida: ParcelasDoAnual
  aoEscolher: (parcelas: ParcelasDoAnual) => void
  /** O preço do ano em 1x (o do plano marcado). Sem ele, o do plano único. */
  precoCentavos?: number
  /** A linha de baixo do 1x. */
  semAcrescimo?: string
  /** O 1x como o preço do cartão de plano ("1x de R$ 599", sem os centavos zerados). */
  aVistaSemCentavos?: boolean
}) {
  const total = totalDoAnual(parcelas, precoCentavos)
  return (
    <label
      className={cardVariants({
        variante: 'selecionavel',
        espaco: 'nenhum',
        className: 'flex min-h-15 items-center gap-3 px-4 py-2.5',
      })}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold tabular-nums">
          {aVistaSemCentavos && parcelas === 1
            ? `1x de ${formatarReais(total)}`
            : textoDasParcelas(parcelas, total)}
        </span>
        <span className="text-muted-foreground block">
          {parcelas === 1
            ? semAcrescimo
            : `Total ${reaisComCentavos(total)}, com a taxa do parcelado`}
        </span>
      </span>
      <input
        type="radio"
        name="parcelas"
        value={parcelas}
        checked={escolhida === parcelas}
        onChange={() => aoEscolher(parcelas)}
        className="accent-petroleo size-5.5 shrink-0 outline-none"
      />
    </label>
  )
}

/** "Completo · mensal · R$ 119,90": o plano escolhido, nas etapas depois da escolha. */
function ResumoDoPlano({ texto }: { texto?: string | null }) {
  return texto ? (
    <p data-testid="resumo-do-plano" className="text-muted-foreground">
      {texto}
    </p>
  ) : null
}

/** Resumo em linhas (o nome à esquerda, o valor à direita): o plano no cartão e na confirmação. */
function Resumo({ linhas }: { linhas: [nome: string, valor: ReactNode][] }) {
  return (
    <dl
      className={cardVariants({ variante: 'plano', espaco: 'compacto', className: 'grid gap-1' })}
    >
      {linhas.map(([nome, valor]) => (
        <div key={nome} className="flex gap-3">
          <dt className="text-muted-foreground min-w-0 flex-1">{nome}</dt>
          <dd className="text-right tabular-nums">{valor}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * Tela de recado do pagamento ("você já assina", "pagamento confirmado"): a marca, o que aconteceu
 * e para onde ir. `ouro` é a comemoração do pagamento confirmado.
 */
function Recado({
  titulo,
  texto,
  href,
  rotulo,
  secundario,
  ouro = false,
  children,
}: {
  /** Depois do recado (o resumo da compra, na confirmação do anual). */
  children?: ReactNode
  titulo: string
  texto: ReactNode
  href: string
  rotulo: string
  secundario?: { href: string; rotulo: string }
  ouro?: boolean
}) {
  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      pe={
        <>
          <Link href={href} className={buttonVariants({ className: 'w-full' })}>
            {rotulo}
          </Link>
          {secundario ? (
            <Link
              href={secundario.href}
              className={buttonVariants({ variant: 'secondary', className: 'w-full' })}
            >
              {secundario.rotulo}
            </Link>
          ) : null}
        </>
      }
    >
      {ouro ? (
        <BlocoDeOuro className="grid gap-2 py-7">
          <h1 className={TITULO_EM_PERGUNTA}>{titulo}</h1>
          <p>{texto}</p>
        </BlocoDeOuro>
      ) : (
        <>
          <h1 className={TITULO_EM_PERGUNTA}>{titulo}</h1>
          <p className="text-muted-foreground">{texto}</p>
        </>
      )}
      {children}
    </TelaCentral>
  )
}

// ---------------------------------------------------------------------------------------------
// Pix Automático
// ---------------------------------------------------------------------------------------------

export { NUMERO_NAO_INFORMADO }
export { AceiteAoPagar }

/** Falhas seguidas do Pix (na Woovi) a partir das quais a tela sugere assinar com o cartão. */
export const FALHAS_DO_PIX_PARA_SUGERIR_O_CARTAO = 2

/** Também serve à contratação do vendedor adicional (`/vendedores/contratar`). */
export function DadosDoPix({
  precoCentavos,
  aoVoltar,
  buscarEndereco,
  aoInvalido,
  aoEnviar,
  sugerirCartao = false,
  trocandoParaOCartao = false,
  aoTrocarParaOCartao,
  curto = true,
  resumo = null,
}: {
  /** O plano escolhido, numa linha (só com os dois planos à venda). */
  resumo?: string | null
  /** Só CPF e CEP: sem celular, número e complemento (#548). */
  curto?: boolean
  /** O Pix falhou seguidas vezes: mostra a saída pelo cartão acima do formulário. */
  sugerirCartao?: boolean
  trocandoParaOCartao?: boolean
  aoTrocarParaOCartao?: () => void
  precoCentavos: number
  aoVoltar: () => void
  /** Endereço do CEP: preenche rua, bairro, cidade e estado e deixa só o número. */
  buscarEndereco?: (cep: string) => Promise<EnderecoDoCep | null>
  /** Envio barrado pela validação da tela (medição): os campos com erro. */
  aoInvalido?: (campos: string[]) => void
  aoEnviar: (dados: DadosDoPixParaEnviar) => Promise<Record<string, string>>
}) {
  const { formulario, enviar, enderecoAMao, enderecoDoCep, ajudaDoCep, corrigirEndereco } =
    useFormularioDoPix({ curto, buscarEndereco, aoEnviar })

  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      topo={<TopoComVolta titulo="Pix Automático" aoVoltar={aoVoltar} />}
    >
      <h1 className={TITULO_EM_PERGUNTA}>Dados para o Pix Automático</h1>
      <ResumoDoPlano texto={resumo} />
      <p className="text-muted-foreground">
        O banco pede {curto ? 'o CPF e o endereço' : 'estes dados'} de quem paga para autorizar a
        cobrança de {formatarReais(precoCentavos)} por mês. O PJ Closer não guarda nenhum deles.
      </p>
      {sugerirCartao && aoTrocarParaOCartao ? (
        <AvisoFixo
          tom="atencao"
          icone={CreditCardIcon}
          titulo="O Pix não está passando agora"
          acao={
            <Button
              type="button"
              variant="branco"
              onClick={aoTrocarParaOCartao}
              carregando={trocandoParaOCartao}
              // Texto longo: quebra em duas linhas em vez de passar da caixa do recado.
              className="h-auto min-h-11 w-full min-w-0 py-2 whitespace-normal"
            >
              Assinar com o cartão de crédito
            </Button>
          }
        >
          Nada foi cobrado no Pix. Se preferir, assine agora com o cartão de crédito.
        </AvisoFixo>
      ) : null}
      <Formulario
        formulario={formulario}
        aoEnviar={enviar}
        aoInvalido={aoInvalido}
        className="flex flex-1 flex-col gap-4"
      >
        <CampoDeTexto
          nome="cpf"
          rotulo="CPF"
          inputMode="numeric"
          autoComplete="off"
          placeholder="000.000.000-00"
          enterKeyHint="next"
        />
        {curto ? null : (
          <CampoDeTexto
            nome="telefone"
            rotulo="Celular com DDD"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="(11) 91234-5678"
            enterKeyHint="next"
          />
        )}
        <CampoDeTexto
          nome="cep"
          rotulo="CEP"
          inputMode="numeric"
          autoComplete="postal-code"
          placeholder="00000-000"
          ajuda={ajudaDoCep}
        />
        {enderecoAMao ? (
          <>
            <CampoDeTexto nome="rua" rotulo="Rua" autoComplete="address-line1" />
            <CampoDeTexto nome="bairro" rotulo="Bairro" autoComplete="address-level3" />
            {/* Cidade e estado lado a lado também no celular: um campo a menos para rolar. */}
            <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
              <CampoDeTexto nome="cidade" rotulo="Cidade" autoComplete="address-level2" />
              <CampoDeTexto
                nome="uf"
                rotulo="Estado"
                placeholder="SP"
                autoComplete="address-level1"
                autoCapitalize="characters"
              />
            </div>
          </>
        ) : enderecoDoCep ? (
          // O endereço que o CEP trouxe, numa linha: só falta o número.
          <div className="-mt-2 flex flex-wrap items-center gap-x-3" data-testid="endereco-do-cep">
            <p className="text-muted-foreground min-w-0">{enderecoDoCep}</p>
            <Button type="button" variant="link" onClick={corrigirEndereco}>
              Corrigir o endereço
            </Button>
          </div>
        ) : null}
        {curto ? null : (
          <div className="grid grid-cols-2 items-start gap-2">
            <CampoDeTexto nome="numero" rotulo="Número" enterKeyHint="next" />
            <CampoDeTexto
              nome="complemento"
              rotulo="Complemento"
              placeholder="Opcional"
              autoComplete="address-line2"
            />
          </div>
        )}
        <div className="mt-auto grid gap-2 pt-3 sm:mt-2">
          <BotaoDeEnviar enviando="Gerando o Pix…">Gerar o Pix para autorizar</BotaoDeEnviar>
          <AceiteAoPagar />
        </div>
      </Formulario>
    </TelaCentral>
  )
}

export function PixAberto({
  pix,
  conferindo,
  aoConferir,
  aoTrocarDeMeio,
  medir = MEDIDOR_DESLIGADO,
  resumo = null,
}: {
  /** O plano escolhido, numa linha (só com os dois planos à venda). */
  resumo?: string | null
  pix: PixParaAutorizar
  /** Medição dos passos (copiou, abriu o QR, conferiu, trocou de meio). */
  medir?: Medidor
  conferindo: boolean
  aoConferir: () => void
  /** Volta à escolha do meio (pagar com cartão, por exemplo). */
  aoTrocarDeMeio?: () => void
}) {
  // O botão confirma a cópia no próprio rótulo por 3 s (o aviso rápido aparece longe, no topo).
  const [copiado, setCopiado] = useState(false)
  const relogioDoCopiado = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(relogioDoCopiado.current), [])
  // A página do provedor abre sozinha; se o navegador barrar, o botão dela fica em destaque.
  const abriu = usePaginaDoProvedor(pix.linkDoQrCode)
  // Passados alguns minutos sem a confirmação, o recado da espera diz o que fazer.
  const [demorou, setDemorou] = useState(false)
  useEffect(() => {
    const relogio = setTimeout(() => setDemorou(true), DEMORA_DO_BANCO_MS)
    return () => clearTimeout(relogio)
  }, [])

  async function copiar() {
    medir.passo('pix_copiou')
    try {
      await navigator.clipboard.writeText(pix.copiaECola)
      setCopiado(true)
      clearTimeout(relogioDoCopiado.current)
      relogioDoCopiado.current = setTimeout(() => setCopiado(false), 3_000)
      avisar.sucesso('Código copiado.', 'Cole no aplicativo do seu banco, em Pix copia e cola.')
    } catch {
      avisar.atencao('Não deu para copiar sozinho.', 'Selecione o código e copie à mão.')
    }
  }

  const trocarDeMeio = aoTrocarDeMeio
    ? () => {
        medir.passo('pix_trocou_de_meio')
        aoTrocarDeMeio()
      }
    : undefined

  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      topo={
        <TopoComVolta
          titulo="Pix Automático"
          aoVoltar={trocarDeMeio}
          rotuloDoVoltar="Voltar para a escolha da forma de pagamento"
        />
      }
      pe={
        <>
          {/* Copiar é a ação da tela; a conferência e a troca de meio ficam embaixo dela. */}
          <Button onClick={copiar} className="w-full">
            {copiado ? null : <CopyIcon aria-hidden="true" />}
            {copiado ? 'Copiado ✓' : 'Copiar código'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              medir.passo('pix_conferiu')
              aoConferir()
            }}
            carregando={conferindo && 'Conferindo…'}
            className="w-full"
          >
            Já autorizei, conferir agora
          </Button>
          {trocarDeMeio ? (
            <Button variant="link" onClick={trocarDeMeio}>
              Pagar de outro jeito
            </Button>
          ) : null}
        </>
      }
    >
      <h1 className={TITULO_EM_PERGUNTA}>Autorize o Pix no aplicativo do seu banco</h1>
      <ResumoDoPlano texto={resumo} />
      <p className="text-muted-foreground">
        {formatarReais(pix.valorCentavos)} por mês. Você autoriza uma vez e o banco paga sozinho nos
        meses seguintes.
      </p>

      <div className="grid grid-cols-1 gap-2">
        <label htmlFor="copia-e-cola" className="font-semibold">
          Código Pix copia e cola
        </label>
        <textarea
          id="copia-e-cola"
          readOnly
          rows={3}
          value={pix.copiaECola}
          onFocus={(evento) => evento.currentTarget.select()}
          className="bg-pedra text-muted-foreground focus-visible:ring-ring w-full resize-none rounded-lg p-3.5 font-mono text-sm break-all outline-none focus-visible:ring-2"
        />
        {pix.validoAte ? (
          <p className="text-muted-foreground text-sm">
            O código vale até {formatarDiaEHora(pix.validoAte)}.
          </p>
        ) : null}
      </div>

      {pix.linkDoQrCode ? (
        <>
          <p className="text-muted-foreground">
            {abriu
              ? 'Abrimos a página do nosso provedor de pagamentos em outra aba. É um ambiente seguro: o QR code está lá.'
              : 'O QR code está na página do nosso provedor de pagamentos. É um ambiente seguro.'}
          </p>
          <a
            href={pix.linkDoQrCode}
            onClick={() => medir.passo('pix_abriu_qr')}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: abriu ? 'secondary' : 'default' })}
          >
            <QrCodeIcon aria-hidden="true" />
            {abriu ? 'Abrir a página de novo' : 'Abrir a página de pagamento'}
          </a>
        </>
      ) : null}

      {demorou ? (
        <AvisoFixo tom="atencao" titulo="O banco ainda não respondeu">
          Ainda não recebemos a confirmação. Se você já autorizou, toque em “Já autorizei, conferir
          agora”. Se não, copie o código de novo.
        </AvisoFixo>
      ) : (
        <AvisoFixo tom="info" icone={ClockIcon} titulo="Esperando a autorização">
          Pode deixar esta tela aberta: ela avisa sozinha quando o banco confirmar.
        </AvisoFixo>
      )}
    </TelaCentral>
  )
}

// ---------------------------------------------------------------------------------------------
// Cartão
// ---------------------------------------------------------------------------------------------

/** As bandeiras que a AbacatePay aceita, ditas antes de a pessoa digitar o cartão. */
function BandeirasAceitas() {
  const bandeira = 'bg-card text-foreground rounded-lg border px-2.5 py-1 text-sm font-extrabold'
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-2" data-testid="bandeiras">
      Aceitamos <span className={bandeira}>Visa</span>
      <span className={bandeira}>Mastercard</span>
    </p>
  )
}

/**
 * CPF, celular e cartão numa tela só (#549), com o valor no botão e a autorização em texto junto
 * dele. Também serve à contratação do vendedor adicional, ao complemento de sites e ao cartão novo
 * da renovação.
 */
export function DadosDoCartao({
  valorCentavos,
  precoMensalCentavos = valorCentavos,
  chavePublica,
  pagador,
  aoVoltar,
  aoEnviar,
  medir = MEDIDOR_DESLIGADO,
  titulo = 'Cartão de crédito',
  rotuloDoEnvio,
  rotuloEnviando,
  anual,
  recusa = null,
  trocandoParaOPix = false,
  notaDaRecusa = '',
  aoMudarParcelas,
  aoPagarComPix,
  resumo = null,
  valorNaTela,
  autorizacaoNaTela,
  avisoAntesDoEnvio,
  rotuloDeNovo,
}: {
  /** O plano escolhido, numa linha (só com os dois planos à venda). */
  resumo?: string | null
  /** No lugar do valor em destaque (na troca de cartão, o que a troca faz; não há mensalidade). */
  valorNaTela?: ReactNode
  /** O começo da frase do aceite, no lugar da autorização da cobrança ("Ao trocar, você autoriza…"). */
  autorizacaoNaTela?: string
  /** Recado logo antes do botão que cobra (na troca, a cobrança de validação devolvida). */
  avisoAntesDoEnvio?: ReactNode
  /** O botão depois de uma recusa. Sem ele, "Tentar de novo: <valor>". */
  rotuloDeNovo?: string
  /** O título do topo (na renovação, "Usar outro cartão"). */
  titulo?: string
  /** Plano anual: o resumo em cima, a autorização do ano e a renovação. Sem ele, o mensal. */
  anual?: PlanoAnualEscolhido
  /**
   * O cartão foi recusado (nada foi cobrado): o recado fica na tela, com a saída que couber. Em
   * texto, é o título do recado (na troca de cartão, o do servidor: "recusou a confirmação").
   */
  recusa?: boolean | string | null
  /** A troca para o Pix está em andamento: o botão do recado espera. */
  trocandoParaOPix?: boolean
  /** Completa o recado da recusa (na renovação, a tentativa automática que segue marcada). */
  notaDaRecusa?: string
  /** Volta à escolha das parcelas (a tela prepara o cartão de novo com o total novo). */
  aoMudarParcelas?: () => void
  /** Saída do recado de recusa: assinar com o Pix Automático. Sem ela, o recado não cita o Pix. */
  aoPagarComPix?: () => void
  /** O botão que cobra. Sem ele, o verbo e o valor ("Assinar: R$ 67,99 por mês"). */
  rotuloDoEnvio?: string
  /** Sem ele, "Assinando…" (no anual, "Pagando…"). */
  rotuloEnviando?: string
  /** Medição dos passos e dos erros do formulário seguro. */
  medir?: Medidor
  /** O valor que o servidor vai cobrar (resposta de `prepararCartao`). */
  valorCentavos: number
  /** O preço de todo mês; difere de `valorCentavos` com o presente de indicação no primeiro mês. */
  precoMensalCentavos?: number
  chavePublica: string
  /** Nome e e-mail da conta, que a AbacatePay pede junto com o cartão. */
  pagador: { nome: string; email: string }
  aoVoltar: () => void
  aoEnviar: (dados: DadosDoCartaoParaEnviar) => Promise<Record<string, string>>
}) {
  const { comPresente, nasParcelas, valor, verbo, autorizacao } = textosDoCartao({
    valorCentavos,
    precoMensalCentavos,
    anual,
    rotuloDoEnvio,
  })
  const rotulo =
    rotuloDoEnvio ??
    (anual
      ? `Pagar ${anual.parcelas === 1 ? valor : nasParcelas}`
      : comPresente
        ? `Assinar: ${valor} hoje`
        : `Assinar: ${valor} por mês`)

  const {
    formulario,
    enviar,
    controle,
    cartaoPronto,
    faltaNoQuadro,
    problema,
    aoMudarCartao,
    aoMudarPronto,
    aoFalharQuadro,
    aoComecar,
    aoFocarNoFormulario,
  } = useFormularioDoCartao({
    pagador,
    medir,
    anual: Boolean(anual),
    recusa,
    notaDaRecusa,
    comSaidaNasParcelas: Boolean(aoMudarParcelas),
    comSaidaPeloPix: Boolean(aoPagarComPix),
    aoEnviar,
  })
  // O recado nasce no topo de uma tela comprida: a tela sobe até ele.
  const recado = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (problema) recado.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [problema?.titulo, problema?.texto]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <TelaCentral
      semLink
      className="justify-start"
      topo={<TopoComVolta titulo={titulo} aoVoltar={aoVoltar} comoTitulo />}
    >
      <Formulario
        formulario={formulario}
        aoEnviar={enviar}
        aoInvalido={(campos) => medir.passo('cartao_campos_invalidos', campos.join(', '))}
        className="flex flex-1 flex-col gap-4"
      >
        {problema ? (
          <div ref={recado} className="scroll-mt-4" data-testid="problema-no-cartao">
            <AvisoFixo
              tom="perigo"
              titulo={problema.titulo}
              acao={
                anual ? (
                  aoMudarParcelas ? (
                    <Button type="button" variant="branco" onClick={aoMudarParcelas}>
                      Mudar as parcelas
                    </Button>
                  ) : null
                ) : aoPagarComPix ? (
                  <Button
                    type="button"
                    variant="branco"
                    onClick={aoPagarComPix}
                    carregando={trocandoParaOPix}
                    className="h-auto min-h-11 w-full min-w-0 py-2 whitespace-normal"
                  >
                    Pagar com Pix Automático
                  </Button>
                ) : null
              }
            >
              {problema.texto}
            </AvisoFixo>
          </div>
        ) : null}
        <ResumoDoPlano texto={resumo} />
        {valorNaTela ? (
          valorNaTela
        ) : anual ? (
          <Resumo
            linhas={[
              [`Anual, ${nasParcelas}`, <strong key="total">{valor}</strong>],
              ['Vale até', formatarData(anual.valeAte)],
            ]}
          />
        ) : (
          <p className="flex flex-wrap items-baseline gap-x-2">
            <strong className="text-[26px] leading-tight font-extrabold tracking-tight">
              {valor}
            </strong>
            <span className="text-muted-foreground">
              {comPresente
                ? `hoje, e ${formatarReais(precoMensalCentavos)} por mês a partir do segundo mês`
                : 'por mês'}
            </span>
          </p>
        )}

        <h2>Seus dados</h2>
        <div className="contents" onFocus={aoFocarNoFormulario}>
          <CampoDeTexto
            nome="cpf"
            rotulo="CPF do titular"
            inputMode="numeric"
            autoComplete="off"
            placeholder="000.000.000-00"
            enterKeyHint="next"
          />
          <CampoDeTexto
            nome="celular"
            rotulo="Celular com DDD"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="(11) 91234-5678"
            enterKeyHint="next"
          />
        </div>

        <h2>Dados do cartão</h2>
        <BandeirasAceitas />
        {/* Só o cartão, em moldura própria: é o formulário seguro da empresa de pagamentos. */}
        <CartaoSeguro
          chavePublica={chavePublica}
          valorCentavos={valorCentavos}
          controleRef={controle}
          aoMudarPronto={aoMudarPronto}
          aoFalhar={aoFalharQuadro}
          aviso={faltaNoQuadro}
          aoMudarCartao={aoMudarCartao}
          aoComecar={aoComecar}
          semPix={Boolean(anual) || !aoPagarComPix}
        />
        <p className="text-muted-foreground flex items-start gap-1.5 text-sm">
          <LockIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          Pagamento criptografado. O PJ Closer não vê o número do cartão.
        </p>
        <div className="mt-auto grid gap-2 pt-3 sm:mt-2">
          {avisoAntesDoEnvio}
          <BotaoDeEnviar
            disabled={!cartaoPronto}
            enviando={rotuloEnviando ?? (anual ? 'Pagando…' : 'Assinando…')}
          >
            {problema
              ? (rotuloDeNovo ??
                `Tentar de novo: ${anual && anual.parcelas > 1 ? nasParcelas : valor}`)
              : rotulo}
          </BotaoDeEnviar>
          <AceiteAoPagar
            inicio={autorizacaoNaTela ?? `Ao ${verbo}, você autoriza ${autorizacao}, e aceita`}
          />
        </div>
      </Formulario>
    </TelaCentral>
  )
}
