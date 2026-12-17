// /admin/bloqueio: endereço antigo do painel (até o redesenho de 10/12, #605). A lista de bloqueio mudou para Ajustes › Bloqueio. Leva a
// busca junto. Só o fundador.
import { redirect } from 'next/navigation'

import { exigirFundador } from '@/lib/sessao'

export default async function Bloqueio({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const fundador = await exigirFundador()
  void fundador
  const pedido = await searchParams
  const busca = new URLSearchParams()
  for (const campo of ['telefone', 'pagina'] as const) {
    const valor = pedido[campo]
    const texto = Array.isArray(valor) ? valor[0] : valor
    if (texto) busca.set(campo, texto)
  }
  const consulta = busca.toString()
  redirect(consulta ? `/admin/ajustes/bloqueio?${consulta}` : '/admin/ajustes/bloqueio')
}
