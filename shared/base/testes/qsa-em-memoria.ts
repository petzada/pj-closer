// Só para testes: dublê em memória da leitura do QSA (`QsaDaBase`), até a tabela de sócios chegar à
// base da Receita pela issue `serial` (ver `../decisor.ts`). Conta as leituras, para o teste
// conferir que a lista toda sai numa ida só.
import type { QsaDaBase, SocioDoQsa } from '../decisor'

export function qsaEmMemoria(
  porCnpj: Record<string, SocioDoQsa[]>,
): QsaDaBase & { leituras: string[][] } {
  const leituras: string[][] = []
  return {
    leituras,
    async sociosPorCnpjs(cnpjs) {
      leituras.push([...cnpjs])
      return new Map(
        cnpjs.flatMap((cnpj) => (porCnpj[cnpj] ? [[cnpj, structuredClone(porCnpj[cnpj])]] : [])),
      )
    },
  }
}
