// Job `listar` do receita.yml (VPS, `vps-leve`, sem ambiente e sem segredo): lista os meses
// publicados na Receita e a situação dos mais novos. Roda na VPS porque o servidor da Receita não
// responde aos runners do GitHub (conexão recusada fora do Brasil, medido em 30/11/2026). O
// `verificar` (runner do GitHub, `producao`) recebe esta lista e só consulta `cargas`.
//
// Grava `lista` no GITHUB_OUTPUT: JSON com `publicados` e `situacoes` (por mês).
//
//   MES=2026-11 node --experimental-strip-types scripts/receita/listar.ts
import { appendFileSync } from 'node:fs'
import {
  COMPARTILHAMENTO_DA_RECEITA,
  CORPO_DO_PROPFIND,
  lerPropfind,
  mesesPublicados,
  PASTA_DO_CNPJ,
  situacaoDoMes,
  type SituacaoDoMes,
  WEBDAV_DA_RECEITA,
} from '../../shared/receita/carga/webdav.ts'

const AUTORIZACAO = `Basic ${Buffer.from(`${COMPARTILHAMENTO_DA_RECEITA}:`).toString('base64')}`

/** Quantos meses mais novos têm a situação conferida (o mês novo é sempre um dos últimos). */
const MESES_CONFERIDOS = 2

async function listar(caminho: string) {
  const resposta = await fetch(`${WEBDAV_DA_RECEITA}/${caminho}/`, {
    method: 'PROPFIND',
    headers: { authorization: AUTORIZACAO, depth: '1', 'content-type': 'application/xml' },
    body: CORPO_DO_PROPFIND,
  })
  if (resposta.status !== 207) {
    throw new Error(
      `A Receita respondeu ${resposta.status} ao listar ${caminho}. O endereço mudou?`,
    )
  }
  return lerPropfind(await resposta.text())
}

async function principal() {
  const pedido = process.env.MES?.trim() || null
  const publicados = mesesPublicados(await listar(PASTA_DO_CNPJ))
  const conferir = new Set(publicados.slice(-MESES_CONFERIDOS))
  if (pedido && publicados.includes(pedido)) conferir.add(pedido)
  const situacoes: Record<string, SituacaoDoMes> = {}
  for (const mes of conferir) {
    situacoes[mes] = situacaoDoMes(await listar(`${PASTA_DO_CNPJ}/${mes}`), Date.now())
  }
  const lista = JSON.stringify({ publicados, situacoes })
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `lista=${lista}\n`)
  console.log(lista)
}

principal().catch((erro) => {
  console.error(`Falha ao listar a Receita: ${(erro as Error).message}`)
  process.exit(1)
})
