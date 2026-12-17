// Validação do lead antes de contar na cota (RF12, D8.3). A cota do plano conta "empresas
// abordadas": empresa ativa, com WhatsApp verificado, que recebeu a primeira mensagem. Por isso:
// - o WhatsApp é verificado antes (cache global de 30 dias e um lote só no provedor para o resto,
//   o mesmo caminho herdado da busca);
// - só o lead `valida` consome cota (`consomeCota`); `inativa`, `invalida` e `contador` nunca;
//   `pendente` (ainda não conferido, ou a verificação falhou) também não, até virar `valida`.
//
// A situação cadastral vem da base da Receita pelo contrato `SituacaoNaBase`. A base dividida com o
// Garimpo só tem empresas ativas e não responde por CNPJ fora do recorte: a leitura real chega com
// a base própria (issue `serial` #113); até lá, sem a dependência, a situação não é conferida e os
// testes usam o dublê de `./testes/situacao-em-memoria`. O e-mail válido (a outra metade da
// definição de empresa abordada) é da fase B: na fase A o canal é só o WhatsApp.
import type { D1Database } from '@cloudflare/workers-types'
import type { EstadoDaValidacao } from '../contratos/base'
import { MINIMO_PARA_ANOMALIA, type EstadoDoWhatsapp } from '../contratos/busca'
import type { IdConta } from '../contratos/conta'
import { HORA_MS, type Instante } from '../contratos/tempo'
import type { ProvedorWhatsApp } from '../contratos/whatsapp'
import {
  gravarValidacoes,
  leadsPendentesDaConta,
  type LeadPendente,
} from '../db/repos/base/validacao'
import { cacheDeVerificacao } from '../db/repos/leads/verificacoes'
import { casarRespostas } from '../places/busca'

/** Situação cadastral na Receita. `desconhecida`: CNPJ fora da base. */
export type SituacaoCadastral = 'ativa' | 'inativa' | 'desconhecida'

/** Leitura da situação cadastral na base. CNPJ fora do mapa: desconhecida. */
export interface SituacaoNaBase {
  situacoesPorCnpjs(cnpjs: string[]): Promise<Map<string, 'ativa' | 'inativa'>>
}

/** O que se sabe do lead na hora de validar. */
export interface FatosDaValidacao {
  situacao: SituacaoCadastral
  /** O lead tem a marca de contador (RF11). */
  contador: boolean
  /** O telefone tem formato de número brasileiro com DDI. */
  telefoneValido: boolean
  /** O WhatsApp do número: confirmado, sem WhatsApp, ou não confirmado (verificação falhou). */
  whatsapp: EstadoDoWhatsapp
}

/**
 * O estado da validação. Ordem: inativa, contador, telefone inválido, WhatsApp. O WhatsApp não
 * confirmado (verificação que falhou ou foi anomalia) deixa `pendente`: tenta de novo depois, sem
 * consumir cota.
 */
export function estadoDaValidacao(fatos: FatosDaValidacao): EstadoDaValidacao {
  if (fatos.situacao === 'inativa') return 'inativa'
  if (fatos.contador) return 'contador'
  if (!fatos.telefoneValido) return 'invalida'
  if (fatos.whatsapp === 'confirmado') return 'valida'
  if (fatos.whatsapp === 'sem_whatsapp') return 'invalida'
  return 'pendente'
}

/** Só a empresa válida consome cota quando é abordada (D8.3). */
export function consomeCota(validacao: EstadoDaValidacao): boolean {
  return validacao === 'valida'
}

/** Número brasileiro com DDI 55: fixo (12 dígitos) ou celular (13). */
export function telefoneComFormatoValido(telefone: string): boolean {
  return /^55[1-9]\d(?:9\d{8}|[2-5]\d{7})$/.test(telefone)
}

