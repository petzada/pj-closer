'use client'

// A folha "Excluir minha conta" (tema 11 das melhorias do feedback). Só se desfaz entrando de novo
// no prazo para desistir (7 dias, `/entrar`): a folha confere
// a situação ao abrir (`GET /api/conta/excluir`) e só mostra o botão vermelho quando não há nada
// se renovando; ele só acende com a palavra EXCLUIR digitada. Antes do campo, a tela diz o que é
// apagado, o que fica e o que se perde. Depois do pedido aceito, a pessoa sai para o `destino`.
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { CheckIcon, XIcon } from 'lucide-react'
import useSWR from 'swr'

import { apagamentoDaExclusao } from '@shared/contratos/exclusao'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EsqueletoDeBloco, EstadoDeErro } from '@/components/base/estados'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type {
  PedidoDeExclusaoAceito,
  PendenciaNaTela,
  SituacaoDaExclusaoNaTela,
} from '@/app/api/conta/excluir/_lib/tratadores'
import { diaEMes, horaDaMensagem } from '@/app/(app)/conversas/formato'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { confirmacaoConfere } from './ensino-regras'

const ROTA = '/api/conta/excluir'

/** O nome curto de cada pendência e o que o botão dela diz. */
const PENDENCIAS: Record<PendenciaNaTela['motivo'], { titulo: string; saida: string }> = {
  assinatura: { titulo: 'Assinatura ativa', saida: 'Cancelar a assinatura' },
  vendedor_adicional: { titulo: 'Vendedor adicional pago', saida: 'Ver os vendedores' },
}

/**
 * Relê a situação depois de um pedido que ficou sem resposta (a rede caiu no meio): o servidor pode
 * ter gravado a exclusão. `aceito`: a leitura veio com o pedido feito, ou com 401 (a conta com
 * exclusão pedida vale como sem login). `null`: a leitura também não respondeu.
 */
async function relerSituacao(): Promise<SituacaoDaExclusaoNaTela | 'aceito' | null> {
  try {
    const resposta = await fetch(ROTA, { cache: 'no-store' })
    if (resposta.status === 401) return 'aceito'
    if (!resposta.ok) return null
    const situacao = (await resposta.json()) as SituacaoDaExclusaoNaTela
    return situacao.exclusaoPedidaEm !== null ? 'aceito' : situacao
  } catch {
    return null
  }
}

function Item({ fica = false, children }: { fica?: boolean; children: ReactNode }) {
  const Icone = fica ? CheckIcon : XIcon
  return (
    <li className="flex items-start gap-2.5">
      <Icone aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <span>{children}</span>
    </li>
  )
}

