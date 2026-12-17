// E-mails da recuperação: a oferta de desconto para quem criou a conta e não assinou, e o lembrete
// 6 horas antes do fim (`shared/assinatura/recuperacao.ts`). São e-mails de oferta, não avisos:
// saem em nome do fundador, em primeira pessoa, com o prazo exato e o link para não receber mais.
// Só texto simples. Nada aqui promete resultado.
//
// Tudo é conferido na hora do envio (`prepararEmailDeRecuperacao`): entre a oferta abrir e o e-mail
// sair, a pessoa pode ter assinado, pedido para não receber, ou a campanha pode ter sido desligada.
import type { D1Database } from '@cloudflare/workers-types'
import { linhaDaEmpresa } from '../../src/content/legal/empresa'
import { precoDoPlano } from '../assinatura/planos'
import { ehUltimaOferta, precoDaPrimeiraAssinatura } from '../assinatura/recuperacao'
import type { IdConta } from '../contratos/conta'
import { MINUTO_MS, type Instante } from '../contratos/tempo'
import { repositorioDeAssinaturas } from '../db/repos/assinaturas/assinaturas'
import { planosLigados } from '../db/repos/assinaturas/planos'
import { repositorioDePerfil } from '../db/repos/perfil/perfil'
import { campanhaLigada, repositorioDeRecuperacao } from '../db/repos/recuperacao/recuperacao'
import { dataEHora, emUmaLinha, noModelo, type TextoDoEmail } from './textos'
import { vendedorPrincipalDa } from '../contratos/vendedor'

/** Nome que aparece como remetente dos e-mails de oferta. */
export const REMETENTE_DAS_OFERTAS = 'Marcio do PJ Closer'

/** Lembrete com menos tempo de oferta que isto não sai: a pessoa não teria como aproveitar. */
export const MINIMO_PARA_O_LEMBRETE_MS = 30 * MINUTO_MS

export interface OfertaNoEmail {
  /** 1 (desde 11/12/2026 a única, e por isso a última) ou 2 (a segunda das ofertas de antes). */
  numero: number
  lembrete: boolean
  percentual: number
  validaAte: Instante
  /** Preço com o desconto e o preço que a conta pagaria sem ele. */
  precoCentavos: number
  precoSemDescontoCentavos: number
  /**
   * Com os planos (chave `planos`): a oferta é só do Essencial mensal e o texto diz isso. Ausente ou
   * falso: o texto de sempre ("o PJ Closer sai por").
   */
  noEssencial?: boolean
  /** Primeiro nome do login; vazio se não der para usar. */
  primeiroNome: string
  /** A pessoa já deixou o perfil de oferta redigido no onboarding. */
  perfilPronto: boolean
  linkDeAssinar: string
  linkDeDescadastro: string
}

function reais(centavos: number): string {
  return `R$ ${(centavos / 100).toFixed(2).replace('.', ',')}`
}

