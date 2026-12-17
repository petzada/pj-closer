// Supressão antes de abordar (RF13), numa consulta por fonte:
// - global, entre as contas do PJ Closer: o número na lista de bloqueio (`bloqueios`: recusa, pedido
//   de parar, remoção) e o CNPJ em `cnpjs_suprimidos` (pedido de parar ou de apagamento). Quem pediu
//   para sair numa conta não é abordado por nenhuma, nem por outro telefone da mesma empresa. Não
//   vale com o Garimpo (D17.2): é só o banco do PJ Closer.
// - da conta: as empresas ocultas (excluídas à mão e clientes atuais importados), pelo telefone, pelo
//   `lugar_id` ou pelo CNPJ.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../contratos/conta'
import { lugarIdDaReceita } from '../../../contratos/receita'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { cnpjsSuprimidosEntre } from '../protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios } from '../protecao/protecao'
import { cnpjsOcultosDaConta } from './ocultas'

export interface EmpresaCandidata {
  telefone: string | null
  cnpj?: string | null
  lugarId?: string | null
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
  const telefones = candidatas.flatMap((c) => (c.telefone ? [c.telefone] : []))
  const cnpjs = candidatas.flatMap((c) => (c.cnpj ? [c.cnpj] : []))
  const [bloqueados, suprimidos, cnpjsOcultos] = await Promise.all([
    telefones.length > 0
      ? repositorioDeBloqueios(d1).bloqueados(telefones)
      : Promise.resolve(new Set<string>()),
    cnpjs.length > 0 ? cnpjsSuprimidosEntre(d1, cnpjs) : Promise.resolve(new Set<string>()),
    cnpjs.length > 0
      ? cnpjsOcultosDaConta(d1, contaId).then((lista) => new Set(lista))
      : Promise.resolve(new Set<string>()),
  ])
  const livres = candidatas.filter(
    (c) =>
      !(c.telefone && bloqueados.has(c.telefone)) &&
      !(c.cnpj && (suprimidos.has(c.cnpj) || cnpjsOcultos.has(c.cnpj))),
  )
  // As ocultas por telefone ou lugar (o CNPJ também vale como `receita:<cnpj>`).
  const ocultos = repositorioDeOcultos(d1, contaId)
  const comLugar = livres.map((c) => ({
    candidata: c,
    telefone: c.telefone,
    lugarId: c.lugarId ?? (c.cnpj ? lugarIdDaReceita(c.cnpj) : null),
  }))
  return (await ocultos.filtrarCandidatos(comLugar)).map((c) => c.candidata)
}
