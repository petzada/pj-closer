'use client'

// As decisões do usuário sobre uma conversa, iguais em Conversas e no funil: fechei a venda (com o
// valor opcional), perdi, devolver ao PJ Closer e, para quem o PJ Closer não abordou, colocar a
// conversa no fluxo.
import { useId, useState, type FormEvent, type ReactNode } from 'react'

import { avisar } from '@/components/base/aviso'
import { Confirmacao } from '@/components/base/confirmacao'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { formatarReais, reaisParaCentavos } from '../formato'
import type { ItemDeConversa } from '../tipos'
import { enviar, mensagemDoErro, urlDaConversa } from './cliente'

export type AcaoDaConversa = 'fechado' | 'perdido' | 'devolver' | 'fluxo'

interface PropsDaJanela {
  conversa: Pick<ItemDeConversa, 'id' | 'empresa' | 'estagio' | 'valorDaVendaCentavos'>
  aberta: boolean
  aoMudar: (aberta: boolean) => void
  /** Chamado depois que o servidor confirmou, com a conversa como ficou. */
  aoConcluir: (conversa: ItemDeConversa) => void
}

/** Folha "Fechei a venda": pergunta o valor da venda (opcional, em reais) e marca. */
export function JanelaDeFechado({ conversa, aberta, aoMudar, aoConcluir }: PropsDaJanela) {
  const idDoCampo = useId()
  // Quem usa monta a janela já aberta (com `key`), então o valor já gravado entra no início.
  const [valor, setValor] = useState(() =>
    conversa.valorDaVendaCentavos === null
      ? ''
      : (conversa.valorDaVendaCentavos / 100).toLocaleString('pt-BR', {
          minimumFractionDigits: 2,
        }),
  )
  const [erro, setErro] = useState<string | null>(null)
  const [trabalhando, setTrabalhando] = useState(false)
  const jaFechada = conversa.estagio === 'fechado'

  function mudar(abrir: boolean) {
    if (!trabalhando) aoMudar(abrir)
  }

  async function marcar(evento: FormEvent) {
    evento.preventDefault()
    const valorCentavos = reaisParaCentavos(valor)
    if (valorCentavos === 'invalido') {
      setErro('Escreva o valor só com números, por exemplo 1500 ou 1.500,00.')
      return
    }
    setErro(null)
    setTrabalhando(true)
    try {
      const { conversa: atualizada } = await enviar<{ conversa: ItemDeConversa }>(
        `${urlDaConversa(conversa.id)}/fechado`,
        { valorCentavos },
      )
      avisar.sucesso(
        'Venda marcada como fechada.',
        valorCentavos === null ? undefined : `Valor: ${formatarReais(valorCentavos)}.`,
      )
      aoConcluir(atualizada)
      aoMudar(false)
    } catch (falha) {
      setErro(mensagemDoErro(falha))
    } finally {
      setTrabalhando(false)
    }
  }

  return (
    <Dialog open={aberta} onOpenChange={mudar}>
      <DialogContent>
        <form onSubmit={marcar} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>
              {jaFechada ? 'Alterar o valor da venda' : 'Fechou a venda? Boa!'}
            </DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {jaFechada
                ? `Venda fechada com ${conversa.empresa}.`
                : `A conversa com ${conversa.empresa} é encerrada e o PJ Closer não escreve mais para ela.`}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor={idDoCampo}>Valor da venda (opcional)</Label>
            <div className="relative">
              <span
                aria-hidden="true"
                className="text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2"
              >
                R$
              </span>
              <Input
                id={idDoCampo}
                inputMode="decimal"
                enterKeyHint="done"
                autoComplete="off"
                placeholder="1.500,00"
                className="pl-11"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                aria-invalid={erro ? true : undefined}
                aria-describedby={`${idDoCampo}-ajuda`}
              />
            </div>
            <p
              id={`${idDoCampo}-ajuda`}
              role={erro ? 'alert' : undefined}
              className={erro ? 'text-perigo text-base' : 'text-muted-foreground text-base'}
            >
              {erro ?? 'Serve para você acompanhar quanto vendeu. Pode deixar em branco.'}
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={trabalhando}
              onClick={() => mudar(false)}
            >
              Agora não
            </Button>
            <Button
              type="submit"
              carregando={trabalhando && (jaFechada ? 'Salvando…' : 'Marcando…')}
            >
              {jaFechada ? 'Salvar o valor' : 'Marcar como fechada'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Confirmação de "Perdi". */
export function JanelaDePerdido({ conversa, aberta, aoMudar, aoConcluir }: PropsDaJanela) {
  return (
    <Confirmacao
      aberta={aberta}
      aoMudar={aoMudar}
      titulo={`Perdeu a venda com ${conversa.empresa}?`}
      descricao="A conversa é encerrada e o PJ Closer para de responder esta empresa. Ela volta a aparecer nas buscas."
      textoConfirmar="Sim, perdi"
      textoTrabalhando="Marcando…"
      perigosa
      aoConfirmar={async () => {
        try {
          const { conversa: atualizada } = await enviar<{ conversa: ItemDeConversa }>(
            `${urlDaConversa(conversa.id)}/perdido`,
          )
          avisar.sucesso('Conversa marcada como perdida.')
          aoConcluir(atualizada)
        } catch (falha) {
          avisar.erro('Não deu para marcar como perdida.', mensagemDoErro(falha))
        }
      }}
    />
  )
}

/** Confirmação de "Devolver ao PJ Closer". */
export function JanelaDeDevolver({ conversa, aberta, aoMudar, aoConcluir }: PropsDaJanela) {
  return (
    <Confirmacao
      aberta={aberta}
      aoMudar={aoMudar}
      titulo="Devolver esta conversa ao PJ Closer?"
      descricao={`O PJ Closer passa a responder ${conversa.empresa} sozinho, com o seu perfil de venda e tudo o que já foi conversado. Você pode assumir de novo quando quiser: é só enviar uma mensagem.`}
      textoConfirmar="Sim, devolver"
      textoTrabalhando="Devolvendo…"
      aoConfirmar={async () => {
        try {
          const { conversa: atualizada } = await enviar<{ conversa: ItemDeConversa }>(
            `${urlDaConversa(conversa.id)}/devolver`,
          )
          avisar.sucesso('Conversa devolvida ao PJ Closer.')
          aoConcluir(atualizada)
        } catch (falha) {
          avisar.erro('Não deu para devolver ao PJ Closer.', mensagemDoErro(falha))
        }
      }}
    />
  )
}

/** Confirmação de "Colocar no fluxo", para a conversa de quem o PJ Closer não abordou. */
export function JanelaDeFluxo({ conversa, aberta, aoMudar, aoConcluir }: PropsDaJanela) {
  return (
    <Confirmacao
      aberta={aberta}
      aoMudar={aoMudar}
      titulo={`Colocar ${conversa.empresa} no fluxo?`}
      descricao="A conversa passa a aparecer junto das outras e no funil, em Respondeu. Você continua respondendo: o PJ Closer só escreve aqui se você devolver a conversa a ele."
      textoConfirmar="Sim, colocar no fluxo"
      textoTrabalhando="Colocando…"
      aoConfirmar={async () => {
        try {
          const { conversa: atualizada } = await enviar<{ conversa: ItemDeConversa }>(
            `${urlDaConversa(conversa.id)}/fluxo`,
          )
          avisar.sucesso(
            'Conversa colocada no fluxo.',
            'Ela está junto das outras conversas e no funil, em Respondeu.',
          )
          aoConcluir(atualizada)
        } catch (falha) {
          avisar.erro('Não deu para colocar no fluxo.', mensagemDoErro(falha))
        }
      }}
    />
  )
}

const JANELAS = {
  fechado: JanelaDeFechado,
  perdido: JanelaDePerdido,
  devolver: JanelaDeDevolver,
  fluxo: JanelaDeFluxo,
} satisfies Record<AcaoDaConversa, (props: PropsDaJanela) => ReactNode>

/**
 * Monta a janela da ação escolhida. Quem usa guarda só `{ conversa, acao }` no estado.
 * `null` não mostra nada.
 */
export function JanelaDaAcao({
  pedido,
  aoFechar,
  aoConcluir,
}: {
  pedido: { conversa: ItemDeConversa; acao: AcaoDaConversa } | null
  aoFechar: () => void
  aoConcluir: (conversa: ItemDeConversa, acao: AcaoDaConversa) => void
}) {
  if (!pedido) return null
  const { conversa, acao } = pedido
  const Janela = JANELAS[acao]
  return (
    <Janela
      key={`${conversa.id}:${acao}`}
      conversa={conversa}
      aberta
      aoMudar={(aberta) => (aberta ? undefined : aoFechar())}
      aoConcluir={(atualizada) => aoConcluir(atualizada, acao)}
    />
  )
}