function site(siteUrl: string | null | undefined): string {
  return (siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
}

/** "Maria" de "maria SILVA souza": só letras, com a inicial maiúscula. Vazio se não parecer nome. */
export function primeiroNome(nome: string | null | undefined): string {
  const primeiro = emUmaLinha(nome, 60).split(' ')[0] ?? ''
  if (!/^\p{L}{2,20}$/u.test(primeiro)) return ''
  return (
    primeiro.charAt(0).toLocaleUpperCase('pt-BR') + primeiro.slice(1).toLocaleLowerCase('pt-BR')
  )
}

export function linkDeDescadastro(
  siteUrl: string | null | undefined,
  contaId: IdConta,
  token: string,
): string {
  const consulta = new URLSearchParams({ c: contaId, t: token })
  return `${site(siteUrl)}/api/recuperacao/descadastro?${consulta}`
}

function rodape(oferta: OfertaNoEmail): string[] {
  const empresa = linhaDaEmpresa()
  return [
    '',
    'Qualquer dúvida, é só responder este e-mail.',
    '',
    'Marcio',
    'PJ Closer',
    '--',
    'Você recebe este e-mail porque criou uma conta no PJ Closer (pjcloser.com).',
    `Não quer receber ofertas? ${oferta.linkDeDescadastro}`,
    ...(empresa ? [empresa] : []),
  ]
}

/** O e-mail, no modelo único e em nome do Marcio. Função pura: tudo o que muda vem em `oferta`. */
export function montarEmailDeRecuperacao(oferta: OfertaNoEmail): TextoDoEmail {
  return noModelo(textoDaRecuperacao(oferta), {
    pose: 'curiosa',
    botao: { texto: 'Assinar com desconto', link: oferta.linkDeAssinar },
  })
}

function textoDaRecuperacao(oferta: OfertaNoEmail): TextoDoEmail {
  const ate = dataEHora(oferta.validaAte)
  const preco = reais(oferta.precoCentavos)
  const antes = reais(oferta.precoSemDescontoCentavos)
  const ultima = ehUltimaOferta(oferta.numero)
  const saudacao = oferta.primeiroNome ? `Oi, ${oferta.primeiroNome}.` : 'Oi.'
  // Com os planos, o desconto é só do Essencial mensal (o Completo e o anual não levam oferta).
  const oQue = oferta.noEssencial ? 'o plano Essencial mensal' : 'o PJ Closer'
  const comoAssinar = [
    `O desconto vale até ${ate} (horário de Brasília) e já está aplicado na sua conta. É só entrar e assinar, no Pix ou no cartão:`,
    oferta.linkDeAssinar,
  ]

  if (oferta.lembrete) {
    return {
      assunto: ultima
        ? `Última chamada: seus ${oferta.percentual}% de desconto no PJ Closer acabam em ${ate}`
        : `Seus ${oferta.percentual}% de desconto no PJ Closer acabam em ${ate}`,
      texto: [
        `${saudacao} Aqui é o Marcio, do PJ Closer.`,
        '',
        `Passando para lembrar: o desconto de ${oferta.percentual}% na sua assinatura acaba em ${ate} (horário de Brasília).`,
        '',
        `Até lá, ${oQue} sai por ${preco} por mês, em vez de ${antes}, e o valor fica travado enquanto você mantiver a assinatura.`,
        '',
        'Para assinar, no Pix ou no cartão:',
        oferta.linkDeAssinar,
        '',
        ultima
          ? 'Depois desse horário a assinatura volta ao preço normal, e eu não mando outra oferta.'
          : 'Depois desse horário a assinatura volta ao preço normal.',
        ...rodape(oferta),
      ].join('\n'),
    }
  }

  // O texto de "oferta melhor depois da que venceu" é só da segunda oferta, que não abre mais
  // (seção 21); a oferta única usa o texto da primeira.
  if (oferta.numero >= 2) {
    return {
      assunto: `Última oferta: ${oferta.percentual}% de desconto no PJ Closer (até ${ate})`,
      texto: [
        `${saudacao} Aqui é o Marcio, do PJ Closer, de novo.`,
        '',
        'O desconto que eu tinha liberado para você venceu, e a sua conta continua sem assinatura.',
        '',
        `Não quero que o preço seja o motivo. Por isso liberei uma oferta melhor, e esta é a última que eu envio: ${oferta.percentual}% de desconto. ${oferta.noEssencial ? 'O plano Essencial mensal' : 'O PJ Closer'} sai por ${preco} por mês, em vez de ${antes}, e o valor fica travado enquanto você mantiver a assinatura.`,
        '',
        ...comoAssinar,
        ...rodape(oferta),
      ].join('\n'),
    }
  }

  return {
    assunto: `${oferta.percentual}% de desconto para ativar o seu PJ Closer (até ${ate})`,
    texto: [
      `${saudacao} Aqui é o Marcio, do PJ Closer.`,
      '',
      oferta.perfilPronto
        ? 'Vi que você criou a sua conta e já deixou o perfil da sua oferta pronto, mas ainda não ativou a assinatura. Falta só esse passo para o PJ Closer começar a chamar empresas por você no WhatsApp.'
        : 'Vi que você criou a sua conta e ainda não ativou a assinatura. Falta pouco para o PJ Closer começar a chamar empresas por você no WhatsApp.',
      '',
      `Para facilitar a decisão, liberei ${oferta.percentual}% de desconto na sua conta: ${oQue} sai por ${preco} por mês, em vez de ${antes}. O valor fica travado enquanto você mantiver a assinatura.`,
      '',
      ...comoAssinar,
      ...rodape(oferta),
    ].join('\n'),
  }
}

/**
 * Os preços que a oferta de recuperação mostra: com o desconto e sem ele. Sem os planos, o preço
 * único (R$ 97) com e sem o desconto. Com os planos à venda (chave `planos`, seções 20 e 21), o
 * desconto é sobre o Essencial mensal de quem nunca pagou (R$ 47,90: R$ 43,11 com 10%), com o teto
 * da tabela, como o `/assinar` cobra e mostra (`precosParaAssinar`). Por segurança, se o
 * desconto não fica abaixo do Essencial de tabela, a oferta não baixa preço nenhum e o e-mail não
 * sai (`null`): é o caso do lembrete das ofertas de 20% e 25% ainda abertas, cujo preço prometido
 * (R$ 54,39 e R$ 50,99) ficou acima da tabela nova; a pessoa paga os R$ 47,90 da tabela.
 */
export function precosDaOferta(
  percentual: number,
  planos: boolean,
): { precoCentavos: number; precoSemDescontoCentavos: number } | null {
  const comDesconto = precoDaPrimeiraAssinatura(percentual, planos)
  const semDesconto = precoDaPrimeiraAssinatura(null, planos)
  if (!planos) return { precoCentavos: comDesconto, precoSemDescontoCentavos: semDesconto }
  const precoCentavos = precoDoPlano('essencial', 'mensal', comDesconto)
  const precoSemDescontoCentavos = precoDoPlano('essencial', 'mensal', semDesconto)
  return precoCentavos < precoSemDescontoCentavos
    ? { precoCentavos, precoSemDescontoCentavos }
    : null
}

export type EmailDeRecuperacaoPreparado =
  /** O e-mail não vale mais: não sai, com o motivo. */
  { descartar: string } | { texto: TextoDoEmail }

/**
 * Confere se a oferta ainda vale para a conta e monta o e-mail com os dados de agora (preço, prazo,
 * nome). `lembrete`: o e-mail é o lembrete da oferta `numero`.
 */
export async function prepararEmailDeRecuperacao(
  d1: D1Database,
  email: { contaId: IdConta; numero: number | null | undefined; lembrete: boolean },
  contexto: { siteUrl: string | null | undefined; agora: Instante; nome: string | null },
): Promise<EmailDeRecuperacaoPreparado> {
  const { contaId } = email
  const { agora } = contexto
  if (!(await campanhaLigada(d1))) return { descartar: 'a campanha de recuperação está desligada' }

  const recuperacao = repositorioDeRecuperacao(d1, contaId)
  const oferta = email.numero ? await recuperacao.obter(email.numero) : null
  if (!oferta) return { descartar: 'oferta não encontrada' }
  if (oferta.pagaEm !== null) return { descartar: 'a pessoa já assinou com a oferta' }
  if (oferta.validaAte <= agora) return { descartar: 'a oferta venceu' }
  if (email.lembrete && oferta.validaAte - agora < MINIMO_PARA_O_LEMBRETE_MS) {
    return { descartar: 'a oferta está acabando: o lembrete chegaria tarde' }
  }
  if (await recuperacao.recusou()) return { descartar: 'a pessoa pediu para não receber ofertas' }

  const assinaturas = repositorioDeAssinaturas(d1, contaId)
  const resumo = await assinaturas.resumo(agora)
  if (
    resumo.situacao === 'isenta' ||
    resumo.situacao === 'ativa' ||
    resumo.situacao === 'em_tentativa'
  ) {
    return { descartar: `a conta já assina (${resumo.situacao})` }
  }
  const pagamentos = await assinaturas.historico()
  if (pagamentos.some((p) => p.estado === 'pago' || p.estado === 'reembolsado')) {
    return { descartar: 'a conta já pagou alguma vez' }
  }

  const planos = await planosLigados(d1)
  const precos = precosDaOferta(oferta.percentual, planos)
  if (!precos) return { descartar: 'com os planos, o desconto não fica abaixo do Essencial' }

  const perfil = await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).obter()

  return {
    texto: montarEmailDeRecuperacao({
      numero: oferta.numero,
      lembrete: email.lembrete,
      percentual: oferta.percentual,
      validaAte: oferta.validaAte,
      ...precos,
      noEssencial: planos,
      primeiroNome: primeiroNome(contexto.nome),
      perfilPronto: Boolean(perfil?.texto?.trim()),
      linkDeAssinar: `${site(contexto.siteUrl)}/assinar`,
      linkDeDescadastro: linkDeDescadastro(contexto.siteUrl, contaId, oferta.token),
    }),
  }
}
