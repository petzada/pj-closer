// Recuperação em 1 hora (entrega 4.7, 26/11/2026): quem abriu o `/assinar` e saiu sem pagar recebe
// um e-mail do fundador entre 30 e 60 minutos depois, citando o que já está pronto (as empresas da
// prévia) e a oferta de desconto que já vale para a conta, se houver. Sem desconto novo. Tudo é
// conferido de novo na hora do envio (`prepararEmailDoCheckout`). Regra em
// `shared/assinatura/recuperacao.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { linhaDaEmpresa } from '../../src/content/legal/empresa'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import { repositorioDePerfil } from '../db/repos/perfil/perfil'
import { planosLigados } from '../db/repos/assinaturas/planos'
import { ofertaValendo, podeReceberRecuperacao } from '../db/repos/recuperacao/recuperacao'
import { horarioDeBrasilia } from '../regras/brasilia'
import { linhaDeDescadastro, linkDeDescadastroDosLembretes } from './descadastro'
import { precosDaOferta, primeiroNome } from './recuperacao'
import { noModelo, type TextoDoEmail } from './textos'
import { vendedorPrincipalDa } from '../contratos/vendedor'

/** Chave da prévia do onboarding nas respostas do perfil (`src/app/api/onboarding/_lib/rascunho`). */
const PREVIA_DO_ONBOARDING = '_previa'

export interface PreviaNoEmail {
  nicho: string
  cidade: string
  empresas: string[]
}

export interface CheckoutNoEmail {
  primeiroNome: string
  site: string
  previa: PreviaNoEmail | null
  oferta: {
    percentual: number
    validaAte: Instante
    /**
     * Com os planos (chave `planos`): a oferta é só do Essencial mensal, com o preço dela e o de
     * tabela (`precosDaOferta`). Ausente: o texto de sempre, só com o percentual.
     */
    noEssencial?: { precoCentavos: number; precoSemDescontoCentavos: number } | null
  } | null
  linkDeDescadastro: string | null
}

function reais(centavos: number): string {
  return `R$ ${(centavos / 100).toFixed(2).replace('.', ',')}`
}

/** A prévia guardada nas respostas do perfil, só com o que o e-mail usa. */
export function previaDasRespostas(
  respostas: Record<string, string> | null | undefined,
): PreviaNoEmail | null {
  const bruto = respostas?.[PREVIA_DO_ONBOARDING]
  if (!bruto) return null
  try {
    const previa = JSON.parse(bruto) as {
      nicho?: unknown
      cidade?: unknown
      empresas?: { nome?: unknown }[]
    }
    const empresas = (Array.isArray(previa.empresas) ? previa.empresas : [])
      .map((empresa) => (typeof empresa?.nome === 'string' ? empresa.nome.trim() : ''))
      .filter(Boolean)
    if (typeof previa.nicho !== 'string' || typeof previa.cidade !== 'string' || !empresas.length) {
      return null
    }
    return { nicho: previa.nicho.trim(), cidade: previa.cidade.trim(), empresas }
  } catch {
    return null
  }
}

/** "27/11 às 14h". */
function diaEHora(instante: Instante): string {
  const { dia, minutosDoDia } = horarioDeBrasilia(instante)
  const [, mes, d] = dia.split('-')
  const hora = Math.floor(minutosDoDia / 60)
  const minutos = minutosDoDia % 60
  return `${d}/${mes} às ${hora}h${minutos ? String(minutos).padStart(2, '0') : ''}`
}

/** O e-mail, no modelo único e em nome do Marcio (quadro 04). Função pura. */
export function montarEmailDoCheckout(c: CheckoutNoEmail): TextoDoEmail {
  return noModelo(textoDoCheckout(c), {
    pose: 'curiosa',
    botao: { texto: 'Assinar e começar', link: `${c.site}/assinar` },
  })
}

