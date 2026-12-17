// Importação de planilha (melhorias do feedback, tema 7): o que cada rota faz, sem a sessão. A rota
// (`route.ts`) só liga a sessão; os testes chamam estas funções direto.
//
// A planilha é lida no navegador; aqui chegam só as linhas (`PedidoDeImportacao`), que são
// conferidas de novo (tamanhos, telefone, travas), porque o navegador pode mentir.
import { z } from 'zod'
import { IDS_DOS_ESTILOS } from '@shared/agente/estilos'
import type { AbordagemPropria } from '@shared/contratos/abordagem'
import { INICIOS_DA_CAMPANHA } from '@shared/contratos/campanha'
import {
  LIMITES_DA_IMPORTACAO,
  MAXIMO_DE_EMPRESAS_POR_PLANILHA,
  MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA,
  type PedidoDeImportacao,
  type RecusaDaImportacao,
} from '@shared/contratos/planilha'
import { idVendedor } from '@shared/contratos/vendedor'
import { vendedoresDaConta } from '@shared/db/repos/adicionais/vigor'
import { repositorioDeImportacao } from '@shared/db/repos/importacao/importacao'
import { cabemNaFilaDeImportadas } from '@shared/planilha/importacao'
import {
  ACEITE_DA_IMPORTACAO_DE_PLANILHA,
  VERSAO_DA_IMPORTACAO_DE_PLANILHA,
} from '@/content/legal/versoes'
import { erro, respostaDoErro } from '../busca/comum'
import type { Contexto } from '../busca/tratadores'
import { esquemaDaAbordagemPropria } from '../campanhas/tratadores'

/** `GET /api/importacao`: o que a tela precisa antes de importar. */
export interface SituacaoDaImportacao {
  /** A conta já aceitou o texto da importação na versão em vigor (não pede de novo). */
  aceitou: boolean
  /** Texto do aceite, para a tela mostrar na primeira importação. */
  textoDoAceite: string
  /** Até quantas empresas por planilha. */
  maximoPorPlanilha: number
  /** Até quantas importadas esperando envio por conta. */
  maximoEsperando: number
  /** Importadas esperando a primeira mensagem agora. */
  esperando: number
  /** Quantas ainda cabem na fila de importadas (`maximoEsperando - esperando`, no mínimo 0). */
  cabem: number
}

/** Recusa da importação inteira (nada é gravado). `cabem` só em `fila_de_importadas_cheia`. */
export interface RecusaNaResposta {
  erro: string
  codigo: RecusaDaImportacao
  cabem?: number
}

/** Última linha aceita da planilha (o Excel vai até 1.048.576). */
const ULTIMA_LINHA = 1_000_000

const LINHA_ESTRANHA = 'Não entendemos uma das linhas da planilha. Escolha o arquivo de novo.'

function textoDoCampo(limite: number, mensagem: string) {
  return z.string(LINHA_ESTRANHA).trim().max(limite, mensagem)
}

const esquemaDaLinha = z.object(
  {
    linha: z
      .number(LINHA_ESTRANHA)
      .int(LINHA_ESTRANHA)
      .min(1, LINHA_ESTRANHA)
      .max(
        ULTIMA_LINHA,
        `Há empresas depois da linha ${ULTIMA_LINHA.toLocaleString('pt-BR')} da planilha. Leve-as para cima ou divida a planilha em partes menores.`,
      ),
    nome: textoDoCampo(LIMITES_DA_IMPORTACAO.nome, 'Há um nome de empresa longo demais.').min(
      1,
      'Há uma linha sem o nome da empresa.',
    ),
    telefone: textoDoCampo(LIMITES_DA_IMPORTACAO.telefone, 'Há um telefone longo demais.'),
    cidade: textoDoCampo(LIMITES_DA_IMPORTACAO.cidade, 'Há uma cidade longa demais.').nullish(),
    ramo: textoDoCampo(LIMITES_DA_IMPORTACAO.ramo, 'Há um tipo de empresa longo demais.').nullish(),
    observacao: textoDoCampo(
      LIMITES_DA_IMPORTACAO.observacao,
      `Há uma observação com mais de ${LIMITES_DA_IMPORTACAO.observacao} caracteres.`,
    ).nullish(),
  },
  LINHA_ESTRANHA,
)

/**
 * O pedido da importação (`PedidoDeImportacao`), mais a mensagem escrita pelo usuário
 * (`abordagemPropria`, opcional, como na criação de campanha). O tamanho da lista é conferido antes,
 * para a recusa sair com o código próprio.
 */
