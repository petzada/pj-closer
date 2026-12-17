// A montagem do perfil no onboarding (RF4, quadros 02 e 03): lê o site (ou recebe as respostas
// curtas quando o site não serve), pede a proposta à IA, monta o primeiro ICP e grava tudo no agente
// principal. Depois, a confirmação com as correções da pessoa. Com teto por conta e por IP antes do
// pagamento (`./tetos`) e dentro dos 60 segundos da seção 8: site 15 s, IA 30 s e atividades 10 s,
// com a consulta da cidade da conta correndo junto com a leitura do site.
import type { D1Database } from '@cloudflare/workers-types'
import { problemasDasPerguntasDeQualificacao } from '../agente/qualificacao'
import { problemasDosTemasProibidos } from '../agente/temas-proibidos'
import { lerCnpj } from '../conta/cnpj'
import { consultarCnpj } from '../conta/consulta-do-cnpj'
import type { ModeloDeIA } from '../contratos/ia'
import { PORTES_DA_RECEITA, type Municipio } from '../contratos/receita'
import { repositorioDoCnpjDaConta } from '../db/repos/conta/cnpj'
import { repositorioDeContas } from '../db/repos/contas/contas'
import { municipioPorNomeEUf } from '../db/repos/receita/base'
import { sugerirAtividades } from '../receita/busca/sugestao'
import { montarIcp } from './icp'
import { repositorioDoPerfilProposto } from './perfil-proposto'
import { ehPlaybook } from './playbooks'
import {
  ALCANCES,
  LIMITE_DA_OFERTA,
  LIMITE_DA_RESPOSTA_CURTA,
  LIMITE_DE_QUEM_ABORDAR,
  LIMITE_DO_SETOR,
  MINIMO_DA_OFERTA,
  proporPerfil,
  propostaDeReserva,
  type EmpresaDaProposta,
  type PropostaDoPerfil,
} from './proposta'
import { lerSite, normalizarSite } from './site'
import { consumirLeitura, consumirRedacao, devolverLeitura, type DependenciasDoTeto } from './tetos'

/** Quanto esperar as atividades (CNAE) sugeridas para "quem abordar". */
export const TEMPO_LIMITE_DAS_ATIVIDADES_MS = 10_000

export interface DependenciasDaMontagem extends DependenciasDoTeto {
  /** Lança se a IA não está configurada. */
  modelo(): ModeloDeIA
  /** Banco da Receita, só leitura: cidade e atividades. Ausente: ICP sem atividades. */
  receita?: D1Database
  /** Injetável nos testes (site e consulta do CNPJ; nunca a internet de verdade). */
  fetch?: typeof fetch
  /** Tempos-limite menores nos testes. */
  tempos?: { site?: number; ia?: number; atividades?: number }
}

export type PedidoDeMontagem =
  { tipo: 'site'; site: string } | { tipo: 'respostas'; oferta: string; clientes: string }

export const MOTIVOS_DA_RECUSA_DA_MONTAGEM = [
  'sem_cnpj',
  'concluido',
  'site_invalido',
  'site_ilegivel',
  'respostas_invalidas',
  'ia_falhou',
  'teto',
  'sem_chave',
] as const
export type MotivoDaRecusaDaMontagem = (typeof MOTIVOS_DA_RECUSA_DA_MONTAGEM)[number]

export type ResultadoDaMontagem =
  | { ok: true; proposta: PropostaDoPerfil }
  | { ok: false; motivo: MotivoDaRecusaDaMontagem; mensagem: string }

export const MENSAGEM_SEM_CNPJ = 'Informe o CNPJ da empresa antes de montar o perfil.'
export const MENSAGEM_CONCLUIDO = 'Seu perfil já foi montado. Ajuste na tela do agente.'
export const MENSAGEM_DO_SITE_INVALIDO =
  'Confira o endereço. Cole o site (exemplo.com.br) ou o Instagram (@perfil).'
export const MENSAGEM_DO_SITE_ILEGIVEL =
  'Não deu para ler seu site. Tente de novo ou preencha o perfil à mão.'
export const MENSAGEM_DA_IA =
  'Não deu para montar o perfil agora. Tente de novo ou preencha o perfil à mão.'
export const MENSAGEM_DAS_RESPOSTAS = 'Conte em poucas palavras o que vende e para quem.'

