// Só para testes: dublê da contagem de contatos na base (`ContagemDeContatosNaBase`), até a base da
// Receita própria (issue `serial` #113) ter índice por telefone e e-mail.
import type { ContagemDeContatosNaBase } from '../contador'

export function contagemEmMemoria(dados: {
  telefones?: Record<string, number>
  emails?: Record<string, number>
}): ContagemDeContatosNaBase {
  const ler = (fonte: Record<string, number> | undefined, chaves: string[]) =>
    new Map(chaves.flatMap((chave) => (fonte?.[chave] ? [[chave, fonte[chave]] as const] : [])))
  return {
    async empresasPorTelefone(telefones) {
      return ler(dados.telefones, telefones)
    },
    async empresasPorEmail(emails) {
      return ler(dados.emails, emails)
    },
  }
}
