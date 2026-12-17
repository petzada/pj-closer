'use client'

// Conta › Assinatura: subir para o Completo e voltar para o Essencial (decisões, seção 20; mockup
// em docs/telas/planos/03-subir-de-plano.html). A conta da subida vem de GET
// /api/assinatura/subida e quem cobra é o POST da mesma rota; a descida é POST e DELETE em
// /api/assinatura/descida. Mudar de plano é só no cartão: no Pix Automático a tela diz isso.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CheckIcon } from 'lucide-react'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, BlocoEscuro } from '@/components/base/blocos'
import { Confirmacao } from '@/components/base/confirmacao'
import { PLANOS_NA_VITRINE } from '@/app/assinar/vitrine'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  formatarData,
  formatarDiaEHora,
  type AssinaturaNaTela,
  type PlanosNaTela,
} from '@/app/api/assinatura/_lib/visao'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { formatarReais } from '@shared/agente/regras'
import { acrescimoDaSubida, acrescimoDoCompleto } from '@shared/assinatura/planos'
import type { CicloDaAssinatura } from '@shared/contratos/assinatura'
import type { SubidaEmAberto } from '@shared/pagamento/abacatepay/cartao'

const ROTA_DA_SUBIDA = '/api/assinatura/subida'
const ROTA_DA_DESCIDA = '/api/assinatura/descida'
/** Pagamento sem resposta: de quanto em quanto tempo a tela confere se o Completo entrou. */
export const INTERVALO_DA_CONFERENCIA_MS = 5_000
/** Depois disso, a tela diz que está demorando e que a pessoa pode fechar. */
export const DEMORA_DA_CONFERENCIA_MS = 2 * 60_000
/** Depois disso, a tela para de conferir. */
export const TETO_DA_CONFERENCIA_MS = 10 * 60_000

/** Mudar de plano é só no cartão (seção 20). Não há tela para trocar a forma de pagamento. */
export const SO_NO_CARTAO =
  'Para mudar de plano, a assinatura precisa estar no cartão. A sua está no Pix Automático. Fale com o suporte pelo balão do app.'

/** A resposta de GET /api/assinatura/subida: a conta, ou o porquê de não poder (com `erro`). */
export type SubidaLida = SubidaEmAberto & { erro?: string }
type SubidaAberta = Extract<SubidaEmAberto, { pode: true }>

export interface DescidaMarcada {
  descidaEm: number
}

/** As chamadas ao servidor. Só os testes passam outras. */
export interface RotasDoPlano {
  lerSubida: () => Promise<SubidaLida>
  subir: (valorCentavos: number) => Promise<{ resultado: 'subiu' | 'processando' }>
  descer: () => Promise<DescidaMarcada>
  desfazer: () => Promise<unknown>
  lerAssinatura: () => Promise<AssinaturaNaTela>
}

/** DELETE fora do `pedir` (que não tem esse método); o erro sai no mesmo formato. */
async function desfazerADescida(): Promise<unknown> {
  let resposta: Response
  try {
    resposta = await fetch(ROTA_DA_DESCIDA, { method: 'DELETE', cache: 'no-store' })
  } catch {
    throw new ErroDoPedido(
      'Não conseguimos falar com o PJ Closer. Confira sua internet e tente de novo.',
      0,
    )
  }
  const lido = (await resposta.json().catch(() => ({}))) as Record<string, unknown>
  if (resposta.ok) return lido
  throw new ErroDoPedido(
    typeof lido.erro === 'string' ? lido.erro : 'Algo deu errado do nosso lado. Tente de novo.',
    resposta.status,
    {},
    lido,
  )
}

export const ROTAS_DO_PLANO: RotasDoPlano = {
  lerSubida: () => pedir<SubidaLida>(ROTA_DA_SUBIDA),
  subir: (valorCentavos) => pedir(ROTA_DA_SUBIDA, 'POST', { valorCentavos }),
  descer: () => pedir<DescidaMarcada>(ROTA_DA_DESCIDA, 'POST'),
  desfazer: desfazerADescida,
  lerAssinatura: () => pedir<AssinaturaNaTela>('/api/assinatura'),
}