export interface DependenciasDaValidacao {
  d1: D1Database
  contaId: IdConta
  provedor: Pick<ProvedorWhatsApp, 'verificarNumeros'>
  /** Conexão de WhatsApp da conta. Sem ela, só o cache responde e o resto fica pendente. */
  instancia: string | null
  /** Sem ela, a situação cadastral não é conferida (`desconhecida`). */
  situacao?: SituacaoNaBase
  /**
   * Registro das tentativas, para o pendente que não resolve esperar `ESPERA_ENTRE_TENTATIVAS_MS`
   * antes de voltar ao provedor. Sem ele, não há espera: quem chama em rotina precisa passá-lo.
   */
  tentativas?: TentativasDaValidacao
  agora?: () => Instante
}

/** Quanto o lead que continua pendente espera antes de ser conferido de novo. */
export const ESPERA_ENTRE_TENTATIVAS_MS = 6 * HORA_MS

/**
 * Última tentativa de validar cada lead da conta. Ainda não há coluna para isso em `leads`
 * (pendência `serial`: `leads.validacao_tentada_em`); até lá, os testes usam o dublê de
 * `./testes/tentativas-em-memoria`.
 */
export interface TentativasDaValidacao {
  /** Leads da conta tentados depois de `instante` (estritamente). */
  tentadosDepoisDe(instante: Instante): Promise<string[]>
  registrar(leadIds: string[], agora: Instante): Promise<void>
}

export interface ResumoDaValidacao {
  lidos: number
  porEstado: Record<EstadoDaValidacao, number>
  /** Números consultados no provedor (os do cache não contam). */
  numerosVerificados: number
  verificacao: 'ok' | 'falhou' | 'anomalia' | 'sem_conexao'
}

