// Endereço que não existe dentro do painel do fundador: cai na 404 do painel (`../../not-found.tsx`),
// dentro da casca e sem a assistente, e não na 404 de fora. Para quem não é o fundador, a guarda responde
// com a 404 de fora, como em toda página do painel.
import { notFound } from 'next/navigation'

import { exigirFundador } from '@/lib/sessao'

export default async function EnderecoQueNaoExiste(): Promise<never> {
  // A atribuição é de propósito: `guarda.test.ts` confere `= await exigirFundador()` em toda página.
  const _sessao = await exigirFundador()
  void _sessao
  notFound()
}