const NOME_DO_PLANO = { inicial: 'Essencial', crescimento: 'Completo', escala: 'Escala' } as const
export function nomeDoPlano(planos: PlanosNaTela): string {
  return NOME_DO_PLANO[planos.plano]
}

/** O texto de uma recusa de mudança de plano: no Pix, a frase do cartão; no resto, a da rota. */
function textoDaRecusa(motivo: unknown, erro: string): string {
  return motivo === 'pix_precisa_de_autorizacao_nova' || motivo === 'pix_automatico'
    ? SO_NO_CARTAO
    : erro
}

/** "21/12" no mensal (o ano não faz falta); "07/06/2027" no anual. */
function dataNoCiclo(instante: number, ciclo: CicloDaAssinatura): string {
  const data = formatarData(instante)
  return ciclo === 'anual' ? data : data.slice(0, 5)
}

const porCiclo = (ciclo: CicloDaAssinatura) => (ciclo === 'anual' ? 'por ano' : 'por mês')

// ---------------------------------------------------------------------------------------------
// Na folha da assinatura, no Essencial: o convite para subir
// ---------------------------------------------------------------------------------------------

/**
 * O convite para subir (quadro 1). Quem está no Pix também vê o convite e lê que precisa do cartão
 * só ao tentar subir. A menos de um dia da cobrança, a folha diz a partir de quando dá. Com o
 * pagamento da diferença sem resposta nesta sessão, diz que está confirmando. Nos outros casos a
 * folha já mostra o que resolver (pagar a renovação, voltar a assinar) e o convite não aparece.
 */