const esquemaDaImportacao = z.object(
  {
    vendedorId: z
      .string('Escolha o vendedor que vai abordar estas empresas.')
      .min(1, 'Escolha o vendedor que vai abordar estas empresas.')
      .max(64, 'Escolha o vendedor que vai abordar estas empresas.'),
    nomeDaCampanha: z
      .string('Dê um nome à lista.')
      .trim()
      .min(1, 'Dê um nome à lista.')
      .max(80, 'Use um nome mais curto.'),
    estilo: z.enum(IDS_DOS_ESTILOS, 'Escolha um estilo de abordagem.'),
    abordagemPropria: esquemaDaAbordagemPropria,
    inicio: z.enum(INICIOS_DA_CAMPANHA, 'Escolha começar agora ou deixar pausada.').optional(),
    linhas: z.array(esquemaDaLinha, 'Mande as linhas da planilha.'),
    aceite: z
      .boolean('Confirme que você tem direito de contatar estas empresas para importar a lista.')
      .optional(),
  },
  'Não entendemos o pedido. Atualize a página e tente de novo.',
)

/** Corpo aceito por `POST /api/importacao`. */
export type CorpoDaImportacao = PedidoDeImportacao & { abordagemPropria?: AbordagemPropria | null }

const RECUSAS: Record<RecusaDaImportacao, { mensagem: string; status: number }> = {
  planilha_grande_demais: {
    mensagem: `A planilha passa de ${MAXIMO_DE_EMPRESAS_POR_PLANILHA} empresas. Divida em planilhas menores.`,
    status: 413,
  },
  planilha_vazia: {
    mensagem: 'A planilha não tem nenhuma empresa com nome e telefone.',
    status: 422,
  },
  falta_o_aceite: {
    mensagem: 'Confirme que você tem direito de contatar estas empresas para importar a lista.',
    status: 409,
  },
  fila_de_importadas_cheia: {
    mensagem: `Esta planilha passaria do limite de ${MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA.toLocaleString('pt-BR')} empresas importadas esperando a primeira mensagem na conta. Importe uma planilha menor ou espere a fila andar.`,
    status: 409,
  },
}

function recusa(codigo: RecusaDaImportacao, cabem?: number): Response {
  const { mensagem, status } = RECUSAS[codigo]
  const corpo: RecusaNaResposta = {
    erro: mensagem,
    codigo,
    ...(cabem === undefined ? {} : { cabem }),
  }
  return Response.json(corpo, { status })
}

/** `GET /api/importacao`: aceite e tetos da conta. */
export async function situacao({ d1, contaId }: Contexto): Promise<Response> {
  try {
    const repo = repositorioDeImportacao(d1, contaId)
    const [aceitou, esperando] = await Promise.all([
      repo.aceitou(VERSAO_DA_IMPORTACAO_DE_PLANILHA),
      repo.importadasEsperando(),
    ])
    const corpo: SituacaoDaImportacao = {
      aceitou,
      textoDoAceite: ACEITE_DA_IMPORTACAO_DE_PLANILHA,
      maximoPorPlanilha: MAXIMO_DE_EMPRESAS_POR_PLANILHA,
      maximoEsperando: MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA,
      esperando,
      cabem: cabemNaFilaDeImportadas(esperando),
    }
    return Response.json(corpo)
  } catch (falha) {
    return respostaDoErro(falha)
  }
}

/**
 * `POST /api/importacao`: importa a planilha numa campanha própria (`origem = 'planilha'`).
 * Responde `201` com o `ResumoDaImportacao` quando a campanha foi criada e `200` com o resumo (sem
 * campanha) quando nenhuma empresa pôde entrar.
 */
export async function importar(requisicao: Request, { d1, contaId }: Contexto): Promise<Response> {
  let bruto: unknown
  try {
    bruto = await requisicao.json()
  } catch {
    return erro('Não entendemos o pedido. Atualize a página e tente de novo.', 400)
  }
  const linhasBrutas = (bruto as { linhas?: unknown } | null)?.linhas
  if (Array.isArray(linhasBrutas) && linhasBrutas.length > MAXIMO_DE_EMPRESAS_POR_PLANILHA) {
    return recusa('planilha_grande_demais')
  }
  const lido = esquemaDaImportacao.safeParse(bruto)
  if (!lido.success) {
    const mensagem = lido.error.issues[0]?.message ?? 'Confira os dados e tente de novo.'
    return erro(mensagem, 400, 'pedido_invalido')
  }
  const dados = lido.data
  try {
    const vendedor = (await vendedoresDaConta(d1, contaId)).find(
      (v) => v.id === dados.vendedorId && v.emVigor,
    )
    if (!vendedor) {
      return erro('Este vendedor não pode receber empresas agora.', 409, 'vendedor_indisponivel')
    }
    const resultado = await repositorioDeImportacao(d1, contaId).importar(
      {
        vendedorId: idVendedor(vendedor.id),
        nomeDaCampanha: dados.nomeDaCampanha,
        estilo: dados.estilo,
        abordagemPropria: dados.abordagemPropria ?? null,
        inicio: dados.inicio ?? 'agora',
        linhas: dados.linhas,
        aceite: dados.aceite === true,
        versaoDoAceite: VERSAO_DA_IMPORTACAO_DE_PLANILHA,
      },
      Date.now(),
    )
    if (resultado.recusa) return recusa(resultado.recusa, resultado.cabem)
    return Response.json(resultado.resumo, { status: resultado.resumo.campanhaId ? 201 : 200 })
  } catch (falha) {
    return respostaDoErro(falha)
  }
}
