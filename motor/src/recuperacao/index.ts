// Módulo `recuperacao` do motor: a cada 5 minutos, abre as ofertas de desconto para quem criou a
// conta e não assinou (regras em `shared/assinatura/recuperacao.ts`). A oferta, única desde
// 11/12/2026 (10%, seção 21), sai 30 minutos depois do login; a segunda oferta não abre mais. Abrir a
// oferta põe os e-mails na fila (o módulo `email` envia). Quem parou antes da assinatura (etapas
// `aceite` e `entrevista`) não recebe oferta: recebe até dois lembretes de onboarding, sem desconto.
// Com a campanha desligada no painel, nenhuma oferta nova abre e nenhum lembrete entra na fila.
//
// Progresso da primeira semana (`shared/assinatura/ativacao.ts`): para quem pagou há 3 ou 6 dias e
// não entra no PJ Closer há 48 h, põe na fila o e-mail com os números da conta. Não é oferta: não
// depende da chave da recuperação: tem chave própria no painel.
//
// Novidade das empresas novas da Receita (`shared/db/repos/novidade-da-receita`): com a chave
// própria ligada, põe na fila um lote de e-mails por passada, um por conta, sem desconto.
//
// Planos Essencial e Completo (seções 20 e 21): com a chave `configuracoes.planos` ligada, a oferta
// de 10% é sobre o Essencial mensal (R$ 43,11, decisão do fundador de 11/12/2026). A conferência `ofertaValeComOsPlanos` fica: oferta que não baixa o Essencial de
// quem assina agora não abre (o e-mail seria descartado e a linha em `ofertas_de_recuperacao`
// ficaria à toa). Com a chave desligada, nada muda (sobre R$ 97).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../shared/contratos/conta'
import type { Instante } from '../../../shared/contratos/tempo'
import {
  abrirOferta,
  campanhaLigada,
  contasParaEmailDoCheckout,
  contasParaLembreteDeOnboarding,
  contasParaPrimeiraOferta,
  enfileirarLembreteDeOnboarding,
} from '../../../shared/db/repos/recuperacao/recuperacao'
import {
  contasParaNovidade,
  enfileirarNovidade,
  novidadeLigada,
} from '../../../shared/db/repos/novidade-da-receita/novidade-da-receita'
import {
  contasParaEmailDeProgresso,
  enfileirarEmailDeProgresso,
  progressoLigado,
} from '../../../shared/db/repos/progresso/progresso'
import {
  CHAVE_DO_EMAIL_DO_CHECKOUT,
  percentualDaOferta,
  precoDaPrimeiraAssinatura,
} from '../../../shared/assinatura/recuperacao'
import { PRECO_CENTAVOS } from '../../../shared/assinatura'
import { precoDoPlano } from '../../../shared/assinatura/planos'
import { planosLigados } from '../../../shared/db/repos/assinaturas/planos'
import {
  chaveDoEmailDeAtivacao,
  emailDeAtivacaoDaVez,
  NOME_DO_MOTIVO_SEM_ENVIO,
} from '../../../shared/assinatura/ativacao'
import { HORA_MS } from '../../../shared/contratos/tempo'
import { pagantesSemEnvio, situacaoDosPagantes } from '../../../shared/db/repos/ativacao/ativacao'
import { enfileirarSemFalhar } from '../../../shared/db/repos/emails/emails'
import { avisarFundador } from '../../../shared/db/repos/fundador/avisos'
import { diaEmBrasilia, horarioDeBrasilia } from '../../../shared/regras/brasilia'
import type { ModuloDoMotor } from '../modulo'

export interface ResumoDaRotinaDeRecuperacao {
  ligada: boolean
  primeiras: number
  /** Segundas ofertas abertas: sempre 0 desde 11/12/2026 (uma oferta só, seção 21). */
  segundas: number
  /** Lembretes de onboarding postos na fila (quem parou antes da assinatura, sem desconto). */
  lembretes: number
  /** E-mails de progresso da primeira semana postos na fila (dia 3 e dia 6). */
  progresso: number
  /** E-mails de ativação de quem pagou postos na fila (sem número, sem envio). */
  ativacao: number
  /** E-mails da recuperação em 1 hora (saiu do `/assinar` sem pagar) postos na fila. */
  checkout: number
  /** E-mails da novidade das empresas novas da Receita postos na fila (um lote por passada). */
  novidade: number
  erros: string[]
}

function mensagem(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 200)
}

