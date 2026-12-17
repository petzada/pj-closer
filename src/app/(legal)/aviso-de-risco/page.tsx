// O aviso de risco de banimento numa página pública, para o link do /assinar ("Ao pagar, você
// aceita..."). O texto e a versão são os de `api/onboarding/_lib/aviso-de-risco.ts`, a mesma versão
// que o pagamento grava em `aceites`. Fora do mapa do site, como os Termos e a Política.
import type { Metadata } from 'next'

import {
  AVISO_DE_RISCO,
  VERSAO_DO_AVISO_DE_RISCO,
  VIGENCIA_DO_AVISO_DE_RISCO,
} from '@/app/api/onboarding/_lib/aviso-de-risco'
import type { DocumentoLegal } from '@/content/legal/documento'
import { Documento } from '../documento'

export const metadata: Metadata = {
  title: 'Aviso de risco',
  description: 'O número que você conectar ao PJ Closer pode ser banido pelo WhatsApp.',
}

const DOCUMENTO: DocumentoLegal = {
  titulo: 'Aviso de risco',
  versao: VERSAO_DO_AVISO_DE_RISCO,
  vigencia: VIGENCIA_DO_AVISO_DE_RISCO,
  resumo: [AVISO_DE_RISCO.resumo],
  secoes: AVISO_DE_RISCO.pontos.map((ponto, i) => ({
    id: `ponto-${i + 1}`,
    titulo: `${i + 1}. ${ponto.titulo}`,
    blocos: [ponto.texto],
  })),
}

export default function AvisoDeRisco() {
  return <Documento documento={DOCUMENTO} />
}
