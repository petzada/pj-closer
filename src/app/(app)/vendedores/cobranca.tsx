'use client'

// A cobrança de um vendedor, na página dele e na Conta (pranchas 05 e 06): o que ele paga, a
// situação em palavra e as ações da pessoa: pagar o vencido ou a cobrança recusada no cartão (que
// também troca o cartão, prancha 07), remover (só o adicional pago; a vaga liberada pela equipe não
// tem) e desfazer a remoção dentro do período pago (só no cartão).
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

import { mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { avisar } from '@/components/base/aviso'
import { Confirmacao } from '@/components/base/confirmacao'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  caminhoDoPagamento,
  diaCurto,
  foiRemovido,
  linhaDaCobranca,
  nomeDoMeio,
  podeRemover,
  reaisDoVendedor,
  type VendedorNaTela,
} from '@/lib/vendedores'

/** O que o vendedor paga (o preço travado dele), numa linha: "R$ 37 por mês · Cartão de crédito". */
export function precoDoVendedor(vendedor: VendedorNaTela): string {
  const { cobranca } = vendedor
  if (!cobranca) return 'Sem cobrança à parte'
  if (cobranca.origem === 'liberada') return 'Liberado pela equipe do PJ Closer'
  return `${reaisDoVendedor(cobranca.precoCentavos)} por mês · ${nomeDoMeio(cobranca.meio, cobranca.finalDoCartao)}`
}

export function CobrancaDoVendedor({
  vendedor,
  className,
}: {
  vendedor: VendedorNaTela
  className?: string
}) {
  const roteador = useRouter()
  const [confirmando, setConfirmando] = useState(false)
  const [desfazendo, setDesfazendo] = useState(false)
  const { cobranca } = vendedor
  const linha = linhaDaCobranca(vendedor)
  const removido = foiRemovido(vendedor)
  const ate = cobranca?.periodoAte ? diaCurto(cobranca.periodoAte) : null

  async function remover() {
    try {
      await pedir(`/api/adicionais/${cobranca?.adicionalId}/cancelar`, 'POST')
    } catch (falha) {
      // O aviso diz o motivo (a vaga liberada, o banco fora do ar); a janela fecha.
      avisar.erro('Não foi possível remover o vendedor.', mensagemDoErro(falha))
      return
    }
    avisar.sucesso('Vendedor removido.', ate ? `${vendedor.nome} funciona até ${ate}.` : undefined)
    roteador.refresh()
  }

  async function desfazer() {
    setDesfazendo(true)
    try {
      await pedir(`/api/adicionais/${cobranca?.adicionalId}/desfazer-cancelamento`, 'POST')
      avisar.sucesso('Remoção desfeita.', `${vendedor.nome} continua com você.`)
      roteador.refresh()
    } catch (falha) {
      avisar.erro('Não foi possível desfazer.', mensagemDoErro(falha))
    } finally {
      setDesfazendo(false)
    }
  }

  return (
    <div data-slot="cobranca-do-vendedor" className={cn('grid gap-1', className)}>
      <p className="font-semibold">{precoDoVendedor(vendedor)}</p>
      <p
        className={cn(
          linha.alerta === 'perigo'
            ? 'text-perigo font-semibold'
            : linha.alerta === 'atencao'
              ? 'text-atencao font-semibold'
              : 'text-muted-foreground',
        )}
      >
        {linha.texto}
      </p>
      {cobranca?.origem === 'paga' && cobranca.estado === 'vencido' ? (
        <Link
          href={caminhoDoPagamento(vendedor)}
          className={buttonVariants({ className: 'mt-2 justify-self-start' })}
        >
          Pagar {reaisDoVendedor(cobranca.precoCentavos)}
        </Link>
      ) : null}
      {cobranca?.origem === 'paga' &&
      cobranca.estado === 'em_tentativa' &&
      cobranca.meio === 'cartao' &&
      cobranca.canceladoEm === null ? (
        <Link
          href={caminhoDoPagamento(vendedor)}
          className={buttonVariants({ variant: 'secondary', className: 'mt-2 justify-self-start' })}
        >
          Pagar agora ou trocar o cartão
        </Link>
      ) : null}

      {removido && cobranca?.meio === 'pix_automatico' ? (
        <p className="text-muted-foreground">
          No Pix Automático a remoção não volta: para continuar com ele, contrate de novo depois.
        </p>
      ) : null}

      {removido && cobranca?.meio === 'cartao' ? (
        <Button
          variant="secondary"
          className="mt-2 justify-self-start"
          carregando={desfazendo && 'Desfazendo…'}
          onClick={desfazer}
        >
          Desfazer a remoção
        </Button>
      ) : null}

      {podeRemover(vendedor) ? (
        <>
          <Button
            variant="link-perigo"
            className="justify-self-start"
            aria-haspopup="dialog"
            onClick={() => setConfirmando(true)}
          >
            Remover vendedor
          </Button>
          <Confirmacao
            aberta={confirmando}
            aoMudar={setConfirmando}
            titulo={`Remover ${vendedor.nome}?`}
            descricao={
              <>
                {ate
                  ? `Ele funciona até ${ate}, fim do período já pago, e nenhuma cobrança nova é feita. `
                  : 'Nenhuma cobrança nova é feita. '}
                Depois disso, a oferta e as campanhas dele são apagadas; as conversas já abordadas
                ficam para leitura.{' '}
                {cobranca?.meio === 'pix_automatico'
                  ? 'No Pix Automático a remoção não volta.'
                  : 'Dá para desfazer até lá.'}
              </>
            }
            textoConfirmar="Sim, remover"
            textoTrabalhando="Removendo…"
            perigosa
            aoConfirmar={remover}
          />
        </>
      ) : null}
    </div>
  )
}