/**
 * E-mails de progresso da primeira semana: não são oferta, saem com a campanha de recuperação
 * desligada; respeitam só a chave própria (`progressoLigado`).
 */
async function rotinaDoProgresso(
  d1: D1Database,
  agora: Instante,
  resumo: ResumoDaRotinaDeRecuperacao,
): Promise<void> {
  try {
    if (!(await progressoLigado(d1))) return
  } catch (erro) {
    resumo.erros.push(mensagem(erro))
    return
  }
  for (const numero of [1, 2] as const) {
    try {
      for (const contaId of await contasParaEmailDeProgresso(d1, agora, numero)) {
        try {
          if (await enfileirarEmailDeProgresso(d1, contaId, numero, agora)) resumo.progresso += 1
        } catch (erro) {
          resumo.erros.push(mensagem(erro))
        }
      }
    } catch (erro) {
      resumo.erros.push(mensagem(erro))
    }
  }
}

/**
 * Novidade das empresas novas da Receita (`shared/db/repos/novidade-da-receita`): com a chave
 * própria ligada, um lote por passada. Não é oferta: não depende da chave da recuperação.
 */
async function rotinaDaNovidade(
  d1: D1Database,
  agora: Instante,
  resumo: ResumoDaRotinaDeRecuperacao,
): Promise<void> {
  try {
    if (!(await novidadeLigada(d1))) return
    for (const { contaId, publico } of await contasParaNovidade(d1, agora)) {
      try {
        if (await enfileirarNovidade(d1, contaId, publico, agora)) resumo.novidade += 1
      } catch (erro) {
        resumo.erros.push(mensagem(erro))
      }
    }
  } catch (erro) {
    resumo.erros.push(mensagem(erro))
  }
}

/** Hora de Brasília do resumo diário dos pagantes sem envio ao fundador. */
const HORA_DO_RESUMO_AO_FUNDADOR = 9

/** "há 3 h", "há 2 dias". */
function ha(ms: number): string {
  const horas = Math.max(0, Math.floor(ms / HORA_MS))
  if (horas < 48) return `há ${horas} h`
  return `há ${Math.floor(horas / 24)} dias`
}

/**
 * Ativação de quem pagou (entrega 4.5): põe na fila os e-mails de quem não conectou o número (2 h
 * e 24 h) e de quem conectou e ficou 24 h sem envio por pausa ou campanha; uma vez por dia, às 9h
 * de Brasília, manda ao fundador a lista dos pagantes sem envio. Usa a mesma chave dos e-mails de
 * progresso (`progressoLigado`), que desliga os dois.
 */
