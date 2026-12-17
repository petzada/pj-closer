// Tratadores da leitura do site e do perfil gerado (RF4, E2.1; `design/telas/onboarding.html`,
// quadros 02, 03, 09 e 10). Os `route.ts` só conferem a sessão; os testes chamam direto, com o D1
// em memória, o `fetch` e o modelo simulados. O `contaId` sai sempre da sessão.
//
// POST /api/onboarding/site `{ site }` ou `{ oferta, clientes }` (as perguntas curtas, quando o site
//   não serve) → 200 `PerfilNaTela`. Erro `{ erro, codigo }`, com `codigo` em
//   `MotivoDaRecusaDaMontagem`: 409 sem CNPJ ou já concluído; 422 site inválido, site ilegível ou
//   respostas inválidas; 429 teto do dia; 503 IA fora ou sem a chave do IP.
// GET /api/onboarding/proposta → 200 `PerfilNaTela` (`proposta` `null` antes da leitura).
// PUT /api/onboarding/proposta `PropostaDoPerfil` ("Está certo") → 200 `PerfilNaTela`; 409 sem
//   proposta ou já concluído; 422 com o primeiro problema.
import { z } from 'zod'
import { MAXIMO_DE_TEMAS_PROIBIDOS } from '@shared/agente/temas-proibidos'
import { PORTES_DA_RECEITA } from '@shared/contratos/receita'
import {
  confirmarPerfil,
  montarPerfil,
  type DependenciasDaMontagem,
  type MotivoDaRecusaDaMontagem,
} from '@shared/onboarding/montagem'
import { repositorioDoPerfilProposto } from '@shared/onboarding/perfil-proposto'
import { PLAYBOOKS } from '@shared/onboarding/playbooks'
import { ALCANCES, type PropostaDoPerfil } from '@shared/onboarding/proposta'
import type { Sessao } from '@/lib/sessao'
import { dependenciasDaSessao } from './dependencias'
import { erroComCodigo, lerCorpo } from './http'

/** O que a tela recebe. */
export interface PerfilNaTela {
  site: string | null
  proposta: PropostaDoPerfil | null
}

const STATUS_DA_RECUSA: Record<MotivoDaRecusaDaMontagem, number> = {
  sem_cnpj: 409,
  concluido: 409,
  site_invalido: 422,
  site_ilegivel: 422,
  respostas_invalidas: 422,
  ia_falhou: 503,
  teto: 429,
  sem_chave: 503,
}

/** As dependências da sessão, com o IP do pedido e a chave do HMAC do IP. */
export function dependenciasDaMontagem(
  requisicao: Request,
  sessao: Sessao,
): DependenciasDaMontagem {
  const base = dependenciasDaSessao(sessao)
  return {
    d1: base.d1,
    contaId: base.contaId,
    agora: base.agora,
    modelo: base.modelo,
    receita: base.receita,
    ip: requisicao.headers.get('cf-connecting-ip') ?? 'sem-ip',
    chaveDoIp: sessao.ambiente.CHAVE_DO_IP,
  }
}

const CORPO_DA_MONTAGEM = z.union([
  z.object({ site: z.string({ error: 'Cole o endereço do site.' }).trim().min(1).max(300) }),
  z.object({
    oferta: z.string().trim().max(400),
    clientes: z.string().trim().max(400),
  }),
])

const SEM_CACHE = { headers: { 'Cache-Control': 'no-store' } }

async function perfilNaTela(dependencias: DependenciasDaMontagem): Promise<PerfilNaTela> {
  const { site, proposta } = await repositorioDoPerfilProposto(
    dependencias.d1,
    dependencias.contaId,
  ).obter()
  return { site, proposta }
}

export async function montarPerfilPeloSite(
  requisicao: Request,
  dependencias: DependenciasDaMontagem,
): Promise<Response> {
  const lido = await lerCorpo(requisicao, CORPO_DA_MONTAGEM)
  if (!lido.ok) return lido.resposta
  const pedido =
    'site' in lido.dados
      ? ({ tipo: 'site', site: lido.dados.site } as const)
      : ({ tipo: 'respostas', ...lido.dados } as const)
  const resultado = await montarPerfil(dependencias, pedido)
  if (!resultado.ok) {
    return erroComCodigo(STATUS_DA_RECUSA[resultado.motivo], resultado.motivo, resultado.mensagem)
  }
  return Response.json(await perfilNaTela(dependencias), SEM_CACHE)
}

export async function lerPerfilProposto(dependencias: DependenciasDaMontagem): Promise<Response> {
  return Response.json(await perfilNaTela(dependencias), SEM_CACHE)
}

const CORPO_DA_PROPOSTA = z.object({
  oferta: z.string().max(600),
  setor: z.string().max(120),
  playbook: z.enum(PLAYBOOKS, { error: 'Escolha o setor da lista.' }),
  quemAbordar: z.string().max(160),
  portes: z.array(z.enum(PORTES_DA_RECEITA)).max(PORTES_DA_RECEITA.length),
  alcance: z.enum(ALCANCES, { error: 'Escolha até onde abordar.' }),
  perguntas: z
    .array(z.object({ pergunta: z.string().max(400), corte: z.string().max(400).nullable() }))
    .max(10),
  temasProibidos: z.array(z.string().max(200)).max(MAXIMO_DE_TEMAS_PROIBIDOS + 5),
})

export async function confirmarPerfilProposto(
  requisicao: Request,
  dependencias: DependenciasDaMontagem,
): Promise<Response> {
  const lido = await lerCorpo(requisicao, CORPO_DA_PROPOSTA)
  if (!lido.ok) return lido.resposta
  const resultado = await confirmarPerfil(dependencias, lido.dados)
  if (!resultado.ok) {
    return erroComCodigo(
      resultado.motivo === 'invalida' ? 422 : 409,
      resultado.motivo,
      resultado.mensagem,
    )
  }
  return Response.json(await perfilNaTela(dependencias), SEM_CACHE)
}