function textoDoCheckout(c: CheckoutNoEmail): TextoDoEmail {
  const saudacao = c.primeiroNome ? `Oi, ${c.primeiroNome}.` : 'Oi.'
  const empresa = linhaDaEmpresa()
  const { previa } = c
  const pronto = previa
    ? [
        `Suas ${previa.empresas.length} empresas de ${previa.nicho.toLowerCase()} em ${previa.cidade} estão esperando: ${previa.empresas.slice(0, 3).join(', ')}${previa.empresas.length > 3 ? ` e mais ${previa.empresas.length - 3}` : ''}.`,
        '',
        'O perfil e a primeira mensagem já estão prontos. Falta só assinar para o PJ Closer começar a falar com elas.',
      ]
    : [
        'O seu perfil e a primeira mensagem já estão prontos. Falta só assinar para o PJ Closer começar a falar com as empresas por você.',
      ]
  const oferta = c.oferta
    ? [
        '',
        `O seu desconto de ${c.oferta.percentual}%${c.oferta.noEssencial ? ` no plano Essencial mensal (${reais(c.oferta.noEssencial.precoCentavos)} por mês, em vez de ${reais(c.oferta.noEssencial.precoSemDescontoCentavos)})` : ''} continua valendo até ${diaEHora(c.oferta.validaAte)}, com o preço travado enquanto você mantiver a assinatura.`,
      ]
    : []
  return {
    assunto: previa
      ? `Suas ${previa.empresas.length} empresas em ${previa.cidade} estão esperando`
      : 'Falta só um passo para o seu vendedor começar',
    texto: [
      `${saudacao} Aqui é o Marcio, do PJ Closer.`,
      '',
      'Vi que você abriu a página de assinatura e não terminou.',
      '',
      ...pronto,
      ...oferta,
      '',
      'Continue de onde parou:',
      `${c.site}/assinar`,
      '',
      'Garantia de 7 dias: se não gostar, peça o dinheiro de volta pela tela da Conta. Se travou em algum ponto do pagamento, me responda este e-mail.',
      '',
      'Marcio',
      'PJ Closer',
      '--',
      'Você recebe este e-mail porque abriu a página de assinatura do PJ Closer (pjcloser.com). É o único.',
      linhaDeDescadastro(c.linkDeDescadastro),
      ...(empresa ? [empresa] : []),
    ].join('\n'),
  }
}

export type EmailDoCheckoutPreparado = { descartar: string } | { texto: TextoDoEmail }

/** Confere se o e-mail ainda vale e monta com o que a conta tem agora. */
export async function prepararEmailDoCheckout(
  d1: D1Database,
  email: { contaId: IdConta },
  contexto: {
    siteUrl: string | null | undefined
    agora: Instante
    nome: string | null
    segredo?: string | null
  },
): Promise<EmailDoCheckoutPreparado> {
  const { contaId } = email
  const { agora } = contexto
  if (!(await podeReceberRecuperacao(d1, contaId))) {
    return { descartar: 'a conta pagou, assina ou pediu para não receber' }
  }
  const [perfil, oferta, planos] = await Promise.all([
    repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).obter(),
    ofertaValendo(d1, contaId, agora),
    planosLigados(d1),
  ])
  const site = (contexto.siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
  const precos = oferta ? precosDaOferta(oferta.percentual, planos) : null
  return {
    texto: montarEmailDoCheckout({
      primeiroNome: primeiroNome(contexto.nome),
      site,
      previa: previaDasRespostas(perfil?.respostas),
      // Com os planos, a oferta é do Essencial mensal (sobre R$ 47,90) e o e-mail diz o preço dela.
      // A que não baixa o Essencial de tabela não aparece no `/assinar`: o e-mail também não a cita.
      oferta:
        oferta && precos
          ? {
              percentual: oferta.percentual,
              validaAte: oferta.validaAte,
              noEssencial: planos ? precos : null,
            }
          : null,
      linkDeDescadastro: await linkDeDescadastroDosLembretes(
        contexto.segredo,
        contexto.siteUrl,
        contaId,
      ),
    }),
  }
}