async function rotinaDaAtivacao(
  d1: D1Database,
  agora: Instante,
  resumo: ResumoDaRotinaDeRecuperacao,
): Promise<void> {
  try {
    if (!(await progressoLigado(d1))) return
    for (const { contaId, situacao } of await situacaoDosPagantes(d1)) {
      const email = emailDeAtivacaoDaVez(situacao, agora)
      if (!email) continue
      const novo = await enfileirarSemFalhar(
        d1,
        contaId,
        {
          tipo: 'ativacao_do_pagante',
          chave: chaveDoEmailDeAtivacao(email),
          dados: { ativacao: email },
        },
        agora,
      )
      if (novo) resumo.ativacao += 1
    }
    if (horarioDeBrasilia(agora).minutosDoDia < HORA_DO_RESUMO_AO_FUNDADOR * 60) return
    const parados = await pagantesSemEnvio(d1, agora)
    if (parados.length === 0) return
    const linhas = parados
      .slice(0, 40)
      .map(
        (p) =>
          `• ${p.nome}${p.email ? ` (${p.email})` : ''}: ${NOME_DO_MOTIVO_SEM_ENVIO[p.motivo]}, pagou ${ha(agora - p.primeiroPagoEm)}`,
      )
    await avisarFundador(
      d1,
      {
        chave: `pagantes-sem-envio:${diaEmBrasilia(agora)}`,
        texto: [
          `Pagantes sem envio: ${parados.length}`,
          ...linhas,
          ...(parados.length > 40 ? [`… e mais ${parados.length - 40} no painel.`] : []),
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    resumo.erros.push(mensagem(erro))
  }
}

/**
 * A oferta `numero` pode abrir? Com a chave `planos` ligada, só se o preço com o desconto (sobre o
 * Essencial mensal) fica abaixo do Essencial mensal de quem nunca pagou (o teto de R$ 47,90,
 * `precoDoPlano`): uma oferta mais cara que o preço sem ela não é oferta. Desligada, sempre (como
 * antes da seção 20).
 */
export function ofertaValeComOsPlanos(numero: number, doisPlanos: boolean): boolean {
  if (!doisPlanos) return true
  const comOferta = precoDaPrimeiraAssinatura(percentualDaOferta(numero), true)
  return comOferta < precoDoPlano('essencial', 'mensal', PRECO_CENTAVOS)
}

export async function rotinaDeRecuperacao(
  d1: D1Database,
  agora: Instante,
): Promise<ResumoDaRotinaDeRecuperacao> {
  const resumo: ResumoDaRotinaDeRecuperacao = {
    ligada: true,
    primeiras: 0,
    segundas: 0,
    lembretes: 0,
    progresso: 0,
    ativacao: 0,
    checkout: 0,
    novidade: 0,
    erros: [],
  }
  await rotinaDoProgresso(d1, agora, resumo)
  await rotinaDaNovidade(d1, agora, resumo)
  await rotinaDaAtivacao(d1, agora, resumo)

  resumo.ligada = await campanhaLigada(d1)
  if (!resumo.ligada) {
    resumo.erros = [...new Set(resumo.erros)]
    return resumo
  }

  // Sem a leitura da chave, nenhuma oferta abre nesta passada (com ela ligada, abriria oferta
  // indevida); o e-mail do checkout e os lembretes seguem, e o erro sai no fim.
  let doisPlanos: boolean | null = null
  try {
    doisPlanos = await planosLigados(d1)
  } catch (erro) {
    resumo.erros.push(mensagem(erro))
  }
  const abrir = async (buscar: () => Promise<IdConta[]>, numero: 1) => {
    let abertas = 0
    // Oferta que não vale: nem consulta as contas.
    if (doisPlanos === null || !ofertaValeComOsPlanos(numero, doisPlanos)) return abertas
    for (const contaId of await buscar()) {
      try {
        if (await abrirOferta(d1, contaId, numero, agora)) abertas += 1
      } catch (erro) {
        resumo.erros.push(mensagem(erro))
      }
    }
    return abertas
  }
  // Recuperação em 1 hora.
  {
    for (const contaId of await contasParaEmailDoCheckout(d1, agora)) {
      try {
        if (
          await enfileirarSemFalhar(
            d1,
            contaId,
            { tipo: 'recuperacao_do_checkout', chave: CHAVE_DO_EMAIL_DO_CHECKOUT },
            agora,
          )
        )
          resumo.checkout += 1
      } catch (erro) {
        resumo.erros.push(mensagem(erro))
      }
    }
  }
  // Uma oferta só: a segunda não abre mais.
  resumo.primeiras = await abrir(() => contasParaPrimeiraOferta(d1, agora), 1)
  for (const numero of [1, 2] as const) {
    for (const contaId of await contasParaLembreteDeOnboarding(d1, agora, numero)) {
      try {
        if (await enfileirarLembreteDeOnboarding(d1, contaId, numero, agora)) resumo.lembretes += 1
      } catch (erro) {
        resumo.erros.push(mensagem(erro))
      }
    }
  }
  resumo.erros = [...new Set(resumo.erros)]
  return resumo
}

export const modulo: ModuloDoMotor = {
  nome: 'recuperacao',

  async rotina({ ambiente, agora }) {
    const resumo = await rotinaDeRecuperacao(ambiente.DB, agora)
    if (resumo.checkout > 0) {
      console.log('recuperação em 1 hora na fila', {
        evento: 'recuperacao_do_checkout',
        emails: resumo.checkout,
      })
    }
    if (resumo.primeiras + resumo.segundas + resumo.lembretes > 0) {
      console.log('ofertas de recuperação abertas', {
        evento: 'recuperacao_ofertas',
        primeiras: resumo.primeiras,
        segundas: resumo.segundas,
        lembretes: resumo.lembretes,
      })
    }
    if (resumo.novidade > 0) {
      console.log('novidade da Receita na fila', {
        evento: 'novidade_da_receita',
        emails: resumo.novidade,
      })
    }
    if (resumo.ativacao > 0) {
      console.log('e-mails de ativação na fila', {
        evento: 'ativacao_do_pagante',
        emails: resumo.ativacao,
      })
    }
    if (resumo.progresso > 0) {
      console.log('e-mails de progresso na fila', {
        evento: 'progresso_da_ativacao',
        emails: resumo.progresso,
      })
    }
    if (resumo.erros.length > 0) {
      throw new Error(`Recuperação com problema: ${resumo.erros.join('; ')}`.slice(0, 500))
    }
  },
}
