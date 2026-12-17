// Supressão antes de abordar (RF13), numa consulta por fonte:
// - global, entre as contas do PJ Closer: o número na lista de bloqueio (`bloqueios`: recusa, pedido
//   de parar, remoção) e o CNPJ em `cnpjs_suprimidos` (pedido de parar ou de apagamento). Quem pediu
//   para sair numa conta não é abordado por nenhuma, nem por outro telefone da mesma empresa. Não
//   vale com o Garimpo (D17.2): é só o banco do PJ Closer.
// - da conta: as empresas ocultas (excluídas à mão e clientes atuais importados), pelo telefone, pelo
//   `lugar_id`, pelo CNPJ ou, quando a candidata tem, pelo e-mail.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../contratos/conta'
import { lugarIdDaReceita } from '../../../contratos/receita'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { cnpjsSuprimidosEntre } from '../protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios } from '../protecao/protecao'
import { cnpjsOcultosEntre } from './ocultas'

/** CNPJ só com dígitos e letras, em maiúsculas (como é gravado), ou `null`. */
function cnpjDaChave(cnpj: string | null | undefined): string | null {
  return cnpj?.toUpperCase().replace(/[^0-9A-Z]/g, '') || null
}

export interface EmpresaCandidata {
  telefone: string | null
  cnpj?: string | null
  lugarId?: string | null
  /** Comparado sem caixa com o e-mail dos clientes atuais da conta. */
  email?: string | null
}

/**
 * Tira da lista as empresas que a conta não pode abordar: suprimidas para todas as contas ou
 * ocultas nesta. Mantém a ordem e os demais campos.
 */
export async function semSuprimidas<T extends EmpresaCandidata>(
  d1: D1Database,
  contaId: IdConta,
  candidatas: T[],
): Promise<T[]> {
  if (candidatas.length === 0) return candidatas
  const comChaves = candidatas.map((candidata) => ({
    candidata,
    telefone: candidata.telefone,
    cnpj: cnpjDaChave(candidata.cnpj),
  }))
  const telefones = comChaves.flatMap((c) => (c.telefone ? [c.telefone] : []))
  const cnpjs = comChaves.flatMap((c) => (c.cnpj ? [c.cnpj] : []))
  const [bloqueados, suprimidos, cnpjsOcultos] = await Promise.all([
    telefones.length > 0
      ? repositorioDeBloqueios(d1).bloqueados(telefones)
      : Promise.resolve(new Set<string>()),
    cnpjs.length > 0 ? cnpjsSuprimidosEntre(d1, cnpjs) : Promise.resolve(new Set<string>()),
    cnpjs.length > 0 ? cnpjsOcultosEntre(d1, contaId, cnpjs) : Promise.resolve(new Set<string>()),
  ])
  const livres = comChaves.filter(
    (c) =>
      !(c.telefone && bloqueados.has(c.telefone)) &&
      !(c.cnpj && (suprimidos.has(c.cnpj) || cnpjsOcultos.has(c.cnpj))),
  )
  // As ocultas por telefone ou lugar (o CNPJ também vale como `receita:<cnpj>`).
  const ocultos = repositorioDeOcultos(d1, contaId)
  const comLugar = livres.map(({ candidata, telefone, cnpj }) => ({
    candidata,
    telefone,
    lugarId: candidata.lugarId ?? (cnpj ? lugarIdDaReceita(cnpj) : null),
    email: candidata.email ?? null,
  }))
  return (await ocultos.filtrarCandidatos(comLugar)).map((c) => c.candidata)
}
