// Job `verificar` do receita.yml (runner do GitHub, ambiente `producao`, só leitura): há mês novo
// na Receita? Compara o mês mais novo publicado (e completo) com o último carregado com sucesso em
// produção. Grava `processar`, `mes` e `alvos` no GITHUB_OUTPUT. A lista da Receita vem pronta do
// job `listar` (VPS), em LISTA: o servidor da Receita não responde aos runners do GitHub.
//
// Variáveis: LISTA (JSON do `listar.ts`), FORCAR (`true` processa mesmo sem mês novo), MES (força um mês `AAAA-MM`), ALVO
// (`dev`, `producao` ou `ambos`; o agendamento usa `ambos`).
//
//   pnpm exec tsx scripts/receita/verificar.ts
import { appendFileSync } from 'node:fs'
import { mesNovo, type SituacaoDoMes } from '../../shared/receita/carga/webdav'
import { type Alvo, consultar } from './wrangler'

interface ListaDaReceita {
  publicados: string[]
  situacoes: Record<string, SituacaoDoMes>
}

function lerLista(): ListaDaReceita {
  const bruto = process.env.LISTA?.trim()
  if (!bruto) throw new Error('LISTA vazia: o job listar (VPS) não entregou a lista da Receita.')
  return JSON.parse(bruto) as ListaDaReceita
}

function semTabelaVazio<T>(consulta: () => T[]): T[] {
  try {
    return consulta()
  } catch (erro) {
    if (/no such table: cargas/.test((erro as Error).message)) return []
    throw erro
  }
}

function saida(valores: Record<string, string>) {
  const linhas = Object.entries(valores).map(([k, v]) => `${k}=${v}`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${linhas.join('\n')}\n`)
  console.log(linhas.join('\n'))
}

function resumo(texto: string) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${texto}\n`)
  console.log(texto)
}

async function principal() {
  const forcar = process.env.FORCAR === 'true'
  const alvo = process.env.ALVO || 'ambos'
  if (!['dev', 'producao', 'ambos'].includes(alvo)) throw new Error(`ALVO inválido: ${alvo}`)
  const alvos: Alvo[] = alvo === 'ambos' ? ['producao', 'dev'] : [alvo as Alvo]
  const pedido = process.env.MES?.trim() || null
  if (pedido && !/^[0-9]{4}-[0-9]{2}$/.test(pedido)) throw new Error('MES deve ser AAAA-MM.')

  const lista = lerLista()
  const publicados = lista.publicados
  // Banco de produção ainda sem as migrations (antes do primeiro deploy ou da primeira carga, que
  // as aplica): nenhuma carga ainda.
  const [ultimo] = semTabelaVazio(() =>
    consultar<{ mes: string }>(
      'producao',
      "SELECT mes FROM cargas WHERE resultado = 'ok' ORDER BY inicio_em DESC LIMIT 1",
    ),
  )
  const ultimoCarregado = ultimo?.mes ?? null
  resumo(
    `Receita: ${publicados.length} meses publicados, o mais novo ${publicados.at(-1) ?? '-'}. Último carregado em produção: ${ultimoCarregado ?? 'nenhum'}.`,
  )

  const mes =
    pedido ?? (forcar ? (publicados.at(-1) ?? null) : mesNovo(publicados, ultimoCarregado))
  if (!mes) {
    resumo('Sem mês novo: nada a processar.')
    return saida({ processar: 'false', mes: '', alvos: '[]' })
  }
  if (!publicados.includes(mes)) throw new Error(`O mês ${mes} não está publicado na Receita.`)
  const situacao = lista.situacoes[mes]
  if (!situacao) throw new Error(`O job listar não conferiu o mês ${mes}.`)
  if (!situacao.completo) {
    // A pasta ainda está subindo: tenta de novo no dia seguinte, sem aviso.
    resumo(`Mês ${mes} ainda incompleto (${situacao.motivo}). Fica para a próxima execução.`)
    return saida({ processar: 'false', mes: '', alvos: '[]' })
  }
  resumo(
    `Processar ${mes} para ${alvos.join(' e ')}${forcar || pedido ? ' (disparo forçado)' : ''}.`,
  )
  saida({ processar: 'true', mes, alvos: JSON.stringify(alvos) })
}

principal().catch((erro) => {
  console.error(`Falha na verificação: ${(erro as Error).message}`)
  process.exit(1)
})
