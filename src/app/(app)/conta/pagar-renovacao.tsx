'use client'

// Renovação recusada no cartão: a pessoa paga agora com o cartão guardado ou vai para a tela de
// outro cartão (#547; mockup em docs/telas/renovacao/01-pagar-agora.html). O valor e o que é
// possível vêm de GET /api/pagamento/cartao/renovacao; quem cobra é o POST da mesma rota. A recusa
// daqui não gasta as novas tentativas automáticas.
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Button, buttonVariants } from '@/components/ui/button'
import { formatarDiaCurto, formatarDiaEHora } from '@/app/api/assinatura/_lib/visao'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { formatarReais } from '@shared/agente/regras'

export const ROTA_DA_RENOVACAO = '/api/pagamento/cartao/renovacao'
export const TELA_DE_OUTRO_CARTAO = '/assinar/renovar'
/** Sem resposta da operadora: de quanto em quanto tempo a tela confere se o pagamento entrou. */
const INTERVALO_DA_CONFERENCIA_MS = 5_000

export type RenovacaoNaTela =
  | {
      resultado: 'pode'
      valorCentavos: number
      temCartao: boolean
      novaTentativaEm: number | null
    }
  | { resultado: 'em_dia' | 'indisponivel' }

type Recado =
  | { tipo: 'recusado' }
  | { tipo: 'confirmando' }
  | { tipo: 'limite'; liberaEm: number | null }
  | { tipo: 'sem_cartao' }
  | { tipo: 'erro'; mensagem: string }