function recusa(motivo: MotivoDaRecusaDaMontagem, mensagem: string): ResultadoDaMontagem {
  return { ok: false, motivo, mensagem }
}

function comTempo<T>(promessa: Promise<T>, ms: number, reserva: T): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promessa,
    new Promise<T>((resolver) => {
      relogio = setTimeout(() => resolver(reserva), ms)
    }),
  ]).finally(() => clearTimeout(relogio))
}

interface CidadeDaConta extends EmpresaDaProposta {
  municipioDaReceita: Municipio | null
}

/** A empresa do CNPJ da conta: razão social, cidade e o município da Receita. Nunca lança. */
async function cidadeDaConta(dependencias: DependenciasDaMontagem): Promise<CidadeDaConta> {
  const vazia: CidadeDaConta = {
    razaoSocial: null,
    municipio: null,
    uf: null,
    municipioDaReceita: null,
  }
  try {
    const gravado = await repositorioDoCnpjDaConta(dependencias.d1, dependencias.contaId).obter()
    const cnpj = lerCnpj(gravado?.cnpj)
    if (!cnpj) return vazia
    const consulta = await consultarCnpj(
      { receita: dependencias.receita, fetch: dependencias.fetch },
      cnpj,
    )
    const empresa = consulta.situacao === 'ativa' ? consulta.empresa : null
    const municipioDaReceita =
      dependencias.receita && empresa?.municipio && empresa.uf
        ? await municipioPorNomeEUf(dependencias.receita, empresa.municipio, empresa.uf)
        : null
    return {
      razaoSocial: empresa?.razaoSocial ?? gravado?.razaoSocial ?? null,
      municipio: empresa?.municipio ?? null,
      uf: empresa?.uf ?? null,
      municipioDaReceita,
    }
  } catch (erro) {
    console.warn('onboarding: cidade da conta indisponível', {
      evento: 'onboarding_cidade_falhou',
      erro: (erro instanceof Error ? erro.name : 'erro').slice(0, 60),
    })
    return vazia
  }
}

/** As atividades (CNAE) de "quem abordar". Lista vazia sem a Receita ou fora do tempo. */
async function atividadesDe(
  quemAbordar: string,
  dependencias: DependenciasDaMontagem,
): Promise<string[]> {
  const receita = dependencias.receita
  if (!receita) return []
  const atividades = await comTempo(
    sugerirAtividades(
      {
        receita,
        d1: dependencias.d1,
        agora: dependencias.agora,
        modelo: () => {
          try {
            return dependencias.modelo()
          } catch {
            return null
          }
        },
      },
      quemAbordar,
    ),
    dependencias.tempos?.atividades ?? TEMPO_LIMITE_DAS_ATIVIDADES_MS,
    [],
  )
  return atividades.map((atividade) => atividade.cnae)
}

async function gravarProposta(
  proposta: PropostaDoPerfil,
  cnaes: string[],
  cidade: Pick<CidadeDaConta, 'municipioDaReceita' | 'uf'>,
  dependencias: DependenciasDaMontagem,
  site: string | undefined,
): Promise<void> {
  const icp = montarIcp({
    cnaes,
    portes: proposta.portes,
    alcance: proposta.alcance,
    municipio: cidade.municipioDaReceita,
    uf: cidade.uf,
  })
  const repositorio = repositorioDoPerfilProposto(dependencias.d1, dependencias.contaId)
  if (!(await repositorio.gravar(proposta, icp, dependencias.agora, site))) {
    throw new Error('Agente principal da conta não encontrado.')
  }
}

/** Pede a proposta à IA. `null` quando a IA não está configurada ou falhou. */
async function propostaDaIa(
  dependencias: DependenciasDaMontagem,
  entrada: Parameters<typeof proporPerfil>[1],
  empresa: EmpresaDaProposta,
): Promise<PropostaDoPerfil | null> {
  let modelo: ModeloDeIA
  try {
    modelo = dependencias.modelo()
  } catch {
    return null
  }
  return proporPerfil(modelo, entrada, empresa, dependencias.tempos?.ia)
}

