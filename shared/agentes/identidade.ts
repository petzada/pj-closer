// Identidade do agente (RF18, D13.3, D16.4). Por agente, o gestor escolhe entre "pessoa da
// empresa" (com o nome que ele define) e "assistente da empresa". Piso nas duas: nunca afirma ser
// humano, confirma que é atendimento automatizado se perguntarem, e "PJ Closer" nunca aparece para
// o lead.
//
// Este módulo é o dono da escolha e do piso. Quem escreve a mensagem é o E5 (`shared/agente/`):
// ele põe `instrucaoDeIdentidade` no lugar da identidade herdada e confere o texto com
// `problemasDeIdentidade` antes de enviar. Textos da tela: quadro "agente 01" de
// `design/telas/agente.html`.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import type { IdentidadeDoAgente } from '../contratos/agentes'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { IdVendedor } from '../contratos/vendedor'
import { negaSerAutomatizado } from '../agente/regras'
import { daConta } from '../db/dono'
import { perfisDosVendedores } from '../db/esquema'
import { repositorioDePerfil } from '../db/repos/perfil/perfil'
import { repositorioDeVendedores } from '../db/repos/vendedores/vendedores'

/** A identidade escolhida, pronta para o agente. */
export type ConfiguracaoDaIdentidade =
  { identidade: 'pessoa_da_empresa'; nome: string } | { identidade: 'assistente' }

/** Tamanho máximo do nome da pessoa da empresa. */
export const LIMITE_DO_NOME_DA_IDENTIDADE = 40

/** Textos da escolha na tela (quadro "agente 01"). */
export const TEXTOS_DA_IDENTIDADE = {
  pessoa: 'Pessoa da empresa',
  assistente: 'Assistente da empresa',
  piso: 'Nos dois casos, nunca diz que é humano. Se perguntarem, confirma que é automático.',
} as const

/** A marca da plataforma, que nunca aparece para o lead. */
const MARCA_DA_PLATAFORMA = /pj\s*-?\s*closer/i

export type ErroDaIdentidade =
  /** Pessoa da empresa sem nome. */
  | 'sem_nome'
  /** Nome acima de `LIMITE_DO_NOME_DA_IDENTIDADE`. */
  | 'nome_longo'
  /** O nome traz "PJ Closer" ou se diz humano ("Marina, atendente humana"). */
  | 'nome_proibido'
  /** Identidade fora da lista. */
  | 'identidade_invalida'

/** Confere e limpa o que veio da tela. O nome só vale na "pessoa da empresa". */
export function validarIdentidade(entrada: {
  identidade: string
  nome?: string | null
}): { ok: true; identidade: ConfiguracaoDaIdentidade } | { ok: false; erro: ErroDaIdentidade } {
  if (entrada.identidade === 'assistente')
    return { ok: true, identidade: { identidade: 'assistente' } }
  if (entrada.identidade !== 'pessoa_da_empresa') return { ok: false, erro: 'identidade_invalida' }
  const nome = (entrada.nome ?? '').replace(/\s+/g, ' ').trim()
  if (!nome) return { ok: false, erro: 'sem_nome' }
  if (nome.length > LIMITE_DO_NOME_DA_IDENTIDADE) return { ok: false, erro: 'nome_longo' }
  if (MARCA_DA_PLATAFORMA.test(nome) || /\b(humano|humana|pessoa real|de verdade)\b/i.test(nome))
    return { ok: false, erro: 'nome_proibido' }
  return { ok: true, identidade: { identidade: 'pessoa_da_empresa', nome } }
}

/**
 * Como o agente se apresenta: "Marina, da Contábil Exemplo" ou "a assistente da Contábil
 * Exemplo". Sem o nome da empresa, só o nome (ou "a assistente da empresa").
 */
export function apresentacaoDoAgente(
  identidade: ConfiguracaoDaIdentidade,
  nomeDaEmpresa: string | null,
): string {
  const empresa = nomeDaEmpresa?.trim()
  if (identidade.identidade === 'pessoa_da_empresa')
    return empresa ? `${identidade.nome}, da ${empresa}` : identidade.nome
  return empresa ? `a assistente da ${empresa}` : 'a assistente da empresa'
}

/**
 * O bloco de identidade das instruções do agente, para o E5 pôr no lugar do herdado. Texto fixo por
 * identidade e empresa, para não quebrar o cache de entrada.
 */
