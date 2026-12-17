// /admin/acoes: endereço antigo do painel (até o redesenho de 10/12, #605). O histórico de ações mudou para Ajustes › Histórico. Só o
// fundador.
import { redirect } from 'next/navigation'

import { exigirFundador } from '@/lib/sessao'

export default async function Acoes() {
  const fundador = await exigirFundador()
  void fundador
  redirect('/admin/ajustes/historico')
}
