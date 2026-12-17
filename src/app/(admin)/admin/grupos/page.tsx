// /admin/grupos: endereço antigo do painel (até o redesenho de 10/12, #605). Grupos e custo mudaram para Números › Custo e grupos. Só o
// fundador.
import { redirect } from 'next/navigation'

import { exigirFundador } from '@/lib/sessao'

export default async function Grupos() {
  const fundador = await exigirFundador()
  void fundador
  redirect('/admin/numeros/custo')
}
