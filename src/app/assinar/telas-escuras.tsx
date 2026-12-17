'use client'

// As telas escuras inteiras do Assinar (`design/telas/assinar.html`, quadros 08 a 10 e 12): o Pix
// aberto, o banco que demorou, a confirmação, a espera do cartão e a assinatura vencida. No
// computador ficam escuras também, com o conteúdo numa coluna no meio (não há doca: a tela inteira
// é o momento).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRightIcon, CopyIcon, ExternalLinkIcon } from 'lucide-react'

import { avisar } from '@/components/base/aviso'
import { Ilustracao, type PoseDaIlustracao } from '@/components/base/ilustracao'
import { Botao, classesDoBotao } from '@/components/entrada/botoes'
import { CabecalhoEscuro, Carregando, PeDaTela, TelaDeEntrada } from '@/components/entrada/tela'
import { formatarDiaEHora } from '@/app/api/assinatura/_lib/visao'
import { MEDIDOR_DESLIGADO, type Medidor } from './medicao'
import { usePaginaDoProvedor } from './pagina-do-provedor'
import type { PixParaAutorizar } from './pagamento'

/** Com o Pix aberto, depois de quanto tempo sem confirmação a tela diz o que fazer. */
const DEMORA_DO_BANCO_MS = 3 * 60_000

/** A ação de uma tela escura: um link (`href`) ou um botão (`aoTocar`). */
export type AcaoEscura = {
  rotulo: string
  tom?: 'ouro' | 'branco' | 'contorno'
  esperando?: string | false | null
} & ({ href: string; aoTocar?: never } | { aoTocar: () => void; href?: never })

function BotaoEscuro({ acao }: { acao: AcaoEscura }) {
  const tom = acao.tom ?? 'ouro'
  if (acao.href) {
    return (
      <Link href={acao.href} className={classesDoBotao({ tom })}>
        {acao.rotulo}
        {tom === 'ouro' ? <ArrowRightIcon aria-hidden="true" /> : null}
      </Link>
    )
  }
  return (
    <Botao tom={tom} onClick={acao.aoTocar} esperando={acao.esperando}>
      {acao.rotulo}
      {tom === 'ouro' ? <ArrowRightIcon aria-hidden="true" /> : null}
    </Botao>
  )
}

/**
 * O meio de uma tela escura (`.mid`): a assistente, o título, a frase e as ações, centralizados. Serve ao
 * celular e ao computador (no computador, numa coluna de até 480 px).
 */
function MeioEscuro({
  pose,
  titulo,
  texto,
  acoes = [],
  rodape,
  children,
}: {
  pose?: PoseDaIlustracao
  titulo: ReactNode
  texto?: ReactNode
  acoes?: AcaoEscura[]
  /** Depois das ações: um resumo pequeno. */
  rodape?: ReactNode
  /** Entre a frase e as ações (a barra de espera). */
  children?: ReactNode
}) {
  return (
    <div className="mx-auto flex w-full max-w-[480px] flex-1 flex-col items-center justify-center gap-2 px-[34px] pt-[max(26px,env(safe-area-inset-top))] pb-[max(40px,env(safe-area-inset-bottom))] text-center">
      {pose ? <Ilustracao pose={pose} tamanho={190} prioridade className="mb-[18px]" /> : null}
      <h1 className="text-[30px] leading-9 font-medium tracking-[-0.01em]">{titulo}</h1>
      {texto ? (
        <p className="mb-[22px] text-base leading-[23px] text-(--entrada-apoio-no-escuro)">
          {texto}
        </p>
      ) : null}
      {children}
      {acoes.length > 0 ? (
        <div className="flex flex-wrap justify-center gap-3">
          {acoes.map((acao) => (
            <BotaoEscuro key={acao.rotulo} acao={acao} />
          ))}
        </div>
      ) : null}
      {rodape ? (
        <div className="mt-4 grid gap-1 text-sm text-(--entrada-apoio-no-escuro)">{rodape}</div>
      ) : null}
    </div>
  )
}

/** Uma tela escura inteira com a assistente, o recado e as saídas (confirmado, vencida, já assina). */
export function TelaEscura(props: Parameters<typeof MeioEscuro>[0]) {
  return (
    <TelaDeEntrada tom="escuro">
      <MeioEscuro {...props} />
    </TelaDeEntrada>
  )
}

/**
 * O Pix aberto (quadros 08 e 09): a página do provedor abre em outra aba (o QR code está lá) e
 * esta fica com o código e a espera, sem QR nem valor. Passados alguns minutos sem a
 * confirmação, a espera dá lugar à assistente esperando e ao "Já paguei". O fechar volta à escolha da
 * forma de pagamento.
 */