/** Lê o site (ou as respostas curtas), pede a proposta e grava. Nunca grava nada se recusar. */
export async function montarPerfil(
  dependencias: DependenciasDaMontagem,
  pedido: PedidoDeMontagem,
): Promise<ResultadoDaMontagem> {
  const conta = await repositorioDeContas(dependencias.d1, dependencias.contaId).obter()
  if (!conta) throw new Error('Conta não encontrada.')
  if (conta.onboardingEtapa === 'concluido') return recusa('concluido', MENSAGEM_CONCLUIDO)
  if (!conta.cnpj) return recusa('sem_cnpj', MENSAGEM_SEM_CNPJ)

  if (pedido.tipo === 'site') {
    const site = normalizarSite(pedido.site)
    if (!site) return recusa('site_invalido', MENSAGEM_DO_SITE_INVALIDO)
    const leitura = await consumirLeitura(dependencias)
    if (!leitura.ok) return recusa(leitura.motivo, leitura.mensagem)

    const [lido, cidade] = await Promise.all([
      lerSite(site, { fetch: dependencias.fetch, tempoLimiteMs: dependencias.tempos?.site }),
      cidadeDaConta(dependencias),
    ])
    if (!lido.ok) {
      await devolverLeitura(dependencias)
      return recusa('site_ilegivel', MENSAGEM_DO_SITE_ILEGIVEL)
    }
    const redacao = await consumirRedacao(dependencias)
    if (!redacao.ok) return recusa(redacao.motivo, redacao.mensagem)
    const proposta = await propostaDaIa(dependencias, { tipo: 'site', texto: lido.texto }, cidade)
    if (!proposta) return recusa('ia_falhou', MENSAGEM_DA_IA)
    await gravarProposta(
      proposta,
      await atividadesDe(proposta.quemAbordar, dependencias),
      cidade,
      dependencias,
      site.url,
    )
  } else {
    const oferta = pedido.oferta.replace(/\s+/g, ' ').trim()
    const clientes = pedido.clientes.replace(/\s+/g, ' ').trim()
    if (
      oferta.length < 3 ||
      clientes.length < 3 ||
      oferta.length > LIMITE_DA_RESPOSTA_CURTA ||
      clientes.length > LIMITE_DA_RESPOSTA_CURTA
    ) {
      return recusa('respostas_invalidas', MENSAGEM_DAS_RESPOSTAS)
    }
    // A IA redige dentro do teto de redações (conta e IP). Sem a chave do IP (não há como pôr o
    // teto por IP), com o teto atingido ou com a IA fora, as respostas viram a proposta sem custo:
    // a pessoa nunca fica parada aqui.
    const comIa = Boolean(dependencias.chaveDoIp) && (await consumirRedacao(dependencias)).ok
    const semModelo: DependenciasDaMontagem = {
      ...dependencias,
      modelo: () => {
        throw new Error('Sem IA sem a chave do IP.')
      },
    }
    const usadas = comIa ? dependencias : semModelo
    const cidade = await cidadeDaConta(usadas)
    const proposta =
      (comIa
        ? await propostaDaIa(usadas, { tipo: 'respostas', oferta, clientes }, cidade)
        : null) ?? propostaDeReserva({ oferta, clientes })
    await gravarProposta(
      proposta,
      await atividadesDe(proposta.quemAbordar, usadas),
      cidade,
      usadas,
      undefined,
    )
  }

  await repositorioDeContas(dependencias.d1, dependencias.contaId).avancarOnboarding(
    'perfil',
    dependencias.agora,
  )
  const { proposta } = await repositorioDoPerfilProposto(
    dependencias.d1,
    dependencias.contaId,
  ).obter()
  if (!proposta) throw new Error('A proposta gravada não pôde ser lida.')
  return { ok: true, proposta }
}