function textoDoErro(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

/** O WhatsApp de cada número: cache, depois um lote no provedor. */
async function whatsappDosNumeros(
  dependencias: DependenciasDaValidacao,
  numeros: string[],
  agora: Instante,
): Promise<{
  estados: Map<string, EstadoDoWhatsapp>
  verificacao: ResumoDaValidacao['verificacao']
  numerosVerificados: number
}> {
  const { d1, contaId, provedor, instancia } = dependencias
  const cache = cacheDeVerificacao(d1)
  const guardadas = await cache.validas(numeros, agora)
  const estados = new Map<string, EstadoDoWhatsapp>()
  for (const [telefone, guardada] of guardadas) {
    estados.set(telefone, guardada.temWhatsapp ? 'confirmado' : 'sem_whatsapp')
  }
  const aConsultar = [...new Set(numeros)].filter((telefone) => !guardadas.has(telefone))
  if (aConsultar.length === 0) return { estados, verificacao: 'ok', numerosVerificados: 0 }
  if (!instancia) return { estados, verificacao: 'sem_conexao', numerosVerificados: 0 }

  let respostas
  try {
    respostas = await provedor.verificarNumeros(instancia, aConsultar)
  } catch (erro) {
    console.error('validação: a verificação de WhatsApp falhou', {
      evento: 'validacao_verificacao_falhou',
      contaId,
      numerosConsultados: aConsultar.length,
      erro: textoDoErro(erro),
    })
    return { estados, verificacao: 'falhou', numerosVerificados: 0 }
  }
  const resultados = [...casarRespostas(aConsultar, respostas)].map(([telefone, resposta]) => ({
    telefone,
    temWhatsapp: resposta.temWhatsApp,
    jid: resposta.temWhatsApp ? resposta.jid : null,
  }))
  if (
    resultados.length >= MINIMO_PARA_ANOMALIA &&
    resultados.every((resultado) => !resultado.temWhatsapp)
  ) {
    // Dez ou mais números e nenhum com WhatsApp é defeito do provedor, não do mercado: nada vai ao
    // cache e ninguém vira inválido por isso.
    console.error('validação: nenhum número com WhatsApp entre os verificados', {
      evento: 'validacao_anomalia_de_whatsapp',
      contaId,
      numerosVerificados: resultados.length,
    })
    return { estados, verificacao: 'anomalia', numerosVerificados: aConsultar.length }
  }
  await cache.gravar(resultados, agora)
  for (const resultado of resultados) {
    estados.set(resultado.telefone, resultado.temWhatsapp ? 'confirmado' : 'sem_whatsapp')
  }
  return { estados, verificacao: 'ok', numerosVerificados: aConsultar.length }
}

/**
 * Valida os leads pendentes da conta (até `limite` por vez) e grava o estado e o WhatsApp
 * conhecido. Não consome cota: a cota só conta a empresa válida quando ela é abordada
 * (`empresasQueConsomemCota`). Repetir é seguro: só lê os pendentes, e o pendente que continua sem
 * resposta segue pendente.
 */
export async function validarLeadsPendentes(
  dependencias: DependenciasDaValidacao,
  limite = 200,
): Promise<ResumoDaValidacao> {
  const { d1, contaId } = dependencias
  const agora = (dependencias.agora ?? Date.now)()
  const tentadosHaPouco = dependencias.tentativas
    ? await dependencias.tentativas.tentadosDepoisDe(agora - ESPERA_ENTRE_TENTATIVAS_MS)
    : []
  const pendentes: LeadPendente[] = await leadsPendentesDaConta(
    d1,
    contaId,
    limite,
    tentadosHaPouco,
  )
  const porEstado: ResumoDaValidacao['porEstado'] = {
    pendente: 0,
    valida: 0,
    invalida: 0,
    inativa: 0,
    contador: 0,
  }
  if (pendentes.length === 0) {
    return { lidos: 0, porEstado, numerosVerificados: 0, verificacao: 'ok' }
  }

  const cnpjs = pendentes.flatMap((lead) => (lead.cnpj ? [lead.cnpj] : []))
  const situacoes =
    dependencias.situacao && cnpjs.length > 0
      ? await dependencias.situacao.situacoesPorCnpjs([...new Set(cnpjs)])
      : new Map<string, 'ativa' | 'inativa'>()

  const fatosSemWhatsapp = pendentes.map((lead) => ({
    lead,
    situacao: ((lead.cnpj ? situacoes.get(lead.cnpj) : undefined) ??
      'desconhecida') as SituacaoCadastral,
    contador: lead.contadorMarcadoEm !== null,
    telefoneValido: telefoneComFormatoValido(lead.telefone),
    // Sem WhatsApp já sabido no lead: decide sem ir ao provedor.
    semWhatsappSabido: lead.whatsapp === 'sem_whatsapp',
  }))
  // Só vai ao provedor o número que ainda pode virar válido e cujo WhatsApp não se sabe.
  const aVerificar = fatosSemWhatsapp
    .filter(
      (f) => f.situacao !== 'inativa' && !f.contador && f.telefoneValido && !f.semWhatsappSabido,
    )
    .map((f) => f.lead.telefone)
  const { estados, verificacao, numerosVerificados } =
    aVerificar.length > 0
      ? await whatsappDosNumeros(dependencias, aVerificar, agora)
      : {
          estados: new Map<string, EstadoDoWhatsapp>(),
          verificacao: 'ok' as const,
          numerosVerificados: 0,
        }

  const decisoes = fatosSemWhatsapp.map(({ lead, semWhatsappSabido, ...fatos }) => {
    const whatsapp = semWhatsappSabido
      ? 'sem_whatsapp'
      : (estados.get(lead.telefone) ?? 'nao_confirmado')
    const validacao = estadoDaValidacao({ ...fatos, whatsapp })
    porEstado[validacao] += 1
    return {
      leadId: lead.id,
      validacao,
      // Só grava o WhatsApp que se ficou sabendo agora; o resto fica como estava.
      whatsapp: estados.get(lead.telefone) ?? null,
    }
  })
  // O pendente que continua pendente não é regravado: só a tentativa fica registrada.
  await gravarValidacoes(
    d1,
    contaId,
    decisoes.filter((decisao) => decisao.validacao !== 'pendente'),
    agora,
  )
  const aindaPendentes = decisoes
    .filter((decisao) => decisao.validacao === 'pendente')
    .map((decisao) => decisao.leadId)
  if (dependencias.tentativas && aindaPendentes.length > 0) {
    await dependencias.tentativas.registrar(aindaPendentes, agora)
  }
  return { lidos: pendentes.length, porEstado, numerosVerificados, verificacao }
}
