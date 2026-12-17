// Lembrete de onboarding: para quem parou no meio do onboarding (regras em
// `shared/assinatura/recuperacao.ts`). Diz o que falta, na ordem do novo onboarding (26/11/2026:
// nicho e cidade, empresas, o que vende, perfil, estilo), citando as empresas que a busca grátis
// achou, em primeira pessoa, com o link para continuar de onde parou. Sem desconto e sem promessa
// de resultado. Só texto simples.
//
// Tudo é conferido na hora do envio (`prepararLembreteDeOnboarding`): entre o lembrete entrar na
// fila e sair, a pessoa pode ter continuado, pedido para não receber, ou a campanha pode ter sido
// desligada.
import type { D1Database } from '@cloudflare/workers-types'
import { linhaDaEmpresa } from '../../src/content/legal/empresa'
import {
  PERGUNTAS_DA_ENTREVISTA,
  validarRespostas,
  type RespostasDaEntrevista,
} from '../agente/entrevista'
import { ETAPAS_DO_LEMBRETE_DE_ONBOARDING } from '../assinatura/recuperacao'
import type { EtapaDoOnboarding, IdConta } from '../contratos/conta'
import { repositorioDeContas } from '../db/repos/contas/contas'
import { repositorioDePerfil } from '../db/repos/perfil/perfil'
import { campanhaLigada, repositorioDeRecuperacao } from '../db/repos/recuperacao/recuperacao'
import { linhaDeDescadastro, linkDeDescadastroDosLembretes } from './descadastro'
import { primeiroNome } from './recuperacao'
import { noModelo, type TextoDoEmail } from './textos'
import { vendedorPrincipalDa } from '../contratos/vendedor'

/** As empresas que a busca grátis achou, para o lembrete citar. */
export interface EmpresasNoLembrete {
  nicho: string
  cidade: string
  nomes: string[]
}

/** O que falta para a conta montar a campanha, na ordem do onboarding. */
export type PendenciaDoOnboarding =
  | { etapa: 'nicho' }
  | { etapa: 'empresas'; empresas: EmpresasNoLembrete }
  | { etapa: 'perguntas'; faltam: string[]; empresas: EmpresasNoLembrete | null }
  | { etapa: 'perfil'; empresas: EmpresasNoLembrete | null }
  | { etapa: 'estilos'; empresas: EmpresasNoLembrete | null }

export interface ContaNoLembrete {
  etapa: EtapaDoOnboarding
  /** Respostas da entrevista, já sem as chaves internas (`_rascunho`, `_previa`). */
  respostas: RespostasDaEntrevista
  perfilRevisado: boolean
  temEstiloEPreco: boolean
  whatsappPessoal: string | null
  /** As empresas da busca grátis, se ela achou alguma. */
  empresas?: EmpresasNoLembrete | null
}

/** As empresas da busca grátis guardadas nas respostas (`_previa`), ou `null`. */
export function empresasDaPrevia(
  respostas: Record<string, string> | null | undefined,
): EmpresasNoLembrete | null {
  try {
    const previa = JSON.parse(respostas?._previa ?? 'null') as {
      nicho?: unknown
      cidade?: unknown
      empresas?: { nome?: unknown }[]
    } | null
    const nomes = (previa?.empresas ?? []).flatMap((e) =>
      typeof e?.nome === 'string' ? [e.nome] : [],
    )
    if (!previa || typeof previa.nicho !== 'string' || typeof previa.cidade !== 'string')
      return null
    return nomes.length ? { nicho: previa.nicho, cidade: previa.cidade, nomes } : null
  } catch {
    return null
  }
}

/** Rótulo curto de cada pergunta obrigatória, para a lista do e-mail. */
const ROTULO_DA_PERGUNTA: Partial<Record<string, string>> = {
  apresentacao: 'em nome de quem o PJ Closer fala',
  oferta: 'o que você vende',
  publico: 'para quem você vende',
  preco: 'o seu preço "a partir de"',
}

