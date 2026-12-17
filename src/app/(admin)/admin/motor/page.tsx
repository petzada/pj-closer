// /admin/motor: endereço antigo do painel (até o redesenho de 10/12, #605). As rotinas do motor mudaram para Ajustes › Testes; as chaves, para Ajustes › Chaves de lançamento. Só o
// fundador.
import { redirect } from 'next/navigation'

import { exigirFundador } from '@/lib/sessao'

export default async function Motor() {
  const fundador = await exigirFundador()
  void fundador
  redirect('/admin/ajustes/testes')
}