export function ConviteParaSubir({
  tela,
  subidaEmCurso = false,
  aoAbrir,
}: {
  tela: AssinaturaNaTela
  /** A pessoa saiu da tela de subir com o pagamento ainda sem resposta. */
  subidaEmCurso?: boolean
  aoAbrir: () => void
}) {
  const planos = tela.planos
  if (!planos || planos.plano !== 'inicial') return null
  const motivo = planos.motivoParaNaoSubir
  if (planos.podeSubir || motivo === 'pix_precisa_de_autorizacao_nova') {
    // Quanto o preço de hoje sobe até a tabela do Completo (seção 21); sem preço, a diferença das
    // tabelas. Quem já paga a tabela do Completo sobe pelo mesmo preço.
    const acrescimo =
      tela.precoCentavos === null
        ? acrescimoDoCompleto(tela.ciclo)
        : acrescimoDaSubida(tela.precoCentavos, tela.ciclo)
    return (
      <BlocoEscuro>
        <p className="text-lg font-bold">Suba para o Completo</p>
        <p className="text-petroleo-apoio">
          O triplo de buscas e suporte prioritário,{' '}
          {acrescimo === 0
            ? 'pelo mesmo preço que você já paga'
            : `por mais ${formatarReais(acrescimo)} ${porCiclo(tela.ciclo)}`}
          .
        </p>
        <Button className="mt-1 w-full" onClick={aoAbrir}>
          Ver o Completo
        </Button>
      </BlocoEscuro>
    )
  }
  // O histórico não diz de que é a cobrança aberta (pode ser a renovação): só com o indício da
  // sessão a folha afirma que é o pagamento do Completo.
  if (motivo === 'pagamento_pendente' && subidaEmCurso) {
    return (
      <AvisoFixo tom="info" titulo="Estamos confirmando o pagamento do Completo">
        Pode levar alguns minutos. Não precisa pagar de novo.
      </AvisoFixo>
    )
  }
  if (motivo === 'menos_de_um_dia') {
    return (
      <p className="text-muted-foreground">
        {tela.proximoVencimentoEm
          ? `Você pode subir para o Completo a partir de ${dataNoCiclo(tela.proximoVencimentoEm, tela.ciclo)}, depois da próxima cobrança.`
          : 'Você pode subir para o Completo depois da próxima cobrança.'}
      </p>
    )
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Subir para o Completo
// ---------------------------------------------------------------------------------------------

type Recado =
  | { tipo: 'recusado' }
  | { tipo: 'confirmando' }
  /** Não deu para saber se o pagamento passou. `conferido`: a pessoa já pediu para conferir. */
  | { tipo: 'nao_sabe'; conferido: boolean }
  | { tipo: 'devolver' }
  | { tipo: 'valor_mudou'; valorCentavos: number }
  | { tipo: 'limite'; liberaEm: number | null }
  | { tipo: 'sem_cartao' }
  | { tipo: 'negada'; mensagem: string }
  /** O servidor respondeu que o pedido não valeu (nada cobrado). */
  | { tipo: 'erro'; mensagem: string }

/** A caixa das contas: linhas de nome e valor; a linha `total` fecha a soma. */
function Contas({
  linhas,
}: {
  linhas: { nome: string; valor: string; total?: boolean; forte?: boolean }[]
}) {
  return (
    <dl className="grid gap-2 rounded-xl border p-4">
      {linhas.map(({ nome, valor, total, forte }) => (
        <div key={nome} className={total ? 'flex gap-3 border-t pt-3 font-bold' : 'flex gap-3'}>
          <dt className={total ? 'min-w-0 flex-1' : 'text-muted-foreground min-w-0 flex-1'}>
            {nome}
          </dt>
          <dd
            className={
              forte ? 'text-right font-bold whitespace-nowrap' : 'text-right whitespace-nowrap'
            }
          >
            {valor}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** "pelos 12 dias", "por 1 dia" (no mensal e no anual, a conta é por dia). */
function peloQueFalta({ quantidade }: SubidaAberta['contados']): string {
  return quantidade === 1 ? 'por 1 dia' : `pelos ${quantidade} dias`
}

/**
 * A tela "Subir para o Completo" (quadros 4 a 11), dentro da folha da assinatura: o que ganha, a
 * conta e o botão com o valor de agora. Nada é cobrado antes da confirmação no diálogo.
 */
export function SubirParaOCompleto({
  rotas,
  aoMudar,
  aoVoltar,
}: {
  rotas: RotasDoPlano
  /** A assinatura lida de novo depois de subir. */
  aoMudar: (tela: AssinaturaNaTela) => void
  /** `pendente`: a pessoa saiu com o pagamento ainda sem resposta. */
  aoVoltar: (pendente: boolean) => void
}) {
  const [subida, setSubida] = useState<SubidaLida | 'falhou' | null>(null)
  const [recado, setRecado] = useState<Recado | null>(null)
  const [confirmar, setConfirmar] = useState(false)
  // `pago`: a cobrança saiu agora, por esta tela (só aí a linha "Pago agora" é verdade).
  const [subiu, setSubiu] = useState<{ pago: boolean } | null>(null)
  const [espera, setEspera] = useState<'normal' | 'demorando' | 'parou'>('normal')
  const [conferindo, setConferindo] = useState(false)
  const titulo = useRef<HTMLHeadingElement>(null)
  const tituloDoSucesso = useRef<HTMLHeadingElement>(null)
  const caixaDoRecado = useRef<HTMLDivElement>(null)
  const mudar = useRef(aoMudar)
  useEffect(() => {
    mudar.current = aoMudar
  })

  function carregar() {
    return rotas
      .lerSubida()
      .then((lida) => setSubida(lida))
      .catch(() => setSubida('falhou'))
  }

  useEffect(() => {
    titulo.current?.focus()
    void carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Recado novo: entra na vista e recebe o foco, para ser lido antes do resto.
  useEffect(() => {
    if (!recado) return
    caixaDoRecado.current?.scrollIntoView?.({ block: 'nearest' })
    caixaDoRecado.current?.focus()
  }, [recado])

  const jaECompleto =
    subida !== null && subida !== 'falhou' && !subida.pode && subida.motivo === 'ja_completo'
  const noCompleto = subiu !== null || jaECompleto
  useEffect(() => {
    if (noCompleto) tituloDoSucesso.current?.focus()
  }, [noCompleto])

  /** O Completo entrou: a folha passa a mostrar o plano novo. */
  async function concluir(pago: boolean, lida?: AssinaturaNaTela) {
    setRecado(null)
    setSubiu({ pago })
    try {
      mudar.current(lida ?? (await rotas.lerAssinatura()))
    } catch {
      // Sem a leitura nova, a folha fica como estava; a próxima abertura mostra o plano certo.
    }
  }

  function esperar() {
    setEspera('normal')
    setRecado({ tipo: 'confirmando' })
  }

  /**
   * O que a assinatura diz depois de um pagamento sem resposta clara. O histórico não traz o tipo
   * da cobrança, então "voltou a poder subir" não prova que nada foi cobrado: a tela diz que não
   * deu para saber.
   */
  function decidirPelaAssinatura(lida: AssinaturaNaTela, conferido: boolean) {
    const planos = lida.planos
    if (planos?.plano === 'crescimento') void concluir(false, lida)
    else if (planos?.motivoParaNaoSubir === 'pagamento_pendente') esperar()
    else setRecado({ tipo: 'nao_sabe', conferido })
  }

  // Pagamento sem resposta: confere sozinha enquanto a cobrança estiver aberta, até o teto.
  const confirmando = recado?.tipo === 'confirmando'
  useEffect(() => {
    if (!confirmando) return
    let vivo = true
    const inicio = Date.now()
    const relogio = setInterval(() => {
      const passou = Date.now() - inicio
      if (passou >= TETO_DA_CONFERENCIA_MS) {
        clearInterval(relogio)
        setEspera('parou')
        return
      }
      if (passou >= DEMORA_DA_CONFERENCIA_MS) setEspera('demorando')
      rotas
        .lerAssinatura()
        .then((lida) => {
          if (!vivo) return
          const planos = lida.planos
          if (planos?.plano === 'crescimento') void concluir(false, lida)
          // Sem `planos`, ou com outro motivo, a cobrança já não está aberta: para de conferir.
          else if (planos?.motivoParaNaoSubir !== 'pagamento_pendente') {
            setRecado({ tipo: 'nao_sabe', conferido: false })
          }
        })
        .catch(() => undefined)
    }, INTERVALO_DA_CONFERENCIA_MS)
    return () => {
      vivo = false
      clearInterval(relogio)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmando])

  async function conferir(conferido: boolean) {
    setConferindo(true)
    try {
      decidirPelaAssinatura(await rotas.lerAssinatura(), conferido)
    } catch {
      setRecado({ tipo: 'nao_sabe', conferido: false })
    } finally {
      setConferindo(false)
    }
  }

  const pendente = confirmando
  const voltar = (principal = false) => (
    <Button variant={principal ? 'default' : 'secondary'} onClick={() => aoVoltar(pendente)}>
      Voltar para a Assinatura
    </Button>
  )
  const cabecalho = (
    <h3 ref={titulo} tabIndex={-1} className="outline-none">
      Subir para o Completo
    </h3>
  )

  if (subida === null) {
    return (
      <div className="grid gap-4" aria-busy="true">
        {cabecalho}
        <p className="sr-only" role="status">
          Calculando o valor
        </p>
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-12 rounded-full" />
      </div>
    )
  }

  if (subida === 'falhou') {
    return (
      <div className="grid gap-4">
        {cabecalho}
        <AvisoFixo
          tom="perigo"
          titulo="Não conseguimos calcular o valor"
          acao={
            <Button
              variant="branco"
              size="sm"
              onClick={() => {
                setSubida(null)
                void carregar()
              }}
            >
              Tentar de novo
            </Button>
          }
        >
          Nada foi cobrado. Confira sua internet e tente de novo.
        </AvisoFixo>
        {voltar()}
      </div>
    )
  }

  const aberta = subida.pode ? subida : null
  const ciclo = aberta?.ciclo ?? 'mensal'
  const anual = ciclo === 'anual'
  const dia = aberta ? dataNoCiclo(aberta.proximaCobrancaEm, ciclo) : ''
  // Quem já paga a tabela do Completo sobe sem cobrança (seção 21): a tela não mostra R$ 0,00.
  const semCobranca = aberta?.valorAgoraCentavos === 0
  const valor = aberta ? (semCobranca ? 'sem custo' : formatarReais(aberta.valorAgoraCentavos)) : ''
  const precoDepois = aberta
    ? `${formatarReais(aberta.precoDepoisCentavos)} ${porCiclo(ciclo)}`
    : ''
  const linhaDoPrecoNovo = {
    nome: anual ? `Na renovação, em ${dia}` : `A partir de ${dia}`,
    valor: precoDepois,
  }

  if (noCompleto) {
    return (
      <div className="grid gap-4">
        <BlocoDeOuro className="grid gap-2" role="status">
          <h3 ref={tituloDoSucesso} tabIndex={-1} className="text-2xl font-extrabold outline-none">
            Você está no Completo
          </h3>
          <p>As suas buscas já foram multiplicadas.</p>
        </BlocoDeOuro>
        {aberta ? (
          <Contas
            linhas={[...(subiu?.pago ? [{ nome: 'Pago agora', valor }] : []), linhaDoPrecoNovo]}
          />
        ) : null}
        <div className="grid gap-2">{voltar()}</div>
      </div>
    )
  }

  if (!aberta) {
    return (
      <div className="grid gap-4">
        {cabecalho}
        <AvisoFixo tom="atencao" titulo="Não dá para subir agora">
          {textoDaRecusa(
            subida.pode ? null : subida.motivo,
            subida.erro ?? 'Tente de novo mais tarde.',
          )}
        </AvisoFixo>
        {voltar(true)}
      </div>
    )
  }

  async function pagar() {
    if (!aberta) return
    setRecado(null)
    try {
      const r = await rotas.subir(aberta.valorAgoraCentavos)
      if (r.resultado === 'subiu') await concluir(!semCobranca)
      else esperar()
    } catch (falha) {
      const status = falha instanceof ErroDoPedido ? falha.status : 0
      const corpo = falha instanceof ErroDoPedido ? falha.corpo : {}
      const mensagem = mensagemDoErro(falha)
      // Sem resposta do servidor, ou erro dele: a cobrança pode ter saído. Quem diz é a assinatura.
      if (status === 0 || status >= 500) {
        try {
          decidirPelaAssinatura(await rotas.lerAssinatura(), false)
        } catch {
          setRecado({ tipo: 'nao_sabe', conferido: false })
        }
        return
      }
      switch (corpo.resultado) {
        case 'recusado':
          setRecado({ tipo: 'recusado' })
          break
        case 'devolver':
          setRecado({ tipo: 'devolver' })
          break
        case 'valor_mudou':
          // Virou o dia ou o preço mudou: a conta é refeita e a pessoa confirma de novo.
          if (typeof corpo.valorCentavos === 'number') {
            setSubida({ ...aberta, valorAgoraCentavos: corpo.valorCentavos })
            setRecado({ tipo: 'valor_mudou', valorCentavos: corpo.valorCentavos })
            void rotas
              .lerSubida()
              .then((lida) => setSubida(lida))
              .catch(() => undefined)
          } else {
            setRecado({ tipo: 'erro', mensagem })
          }
          break
        case 'limite':
          setRecado({
            tipo: 'limite',
            liberaEm: typeof corpo.liberaEm === 'number' ? corpo.liberaEm : null,
          })
          break
        case 'em_andamento':
          esperar()
          break
        case 'sem_cartao':
          setRecado({ tipo: 'sem_cartao' })
          break
        case 'negada':
          // Já é Completo (o pagamento entrou numa tentativa anterior): mostra o sucesso, sem
          // dizer que pagou agora. A cobrança pendente pode ser a renovação: vale o texto da rota.
          if (corpo.motivo === 'ja_completo') await concluir(false)
          else setRecado({ tipo: 'negada', mensagem: textoDaRecusa(corpo.motivo, mensagem) })
          break
        default:
          setRecado({ tipo: 'erro', mensagem })
      }
    }
  }

  const naoSabe = recado?.tipo === 'nao_sabe'
  // Depois destes recados, pagar de novo não resolve (ou não é seguro): só resta voltar.
  const semPagar =
    recado?.tipo === 'limite' ||
    recado?.tipo === 'sem_cartao' ||
    recado?.tipo === 'negada' ||
    recado?.tipo === 'devolver' ||
    (naoSabe && !recado.conferido) ||
    (confirmando && espera === 'parou')
  const tentouAntes = recado?.tipo === 'recusado' || recado?.tipo === 'erro' || naoSabe

  let aviso: ReactNode = null
  if (recado?.tipo === 'recusado') {
    aviso = (
      <AvisoFixo tom="perigo" titulo="O cartão recusou o pagamento">
        Nada foi cobrado e você continua no Essencial. Confira o limite com o banco e tente de novo.
      </AvisoFixo>
    )
  } else if (recado?.tipo === 'confirmando') {
    aviso = (
      <AvisoFixo tom="info" titulo="Estamos confirmando o seu pagamento">
        {espera === 'normal'
          ? 'Pode levar alguns minutos. Não precisa pagar de novo: esta tela se atualiza sozinha.'
          : 'Está demorando mais que o normal. Pode fechar: o Completo é liberado sozinho quando o pagamento passar.'}
      </AvisoFixo>
    )
  } else if (recado?.tipo === 'nao_sabe') {
    aviso = (
      <AvisoFixo
        tom="atencao"
        titulo="Não deu para saber se o pagamento passou"
        acao={
          <Button
            variant="branco"
            size="sm"
            carregando={conferindo}
            onClick={() => void conferir(true)}
          >
            Conferir agora
          </Button>
        }
      >
        Confira em instantes antes de tentar de novo. Os seus pagamentos aparecem na Assinatura.
      </AvisoFixo>
    )
  } else if (recado?.tipo === 'devolver') {
    aviso = (
      <AvisoFixo tom="atencao" titulo="O plano não mudou e o valor volta para o seu cartão">
        Você continua no Essencial e não precisa fazer nada.
      </AvisoFixo>
    )
  } else if (recado?.tipo === 'valor_mudou') {
    aviso = (
      <AvisoFixo tom="atencao" titulo="O valor mudou">
        Nada foi cobrado. O valor de agora passou para {formatarReais(recado.valorCentavos)}.
        Confira e confirme de novo.
      </AvisoFixo>
    )
  } else if (recado?.tipo === 'limite') {
    aviso = (
      <AvisoFixo tom="atencao" titulo="Muitas tentativas em pouco tempo">
        Por segurança, você pode tentar de novo
        {recado.liberaEm ? ` em ${formatarDiaEHora(recado.liberaEm)}` : ' mais tarde'}. Nada foi
        cobrado.
      </AvisoFixo>
    )
  } else if (recado?.tipo === 'sem_cartao') {
    aviso = (
      <AvisoFixo tom="atencao" titulo="Não achamos o cartão da assinatura">
        Nada foi cobrado. Fale com o suporte pelo balão do app.
      </AvisoFixo>
    )
  } else if (recado?.tipo === 'negada') {
    aviso = (
      <AvisoFixo tom="atencao" titulo="Não dá para subir agora">
        {recado.mensagem} Nada foi cobrado.
      </AvisoFixo>
    )
  } else if (recado?.tipo === 'erro') {
    aviso = (
      <AvisoFixo tom="perigo" titulo="Não foi possível subir agora">
        {recado.mensagem} Nada foi cobrado e você continua no Essencial.
      </AvisoFixo>
    )
  }

  return (
    <div className="grid gap-4">
      {cabecalho}

      {aviso ? (
        <div ref={caixaDoRecado} tabIndex={-1} className="outline-none">
          {aviso}
        </div>
      ) : null}

      <BlocoEscuro>
        <p className="text-lg font-bold">Completo</p>
        <ul className="grid gap-1.5">
          {PLANOS_NA_VITRINE.crescimento.itens.slice(1).map((item: { texto: string }) => (
            <li key={item.texto} className="flex gap-2.5">
              <CheckIcon aria-hidden="true" className="text-ouro mt-0.5 size-5 shrink-0" />
              <span className="min-w-0">{item.texto}</span>
            </li>
          ))}
        </ul>
      </BlocoEscuro>

      <Contas
        linhas={[
          ...(anual
            ? [{ nome: `Seu plano anual, até ${dia}`, valor: 'Essencial' }]
            : [
                { nome: 'Seu preço de hoje', valor: formatarReais(aberta.precoDeHojeCentavos) },
                ...(semCobranca
                  ? []
                  : [{ nome: 'Completo', valor: `+ ${formatarReais(aberta.acrescimoCentavos)}` }]),
              ]),
          { ...linhaDoPrecoNovo, total: true },
        ]}
      />
      <Contas
        linhas={[
          { nome: `Agora, ${peloQueFalta(aberta.contados)} até ${dia}`, valor, forte: true },
        ]}
      />

      <div className="grid gap-2">
        {semPagar ? null : (
          <>
            <Button
              onClick={() => setConfirmar(true)}
              carregando={confirmando ? 'Confirmando…' : false}
            >
              {tentouAntes ? 'Tentar de novo' : 'Subir agora'}: {valor}
            </Button>
            <p className="text-muted-foreground text-center text-sm">
              {semCobranca
                ? 'Você já paga o preço do Completo: nada é cobrado agora.'
                : 'Cobrado no cartão da sua assinatura. O Completo é liberado quando o pagamento passar.'}
            </p>
          </>
        )}
        {voltar(semPagar)}
      </div>

      <Confirmacao
        aberta={confirmar}
        aoMudar={setConfirmar}
        titulo={
          semCobranca ? 'Subir para o Completo agora?' : `Subir para o Completo por ${valor} agora?`
        }
        descricao={
          semCobranca
            ? `Nada é cobrado agora, e o preço continua ${precoDepois}.`
            : `Cobramos ${valor} no cartão da sua assinatura. ${
                anual ? `Na renovação, em ${dia},` : `A partir de ${dia},`
              } o preço passa a ${precoDepois}.`
        }
        textoConfirmar={semCobranca ? 'Sim, subir' : `Sim, pagar ${valor}`}
        textoTrabalhando={semCobranca ? 'Subindo…' : 'Pagando…'}
        aoConfirmar={pagar}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// No Completo: voltar para o Essencial e desfazer
// ---------------------------------------------------------------------------------------------

/** O que muda ao descer: o dia, o preço da primeira cobrança depois (quando a visão manda) e as buscas. */
function oQueMudaAoDescer(tela: AssinaturaNaTela, descidaEm: number): string {
  const dia = dataNoCiclo(descidaEm, tela.ciclo)
  const preco = tela.planos?.precoDepoisDeDescerCentavos
  const comPreco =
    typeof preco === 'number'
      ? `, o preço volta a ${formatarReais(preco)} ${porCiclo(tela.ciclo)}`
      : ''
  return `Até lá nada muda. Em ${dia} o plano volta ao Essencial${comPreco} e as buscas voltam ao normal.`
}

/**
 * Com a descida marcada: o dia em que o Completo acaba, o que muda e o
 * "Continuar no Completo" (quadro 12). A folha só mostra isto com `planos` na visão; a descida em
 * si não depende da chave dos planos, e o servidor passará a mandar `planos` para quem está no
 * Completo mesmo com a chave desligada.
 */
export function DescidaMarcadaNaFolha({
  tela,
  rotas,
  aoMudar,
}: {
  tela: AssinaturaNaTela
  rotas: RotasDoPlano
  aoMudar: (tela: AssinaturaNaTela) => void
}) {
  const [desfazendo, setDesfazendo] = useState(false)
  const planos = tela.planos
  if (!planos || planos.plano !== 'crescimento' || planos.descidaEm === null) return null
  const dia = dataNoCiclo(planos.descidaEm, tela.ciclo)

  async function desfazer() {
    if (!planos) return
    setDesfazendo(true)
    try {
      await rotas.desfazer()
      aoMudar({ ...tela, planos: { ...planos, descidaEm: null } })
      avisar.sucesso('Você continua no Completo.', 'A mudança para o Essencial foi desfeita.')
    } catch (falha) {
      avisar.erro('Não foi possível desfazer a mudança.', mensagemDoErro(falha))
      // A descida pode já ter sido desfeita ou vencido em outra aba: a folha lê de novo.
      await rotas
        .lerAssinatura()
        .then(aoMudar)
        .catch(() => undefined)
    } finally {
      setDesfazendo(false)
    }
  }

  return (
    <AvisoFixo
      tom="atencao"
      titulo={`Você muda para o Essencial em ${dia}`}
      acao={
        <Button variant="branco" size="sm" carregando={desfazendo} onClick={desfazer}>
          Continuar no Completo
        </Button>
      }
    >
      {oQueMudaAoDescer(tela, planos.descidaEm)}
    </AvisoFixo>
  )
}

/** "Mudar para o Essencial", com a confirmação antes de marcar (quadro 12). */
export function MudarParaOEssencial({
  tela,
  rotas,
  aoMudar,
}: {
  tela: AssinaturaNaTela
  rotas: RotasDoPlano
  aoMudar: (tela: AssinaturaNaTela) => void
}) {
  const [aberta, setAberta] = useState(false)
  const [soNoCartao, setSoNoCartao] = useState(false)
  const planos = tela.planos
  if (!planos || planos.plano !== 'crescimento' || planos.descidaEm !== null) return null
  // Só com a assinatura em dia e sem cancelamento pedido há um período para o Completo terminar.
  if (tela.situacao !== 'ativa' || tela.cancelada || !tela.proximoVencimentoEm) return null
  const fim = tela.proximoVencimentoEm
  const dia = dataNoCiclo(fim, tela.ciclo)
  const noPix = tela.meio === 'pix_automatico'

  async function marcar() {
    if (!planos) return
    try {
      const marcada = await rotas.descer()
      aoMudar({ ...tela, planos: { ...planos, ...marcada } })
      avisar.sucesso(
        'Mudança marcada.',
        `Você fica no Completo até ${dataNoCiclo(marcada.descidaEm, tela.ciclo)}.`,
      )
    } catch (falha) {
      const corpo = falha instanceof ErroDoPedido ? falha.corpo : {}
      if (corpo.motivo === 'pix_automatico') {
        setSoNoCartao(true)
        return
      }
      avisar.erro(
        'Não foi possível mudar de plano.',
        `${mensagemDoErro(falha)} Você continua no Completo.`,
      )
      // "Já marcada" (outra aba): a folha lê de novo e mostra a data.
      if (corpo.motivo === 'ja_marcada') {
        await rotas
          .lerAssinatura()
          .then(aoMudar)
          .catch(() => undefined)
      }
    }
  }

  return (
    <>
      <Button variant="link" onClick={() => (noPix ? setSoNoCartao(true) : setAberta(true))}>
        Mudar para o Essencial
      </Button>
      {soNoCartao ? (
        <AvisoFixo tom="atencao" className="mb-2 justify-self-stretch">
          {SO_NO_CARTAO}
        </AvisoFixo>
      ) : null}
      <Confirmacao
        aberta={aberta}
        aoMudar={setAberta}
        titulo={`Mudar para o Essencial em ${dia}?`}
        descricao={oQueMudaAoDescer(tela, fim)}
        textoConfirmar="Sim, mudar"
        textoCancelar="Continuar no Completo"
        aoConfirmar={marcar}
      />
    </>
  )
}
