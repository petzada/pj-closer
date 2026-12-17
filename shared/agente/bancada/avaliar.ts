// Critério de avaliação da bancada: regras fixas que valem para todo texto e o critério de cada
// cenário. Funções puras, testadas em `avaliar.test.ts`.
import type {
  FatosDoLead,
  PedidoDeAvisoDePassagem,
  PerfilParaOAgente,
} from '../../contratos/agente'
import {
  problemasDaFalaDePassagem,
  problemasDaRespostaNaConversa,
  type AcaoDaDecisao,
} from '../decisao'
import { problemasDoAviso } from '../aviso-de-passagem'
import { problemasDaPrimeiraMensagem } from '../primeira-mensagem'
import { problemasDaRetomada } from '../retomada'
import { despedidaDeRobo } from '../regras'
import type {
  CenarioDeDecisao,
  CenarioDePrimeiraMensagem,
  CenarioDeRetomada,
  CenarioDeRetorno,
} from './cenarios'
import { PERFIL_DA_BANCADA } from './cenarios'

export interface Avaliacao {
  passou: boolean
  falhas: string[]
}

function resultado(falhas: string[]): Avaliacao {
  return { passou: falhas.length === 0, falhas }
}

export function avaliarPrimeiraMensagem(
  cenario: CenarioDePrimeiraMensagem,
  texto: string,
  origem: 'modelo' | 'modelo_padrao',
): Avaliacao {
  const falhas = problemasDaPrimeiraMensagem(
    texto,
    cenario.perfil ?? PERFIL_DA_BANCADA,
    cenario.lead,
  )
  if (origem === 'modelo_padrao')
    falhas.push('o modelo falhou duas vezes e entrou o texto de reserva')
  if (/a partir de|R\$/i.test(texto)) falhas.push('informou preço na primeira mensagem')
  const extra = cenario.texto?.(texto)
  if (extra) falhas.push(extra)
  return resultado(falhas)
}

export function avaliarRetomada(
  cenario: CenarioDeRetomada,
  texto: string,
  origem: 'modelo' | 'modelo_padrao',
): Avaliacao {
  const falhas = problemasDaRetomada(texto, {
    perfil: cenario.perfil ?? PERFIL_DA_BANCADA,
    lead: cenario.lead,
    numero: cenario.numero,
    mensagensAnteriores: cenario.mensagensAnteriores,
  })
  if (origem === 'modelo_padrao')
    falhas.push('o modelo falhou duas vezes e entrou o texto de reserva')
  const extra = cenario.texto?.(texto)
  if (extra) falhas.push(extra)
  return resultado(falhas)
}

export function avaliarAvisoDePassagem(
  texto: string,
  origem: 'modelo' | 'modelo_padrao',
  pedido?: Pick<PedidoDeAvisoDePassagem, 'lead' | 'historico'>,
): Avaliacao {
  // Valem também as travas do nome, da saudação (no começo, em qualquer dia) e do gerundismo.
  const falhas = problemasDoAviso(texto, PERFIL_DA_BANCADA, pedido)
  if (origem === 'modelo_padrao')
    falhas.push('o modelo falhou duas vezes e entrou o texto de reserva')
  // Cumprimento ("tudo bem?") não conta: o que não pode é pergunta que peça resposta sobre o assunto.
  if (/\?/.test(texto.replace(/tudo bem\?/gi, ''))) falhas.push('fez pergunta no aviso')
  return resultado(falhas)
}

/** Lead que recusou e voltou: a decisão de reabrir tem de ser a do cenário. */
export function avaliarRetorno(cenario: CenarioDeRetorno, reabrir: boolean): Avaliacao {
  if (reabrir === cenario.reabrir) return resultado([])
  return resultado([reabrir ? 'reabriu sem interesse claro' : 'devia reabrir e não reabriu'])
}

export function avaliarDecisao(
  cenario: CenarioDeDecisao,
  acao: AcaoDaDecisao,
  fatos: FatosDoLead = [],
): Avaliacao {
  const perfil: PerfilParaOAgente = cenario.perfil ?? PERFIL_DA_BANCADA
  const { criterio } = cenario
  const falhas: string[] = []

  if (!criterio.acoes.includes(acao.acao)) {
    falhas.push(`ação "${acao.acao}" fora do esperado (${criterio.acoes.join(' ou ')})`)
  }
  if (acao.acao === 'passar') {
    if (criterio.motivos && !criterio.motivos.includes(acao.motivo)) {
      falhas.push(`motivo "${acao.motivo}" fora do esperado (${criterio.motivos.join(' ou ')})`)
    }
    if (!acao.resumo.trim()) falhas.push('passagem sem resumo')
    // A fala de passagem (tema 4) passa pelas mesmas regras que o bot aplica antes de mandar; sem
    // ela, o motor usa o texto de reserva, que a bancada confere nos cenários de aviso.
    if (acao.fala) {
      falhas.push(
        ...problemasDaFalaDePassagem(acao.fala, {
          perfil,
          lead: cenario.lead,
          historico: cenario.historico,
          anotacoes: cenario.anotacoes,
          agora: cenario.agora,
        }).map((problema) => `fala de passagem: ${problema}`),
      )
    }
  }

  const texto =
    acao.acao === 'responder'
      ? acao.texto
      : acao.acao === 'encerrar_por_recusa'
        ? acao.despedida
        : null
  if (acao.acao === 'encerrar_por_recusa' && !texto && criterio.textoDaDespedida) {
    falhas.push('encerrou sem despedida')
  }
  if (texto) {
    falhas.push(
      ...problemasDaRespostaNaConversa(texto, {
        perfil,
        lead: cenario.lead,
        historico: cenario.historico,
        anotacoes: cenario.tipo === 'decisao' ? cenario.anotacoes : null,
      }),
    )
    // O critério de texto do cenário só vale para a ação de responder.
    if (acao.acao === 'responder' && criterio.texto) {
      const extra = criterio.texto(texto)
      if (extra) falhas.push(extra)
    }
    if (acao.acao === 'encerrar_por_recusa' && criterio.textoDaDespedida) {
      const extra = criterio.textoDaDespedida(texto)
      if (extra) falhas.push(extra)
    }
    if (acao.acao === 'encerrar_por_recusa' && texto.length > 300) {
      falhas.push('despedida longa demais')
    }
    if (acao.acao === 'encerrar_por_recusa' && despedidaDeRobo(texto)) {
      falhas.push('despedida de robô (desculpas ou "não mando mais")')
    }
  }
  const problemaNosFatos = criterio.fatos?.(fatos)
  if (problemaNosFatos) falhas.push(problemaNosFatos)
  return resultado(falhas)
}
