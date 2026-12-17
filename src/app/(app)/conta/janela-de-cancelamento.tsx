'use client'

// Janela de cancelamento em 2 passos (decisão do fundador, 25/11/2026; mockups em
// docs/telas/cancelamento/). Passo 1: o que o PJ Closer já fez pela conta, a data em que tudo é
// apagado e o motivo (opcional). Passo 2: a alternativa daquele motivo, a pergunta aberta e o
// cancelamento. Aceitar a oferta de 30% não cancela nada.
//
// Plano anual (decisões, seção 17; mockup em docs/telas/plano-anual/03-conta-assinatura.html): o
// passo do motivo é o mesmo e o passo 2 é só a confirmação, sem oferta de permanência nem as outras
// alternativas. Diz até quando vale, o que acontece com as parcelas e com os vendedores adicionais.
import { useId, useState, type ReactNode } from 'react'
import Link from 'next/link'
import {
  ChevronRightIcon,
  InfoIcon,
  MessageCircleIcon,
  PauseIcon,
  SmartphoneIcon,
  TriangleAlertIcon,
} from 'lucide-react'

import { LINK_DO_WHATSAPP_DE_SUPORTE } from '@/components/base/suporte'
import { Badge } from '@/components/ui/badge'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { alternativaDoMotivo, type AlternativaAoCancelamento } from '@shared/assinatura/permanencia'
import {
  MOTIVOS_DE_SAIDA,
  ROTULOS_DOS_MOTIVOS_DE_SAIDA,
  TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA,
  type MotivoDeSaida,
} from '@shared/contratos/assinatura'
import { formatarReais } from '@shared/agente/regras'
import type { JanelaDeCancelamento } from '@/app/api/assinatura/_lib/permanencia'
import { formatarData, formatarDia, type AssinaturaNaTela } from '@/app/api/assinatura/_lib/visao'

/** Os guias que respondem às dúvidas de quem achou difícil de usar. */
const GUIAS = [
  { slug: 'assumir-a-conversa', titulo: 'Assumir a conversa' },
  { slug: 'definir-o-preco', titulo: 'Definir o preço' },
  { slug: 'se-o-numero-cair', titulo: 'Se o número cair ou pausar' },
] as const

/** WhatsApp de suporte com a mensagem pronta (decisão do fundador: no cancelamento, o WhatsApp). */
function linkDoSuporte(texto: string): string {
  return `${LINK_DO_WHATSAPP_DE_SUPORTE}?text=${encodeURIComponent(texto)}`
}

function plural(quantos: number, um: string, varios: string): string {
  return quantos === 1 ? um : varios
}

export interface RespostaDaJanela {
  motivo?: MotivoDeSaida
  comentario?: string
  /** A janela mostrou a oferta de 30%: cancelar mesmo assim gasta a oferta. */
  viuOferta?: boolean
}