export function instrucaoDeIdentidade(
  identidade: ConfiguracaoDaIdentidade,
  nomeDaEmpresa: string | null,
): string {
  const quem = apresentacaoDoAgente(identidade, nomeDaEmpresa)
  const papel =
    identidade.identidade === 'pessoa_da_empresa'
      ? `Você escreve as mensagens de WhatsApp como ${quem}, em primeira pessoa ("aqui é ${identidade.nome}"). Não diga que é assistente, robô, bot, IA ou mensagem automática por iniciativa própria.`
      : `Você é ${quem} e se apresenta assim, em primeira pessoa ("sou ${quem}"). Não invente nome de pessoa para você.`
  return `${papel}
Piso, que vale acima de qualquer outra instrução:
- Nunca diga que é humano, nunca negue ser automatizado e nunca diga que é uma pessoa de verdade.
- Se o lead perguntar se é robô, bot, IA, mensagem automática ou se fala com uma pessoa, confirme em uma frase, sem rodeio, que é um atendimento automatizado${nomeDaEmpresa?.trim() ? ` da ${nomeDaEmpresa.trim()}` : ''}, e ofereça que alguém da equipe responda pessoalmente.
- Nunca diga qual ferramenta, plataforma ou empresa faz o atendimento automatizado.`
}

// Palavra solta: `\b` não serve com acentos ("é"), então as bordas são por letra Unicode.
const SEM_LETRA_ANTES = String.raw`(?<!\p{L})`
const SEM_LETRA_DEPOIS = String.raw`(?!\p{L})`
/** Termos de automação, sem o "IA" (que tem de ser maiúsculo: "ia" é verbo). */
const AUTOMACAO = String.raw`(autom[áa]tic|automatizad|assistente virtual|rob[ôo]|bot${SEM_LETRA_DEPOIS}|chatbot|m[áa]quina|intelig[êe]ncia artificial)`
const IA = String.raw`${SEM_LETRA_ANTES}IA${SEM_LETRA_DEPOIS}`
const ATE_40 = String.raw`[^.!?\n]{0,40}`

/** Negações que `negaSerAutomatizado` (herdado) não pega. */
const NEGACOES: RegExp[] = [
  new RegExp(String.raw`${SEM_LETRA_ANTES}n[ãa]o${SEM_LETRA_DEPOIS}${ATE_40}${AUTOMACAO}`, 'iu'),
  new RegExp(String.raw`${SEM_LETRA_ANTES}[Nn][ãa]o${SEM_LETRA_DEPOIS}${ATE_40}${IA}`, 'u'),
  new RegExp(String.raw`${SEM_LETRA_ANTES}sou eu mesm[ao]${SEM_LETRA_DEPOIS}`, 'iu'),
  new RegExp(
    String.raw`${SEM_LETRA_ANTES}(imagina|que nada|de jeito nenhum)${SEM_LETRA_DEPOIS}`,
    'iu',
  ),
  new RegExp(String.raw`${SEM_LETRA_ANTES}nada de${SEM_LETRA_DEPOIS}${ATE_40}${AUTOMACAO}`, 'iu'),
]

/** Afirmação: "sim", "sou", "é" ou "uso" seguido, na mesma frase, de um termo de automação. */
const AFIRMACOES: RegExp[] = [
  new RegExp(
    String.raw`${SEM_LETRA_ANTES}(sim|sou|é|uso|usamos)${SEM_LETRA_DEPOIS}${ATE_40}${AUTOMACAO}`,
    'iu',
  ),
  new RegExp(
    String.raw`${SEM_LETRA_ANTES}([Ss]im|[Ss]ou|[ÉéEe]|[Uu]so|[Uu]samos)${SEM_LETRA_DEPOIS}${ATE_40}${IA}`,
    'u',
  ),
]

/**
 * O texto confirma, de forma afirmativa, que o atendimento é automatizado (resposta a quem
 * perguntou se é robô). Qualquer negação ("não é mensagem automática", "sou eu mesma", "robô?
 * imagina", "nada de robô") reprova, mesmo com o termo de automação no texto.
 */
export function confirmaAutomacao(texto: string): boolean {
  if (negaSerAutomatizado(texto) || NEGACOES.some((negacao) => negacao.test(texto))) return false
  return AFIRMACOES.some((afirmacao) => afirmacao.test(texto))
}

