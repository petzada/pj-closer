'use server'

// Ações de servidor da fila "Para fazer" que não têm rota em `/api/admin`: as marcas "Já conferi"
// (recorrência do Pix não confirmada) e "Já devolvi" (pagamento para devolver à mão). A regra e a
// auditoria ficam em `shared/db/repos/admin/marcas-da-fila.ts`; o autor sai da sessão.
import { revalidatePath } from 'next/cache'

import { marcarLinhaDaFila, type LinhaMarcavel } from '@shared/db/repos/admin/marcas-da-fila'
import { exigirFundador } from '@/lib/sessao'

export type ResultadoDaMarcaNaTela =
  { ok: true } | { ok: false; jaResolvida: boolean; mensagem: string }

export async function marcarNaFila(linha: LinhaMarcavel): Promise<ResultadoDaMarcaNaTela> {
  const { ambiente, contaId } = await exigirFundador()
  const valida: LinhaMarcavel | null =
    linha?.tipo === 'pix_nao_confirmado' && typeof linha.assinaturaId === 'string'
      ? { tipo: 'pix_nao_confirmado', assinaturaId: linha.assinaturaId }
      : linha?.tipo === 'devolver_a_mao' && typeof linha.avisoId === 'string'
        ? { tipo: 'devolver_a_mao', avisoId: linha.avisoId }
        : null
  if (!valida) return { ok: false, jaResolvida: false, mensagem: 'Linha inválida.' }
  const resultado = await marcarLinhaDaFila(ambiente.DB, valida, contaId, Date.now())
  revalidatePath('/admin')
  if (resultado.ok) return { ok: true }
  if (resultado.motivo === 'ja_marcada') {
    return { ok: false, jaResolvida: true, mensagem: 'Já tinha sido marcada.' }
  }
  return { ok: false, jaResolvida: true, mensagem: 'Esta linha não existe mais.' }
}