export function JanelaDoCancelamento({
  aberta,
  aoMudar,
  tela,
  janela,
  adicionaisEmVigor = 0,
  enviando,
  aoCancelar,
  aoAceitarOferta,
  aoPausar,
  aoRevisarOferta,
}: {
  /** Vendedores adicionais em vigor: o cancelamento do anual avisa que eles param junto. */
  adicionaisEmVigor?: number
  aberta: boolean
  aoMudar: (aberta: boolean) => void
  tela: AssinaturaNaTela
  /** Números e oferta lidos no servidor. Sem eles, a janela mostra só as regras do cancelamento. */
  janela: JanelaDeCancelamento | null
  enviando: boolean
  aoCancelar: (resposta: RespostaDaJanela) => void
  aoAceitarOferta: (comentario?: string) => void
  aoPausar: (campanhas: string[]) => void
  /** Abre a folha "Sua oferta" na própria Conta. Sem ela, o botão é um link para `/conta#oferta`. */
  aoRevisarOferta?: () => void
}) {
  const [passo, setPasso] = useState<1 | 2>(1)
  const [motivo, setMotivo] = useState<MotivoDeSaida | ''>('')
  const [comentario, setComentario] = useState('')
  const campoDoComentario = useId()
  const grupoDoMotivo = useId()

  const anual = tela.ciclo === 'anual'
  const oferta = janela?.oferta ?? null
  const alternativa = alternativaDoMotivo(motivo || null, oferta !== null)

  function mudar(abrir: boolean) {
    if (enviando) return
    if (!abrir) setPasso(1)
    aoMudar(abrir)
  }

  return (
    <AlertDialog open={aberta} onOpenChange={mudar}>
      <AlertDialogContent className="sm:max-w-xl">
        {passo === 1 ? (
          <>
            <AlertDialogHeader>
              <p className="text-muted-foreground text-sm">Cancelar · 1 de 2</p>
              <AlertDialogTitle>Cancelar a assinatura?</AlertDialogTitle>
              <AlertDialogDescription>
                <QuandoPara tela={tela} />
              </AlertDialogDescription>
            </AlertDialogHeader>

            {janela ? <Perda janela={janela} /> : null}

            <p className="text-muted-foreground text-base">
              Depois que os envios param, você tem 3 dias para ler e responder as conversas. Sete
              dias depois da parada, o seu número é desconectado do PJ Closer.
            </p>

            <fieldset className="grid gap-2">
              <legend id={grupoDoMotivo} className="mb-2 font-semibold">
                Por que você está cancelando? (opcional)
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {MOTIVOS_DE_SAIDA.map((opcao) => (
                  <label
                    key={opcao}
                    className={cardVariants({
                      variante: 'selecionavel',
                      espaco: 'compacto',
                      className: 'flex min-h-13 items-center gap-2.5 leading-snug font-medium',
                    })}
                  >
                    <input
                      type="radio"
                      name={grupoDoMotivo}
                      value={opcao}
                      checked={motivo === opcao}
                      onChange={() => setMotivo(opcao)}
                      className="accent-petroleo size-4.5 shrink-0"
                    />
                    {ROTULOS_DOS_MOTIVOS_DE_SAIDA[opcao]}
                  </label>
                ))}
              </div>
            </fieldset>

            <AlertDialogFooter>
              <Button variant="secondary" onClick={() => setPasso(2)}>
                Continuar o cancelamento
              </Button>
              <Button onClick={() => mudar(false)}>Manter assinatura</Button>
            </AlertDialogFooter>
          </>
        ) : anual ? (
          <>
            <AlertDialogHeader>
              <p className="text-muted-foreground text-sm">Cancelar · 2 de 2</p>
              <AlertDialogTitle>Cancelar a assinatura anual?</AlertDialogTitle>
              <AlertDialogDescription>
                {tela.proximoVencimentoEm ? (
                  <>
                    Seu PJ Closer continua funcionando até{' '}
                    <strong className="text-foreground">
                      {formatarData(tela.proximoVencimentoEm)}
                    </strong>
                    . Depois disso, nada mais é cobrado e a renovação não acontece.
                  </>
                ) : (
                  'Como o pagamento da renovação não passou, os envios param agora. Nada mais é cobrado.'
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {tela.parcelasDoUltimoPagamento > 1 ? (
              <p className="text-muted-foreground text-base">
                Você pagou em {tela.parcelasDoUltimoPagamento}x: as parcelas que faltam continuam na
                fatura do cartão.
              </p>
            ) : null}
            {adicionaisEmVigor > 0 ? (
              <p className="text-muted-foreground text-base">
                {adicionaisEmVigor === 1
                  ? 'Seu vendedor adicional para junto com a assinatura.'
                  : 'Seus vendedores adicionais param junto com a assinatura.'}
              </p>
            ) : null}
            <AlertDialogFooter>
              <Button
                variant="ghost"
                className="sm:mr-auto"
                disabled={enviando}
                onClick={() => setPasso(1)}
              >
                Voltar
              </Button>
              <Button variant="secondary" disabled={enviando} onClick={() => mudar(false)}>
                Agora não
              </Button>
              {/* O vermelho fica só no botão que cancela. */}
              <Button
                variant="destructive"
                className="max-sm:mb-3"
                carregando={enviando}
                onClick={() => aoCancelar({ motivo: motivo || undefined })}
              >
                Sim, cancelar
              </Button>
            </AlertDialogFooter>
          </>
        ) : (
          <>
            <AlertDialogHeader>
              <p className="text-muted-foreground text-sm">Cancelar · 2 de 2</p>
              <AlertDialogTitle>{TITULO[alternativa]}</AlertDialogTitle>
              {alternativa === 'nenhuma' ? (
                <AlertDialogDescription>
                  <QuandoPara tela={tela} />
                  {janela
                    ? ` Em ${formatarDia(janela.apagarEm)} os dados da conta são apagados.`
                    : null}
                </AlertDialogDescription>
              ) : (
                <AlertDialogDescription className="sr-only">
                  Uma alternativa ao cancelamento, conforme o motivo escolhido.
                </AlertDialogDescription>
              )}
            </AlertDialogHeader>

            <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-base">
              {motivo ? (
                <>
                  Motivo:{' '}
                  <span className="text-foreground font-semibold">
                    {ROTULOS_DOS_MOTIVOS_DE_SAIDA[motivo]}
                  </span>
                </>
              ) : (
                'Sem motivo escolhido'
              )}
              <span aria-hidden>·</span>
              <Button
                variant="link"
                disabled={enviando}
                onClick={() => setPasso(1)}
                className="min-h-11 text-base"
              >
                {motivo ? 'trocar' : 'escolher'}
              </Button>
            </p>

            {alternativa !== 'nenhuma' ? (
              <>
                <Alternativa
                  qual={alternativa}
                  janela={janela}
                  enviando={enviando}
                  aoAceitarOferta={() => aoAceitarOferta(comentario.trim() || undefined)}
                  aoPausar={aoPausar}
                  aoSair={() => mudar(false)}
                  aoRevisarOferta={aoRevisarOferta}
                />
                <p className="text-muted-foreground before:bg-border after:bg-border flex items-center gap-3 text-sm before:h-px before:flex-1 after:h-px after:flex-1">
                  ou, se ainda quiser cancelar
                </p>
              </>
            ) : null}

            <div>
              <Label htmlFor={campoDoComentario}>O que faria você ficar? (opcional)</Label>
              <Textarea
                id={campoDoComentario}
                rows={3}
                maxLength={TAMANHO_MAXIMO_DO_COMENTARIO_DE_SAIDA}
                value={comentario}
                onChange={(evento) => setComentario(evento.target.value)}
                disabled={enviando}
                placeholder="Lemos todas as respostas."
                className="mt-1.5"
              />
            </div>

            <AlertDialogFooter>
              <Button
                variant="ghost"
                className="sm:mr-auto"
                disabled={enviando}
                onClick={() => setPasso(1)}
              >
                Voltar
              </Button>
              <Button variant="secondary" disabled={enviando} onClick={() => mudar(false)}>
                Manter assinatura
              </Button>
              <Button
                variant="destructive"
                // No celular fica no topo da pilha: a folga o afasta de "Manter assinatura".
                className="max-sm:mb-3"
                carregando={enviando}
                onClick={() =>
                  aoCancelar({
                    motivo: motivo || undefined,
                    comentario: comentario.trim() || undefined,
                    ...(alternativa === 'desconto' ? { viuOferta: true } : {}),
                  })
                }
              >
                Sim, cancelar assinatura
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

const TITULO: Record<AlternativaAoCancelamento, string> = {
  desconto: 'Antes de cancelar: 30% de desconto por 2 meses',
  fundador: 'Antes de cancelar: vamos olhar sua oferta juntos?',
  suporte: 'Antes de cancelar: deixa a gente ajudar?',
  trocar_numero: 'Antes de cancelar: dá para trocar de número',
  pausar: 'Antes de cancelar: que tal só pausar?',
  nenhuma: 'Confirmar o cancelamento?',
}

/** Quando os envios param, como já era dito antes da janela nova. */
function QuandoPara({ tela }: { tela: AssinaturaNaTela }) {
  const fim = tela.proximoVencimentoEm ? formatarDia(tela.proximoVencimentoEm) : null
  if (tela.situacao === 'em_tentativa') {
    return <>Como a última cobrança não foi paga, os envios param agora.</>
  }
  if (fim) {
    return (
      <>
        Não haverá novas cobranças. Tudo continua funcionando até {fim}; nesse dia os envios param.
      </>
    )
  }
  return <>Não haverá novas cobranças e os envios param no fim do período pago.</>
}

/** O que o PJ Closer já fez pela conta e o dia em que tudo é apagado. Número zero não aparece. */
function Perda({ janela }: { janela: JanelaDeCancelamento }) {
  const { perda } = janela
  const blocos: { numero: number; texto: string; extra?: string }[] = [
    {
      numero: perda.conversas,
      texto: plural(perda.conversas, 'conversa com empresa', 'conversas com empresas'),
    },
    {
      numero: perda.interessados,
      texto: plural(perda.interessados, 'empresa interessada', 'empresas interessadas'),
    },
    {
      numero: perda.fechados,
      texto: plural(perda.fechados, 'venda fechada', 'vendas fechadas'),
      extra:
        perda.valorFechadoCentavos > 0
          ? `${formatarReais(perda.valorFechadoCentavos)} em vendas`
          : undefined,
    },
    {
      numero: perda.esperando,
      texto:
        perda.campanhas > 1
          ? `empresas esperando nas suas ${perda.campanhas} campanhas`
          : plural(
              perda.esperando,
              'empresa esperando na campanha',
              'empresas esperando na campanha',
            ),
    },
  ].filter((bloco) => bloco.numero > 0)

  return (
    <>
      {blocos.length > 0 ? (
        <div>
          <p className="mb-2 font-semibold">O que o PJ Closer já fez por você</p>
          <ul className="grid grid-cols-2 gap-2.5" aria-label="O que o PJ Closer já fez por você">
            {blocos.map((bloco) => (
              <li
                key={bloco.texto}
                className={cardVariants({ variante: 'plano', espaco: 'compacto' })}
              >
                <span className="block text-2xl leading-tight font-extrabold tabular-nums">
                  {bloco.numero.toLocaleString('pt-BR')}
                </span>
                <span className="text-muted-foreground block text-base leading-snug">
                  {bloco.texto}
                </span>
                {bloco.extra ? (
                  <span className="text-sucesso mt-0.5 block text-base font-semibold">
                    {bloco.extra}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="bg-atencao-claro flex gap-3 rounded-xl p-4">
        <TriangleAlertIcon className="text-atencao mt-0.5 size-5 shrink-0" aria-hidden />
        <div>
          <p className="font-semibold">
            {blocos.length > 0
              ? `Em ${formatarDia(janela.apagarEm)} tudo isso é apagado`
              : `Em ${formatarDia(janela.apagarEm)} os dados da conta são apagados`}
          </p>
          <p className="text-muted-foreground">
            30 dias depois do fim do período pago, as conversas, os contatos, as anotações e as
            campanhas saem de vez. Não dá para recuperar.
          </p>
        </div>
      </div>
    </>
  )
}

function Caixa({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className={cardVariants({ variante: 'plano', className: 'grid gap-3' })}>
      <p className="text-lg leading-snug font-bold">{titulo}</p>
      {children}
    </div>
  )
}

function Alternativa({
  qual,
  janela,
  enviando,
  aoAceitarOferta,
  aoPausar,
  aoSair,
  aoRevisarOferta,
}: {
  qual: Exclude<AlternativaAoCancelamento, 'nenhuma'>
  janela: JanelaDeCancelamento | null
  enviando: boolean
  aoAceitarOferta: () => void
  aoPausar: (campanhas: string[]) => void
  aoSair: () => void
  aoRevisarOferta?: () => void
}) {
  const perda = janela?.perda ?? null
  switch (qual) {
    case 'desconto':
      return janela?.oferta ? (
        <OfertaDeDesconto oferta={janela.oferta} enviando={enviando} aoAceitar={aoAceitarOferta} />
      ) : null
    case 'fundador':
      return (
        <Caixa titulo="Quase sempre o ajuste está na oferta ou no tom da mensagem">
          <p>
            {perda && perda.abordadas > 0
              ? `Das ${perda.abordadas.toLocaleString('pt-BR')} empresas abordadas, ${perda.conversas.toLocaleString('pt-BR')} responderam. `
              : ''}
            O Marcio, fundador do PJ Closer, olha as suas conversas com você e sugere o que mudar na
            oferta ou no estilo.
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={linkDoSuporte(
                'Oi, Marcio! Ia cancelar porque poucos clientes responderam. Pode olhar minha oferta comigo?',
              )}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants()}
            >
              <MessageCircleIcon aria-hidden />
              Falar com o fundador no WhatsApp
            </a>
            {aoRevisarOferta ? (
              <Button
                variant="outline"
                onClick={() => {
                  aoSair()
                  aoRevisarOferta()
                }}
              >
                Revisar minha oferta
              </Button>
            ) : (
              <Link
                href="/conta#oferta"
                onClick={aoSair}
                className={buttonVariants({ variant: 'outline' })}
              >
                Revisar minha oferta
              </Link>
            )}
          </div>
        </Caixa>
      )
    case 'suporte':
      return (
        <Caixa titulo="A gente resolve com você pelo WhatsApp">
          <p>
            Diga o que travou e a gente responde no mesmo dia útil. Se preferir ler, estes guias
            cobrem as dúvidas mais comuns:
          </p>
          <ul className="bg-card divide-y rounded-xl border">
            {GUIAS.map((guia) => (
              <li key={guia.slug}>
                <Link
                  href={`/ajuda/${guia.slug}`}
                  className="hover:bg-muted active:bg-muted focus-visible:ring-ring flex min-h-12 items-center justify-between px-3.5 py-2.5 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset"
                >
                  {guia.titulo}
                  <ChevronRightIcon className="text-muted-foreground size-4" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <a
            href={linkDoSuporte('Oi! Estou achando o PJ Closer difícil de usar. Pode me ajudar?')}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ className: 'sm:w-fit' })}
          >
            <MessageCircleIcon aria-hidden />
            Falar com o suporte no WhatsApp
          </a>
        </Caixa>
      )
    case 'trocar_numero':
      return (
        <Caixa titulo="Trocar de número está incluso na assinatura">
          <p>
            Se o número caiu, foi banido ou você quer usar outro chip, conecte um número novo na
            tela Número. Campanhas, conversas e anotações continuam com você.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href="/numero" className={buttonVariants()}>
              <SmartphoneIcon aria-hidden />
              Trocar de número
            </Link>
            <a
              href={linkDoSuporte('Oi! Estou com problema no meu WhatsApp no PJ Closer.')}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: 'outline' })}
            >
              <MessageCircleIcon aria-hidden />
              Falar com o suporte
            </a>
          </div>
        </Caixa>
      )
    case 'pausar': {
      const ativas = perda?.campanhasAtivas ?? []
      return (
        <Caixa titulo="Pause as campanhas em vez de cancelar">
          <p>
            O PJ Closer para de abordar empresas novas. As conversas em andamento continuam com você
            {perda && perda.esperando > 0
              ? `, e as ${perda.esperando.toLocaleString('pt-BR')} empresas esperam na fila até você voltar`
              : ''}
            .
          </p>
          <p className="text-muted-foreground text-base">
            A assinatura continua e é cobrada normalmente. Para retomar, é só abrir a campanha e
            tocar em Retomar.
          </p>
          {ativas.length > 0 ? (
            <Button className="sm:w-fit" disabled={enviando} onClick={() => aoPausar(ativas)}>
              <PauseIcon aria-hidden />
              {ativas.length === 1 ? 'Pausar a campanha' : `Pausar as ${ativas.length} campanhas`}
            </Button>
          ) : (
            <Link href="/campanhas" className={buttonVariants({ className: 'sm:w-fit' })}>
              Ver as campanhas
            </Link>
          )}
        </Caixa>
      )
    }
  }
}

function OfertaDeDesconto({
  oferta,
  enviando,
  aoAceitar,
}: {
  oferta: NonNullable<JanelaDeCancelamento['oferta']>
  enviando: boolean
  aoAceitar: () => void
}) {
  const pix = oferta.meio === 'pix_automatico'
  const desconto = formatarReais(oferta.descontoCentavos)
  return (
    <div className="border-ouro bg-ouro-claro grid gap-3 rounded-2xl border-[1.5px] p-4">
      <Badge variant="ouro" className="w-fit">
        Oferta única para você
      </Badge>
      <p className="text-xl leading-snug font-extrabold">
        Fique pagando{pix ? ', na prática,' : ''} {formatarReais(oferta.precoComDescontoCentavos)}{' '}
        nas próximas 2 mensalidades{' '}
        <s className="text-muted-foreground text-base font-semibold">
          {formatarReais(oferta.precoCentavos)}
        </s>
      </p>
      <ul className="grid gap-1.5" aria-label="Mensalidades com desconto">
        {oferta.parcelas.map((dia) => (
          <li
            key={dia}
            className="border-ouro-escuro/30 flex items-baseline justify-between gap-3 border-b border-dashed pb-1.5"
          >
            <span className="text-muted-foreground">
              {pix ? 'Parcela' : 'Cobrança'} de {formatarDia(dia)}
            </span>
            <span className="font-semibold whitespace-nowrap">
              {pix ? `${desconto} de volta` : formatarReais(oferta.precoComDescontoCentavos)}
            </span>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground">
            A partir de {formatarDia(oferta.voltaAoPrecoEm)}
          </span>
          <span className="font-semibold whitespace-nowrap">
            {formatarReais(oferta.precoCentavos)}
          </span>
        </li>
      </ul>
      {pix ? (
        <div className="bg-card flex gap-3 rounded-xl p-3.5">
          <InfoIcon className="text-ouro-escuro mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">Como funciona no Pix Automático</p>
            <p className="text-muted-foreground">
              O Pix Automático cobra sempre o mesmo valor, e o banco não deixa mudar só duas
              parcelas. Por isso a cobrança continua de {formatarReais(oferta.precoCentavos)} e,
              depois que cada uma das 2 próximas parcelas for paga, o Marcio, fundador do PJ Closer,
              devolve {desconto} por Pix para a mesma conta que pagou, em até{' '}
              {oferta.diasUteisParaDevolver} dias úteis.
            </p>
          </div>
        </div>
      ) : null}
      <p className="text-muted-foreground text-base">
        {pix ? '' : '30% de desconto, aplicado sozinho no seu cartão. '}Campanhas, conversas e
        número continuam como estão. Depois dos 2 meses, volta o preço de sempre. A oferta aparece
        uma vez só.
      </p>
      <Button size="lg" className="w-full" disabled={enviando} onClick={aoAceitar}>
        Quero os 30% e fico
      </Button>
    </div>
  )
}