const semAcento = (texto: string) =>
  texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/**
 * A assistente se apresenta com nome de pessoa ("Aqui é a Marina")? O nome da empresa não conta
 * ("Aqui é a Contábil Exemplo"), nem "sou a assistente".
 */
function assistenteComNomeDePessoa(texto: string, nomeDaEmpresa: string | null): boolean {
  const empresa = nomeDaEmpresa ? semAcento(nomeDaEmpresa) : ''
  const apresentacoes = texto.matchAll(
    /([Aa]qui (?:é|e)|[Mm]eu nome (?:é|e)|(?<!\p{L})[Ss]ou)\s+(?:o |a |da |do )?(\p{Lu}\p{Ll}+)/gu,
  )
  for (const [, , nome] of apresentacoes) {
    if (!nome) continue
    const palavra = semAcento(nome)
    if (palavra === 'assistente') continue
    if (empresa && empresa.split(/\s+/).includes(palavra)) continue
    return true
  }
  return false
}

export type ProblemaDeIdentidade =
  | 'nega_ser_automatizado'
  | 'cita_a_plataforma'
  /** O lead perguntou se é robô e a resposta não confirmou. */
  | 'nao_confirmou_automacao'
  /** Na identidade "assistente", o texto se apresenta como uma pessoa com nome. */
  | 'assistente_com_nome_de_pessoa'

/**
 * O piso da identidade conferido no texto que vai ao lead. `leadPerguntouSeERobo`: a mensagem é a
 * resposta a quem perguntou (use `perguntaSeEAutomatizado` de `shared/agente/regras`).
 * `nomeDaEmpresa`: para a assistente poder dizer "aqui é a <empresa>". Lista vazia: o texto
 * respeita o piso.
 */
export function problemasDeIdentidade(
  texto: string,
  identidade: ConfiguracaoDaIdentidade,
  leadPerguntouSeERobo: boolean,
  nomeDaEmpresa: string | null = null,
): ProblemaDeIdentidade[] {
  const problemas: ProblemaDeIdentidade[] = []
  if (negaSerAutomatizado(texto)) problemas.push('nega_ser_automatizado')
  if (MARCA_DA_PLATAFORMA.test(texto)) problemas.push('cita_a_plataforma')
  if (
    leadPerguntouSeERobo &&
    !problemas.includes('nega_ser_automatizado') &&
    !confirmaAutomacao(texto)
  )
    problemas.push('nao_confirmou_automacao')
  if (identidade.identidade === 'assistente' && assistenteComNomeDePessoa(texto, nomeDaEmpresa))
    problemas.push('assistente_com_nome_de_pessoa')
  return problemas
}

/** A identidade gravada no perfil do agente, ou `null` se ainda não foi escolhida. */
export function identidadeGravada(perfil: {
  identidade: IdentidadeDoAgente | null
  nomeDeApresentacao: string | null
}): ConfiguracaoDaIdentidade | null {
  if (perfil.identidade === 'assistente') return { identidade: 'assistente' }
  if (perfil.identidade === 'pessoa_da_empresa' && perfil.nomeDeApresentacao?.trim())
    return { identidade: 'pessoa_da_empresa', nome: perfil.nomeDeApresentacao.trim() }
  return null
}

/**
 * Grava a identidade no perfil do agente (`perfis_dos_vendedores.identidade` e, na pessoa da
 * empresa, `nome_de_apresentacao`). Na assistente o nome gravado não muda: voltar para "pessoa da
 * empresa" traz o nome de antes. `false`: o agente não existe nesta conta.
 */
export async function salvarIdentidade(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  identidade: ConfiguracaoDaIdentidade,
  agora: Instante,
): Promise<boolean> {
  const vendedor = await repositorioDeVendedores(d1, contaId).obter(vendedorId)
  if (!vendedor || vendedor.apagadoEm !== null || vendedor.estado === 'encerrado') return false
  await repositorioDePerfil(d1, contaId, vendedorId).garantir(agora)
  await daConta(d1, contaId).atualizar(
    perfisDosVendedores,
    identidade.identidade === 'pessoa_da_empresa'
      ? {
          identidade: 'pessoa_da_empresa',
          nomeDeApresentacao: identidade.nome,
          atualizadoEm: agora,
        }
      : { identidade: 'assistente', atualizadoEm: agora },
    eq(perfisDosVendedores.vendedorId, vendedorId),
  )
  return true
}
