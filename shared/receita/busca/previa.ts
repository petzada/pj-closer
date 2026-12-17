// Prévia do onboarding pela Receita (RF5: R4.10, R6.10, R7.7, R8.6). Antes do pagamento a conta
// não tem número conectado, então a prévia NÃO verifica WhatsApp e NÃO gasta cota: lê a base das
// empresas abertas nos últimos 90 dias (`JANELA_DA_PREVIA`), tira as que a conta não pode abordar
// (CNPJ suprimido, telefone bloqueado ou reservado por outra conta, número que o cache já sabe sem
// WhatsApp) e grava as primeiras como leads "WhatsApp não confirmado", sem busca. O motor confere o
// número antes de abordar e apaga o lead da Receita sem WhatsApp (`motor/src/campanha/conta.ts`).
//
// Os leads entram na conta pela porta `daConta` (dono embutido). As empresas gravadas vão também
// para `empresas_vistas`, para a primeira busca de verdade não trazê-las de novo (R6.1).
import type { D1Database } from '@cloudflare/workers-types'
import { inArray } from 'drizzle-orm'
import type { IdConta } from '../../contratos/conta'
import {
  JANELA_DA_PREVIA,
  lugarIdDaReceita,
  PORTES_DA_RECEITA,
  type Atividade,
  type Municipio,
  type PorteDaReceita,
} from '../../contratos/receita'
import type { Instante } from '../../contratos/tempo'
import { daConta, type Linha } from '../../db/dono'
import { leads } from '../../db/esquema'
import { cacheDeVerificacao } from '../../db/repos/leads/verificacoes'
import { cnpjsSuprimidosEntre } from '../../db/repos/protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios, repositorioDeReservas } from '../../db/repos/protecao/protecao'
import {
  blocoDeCandidatas,
  cnaesPorCodigos,
  municipioPorCodigo,
  type EmpresaDaBase,
} from '../../db/repos/receita/base'
import { registrarEmpresasVistas } from '../../db/repos/receita/empresas-vistas'
import {
  cnaesValidos,
  ErroDaBuscaDaReceita,
  MENSAGENS_DA_RECEITA,
  municipioValido,
  nomeExibido,
} from './comum'

/** Empresas lidas da base por vez. A prévia quer poucas: blocos pequenos bastam. */
export const BLOCO_DA_PREVIA = 50
/** Teto de blocos lidos por prévia. */
export const MAXIMO_DE_BLOCOS_DA_PREVIA = 4

export interface DependenciasDaPreviaDaReceita {
  /** Banco principal. */
  d1: D1Database
  /** Banco da Receita (`ambiente().RECEITA`), só leitura. */
  receita: D1Database
  /** Sempre da sessão. */
  contaId: IdConta
  agora: Instante
}

export interface PedidoDaPreviaDaReceita {
  /** De 1 a 3 CNAEs, só dígitos. */
  cnaes: string[]
  /** Código do município da Receita. */
  municipio: string
  /** Quantas empresas gravar, no máximo. */
  limite: number
}

export interface EmpresaDaPreviaDaReceita {
  leadId: string
  cnpj: string
  /** Nome exibido (R6.5). */
  nome: string
  /** Descrição do CNAE principal. */
  categoria: string
  porte: PorteDaReceita
  abertaEm: Instante
  primeiroNomeTitular: string | null
  telefone: string
}

export interface ResultadoDaPreviaDaReceita {
  cidade: Municipio
  atividades: Atividade[]
  /** Empresas da base que a conta pode abordar (até o que foi lido). */
  paraAbordar: number
  empresas: EmpresaDaPreviaDaReceita[]
}

/** Celular: DDI 55, DDD e nove dígitos começando em 9. */
function ehCelular(telefone: string): boolean {
  return /^55\d{2}9\d{8}$/.test(telefone)
}

interface Candidata {
  empresa: EmpresaDaBase
  /** O número que vai para o lead: o primeiro celular, ou o primeiro que sobrou. */
  telefone: string
}

/**
 * Lê as empresas em blocos, na ordem do índice (celular primeiro, da mais recente para a mais
 * antiga), e tira as que a conta não pode abordar, como a busca faz. Um número bloqueado ou
 * reservado por outra conta tira a empresa inteira; o número que o cache já sabe sem WhatsApp sai
 * da lista dela.
 */