/** O que falta antes de liberar a exclusão, cada item com o caminho de quem resolve. */
function Pendencias({
  pendencias,
  recusada,
  aoAbrirAssinatura,
  aoVerVendedores,
}: {
  pendencias: PendenciaNaTela[]
  /** O pedido acabou de ser recusado por uma pendência nova. */
  recusada: boolean
  aoAbrirAssinatura: () => void
  aoVerVendedores: () => void
}) {
  return (
    <>
      {recusada ? (
        <AvisoFixo tom="atencao">Ainda não deu para excluir. Veja o que falta abaixo.</AvisoFixo>
      ) : null}
      <ul className="grid gap-2">
        {pendencias.map((pendencia) => {
          const { titulo, saida } = PENDENCIAS[pendencia.motivo]
          return (
            <li key={pendencia.motivo} className={cardVariants({ className: 'grid gap-2' })}>
              <p className="font-bold">{titulo}</p>
              <p className="text-muted-foreground">{pendencia.mensagem}</p>
              {pendencia.motivo === 'assinatura' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="justify-self-start"
                  onClick={aoAbrirAssinatura}
                >
                  {saida}
                </Button>
              ) : pendencia.motivo === 'vendedor_adicional' ? (
                // Os vendedores e a cobrança de cada um ficam aqui mesmo, na Conta.
                <Button
                  variant="secondary"
                  size="sm"
                  className="justify-self-start"
                  onClick={aoVerVendedores}
                >
                  {saida}
                </Button>
              ) : (
                <Link
                  href={pendencia.destino}
                  className={buttonVariants({
                    variant: 'secondary',
                    size: 'sm',
                    className: 'justify-self-start',
                  })}
                >
                  {saida}
                </Link>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function ExcluirConta({
  aoFechar,
  aoAbrirAssinatura,
  aoVerVendedores,
  aoTrabalhar,
}: {
  aoFechar: () => void
  aoAbrirAssinatura: () => void
  aoVerVendedores: () => void
  /** Enquanto o pedido está em curso a folha não fecha tocando fora. */
  aoTrabalhar: (trabalhando: boolean) => void
}) {
  const id = useId()
  const { data, error, mutate } = useSWR(ROTA, (caminho: string) =>
    pedir<SituacaoDaExclusaoNaTela>(caminho),
  )
  const [digitado, setDigitado] = useState('')
  const [saiuDoCampo, setSaiuDoCampo] = useState(false)
  const [erroDoCampo, setErroDoCampo] = useState<string | null>(null)
  const [falha, setFalha] = useState<string | null>(null)
  const [recusada, setRecusada] = useState(false)
  const [excluindo, setExcluindo] = useState(false)

  const fechar = (
    <Button variant="secondary" onClick={aoFechar}>
      Fechar
    </Button>
  )

  if (!data) {
    return error ? (
      <>
        <EstadoDeErro aoTentarDeNovo={() => void mutate()} />
        {fechar}
      </>
    ) : (
      <div role="status" aria-label="Carregando" className="grid gap-4">
        <EsqueletoDeBloco className="h-32" />
        <EsqueletoDeBloco className="h-13 rounded-lg" />
      </div>
    )
  }

  // A conta do fundador não sai por aqui (a Conta nem mostra a entrada; isto é só a segunda trava).
  if (data.fundador) {
    return (
      <>
        <AvisoFixo>A conta do fundador não pode ser excluída por aqui.</AvisoFixo>
        {fechar}
      </>
    )
  }

  if (data.exclusaoPedidaEm !== null) {
    return (
      <>
        <AvisoFixo titulo="Sua conta está sendo apagada">
          Você pediu a exclusão em {diaEMes(data.exclusaoPedidaEm)} às{' '}
          {horaDaMensagem(data.exclusaoPedidaEm)}. A conta é apagada em{' '}
          {diaEMes(apagamentoDaExclusao(data.exclusaoPedidaEm))}. Os envios já pararam.
        </AvisoFixo>
        {fechar}
      </>
    )
  }

  if (!data.podeExcluir || data.pendencias.length > 0) {
    return (
      <>
        <p className="text-muted-foreground">
          Antes de excluir, é preciso parar o que ainda se renova. Depois disso, a exclusão é na
          hora.
        </p>
        <Pendencias
          pendencias={data.pendencias}
          recusada={recusada}
          aoAbrirAssinatura={aoAbrirAssinatura}
          aoVerVendedores={aoVerVendedores}
        />
        {fechar}
      </>
    )
  }

  const palavra = data.confirmacao
  const confere = confirmacaoConfere(digitado, palavra)
  const erroDaPalavra =
    erroDoCampo ??
    (saiuDoCampo && digitado.trim() && !confere
      ? `Digite ${palavra}, em maiúsculas, para confirmar.`
      : null)

  async function excluir(evento: FormEvent) {
    evento.preventDefault()
    if (!confere || excluindo) return
    setFalha(null)
    setErroDoCampo(null)
    setExcluindo(true)
    aoTrabalhar(true)
    try {
      const aceito = await pedir<PedidoDeExclusaoAceito>(ROTA, 'POST', { confirmacao: digitado })
      // As sessões já foram encerradas: sai de vez, descartando o que está em memória. O botão
      // continua em espera até a página trocar.
      window.location.assign(aceito.destino.startsWith('/') ? aceito.destino : '/')
      return
    } catch (erro) {
      const pedido = erro instanceof ErroDoPedido ? erro : null
      if (!pedido || pedido.status === 0) {
        // Sem resposta do servidor: o pedido pode ter sido gravado. Confere antes de dizer algo.
        const situacao = await relerSituacao()
        if (situacao === 'aceito') {
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign('/')
          return
        }
        if (situacao) void mutate(situacao, { revalidate: false })
        setFalha(
          'Não foi possível confirmar se a exclusão foi pedida. Confira sua internet e tente de novo.',
        )
      } else if (pedido.status === 409) {
        // Algo voltou a se renovar entre abrir a folha e confirmar: volta para o que falta.
        const pendencias = pedido.corpo.pendencias as PendenciaNaTela[] | undefined
        setRecusada(true)
        void mutate(pendencias ? { ...data!, podeExcluir: false, pendencias } : undefined, {
          revalidate: !pendencias,
        })
      } else if (pedido.campos.confirmacao) {
        setErroDoCampo(pedido.campos.confirmacao)
      } else {
        setFalha(`${mensagemDoErro(erro)} Sua conta continua como estava.`)
      }
    }
    setExcluindo(false)
    aoTrabalhar(false)
  }

  return (
    <form onSubmit={excluir} noValidate className="grid gap-4">
      <div className="grid gap-2">
        <h3 className="font-bold">O que é apagado</h3>
        <ul className="grid gap-1.5">
          <Item>Suas empresas, conversas e campanhas.</Item>
          <Item>O perfil de venda e tudo o que você ensinou ao vendedor.</Item>
          <Item>A conexão do seu número, o seu login e os sites criados aqui.</Item>
        </ul>
      </div>
      <div className="grid gap-2">
        <h3 className="font-bold">O que fica</h3>
        <ul className="text-muted-foreground grid gap-1.5">
          <Item fica>
            Os registros de cobrança (valor, data e forma de pagamento), sem o seu nome, por 5 anos.
          </Item>
          <Item fica>
            Uma marca que impede um novo teste grátis com o mesmo e-mail ou WhatsApp por 12 meses.
          </Item>
          <Item fica>As empresas que pediram para não receber mensagens continuam bloqueadas.</Item>
        </ul>
      </div>
      <AvisoFixo tom="atencao" titulo="Antes de confirmar">
        O período que você já pagou se perde. Os envios param agora, você sai do PJ Closer e a conta
        é apagada em 7 dias. Até lá, dá para entrar de novo e manter a conta. Depois, não tem como
        desfazer.
      </AvisoFixo>

      <div className="grid gap-2">
        <Label htmlFor={`${id}-palavra`}>Para confirmar, digite {palavra}</Label>
        <Input
          id={`${id}-palavra`}
          value={digitado}
          onChange={(evento) => {
            setDigitado(evento.target.value)
            setErroDoCampo(null)
          }}
          onBlur={() => setSaiuDoCampo(true)}
          disabled={excluindo}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={erroDaPalavra ? true : undefined}
          aria-describedby={erroDaPalavra ? `${id}-erro` : undefined}
          className="max-w-xs"
        />
        {erroDaPalavra ? (
          <p id={`${id}-erro`} role="alert" className="text-destructive font-semibold">
            {erroDaPalavra}
          </p>
        ) : null}
      </div>

      {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}

      <div className="grid gap-2">
        <Button
          type="submit"
          variant="destructive"
          disabled={!confere}
          carregando={excluindo && 'Excluindo…'}
        >
          Excluir minha conta para sempre
        </Button>
        <Button type="button" variant="secondary" disabled={excluindo} onClick={aoFechar}>
          Agora não
        </Button>
      </div>
    </form>
  )
}