/** O que falta, ou `null` se a conta já passou das etapas do lembrete. Função pura. */
export function pendenciaDoOnboarding(conta: ContaNoLembrete): PendenciaDoOnboarding | null {
  if (!(ETAPAS_DO_LEMBRETE_DE_ONBOARDING as readonly string[]).includes(conta.etapa)) return null
  const empresas = conta.empresas?.nomes.length ? conta.empresas : null
  // `aceite`: ainda não clicou em "Quero falar com essas empresas" (o aceite dos termos).
  if (conta.etapa === 'aceite')
    return empresas ? { etapa: 'empresas', empresas } : { etapa: 'nicho' }
  const comProblema = new Set(validarRespostas(conta.respostas).map((p) => p.pergunta))
  if (comProblema.size) {
    const faltam = PERGUNTAS_DA_ENTREVISTA.filter((p) => comProblema.has(p.id)).map(
      (p) => ROTULO_DA_PERGUNTA[p.id] ?? p.pergunta,
    )
    return { etapa: 'perguntas', faltam, empresas }
  }
  if (!conta.perfilRevisado) return { etapa: 'perfil', empresas }
  // O estilo é a última etapa: só "Montar minha campanha" conclui.
  return { etapa: 'estilos', empresas }
}

function lista(itens: string[]): string {
  if (itens.length <= 1) return itens[0] ?? ''
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`
}

function site(siteUrl: string | null | undefined): string {
  return (siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
}

/** "Bella Pele, Renova, Lumi e mais 3". */
function nomesDas(empresas: EmpresasNoLembrete): string {
  const nomes = empresas.nomes.slice(0, 3)
  const resto = empresas.nomes.length - nomes.length
  return resto > 0 ? `${nomes.join(', ')} e mais ${resto}` : lista(nomes)
}

/** A frase que lembra o que já está esperando: as empresas da busca, ou a busca grátis. */
function depois(empresas: EmpresasNoLembrete | null): string {
  return empresas
    ? `No fim, o PJ Closer monta a campanha com as empresas de ${empresas.nicho.toLowerCase()} em ${empresas.cidade} que você já viu: ${nomesDas(empresas)}.`
    : 'No fim, o PJ Closer monta a sua primeira campanha, pronta para começar.'
}

function oQueFalta(pendencia: PendenciaDoOnboarding): { assunto: string; corpo: string[] } {
  switch (pendencia.etapa) {
    case 'nicho':
      return {
        assunto: 'Seu vendedor no PJ Closer ainda não começou',
        corpo: [
          'Vi que você criou a sua conta, mas parou antes de começar. Diga que tipo de empresa quer abordar e em que cidade: o PJ Closer mostra na hora as empresas que ele abordaria por você, de graça e sem cartão.',
        ],
      }
    case 'empresas': {
      const n = pendencia.empresas.nomes.length
      return {
        assunto:
          n === 1
            ? `1 empresa de ${pendencia.empresas.nicho.toLowerCase()} em ${pendencia.empresas.cidade} está esperando`
            : `${n} empresas de ${pendencia.empresas.nicho.toLowerCase()} em ${pendencia.empresas.cidade} estão esperando`,
        corpo: [
          `O PJ Closer já achou ${nomesDas(pendencia.empresas)}. Falta confirmar e contar o que você vende para ele montar a campanha. Leva uns 3 minutos.`,
        ],
      }
    }
    case 'perguntas': {
      const n = pendencia.faltam.length
      return {
        assunto:
          n === 1
            ? 'Falta 1 resposta para o seu vendedor ficar pronto'
            : `Faltam ${n} respostas para o seu vendedor ficar pronto`,
        corpo: [
          `Vi que você começou a montar o seu vendedor no PJ Closer. ${n === 1 ? 'Falta só uma resposta curta' : `Faltam só ${n} respostas curtas`}: ${lista(pendencia.faltam)}.`,
          '',
          depois(pendencia.empresas),
        ],
      }
    }
    case 'perfil':
      return {
        assunto: 'O texto do seu vendedor está pronto para você conferir',
        corpo: [
          'Com as suas respostas, o PJ Closer já escreveu o perfil da sua oferta: é dele que o PJ Closer tira tudo o que diz sobre você. Falta só você conferir e confirmar.',
          '',
          depois(pendencia.empresas),
        ],
      }
    case 'estilos':
      return {
        assunto: 'Falta um passo para a sua campanha ficar pronta',
        corpo: [
          'O perfil da sua oferta já está pronto. Falta escolher o jeito como o PJ Closer puxa conversa e montar a campanha.',
          '',
          depois(pendencia.empresas),
        ],
      }
  }
}

export interface LembreteNoEmail {
  /** 1 ou 2 (o segundo é o último). */
  numero: number
  pendencia: PendenciaDoOnboarding
  /** Primeiro nome do login; vazio se não der para usar. */
  primeiroNome: string
  linkDeContinuar: string
  /** Link assinado de descadastro; `null` sem o segredo (o rodapé pede para responder). */
  linkDeDescadastro: string | null
}

/** O texto do lembrete. Função pura: tudo o que muda vem em `lembrete`. */
export function montarLembreteDeOnboarding(lembrete: LembreteNoEmail): TextoDoEmail {
  return noModelo(textoDoLembrete(lembrete), {
    pose: 'curiosa',
    botao: { texto: 'Continuar de onde parei', link: lembrete.linkDeContinuar },
  })
}

function textoDoLembrete(lembrete: LembreteNoEmail): TextoDoEmail {
  const { assunto, corpo } = oQueFalta(lembrete.pendencia)
  const ultimo = lembrete.numero >= 2
  const saudacao = lembrete.primeiroNome ? `Oi, ${lembrete.primeiroNome}.` : 'Oi.'
  const empresa = linhaDaEmpresa()
  return {
    assunto: ultimo
      ? `Último lembrete: ${assunto.charAt(0).toLowerCase()}${assunto.slice(1)}`
      : assunto,
    texto: [
      `${saudacao} Aqui é o Marcio, do PJ Closer.`,
      '',
      ...corpo,
      '',
      'Continue de onde parou:',
      lembrete.linkDeContinuar,
      '',
      ultimo
        ? 'Este é o último lembrete que eu mando sobre isso. Se travou em alguma coisa, me responda contando o que foi: eu leio todos.'
        : 'Se travou em alguma coisa, me responda contando o que foi: eu leio todos.',
      '',
      'Marcio',
      'PJ Closer',
      '--',
      'Você recebe este e-mail porque criou uma conta no PJ Closer (pjcloser.com).',
      linhaDeDescadastro(lembrete.linkDeDescadastro),
      ...(empresa ? [empresa] : []),
    ].join('\n'),
  }
}

export type LembreteDeOnboardingPreparado = { descartar: string } | { texto: TextoDoEmail }

/** Confere se o lembrete ainda vale e monta o e-mail com o que falta agora. */
export async function prepararLembreteDeOnboarding(
  d1: D1Database,
  email: { contaId: IdConta; numero: number | null | undefined },
  contexto: {
    siteUrl: string | null | undefined
    nome: string | null
    /** Segredo do link de descadastro (`shared/email/descadastro.ts`). */
    segredo?: string | null
  },
): Promise<LembreteDeOnboardingPreparado> {
  const { contaId } = email
  if (!email.numero) return { descartar: 'lembrete sem número' }
  if (!(await campanhaLigada(d1))) return { descartar: 'a campanha de recuperação está desligada' }
  if (await repositorioDeRecuperacao(d1, contaId).recusou()) {
    return { descartar: 'a pessoa pediu para não receber e-mails de oferta' }
  }
  const conta = await repositorioDeContas(d1, contaId).obter()
  if (!conta || conta.canceladaEm !== null) return { descartar: 'a conta não está mais ativa' }
  const perfil = await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).obter()
  const respostas: RespostasDaEntrevista = {}
  for (const pergunta of PERGUNTAS_DA_ENTREVISTA) {
    const valor = perfil?.respostas?.[pergunta.id]
    if (valor !== undefined) respostas[pergunta.id] = valor
  }
  const pendencia = pendenciaDoOnboarding({
    etapa: conta.onboardingEtapa,
    respostas,
    perfilRevisado: Boolean(perfil?.texto && perfil.revisadoEm !== null),
    temEstiloEPreco: (perfil?.estilos ?? []).length > 0 && perfil?.precoAPartirDeCentavos != null,
    whatsappPessoal: conta.whatsappPessoal,
    empresas: empresasDaPrevia(perfil?.respostas),
  })
  if (!pendencia) return { descartar: 'a pessoa já passou dessa etapa do onboarding' }

  return {
    texto: montarLembreteDeOnboarding({
      numero: email.numero,
      pendencia,
      primeiroNome: primeiroNome(contexto.nome),
      linkDeContinuar: `${site(contexto.siteUrl)}/comecar`,
      linkDeDescadastro: await linkDeDescadastroDosLembretes(
        contexto.segredo,
        contexto.siteUrl,
        contaId,
      ),
    }),
  }
}
