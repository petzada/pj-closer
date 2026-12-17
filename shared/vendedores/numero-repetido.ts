// Um número, um vendedor (decisões, seção 16): o mesmo número vivo em dois vendedores da mesma
// conta é recusado na conferência. Sai sempre a conexão MAIS NOVA da dupla (a que conectou por
// último), nunca a antiga: o principal que só reconecta o número de sempre não perde a conexão
// para um adicional que pegou o mesmo chip. A conexão desfeita sai do provedor e fica removida com
// o motivo `numero_de_outro_vendedor`, que a tela do número explica (é o aviso à pessoa). Entre
// contas diferentes, nada muda. Repetir é inofensivo: a conexão removida não volta a ser conferida.
//
// Todo caminho que grava o número de uma conexão chama `desfazerNumeroRepetido` logo depois: o
// aviso de conectada (motor), a situação do número e o QR code (interface), a rotina de instâncias
// paradas e o evento `conexao.mudou` do monitor de saúde (rede de segurança, quando o número chega
// depois do aviso de conectada).
import type { D1Database } from '@cloudflare/workers-types'
import {
  MOTIVO_NUMERO_DE_OUTRO_VENDEDOR,
  repositorioDeConexoes,
  type Conexao,
} from '../db/repos/conexoes/conexoes'
import { mesmoNumero } from '../whatsapp/numero'

/** Desde quando a conexão está aberta: a primeira conexão dela, ou a criação. */
function desde(conexao: Pick<Conexao, 'conectadaEm' | 'criadoEm'>): number {
  return conexao.conectadaEm ?? conexao.criadoEm
}

/** A mais nova de duas conexões: a que conectou por último (empate: criada por último, id). */
export function aMaisNova(a: Conexao, b: Conexao): Conexao {
  if (desde(a) !== desde(b)) return desde(a) > desde(b) ? a : b
  if (a.criadoEm !== b.criadoEm) return a.criadoEm > b.criadoEm ? a : b
  return a.id > b.id ? a : b
}

/**
 * Confere o número da conexão contra as conexões vivas dos outros vendedores da conta e desfaz a
 * mais nova da dupla. `remover` tira a instância do provedor (se falhar, lança e nada é marcado: a
 * próxima conferência tenta de novo). `true` só quando a conexão conferida foi a desfeita (quem
 * chamou para de tratá-la); `false` quando não há repetição ou quando saiu a outra.
 */
export async function desfazerNumeroRepetido(
  d1: D1Database,
  conexao: Conexao,
  remover: (instancia: string) => Promise<void>,
  agora: number,
): Promise<boolean> {
  if (!conexao.numero || conexao.removidaEm !== null) return false
  const vendedorId = conexao.vendedorId
  const numero = conexao.numero
  const vivas = await repositorioDeConexoes(d1, conexao.contaId, vendedorId).vivasDaConta()
  const repetida = vivas.find(
    (outra) =>
      outra.id !== conexao.id &&
      outra.numero !== null &&
      outra.vendedorId !== vendedorId &&
      mesmoNumero(outra.numero, numero),
  )
  if (!repetida) return false
  const desfeita = aMaisNova(conexao, repetida)
  const vendedorDaDesfeita = desfeita.vendedorId
  console.error('vendedores: número já conectado em outro vendedor da conta; conexão desfeita', {
    evento: 'numero_repetido_entre_vendedores',
    contaId: conexao.contaId,
    vendedorId: vendedorDaDesfeita,
    conexaoId: desfeita.id,
    mantida: desfeita.id === conexao.id ? repetida.id : conexao.id,
  })
  await remover(desfeita.instancia)
  await repositorioDeConexoes(d1, conexao.contaId, vendedorDaDesfeita).marcarRemovida(
    desfeita.id,
    agora,
    MOTIVO_NUMERO_DE_OUTRO_VENDEDOR,
  )
  return desfeita.id === conexao.id
}
