// Carrega as variáveis de `.dev.vars` (na raiz do repositório) no processo da bancada, sem
// imprimir nenhum valor. Variáveis já definidas no ambiente têm prioridade.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function carregarDevVars(arquivo = resolve(process.cwd(), '.dev.vars')): string[] {
  if (!existsSync(arquivo)) return []
  const carregadas: string[] = []
  for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const casou = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(linha)
    if (!casou) continue
    const [, nome, bruto] = casou
    let valor = bruto.trim()
    if (
      (valor.startsWith('"') && valor.endsWith('"')) ||
      (valor.startsWith("'") && valor.endsWith("'"))
    ) {
      valor = valor.slice(1, -1)
    }
    if (process.env[nome] === undefined && valor) {
      process.env[nome] = valor
      carregadas.push(nome)
    }
  }
  return carregadas
}