export function PagarRenovacao({
  aoFicarEmDia,
  ler = () => pedir<RenovacaoNaTela>(ROTA_DA_RENOVACAO),
  pagar = (valorCentavos: number) =>
    pedir<{ resultado: 'pago' | 'em_dia' | 'processando' }>(ROTA_DA_RENOVACAO, 'POST', {
      valorCentavos,
    }),
}: {
  /** O pagamento entrou (aqui, em outra aba ou pela tentativa automática): a folha lê de novo. */
  aoFicarEmDia: (comoFoi: 'pago' | 'ja_estava') => void
  /** Só os testes passam outras. */
  ler?: () => Promise<RenovacaoNaTela>
  pagar?: (valorCentavos: number) => Promise<{ resultado: 'pago' | 'em_dia' | 'processando' }>
}) {
  const [renovacao, setRenovacao] = useState<RenovacaoNaTela | null>(null)
  const [pagando, setPagando] = useState(false)
  const [recado, setRecado] = useState<Recado | null>(null)
  const avisarEmDia = useRef(aoFicarEmDia)
  useEffect(() => {
    avisarEmDia.current = aoFicarEmDia
  })

  useEffect(() => {
    let vivo = true
    ler()
      .then((lida) => {
        if (!vivo) return
        setRenovacao(lida)
        if (lida.resultado === 'em_dia') avisarEmDia.current('ja_estava')
      })
      // Sem a leitura, os botões aparecem sem o valor e o servidor confere ao cobrar.
      .catch(() => vivo && setRenovacao({ resultado: 'indisponivel' }))
    return () => {
      vivo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Sem resposta da operadora: confere sozinha até o pagamento entrar ou ser recusado.
  const confirmando = recado?.tipo === 'confirmando'
  useEffect(() => {
    if (!confirmando) return
    const relogio = setInterval(() => {
      ler()
        .then((lida) => {
          if (lida.resultado === 'em_dia') avisarEmDia.current('pago')
        })
        .catch(() => undefined)
    }, INTERVALO_DA_CONFERENCIA_MS)
    return () => clearInterval(relogio)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmando])

  if (!renovacao) {
    return <div aria-hidden="true" className="bg-pedra h-12 animate-pulse rounded-full" />
  }
  if (renovacao.resultado !== 'pode') return null
  const { valorCentavos, temCartao, novaTentativaEm } = renovacao
  const marcada = novaTentativaEm ? ` em ${formatarDiaCurto(novaTentativaEm)}` : ''

  async function pagarAgora() {
    setPagando(true)
    setRecado(null)
    try {
      const r = await pagar(valorCentavos)
      if (r.resultado === 'processando') setRecado({ tipo: 'confirmando' })
      else aoFicarEmDia(r.resultado === 'pago' ? 'pago' : 'ja_estava')
    } catch (falha) {
      const corpo = falha instanceof ErroDoPedido ? falha.corpo : {}
      switch (corpo.resultado) {
        case 'recusado':
          setRecado({ tipo: 'recusado' })
          break
        case 'limite':
          setRecado({
            tipo: 'limite',
            liberaEm: typeof corpo.liberaEm === 'number' ? corpo.liberaEm : null,
          })
          break
        case 'sem_cartao':
          setRecado({ tipo: 'sem_cartao' })
          break
        case 'valor_mudou':
          // O desconto entrou ou venceu: o botão passa a mostrar o valor certo. Nada foi cobrado.
          if (typeof corpo.valorCentavos === 'number') {
            setRenovacao({ ...renovacao, valorCentavos: corpo.valorCentavos } as RenovacaoNaTela)
          }
          setRecado({ tipo: 'erro', mensagem: mensagemDoErro(falha) })
          break
        case 'em_andamento':
          setRecado({ tipo: 'confirmando' })
          break
        default:
          setRecado({ tipo: 'erro', mensagem: mensagemDoErro(falha) })
      }
    } finally {
      setPagando(false)
    }
  }

  const travado = pagando || confirmando || recado?.tipo === 'limite'
  const outroCartao = (principal: boolean) =>
    travado ? (
      <Button type="button" variant={principal ? 'default' : 'secondary'} disabled>
        Usar outro cartão
      </Button>
    ) : (
      <Link
        href={TELA_DE_OUTRO_CARTAO}
        className={buttonVariants({ variant: principal ? 'default' : 'secondary' })}
      >
        Usar outro cartão
      </Link>
    )
  const pagarComOGuardado = (principal: boolean, rotulo: string) => (
    <Button
      type="button"
      variant={principal ? 'default' : 'secondary'}
      onClick={pagarAgora}
      disabled={travado && !pagando}
      carregando={pagando ? 'Pagando…' : confirmando ? 'Confirmando…' : false}
    >
      {rotulo}
    </Button>
  )
  // Depois de uma recusa (ou sem cartão guardado), a saída principal é o outro cartão.
  const inverter = recado?.tipo === 'recusado' || recado?.tipo === 'sem_cartao' || !temCartao

  const botoes = (
    <div className="grid w-full gap-2">
      {inverter ? (
        <>
          {outroCartao(true)}
          {temCartao ? pagarComOGuardado(false, 'Tentar de novo') : null}
        </>
      ) : (
        <>
          {pagarComOGuardado(true, `Pagar agora: ${formatarReais(valorCentavos)}`)}
          {outroCartao(false)}
        </>
      )}
    </div>
  )

  return (
    <div className="grid gap-3">
      {recado?.tipo === 'confirmando' ? (
        <AvisoFixo tom="info" titulo="Estamos confirmando o seu pagamento">
          Pode levar alguns minutos. Não precisa pagar de novo: esta tela se atualiza sozinha.
        </AvisoFixo>
      ) : recado?.tipo === 'limite' ? (
        <AvisoFixo tom="atencao" titulo="Muitas tentativas em pouco tempo">
          Por segurança, você pode tentar de novo
          {recado.liberaEm ? ` em ${formatarDiaEHora(recado.liberaEm)}` : ' mais tarde'}.
          {novaTentativaEm
            ? ` A nossa tentativa de ${formatarDiaCurto(novaTentativaEm)} continua marcada.`
            : ''}
        </AvisoFixo>
      ) : recado?.tipo === 'sem_cartao' ? (
        <AvisoFixo tom="atencao" titulo="Não há cartão guardado">
          Nada foi cobrado. Use outro cartão para pagar agora.
        </AvisoFixo>
      ) : recado?.tipo === 'erro' ? (
        <AvisoFixo tom="perigo" titulo="Não foi possível pagar agora">
          {recado.mensagem}
        </AvisoFixo>
      ) : null}
      {/* O recado da Conta, para onde a faixa amarela leva: a assistente preocupada ao lado de "Pagar
          agora" (`design/telas/ilustracao-no-app.html`, quadro 09). A faixa fica só com texto. Enquanto
          o pagamento está sendo confirmado, "não passou" seria falso: ficam só os botões. */}
      {confirmando ? (
        botoes
      ) : recado?.tipo === 'recusado' ? (
        // A recusa de agora toma o lugar do recado: um recado só, com os mesmos botões.
        <AvisoFixo
          tom="perigo"
          ilustracao="preocupada"
          titulo="O cartão recusou de novo"
          acao={botoes}
        >
          Nada foi cobrado. Use outro cartão, ou espere: tentamos de novo sozinhos{marcada}.
        </AvisoFixo>
      ) : (
        <AvisoFixo
          tom="perigo"
          ilustracao="preocupada"
          titulo="O pagamento não passou"
          acao={botoes}
        >
          {novaTentativaEm
            ? `Vamos tentar de novo em ${formatarDiaCurto(novaTentativaEm)}. Se nenhuma nova tentativa passar, os envios param.`
            : 'Se nenhuma nova tentativa passar, os envios param.'}
        </AvisoFixo>
      )}
    </div>
  )
}