async function lerCandidatas(
  { d1, receita, contaId, agora }: DependenciasDaPreviaDaReceita,
  cnaes: string[],
  municipio: string,
  limite: number,
): Promise<Candidata[]> {
  const candidatas: Candidata[] = []
  const tomados = new Set<string>()
  const filtro = { cnaes, municipio, janelaDias: JANELA_DA_PREVIA, portes: [...PORTES_DA_RECEITA] }
  let pular = 0
  for (let bloco = 0; bloco < MAXIMO_DE_BLOCOS_DA_PREVIA; bloco += 1) {
    const lidas = await blocoDeCandidatas(receita, filtro, agora, pular, BLOCO_DA_PREVIA)
    pular += lidas.length
    const suprimidos = await cnpjsSuprimidosEntre(
      d1,
      lidas.map((empresa) => empresa.cnpj),
    )
    const restantes = lidas
      .filter((empresa) => !suprimidos.has(empresa.cnpj))
      .map((empresa) => ({
        empresa,
        telefones: [...new Set([empresa.telefone1, empresa.telefone2])].filter(
          (telefone): telefone is string => Boolean(telefone),
        ),
      }))
    const todos = restantes.flatMap((candidata) => candidata.telefones)
    const [bloqueados, reservados, noCache] = await Promise.all([
      repositorioDeBloqueios(d1).bloqueados(todos),
      repositorioDeReservas(d1).foraDaBuscaDa(contaId, todos, agora),
      cacheDeVerificacao(d1).validas(todos, agora),
    ])
    for (const { empresa, telefones } of restantes) {
      if (candidatas.length >= limite) break
      if (telefones.some((t) => bloqueados.has(t) || reservados.has(t))) continue
      const livres = telefones.filter(
        (t) => !tomados.has(t) && noCache.get(t)?.temWhatsapp !== false,
      )
      const telefone = livres.find(ehCelular) ?? livres[0]
      if (!telefone) continue
      tomados.add(telefone)
      candidatas.push({ empresa, telefone })
    }
    if (candidatas.length >= limite || lidas.length < BLOCO_DA_PREVIA) break
  }
  return candidatas
}

/**
 * A prévia da Receita: lê, filtra e grava até `limite` empresas como leads da conta. Recusa com
 * `ErroDaBuscaDaReceita('filtros_invalidos')` se os CNAEs ou o município não servem. Não verifica
 * WhatsApp, não grava busca e não gasta cota. O telefone que já é lead da conta continua como
 * está (o lead existente é devolvido).
 */
export async function previaDaReceita(
  dependencias: DependenciasDaPreviaDaReceita,
  pedido: PedidoDaPreviaDaReceita,
): Promise<ResultadoDaPreviaDaReceita> {
  const { d1, receita, contaId, agora } = dependencias
  const cnaes = cnaesValidos(pedido.cnaes)
  const codigo = municipioValido(pedido.municipio)
  if (!cnaes || !codigo) {
    throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
  }
  const [cidade, atividades] = await Promise.all([
    municipioPorCodigo(receita, codigo),
    cnaesPorCodigos(receita, cnaes),
  ])
  if (!cidade || atividades.length !== cnaes.length) {
    throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
  }
  const descricao = new Map(atividades.map((a) => [a.cnae, a.descricao]))

  const escolhidas = await lerCandidatas(dependencias, cnaes, codigo, Math.max(0, pedido.limite))
  if (escolhidas.length === 0) return { cidade, atividades, paraAbordar: 0, empresas: [] }

  const escopo = daConta(d1, contaId)
  // Uma inserção por lead (o D1 aceita no máximo 100 parâmetros por consulta). O telefone que já
  // é lead da conta fica como estava.
  const insercoes = escolhidas.map(({ empresa, telefone }, i) =>
    escopo
      .inserir(leads, {
        id: crypto.randomUUID(),
        buscaId: null,
        lugarId: lugarIdDaReceita(empresa.cnpj),
        nome: nomeExibido(empresa),
        telefone,
        categoria: descricao.get(empresa.cnae) ?? empresa.cnae,
        cidade: cidade.nome,
        temSite: false,
        avaliacoes: 0,
        prioridade: escolhidas.length - i,
        whatsapp: 'nao_confirmado',
        origem: 'receita',
        cnpj: empresa.cnpj,
        abertaEm: empresa.abertaEm,
        porte: empresa.porte,
        primeiroNomeTitular: empresa.primeiroNomeTitular,
        criadoEm: agora,
      })
      .onConflictDoNothing(),
  )
  const [primeira, ...demais] = insercoes
  await escopo.lote([primeira!, ...demais])
  const gravados = new Map<string, Linha<typeof leads>>(
    (
      await escopo.selecionar(
        leads,
        inArray(
          leads.telefone,
          escolhidas.map((e) => e.telefone),
        ),
      )
    ).map((lead) => [lead.telefone, lead]),
  )
  await registrarEmpresasVistas(
    d1,
    contaId,
    escolhidas.map((e) => e.empresa.cnpj),
    agora,
  )

  const empresas = escolhidas.flatMap(({ empresa, telefone }): EmpresaDaPreviaDaReceita[] => {
    const lead = gravados.get(telefone)
    if (!lead) return []
    return [
      {
        leadId: lead.id,
        cnpj: empresa.cnpj,
        nome: nomeExibido(empresa),
        categoria: descricao.get(empresa.cnae) ?? empresa.cnae,
        porte: empresa.porte,
        abertaEm: empresa.abertaEm,
        primeiroNomeTitular: empresa.primeiroNomeTitular,
        telefone,
      },
    ]
  })
  return { cidade, atividades, paraAbordar: escolhidas.length, empresas }
}
