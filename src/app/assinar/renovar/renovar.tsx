'use client'

// A tela do cartão de `/assinar`, só com o valor da renovação: sem escolha de plano nem de forma
// de pagamento. O cartão novo só passa a ser o da assinatura quando o pagamento passa; recusado,
// a tentativa automática segue marcada com o cartão de antes.
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { TITULO_EM_PERGUNTA, TelaCentral, TopoComVolta } from '@/components/base/tela-central'
import { buttonVariants } from '@/components/ui/button'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { ROTA_DA_RENOVACAO } from '@/app/(app)/conta/pagar-renovacao'
import { formatarDiaCurto } from '@/app/api/assinatura/_lib/visao'
import { formatarReais } from '@shared/agente/regras'
import { DadosDoCartao } from '../assinar'

const CONTA = '/conta#assinatura'

export function RenovarComOutroCartao({
  valorCentavos: valorInicial,
  chavePublica,
  pagador,
  novaTentativaEm,
  anualValeAte,
}: {
  valorCentavos: number
  /** Sem a chave pública da AbacatePay o formulário seguro não monta. */
  chavePublica: string | null
  pagador: { nome: string; email: string }
  novaTentativaEm: number | null
  /** Só no anual: até quando vale o ano que este pagamento cobre. */
  anualValeAte: number | null
}) {
  const router = useRouter()
  const [valorCentavos, setValorCentavos] = useState(valorInicial)
  const [recusa, setRecusa] = useState(false)
  const [fim, setFim] = useState<'pago' | 'processando' | null>(null)
  const marcada = novaTentativaEm
    ? ` A nossa tentativa de ${formatarDiaCurto(novaTentativaEm)} continua marcada.`
    : ''

  if (fim === 'pago') {
    return (
      <TelaCentral
        className="justify-start gap-4"
        pe={
          <Link href="/inicio" className={buttonVariants({ className: 'w-full' })}>
            Ir para o Início
          </Link>
        }
      >
        <h1 className={TITULO_EM_PERGUNTA}>Assinatura em dia</h1>
        <AvisoFixo tom="sucesso" titulo="Pagamento aprovado">
          {formatarReais(valorCentavos)} pagos. As próximas cobranças saem deste cartão.
        </AvisoFixo>
      </TelaCentral>
    )
  }
  if (fim === 'processando' || !chavePublica) {
    return (
      <TelaCentral
        className="justify-start gap-4"
        topo={<TopoComVolta titulo="Usar outro cartão" href={CONTA} />}
        pe={
          <Link href={CONTA} className={buttonVariants({ className: 'w-full' })}>
            Ver minha assinatura
          </Link>
        }
      >
        {fim === 'processando' ? (
          <AvisoFixo tom="info" titulo="Estamos confirmando o seu pagamento">
            Pode levar alguns minutos. Não precisa pagar de novo: a sua Conta mostra quando entrar.
          </AvisoFixo>
        ) : (
          <AvisoFixo tom="atencao" titulo="O pagamento com outro cartão não está disponível agora">
            Nada foi cobrado.{marcada}
          </AvisoFixo>
        )}
      </TelaCentral>
    )
  }

  return (
    <DadosDoCartao
      // O formulário seguro é montado de novo se o valor mudar (o token leva o valor).
      key={valorCentavos}
      valorCentavos={valorCentavos}
      chavePublica={chavePublica}
      pagador={pagador}
      aoVoltar={() => router.push(CONTA)}
      titulo="Usar outro cartão"
      rotuloDoEnvio={`Pagar ${formatarReais(valorCentavos)}`}
      rotuloEnviando="Pagando…"
      anual={anualValeAte ? { parcelas: 1, valeAte: anualValeAte } : undefined}
      recusa={recusa}
      notaDaRecusa={marcada}
      aoEnviar={async ({ token, cpf, celular }) => {
        setRecusa(false)
        try {
          const r = await pedir<{ resultado: 'pago' | 'em_dia' | 'processando' }>(
            ROTA_DA_RENOVACAO,
            'POST',
            { token, cpf, celular, consentimento: true, valorCentavos },
          )
          setFim(r.resultado === 'processando' ? 'processando' : 'pago')
        } catch (falha) {
          const corpo = falha instanceof ErroDoPedido ? falha.corpo : {}
          if (corpo.resultado === 'valor_mudou' && typeof corpo.valorCentavos === 'number') {
            setValorCentavos(corpo.valorCentavos)
            avisar.atencao(
              'O valor da renovação mudou.',
              `Nada foi cobrado. Preencha o cartão de novo para pagar ${formatarReais(corpo.valorCentavos)}.`,
            )
          } else if (corpo.resultado === 'recusado') {
            setRecusa(true)
          } else if (corpo.resultado === 'em_andamento') {
            setFim('processando')
          } else if (corpo.resultado === 'indisponivel') {
            // Já foi paga (ou venceu) em outro lugar: a Conta mostra a situação certa.
            router.push(CONTA)
          } else {
            avisar.erro('Não foi possível pagar agora.', mensagemDoErro(falha))
          }
        }
        return {}
      }}
    />
  )
}
