// O ICP do agente (`IcpDoAgente`, RF4, RF5, RF9) a partir da proposta do onboarding: as atividades
// sugeridas para "quem abordar", os portes e o alcance em volta da cidade da conta. O E2.2 mostra o
// total e a amostra e deixa a pessoa ajustar os filtros; aqui só nasce o primeiro ICP.
import { icpPadrao } from '../base/filtros'
import type { IcpDoAgente } from '../contratos/agentes'
import type { Municipio, PorteDaReceita } from '../contratos/receita'
import { PORTES_PADRAO, type Alcance } from './proposta'

/** Raio em volta da cidade da conta no alcance "cidade". */
export const RAIO_DA_CIDADE_KM = 50

export interface EntradaDoIcp {
  cnaes: string[]
  portes: PorteDaReceita[]
  alcance: Alcance
  /** A cidade da conta, do CNPJ. Sem ela, "cidade" vira o estado, e sem o estado, o Brasil. */
  municipio: Municipio | null
  uf: string | null
}

export function montarIcp(entrada: EntradaDoIcp): IcpDoAgente {
  const icp = icpPadrao([...new Set(entrada.cnaes)])
  icp.portes = entrada.portes.length > 0 ? [...entrada.portes] : [...PORTES_PADRAO]
  const uf = entrada.municipio?.uf ?? entrada.uf
  if (entrada.alcance === 'cidade' && entrada.municipio) {
    icp.regiao = {
      ufs: [],
      municipios: [entrada.municipio.codigo],
      raio: { municipio: entrada.municipio.codigo, km: RAIO_DA_CIDADE_KM },
    }
  } else if (entrada.alcance !== 'brasil' && uf) {
    icp.regiao = { ufs: [uf.toUpperCase()], municipios: [], raio: null }
  }
  return icp
}

/** O alcance de um ICP gravado, para a tela mostrar de volta. */
export function alcanceDoIcp(icp: IcpDoAgente): Alcance {
  if (icp.regiao.raio || icp.regiao.municipios.length > 0) return 'cidade'
  if (icp.regiao.ufs.length > 0) return 'estado'
  return 'brasil'
}