/** Problemas da proposta corrigida pela pessoa, para a tela. Lista vazia: pode gravar. */
export function problemasDaProposta(proposta: PropostaDoPerfil): string[] {
  const problemas: string[] = []
  const oferta = proposta.oferta.trim()
  if (oferta.length < MINIMO_DA_OFERTA) problemas.push('Conte o que você vende em uma frase.')
  if (oferta.length > LIMITE_DA_OFERTA)
    problemas.push(`A oferta passou de ${LIMITE_DA_OFERTA} caracteres.`)
  if (!proposta.setor.trim() || proposta.setor.length > LIMITE_DO_SETOR)
    problemas.push(`Informe o setor em até ${LIMITE_DO_SETOR} caracteres.`)
  if (!ehPlaybook(proposta.playbook)) problemas.push('Escolha o setor da lista.')
  const quem = proposta.quemAbordar.trim()
  if (quem.length < 3 || quem.length > LIMITE_DE_QUEM_ABORDAR)
    problemas.push(`Diga que tipo de empresa abordar em até ${LIMITE_DE_QUEM_ABORDAR} caracteres.`)
  if (
    proposta.portes.length === 0 ||
    !proposta.portes.every((porte) => (PORTES_DA_RECEITA as readonly string[]).includes(porte))
  )
    problemas.push('Escolha ao menos um porte.')
  if (!(ALCANCES as readonly string[]).includes(proposta.alcance))
    problemas.push('Escolha até onde abordar.')
  problemas.push(...problemasDasPerguntasDeQualificacao(proposta.perguntas))
  if (proposta.temasProibidos.length === 0) problemas.push('Informe ao menos um tema proibido.')
  problemas.push(...problemasDosTemasProibidos(proposta.temasProibidos))
  return problemas
}

export type ResultadoDaConfirmacao =
  | { ok: true; proposta: PropostaDoPerfil }
  | { ok: false; motivo: 'sem_proposta' | 'concluido' | 'invalida'; mensagem: string }

/**
 * "Está certo" (quadro 03): grava a proposta corrigida e leva o onboarding à amostra (E2.2). As
 * atividades do ICP só mudam se "quem abordar" mudou; a cidade da conta só é consultada de novo se
 * o alcance mudou.
 */
export async function confirmarPerfil(
  dependencias: DependenciasDaMontagem,
  corrigida: PropostaDoPerfil,
): Promise<ResultadoDaConfirmacao> {
  const conta = await repositorioDeContas(dependencias.d1, dependencias.contaId).obter()
  if (!conta) throw new Error('Conta não encontrada.')
  if (conta.onboardingEtapa === 'concluido')
    return { ok: false, motivo: 'concluido', mensagem: MENSAGEM_CONCLUIDO }
  const repositorio = repositorioDoPerfilProposto(dependencias.d1, dependencias.contaId)
  const { proposta: gravada, icp } = await repositorio.obter()
  if (!gravada || !icp) {
    return {
      ok: false,
      motivo: 'sem_proposta',
      mensagem: 'Monte o perfil pelo site antes de confirmar.',
    }
  }
  const limpa: PropostaDoPerfil = {
    ...corrigida,
    oferta: corrigida.oferta.replace(/\s+/g, ' ').trim(),
    setor: corrigida.setor.replace(/\s+/g, ' ').trim(),
    quemAbordar: corrigida.quemAbordar.replace(/\s+/g, ' ').trim(),
    portes: PORTES_DA_RECEITA.filter((porte) => corrigida.portes.includes(porte)),
    perguntas: corrigida.perguntas.map((item) => ({
      pergunta: item.pergunta.trim(),
      corte: item.corte?.trim() || null,
    })),
    temasProibidos: corrigida.temasProibidos.map((tema) => tema.trim()),
  }
  const problemas = problemasDaProposta(limpa)
  if (problemas.length > 0) return { ok: false, motivo: 'invalida', mensagem: problemas[0]! }

  const cnaes =
    limpa.quemAbordar === gravada.quemAbordar
      ? icp.cnaes
      : await atividadesDe(limpa.quemAbordar, dependencias)
  const cidade =
    limpa.alcance === gravada.alcance || limpa.alcance === 'brasil'
      ? null
      : await cidadeDaConta(dependencias)
  if (cidade) {
    await gravarProposta(limpa, cnaes, cidade, dependencias, undefined)
  } else {
    // Mesmo alcance: a região gravada fica como está.
    const novo = montarIcp({
      cnaes,
      portes: limpa.portes,
      alcance: 'brasil',
      municipio: null,
      uf: null,
    })
    if (limpa.alcance !== 'brasil') novo.regiao = icp.regiao
    if (!(await repositorio.gravar(limpa, novo, dependencias.agora))) {
      throw new Error('Agente principal da conta não encontrado.')
    }
  }
  await repositorioDeContas(dependencias.d1, dependencias.contaId).avancarOnboarding(
    'amostra',
    dependencias.agora,
  )
  const relida = await repositorio.obter()
  return { ok: true, proposta: relida.proposta ?? limpa }
}
