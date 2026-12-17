// /admin/alertas: endereço antigo do painel (até o redesenho de 10/12, #605). Os alertas viraram a fila "Para fazer". Só o
// fundador.
import { redirect } from 'next/navigation'

import { exigirFundador } from '@/lib/sessao'

export default async function Alertas() {
  const fundador = await exigirFundador()
  void fundador
  redirect('/admin')
}