export function PixAbertoEscuro({
  pix,
  conferindo,
  aoConferir,
  aoFechar,
  medir = MEDIDOR_DESLIGADO,
}: {
  pix: PixParaAutorizar
  conferindo: boolean
  aoConferir: () => void
  /** Volta à escolha da forma de pagamento. */
  aoFechar?: () => void
  medir?: Medidor
}) {
  // O botão confirma a cópia no próprio rótulo por 3 s (o aviso rápido aparece longe, no topo).
  const [copiado, setCopiado] = useState(false)
  // A página do provedor abre sozinha; se o navegador barrar, o botão dela fica em destaque.
  const abriu = usePaginaDoProvedor(pix.linkDoQrCode)
  const relogioDoCopiado = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(relogioDoCopiado.current), [])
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
  function conferir() {
    medir.passo('pix_conferiu')
    aoConferir()
  }
  const fechar = aoFechar
    ? () => {
        medir.passo('pix_trocou_de_meio')
        aoFechar()
      }
    : undefined

  return (
    <TelaDeEntrada tom="escuro">
      <div className="mx-auto flex w-full max-w-[480px] flex-1 flex-col">
        <CabecalhoEscuro titulo="Pague com Pix" aoFechar={fechar} />
        {demorou ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-[34px] pb-10 text-center">
            <Ilustracao pose="esperando" tamanho={190} className="mb-[18px]" />
            <h2 className="text-[30px] leading-9 font-medium tracking-[-0.01em]">
              Ainda esperando o banco
            </h2>
            <p className="mb-[22px] text-(--entrada-apoio-no-escuro)">
              Se você já autorizou, toque em “Já paguei”. Se ainda não, copie o código de novo.
            </p>
            <Botao
              tom="contorno"
              onClick={conferir}
              esperando={conferindo && 'Conferindo…'}
              className="text-white"
            >
              Já paguei
              <ArrowRightIcon aria-hidden="true" />
            </Botao>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center gap-2 px-[34px] pt-2.5 pb-8 text-center">
            <Ilustracao pose="esperando" tamanho={150} className="mb-3" />
            <h2 className="text-[26px] leading-8 font-medium tracking-[-0.01em]">
              Continue o pagamento na página do nosso provedor
            </h2>
            <p className="text-(--entrada-apoio-no-escuro)">
              {abriu
                ? 'Abrimos a página de pagamento em outra aba. É um ambiente seguro: o QR code está lá.'
                : 'O pagamento é feito na página do nosso provedor de pagamentos, um ambiente seguro. O QR code está lá.'}
            </p>
            {pix.linkDoQrCode ? (
              <a
                href={pix.linkDoQrCode}
                onClick={() => medir.passo('pix_abriu_qr')}
                target="_blank"
                rel="noreferrer"
                className={classesDoBotao({
                  tom: abriu ? 'contorno' : 'ouro',
                  largura: 'cheia',
                  className: abriu ? 'mt-3 text-white' : 'mt-3',
                })}
              >
                {abriu ? 'Abrir a página de novo' : 'Abrir a página de pagamento'}
                <ExternalLinkIcon aria-hidden="true" />
              </a>
            ) : null}
            <textarea
              aria-label="Código Pix copia e cola"
              readOnly
              rows={3}
              value={pix.copiaECola}
              onFocus={(evento) => evento.currentTarget.select()}
              className="mt-3 w-full resize-none rounded-[22px] bg-(--entrada-petroleo-2) p-4 text-left font-mono text-sm break-all text-white outline-none focus-visible:outline-3 focus-visible:outline-(--entrada-ouro)"
            />
            <p role="status" className="mt-2 text-(--entrada-apoio-no-escuro)">
              Esperando o pagamento. Esta tela segue sozinha quando o banco confirmar.
            </p>
            <Carregando className="mt-1" />
            {pix.validoAte ? (
              <p className="mt-3 text-sm text-(--entrada-apoio-no-escuro)">
                O código vale até {formatarDiaEHora(pix.validoAte)}.
              </p>
            ) : null}
          </div>
        )}
        <PeDaTela>
          <Botao tom="branco" largura="cheia" onClick={copiar}>
            {copiado ? 'Copiado ✓' : 'Copiar o código'}
            {copiado ? null : <CopyIcon aria-hidden="true" />}
          </Botao>
          {demorou ? null : (
            <Botao
              tom="contorno"
              largura="cheia"
              onClick={conferir}
              esperando={conferindo && 'Conferindo…'}
              className="text-white"
            >
              Já autorizei, conferir agora
              <ArrowRightIcon aria-hidden="true" />
            </Botao>
          )}
        </PeDaTela>
      </div>
    </TelaDeEntrada>
  )
}

/** O cartão foi enviado e o banco ainda não respondeu: espera, sem nenhum botão de pagar. */
export function ConfirmandoOPagamento({
  conferindo,
  aoConferir,
}: {
  conferindo: boolean
  aoConferir: () => void
}) {
  return (
    <TelaEscura
      pose="esperando"
      titulo="Estamos confirmando o pagamento"
      texto="Isso costuma levar menos de um minuto. Pode deixar esta tela aberta: ela avisa sozinha quando o pagamento for confirmado. Não pague de novo."
      acoes={[
        {
          rotulo: 'Conferir agora',
          tom: 'contorno',
          aoTocar: aoConferir,
          esperando: conferindo && 'Conferindo…',
        },
      ]}
    >
      <Carregando className="mb-[22px]" />
    </TelaEscura>
  )
}
