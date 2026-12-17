// Quadro 06 da /assinar da fase A: quem abre a página com a assinatura paga não vê plano nem
// pagamento.
import Link from 'next/link'

import { EstadoVazio } from '@/components/base/estados'
import { TelaCentral } from '@/components/base/tela-central'
import { buttonVariants } from '@/components/ui/button'
import { dataCurta } from './fluxo'

export function AssinaturaEmDia({
  proximaCobrancaEm,
  destino,
}: {
  /** `null`: sem data a mostrar (conta isenta, ou sem cobrança marcada). */
  proximaCobrancaEm: number | null
  destino: string
}) {
  return (
    <TelaCentral>
      <EstadoVazio
        titulo="Sua assinatura está em dia"
        descricao={
          proximaCobrancaEm === null
            ? 'Não há nada a pagar agora.'
            : `Não há nada a pagar agora. A próxima cobrança é em ${dataCurta(proximaCobrancaEm)}.`
        }
        acao={
          <Link href={destino} className={buttonVariants()}>
            Ir para o painel
          </Link>
        }
      />
    </TelaCentral>
  )
}
