// /admin/recuperacao: endereço antigo do painel (até o redesenho de 10/12, #605). A recuperação mudou para Ajustes › Campanhas de e-mail. Só o
// fundador.
import { redirect } from 'next/navigation'

import { exigirFundador } from '@/lib/sessao'

export default async function Recuperacao() {
  const fundador = await exigirFundador()
  void fundador
  redirect('/admin/ajustes/emails')
}
