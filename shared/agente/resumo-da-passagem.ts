// Resumo do lead na passagem (melhorias do feedback, tema 8, item 3). Uma vez, quando a conversa
// passa ao usuário por interesse ou por pergunta, a IA escreve de 3 a 5 linhas para ele: quem é a
// empresa (pelos dados da ficha), o que o lead já disse e pediu (os fatos do tema 5, quando houver)
// e por onde continuar. Grava em `passagens.resumo_do_lead` (quem grava é o motor, módulo
// `passagem`). Sem avaliações lidas do Google e sem leitura de site: só a ficha, os fatos e a
// conversa.
//
// Não há texto de reserva: falha da IA ou texto recusado duas vezes devolve `null` e o aviso sai
// sem o resumo. As verificações barram promessa de resultado, link e número que não está nos dados
// (nota, avaliações, preço ou prazo inventados).
import type { FatosDoLead, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import type { MotivoDaPassagem } from '../contratos/funil'
import type { ModeloDeIA } from '../contratos/ia'
import { formatarNota, type FichaDaEmpresa } from '../aviso-de-interessado/ficha'
import { historicoParaOModelo } from './decisao'
import { gerarTextoVerificado } from './geracao'
import { mascararDadosSensiveis } from './mascarar'
import { contemLink, prometeResultado } from './regras'

/** Motivos de passagem que ganham resumo: interesse e pergunta (tema 8, item 3). */
export const MOTIVOS_COM_RESUMO: readonly MotivoDaPassagem[] = [
  'interesse',
  'pergunta_fora_do_perfil',
]

export const LINHAS_DO_RESUMO = { minimo: 3, maximo: 5 } as const
/** Tamanho máximo do resumo inteiro, em caracteres. */
export const TAMANHO_MAXIMO_DO_RESUMO = 700
/** Tempo máximo da geração: depois dele o aviso sai sem o resumo. */
export const TEMPO_MAXIMO_DO_RESUMO_MS = 12_000

export interface PedidoDeResumoDaPassagem {
  /** Nome da empresa como aparece no aviso. */
  empresa: string
  cidade: string | null
  ficha: FichaDaEmpresa | null
  /** Fatos que o lead contou (`conversas.fatos_do_lead`). Nulo ou vazio: só a conversa. */
  fatos: FatosDoLead | null
  motivo: MotivoDaPassagem
  /** O que o usuário vende, para sugerir por onde continuar. */
  perfil: Pick<PerfilParaOAgente, 'texto'>
  historico: MensagemDoHistorico[]
  sinal?: AbortSignal
}

export type GerarResumoDaPassagem = (
  modelo: ModeloDeIA,
  pedido: PedidoDeResumoDaPassagem,
) => Promise<string | null>

const MOTIVO_EM_TEXTO: Partial<Record<MotivoDaPassagem, string>> = {
  interesse: 'O lead demonstrou interesse (quer proposta, fechar, conversar ou negociar).',
  pergunta_fora_do_perfil: 'O lead fez uma pergunta que só o usuário sabe responder.',
}

/** A ficha em texto, só com o que existe. */
function blocoDaFicha(pedido: PedidoDeResumoDaPassagem): string {
  const { ficha } = pedido
  const linhas = [
    `Empresa: ${pedido.empresa}${pedido.cidade ? ` (${pedido.cidade})` : ''}`,
    ficha?.ramo ? `Ramo: ${ficha.ramo}` : null,
    ficha?.nota != null
      ? `Nota no Google: ${formatarNota(ficha.nota)}${ficha.avaliacoes > 0 ? `, ${ficha.avaliacoes} avaliações` : ''}`
      : 'Nota no Google: não informada',
    ficha?.siteUrl ? 'Site: tem (endereço na ficha)' : null,
  ]
  return `Ficha da empresa:\n${linhas.filter(Boolean).join('\n')}`
}

function blocoDosFatos(fatos: FatosDoLead | null): string {
  const lista = (fatos ?? []).map((f) => f.trim()).filter(Boolean)
  if (!lista.length) return ''
  return `O que o lead já contou:\n${lista.map((f) => `- ${mascararDadosSensiveis(f)}`).join('\n')}`
}

function blocoDaConversa(historico: MensagemDoHistorico[]): string {
  const mensagens = historicoParaOModelo(historico)
  if (!mensagens.length) return ''
  const linhas = mensagens.map(
    (m) => `${m.papel === 'usuario' ? 'Lead' : 'Vendedor'}: ${m.texto.slice(0, 500)}`,
  )
  return `A conversa:\n${linhas.join('\n')}`
}

function instrucoes(pedido: PedidoDeResumoDaPassagem): string {
  return [
    'Você ajuda um prestador de serviço a continuar uma venda no WhatsApp. O vendedor automático dele conversou com uma empresa (o lead) e agora a conversa passa para ele responder pessoalmente.',
    `Escreva um resumo para ele, em português do Brasil, de ${LINHAS_DO_RESUMO.minimo} a ${LINHAS_DO_RESUMO.maximo} linhas curtas, uma ideia por linha, sem título, sem marcadores e sem saudação:
- quem é a empresa, só pelos dados da ficha abaixo;
- o que o lead já disse e pediu;
- por onde continuar (o próximo passo sugerido para fechar).
Regras:
- Use só o que está na ficha, nos fatos e na conversa. Não invente nota, avaliações, preço, prazo, quantidade, nome de pessoa ou qualquer dado que não esteja ali.
- Não fale de avaliações nem de nota se a ficha não informa. Não diga nada sobre o conteúdo do site.
- Não prometa resultado (vendas, clientes, faturamento) e não mande link.
- ${MOTIVO_EM_TEXTO[pedido.motivo] ?? 'A conversa passou para o usuário.'}`,
    `O que o usuário vende:\n${pedido.perfil.texto.trim().slice(0, 800)}`,
    blocoDaFicha(pedido),
    blocoDosFatos(pedido.fatos),
    blocoDaConversa(pedido.historico),
    'Devolva só as linhas do resumo.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * As leituras possíveis de um número escrito: `4,8` e `4.8` viram `4.8`; com separador de milhar,
 * `1.234` vale `1234` (e `1.234,5` vale `1234.5`). Ambíguo (`1.234`), vale das duas formas.
 */
function formasDoNumero(escrito: string): string[] {
  const formas = new Set<string>()
  if (/^\d+(?:[.,]\d+)?$/.test(escrito)) formas.add(escrito.replace(',', '.'))
  const milhar = /^(\d{1,3}(?:([.,])\d{3})+)(?:[.,](\d{1,2}))?$/.exec(escrito)
  if (milhar) {
    const inteiro = milhar[1].split(milhar[2]).join('')
    formas.add(milhar[3] ? `${inteiro}.${milhar[3]}` : inteiro)
  }
  if (!formas.size) formas.add(escrito.replace(/[.,]/g, ''))
  return [...formas]
}

/** Números citados num texto, cada um com as suas leituras (`formasDoNumero`). */
function numeros(texto: string): string[][] {
  return (texto.match(/\d+(?:[.,]\d+)*/g) ?? []).map(formasDoNumero)
}

/** Número por extenso, de um a dez: a fonte que diz "duas unidades" deixa o resumo dizer "2". */
const POR_EXTENSO: [RegExp, string][] = [
  [/\b(um|uma)\b/i, '1'],
  [/\b(dois|duas)\b/i, '2'],
  [/\btr[êe]s\b/i, '3'],
  [/\bquatro\b/i, '4'],
  [/\bcinco\b/i, '5'],
  [/\bseis\b/i, '6'],
  [/\bsete\b/i, '7'],
  [/\boito\b/i, '8'],
  [/\bnove\b/i, '9'],
  [/\bdez\b/i, '10'],
]

/** Os números que a fonte traz: os escritos em algarismos (todas as leituras) e os por extenso. */
function numerosConhecidos(fonte: string): Set<string> {
  const conhecidos = new Set(numeros(fonte).flat())
  for (const [extenso, algarismo] of POR_EXTENSO) {
    if (extenso.test(fonte)) conhecidos.add(algarismo)
  }
  return conhecidos
}

/** O texto de onde o resumo pode tirar dados: ficha, fatos, conversa e oferta. */
function fontes(pedido: PedidoDeResumoDaPassagem): string {
  const { ficha } = pedido
  return [
    pedido.empresa,
    pedido.cidade ?? '',
    ficha?.ramo ?? '',
    ficha?.nota != null ? `${ficha.nota} ${formatarNota(ficha.nota)}` : '',
    ficha ? String(ficha.avaliacoes) : '',
    ...(pedido.fatos ?? []),
    ...pedido.historico.map((m) => m.texto ?? ''),
    pedido.perfil.texto,
  ].join('\n')
}

/** Linhas do resumo, sem vazias e sem marcador no começo. */
export function linhasDoResumo(texto: string): string[] {
  return texto
    .split('\n')
    .map((linha) => linha.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
}

/** Problemas do resumo diante das regras. Lista vazia: pode gravar. */
export function problemasDoResumo(texto: string, pedido: PedidoDeResumoDaPassagem): string[] {
  const limpo = texto.trim()
  if (!limpo) return ['resumo vazio']
  const problemas: string[] = []
  const linhas = linhasDoResumo(limpo)
  if (linhas.length < LINHAS_DO_RESUMO.minimo || linhas.length > LINHAS_DO_RESUMO.maximo)
    problemas.push(
      `escreva de ${LINHAS_DO_RESUMO.minimo} a ${LINHAS_DO_RESUMO.maximo} linhas (veio ${linhas.length})`,
    )
  if (limpo.length > TAMANHO_MAXIMO_DO_RESUMO) problemas.push('passou do tamanho máximo')
  if (prometeResultado(limpo)) problemas.push('promete resultado')
  if (contemLink(limpo)) problemas.push('tem link ou endereço de site')
  const conhecidos = numerosConhecidos(fontes(pedido))
  const inventados = numeros(limpo)
    .filter((formas) => !formas.some((n) => conhecidos.has(n)))
    .map(([n]) => n)
  if (inventados.length)
    problemas.push(`cita número que não está nos dados (${[...new Set(inventados)].join(', ')})`)
  if (
    pedido.ficha?.nota == null &&
    /\b(nota|avalia[çc][õãa]o|avalia[çc][õo]es|estrelas?)\b/i.test(limpo)
  )
    problemas.push('fala de nota ou avaliações que a ficha não informa')
  return problemas
}

/**
 * Gera o resumo. `null`: a IA falhou nas regras duas vezes (não há reserva). Erro do modelo lança;
 * quem chama trata (o aviso sai sem o resumo).
 */
export const gerarResumoDaPassagem: GerarResumoDaPassagem = async (modelo, pedido) => {
  const gerado = await gerarTextoVerificado(modelo, {
    sistema: instrucoes(pedido),
    tarefa: `Escreva o resumo de ${pedido.empresa}.`,
    maxTokens: 350,
    temperatura: 0.3,
    verificar: (texto) => problemasDoResumo(texto, pedido),
    reserva: () => '',
    sinal: pedido.sinal,
  })
  if (gerado.origem !== 'modelo') return null
  return linhasDoResumo(gerado.texto).join('\n')
}
