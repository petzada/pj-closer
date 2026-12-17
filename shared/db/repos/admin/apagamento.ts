// Pedido de apagamento de uma empresa abordada (LGPD; decisões, seção 12; #396). O titular pede
// por e-mail ao encarregado e o fundador atende pelo painel (`/admin/apagamento`), no lugar do
// roteiro de SQL de `docs/supressao-cnpj.md`, com as mesmas garantias:
//
// 1. o CNPJ entra em `cnpjs_suprimidos` (motivo `pedido_de_apagamento`): a busca da Receita deixa
//    de mostrar a empresa em todas as contas, também nas cargas seguintes;
// 2. os telefones entram em `bloqueios` (motivo `pedido`, sem conta de origem): nenhuma conta
//    aborda esses números de novo, e nada no sistema os tira da lista sozinho;
// 3. os leads, as conversas (com mensagens e passagens, em cascata pelas chaves estrangeiras, que
//    o D1 sempre confere), a fila de envio (em cascata com o lead), as reservas, as empresas
//    vistas, o cache de verificação de WhatsApp e os avisos recebidos da empresa saem de todas as
//    contas.
//
// Alcance (decisão da revisão do PR #413): apaga só o que o pedido nomeia, nunca o que se acha a
// partir dele. Um telefone pode ser de contador ou de central e aparecer em muitas empresas (o
// Google Maps não tira esses números, como a carga da Receita tira), então:
// - pedido pelo telefone: bloqueia esse número e apaga os leads e as conversas com ele (com e sem
//   o nono dígito). Os CNPJs desses leads aparecem na tela, mas não são suprimidos: se o titular
//   pediu pela empresa, o fundador faz o pedido pelo CNPJ;
// - pedido pelo CNPJ: suprime o CNPJ e apaga os leads com esse CNPJ e as conversas desses leads.
//   Os telefones da empresa (desses leads, dessas conversas e da base da Receita) entram na lista
//   de bloqueio, mas leads e conversas de outras empresas com o mesmo número ficam: aparecem na
//   tela como "fora do pedido", e um pedido pelo telefone os apaga, se for o caso.
// Os avisos recebidos, as reservas e as verificações saem só para os telefones dos leads e das
// conversas apagados (ou o telefone pedido). Aviso é achado pelo contato da mensagem
// (`corpo.contato.telefone`, o aviso normalizado), número inteiro, nunca por trecho do corpo.
//
// Fica de propósito: `acoes_administrativas` (a auditoria, que cita o pedido) e os
// `eventos_de_saude` (só contagens do monitor de saúde, sem dado da empresa). A base da Receita não
// é alterada: a supressão é que tira a empresa das buscas.
//
// Só o painel chega aqui (`comFundador` / `exigirFundador`): atravessa todas as contas pela porta
// `entreContas`. Tudo é gravado num lote só (atômico no D1): ou sai tudo, ou nada. Rodar de novo
// não quebra: as inserções são `on conflict`, as remoções não acham nada, e o pedido que já não
// muda nada não grava outra auditoria.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm'
import type { RegistroDeAcaoAdministrativa } from '../../../contratos/admin'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daReceita, entreContas, global } from '../../dono'
import {
  acoesAdministrativas,
  avisosRecebidos,
  bloqueios,
  cnpjsSuprimidos,
  conversas,
  empresasVistas,
  leads,
  mensagens,
  reservas,
  usuarios,
  verificacoesDeWhatsapp,
} from '../../esquema'
import { empresas } from '../../receita/esquema'
import { normalizarTelefone } from '../../../places/telefone'
import { telefoneDeComparacao } from '../protecao/protecao'
import { justificativaValida } from './acoes'

const MOTIVO = 'painel administrativo: pedido de apagamento'

export type AlvoDoApagamento = { tipo: 'telefone'; valor: string } | { tipo: 'cnpj'; valor: string }

/**
 * Dígitos verificadores do CNPJ, também do alfanumérico (a partir de 2026): cada caractere vale o
 * código ASCII menos 48, com os pesos de 2 a 9 da direita para a esquerda.
 */
function cnpjComDigitosCertos(cnpj: string): boolean {
  // Todos os caracteres iguais (00000000000000) fecham a conta, mas não são CNPJ.
  if (/^(.)\1{13}$/.test(cnpj)) return false
  const digito = (base: string) => {
    let soma = 0
    for (let i = 0; i < base.length; i++) {
      soma += (base.charCodeAt(base.length - 1 - i) - 48) * ((i % 8) + 2)
    }
    const resto = soma % 11
    return resto < 2 ? 0 : 11 - resto
  }
  const primeiro = digito(cnpj.slice(0, 12))
  const segundo = digito(cnpj.slice(0, 12) + primeiro)
  return cnpj.slice(12) === `${primeiro}${segundo}`
}

/**
 * O que o fundador digitou: CNPJ (14 caracteres, com ou sem pontuação; há CNPJ com letras; os
 * dígitos verificadores têm de bater) ou telefone brasileiro (com ou sem DDI, pontuação é tirada;
 * celular com ou sem o nono dígito, ou fixo). `null` se não for nenhum dos dois: CPF (com a
 * máscara dele ou 11 dígitos que não formam celular) e número que não é telefone do Brasil não
 * passam, para não bloquear nem registrar um número que não existe.
 */
export function alvoDoApagamento(texto: string): AlvoDoApagamento | null {
  const digitado = texto.trim()
  if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(digitado)) return null
  const limpo = digitado.toUpperCase().replace(/[\s.\-/()+]/g, '')
  if (/^[0-9A-Z]{12}\d{2}$/.test(limpo)) {
    return cnpjComDigitosCertos(limpo) ? { tipo: 'cnpj', valor: limpo } : null
  }
  if (!/^\d{10,13}$/.test(limpo)) return null
  const telefone = telefoneDeComparacao(limpo)
  // `telefoneDeComparacao` devolve os dígitos como vieram quando não reconhece o número: só fica o
  // que é telefone brasileiro no formato do banco.
  return normalizarTelefone(telefone) === telefone ? { tipo: 'telefone', valor: telefone } : null
}

/**
 * O celular como o WhatsApp às vezes manda, sem o nono dígito, além do formato do banco. Só quando
 * o número sem o nono não é de fixo (oito dígitos começando em 2 a 5): a mesma regra de
 * `telefoneDeComparacao`, para um celular nunca casar com o fixo de outra empresa.
 */
function variantes(telefones: string[]): string[] {
  const todas = new Set<string>()
  for (const telefone of telefones) {
    todas.add(telefone)
    const nono = /^55(\d{2})9([016-9]\d{7})$/.exec(telefone)
    if (nono) todas.add(`55${nono[1]}${nono[2]}`)
  }
  return [...todas]
}

function partes<T>(lista: T[], tamanho: number): T[][] {
  const resultado: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) resultado.push(lista.slice(i, i + tamanho))
  return resultado
}

/**
 * `coluna in (lista)` com a lista num parâmetro só (JSON): o D1 aceita no máximo 100 parâmetros
 * por consulta, e uma empresa em muitas contas passaria disso. Lista vazia: nenhuma linha.
 */
function naLista(coluna: SQLWrapper, valores: string[]): SQL {
  return valores.length
    ? sql`${coluna} in (select value from json_each(${JSON.stringify(valores)}))`
    : sql`0`
}

/**
 * Avisos do WhatsApp com estes contatos. O contato do aviso normalizado
 * (`AvisoNormalizado.contato.telefone`, só dígitos, às vezes sem o nono dígito) é comparado
 * inteiro: um número dentro de outro, ou citado no texto de outra conversa, não casa. A expressão é
 * a do índice `avisos_recebidos_contato_idx` (migration 0051): sem ele, a busca leria o corpo de
 * todos os avisos, e a tabela não tem retenção por idade.
 */
export function avisosDosContatos(numeros: string[]): SQL {
  return and(
    // O `+` tira o provedor da escolha de índice: sem ele, o SQLite prefere o índice único
    // (`provedor`, `id_no_provedor`) e lê todos os avisos do WhatsMiau.
    sql`+${avisosRecebidos.provedor} = 'whatsmiau'`,
    naLista(sql`json_extract(${avisosRecebidos.corpo}, '$.contato.telefone')`, numeros),
  ) as SQL
}

/** O que sai de uma conta. Só contagens: nada do conteúdo das conversas. */
export interface ContaNoApagamento {
  contaId: IdConta
  /** `null`: a conta já foi apagada (o dado ficou órfão). */
  nome: string | null
  leads: number
  conversas: number
  mensagens: number
}

export interface LevantamentoDoApagamento {
  alvo: AlvoDoApagamento
  /** O CNPJ do pedido (vazio no pedido pelo telefone): entra na supressão. */
  cnpjs: string[]
  /** Telefones da empresa, no formato do banco: entram na lista de bloqueio. */
  telefones: string[]
  /**
   * Telefones dos leads e das conversas apagados (ou o telefone pedido): os avisos, as reservas e
   * as verificações deles saem também.
   */
  contatos: string[]
  /**
   * Só no pedido pelo telefone: CNPJs dos leads com esse número. Não são suprimidos nem apagados
   * (o pedido não os nomeia); aparecem para o fundador decidir se faz o pedido pelo CNPJ.
   */
  cnpjsEncontrados: string[]
  /**
   * Leads e conversas com os telefones bloqueados que o pedido não apaga: de outra empresa ou sem
   * CNPJ (telefone de contador, de central). Ficam, e os números ficam bloqueados.
   */
  foraDoPedido: { leads: number; conversas: number }
  /** Contas com dado da empresa, da que tem mais conversas para a que tem menos. */
  contas: ContaNoApagamento[]
  /** Fora das contas (tabelas da plataforma) e as empresas vistas, de todas as contas. */
  outros: { reservas: number; verificacoes: number; avisos: number; empresasVistas: number }
  /** Quantos dos telefones já estão bloqueados por pedido, e dos CNPJs já suprimidos por apagamento. */
  jaBloqueados: number
  jaSuprimidos: number
}

/** Nada a apagar e tudo já bloqueado e suprimido: o pedido já foi atendido. */
export function jaAtendido(levantamento: LevantamentoDoApagamento): boolean {
  const { outros } = levantamento
  return (
    levantamento.contas.length === 0 &&
    outros.reservas + outros.verificacoes + outros.avisos + outros.empresasVistas === 0 &&
    levantamento.jaBloqueados === levantamento.telefones.length &&
    levantamento.jaSuprimidos === levantamento.cnpjs.length
  )
}

/** A tabela `empresas` ainda não existe no banco da Receita (antes da primeira carga). */
function semTabela(erro: unknown): boolean {
  const texto = erro instanceof Error ? `${erro.message} ${String(erro.cause ?? '')}` : String(erro)
  return /no such table/i.test(texto)
}

/**
 * @param receita o banco da Receita (binding `RECEITA`), para os telefones do CNPJ na base.
 */
export function repositorioDoApagamento(d1: D1Database, receita: D1Database) {
  const contas = entreContas(d1, MOTIVO)
  const plataforma = global(d1)

  /** Telefones da base da Receita para os CNPJs (já normalizados lá). */
  async function telefonesNaReceita(cnpjs: string[]): Promise<string[]> {
    if (cnpjs.length === 0) return []
    try {
      const linhas = await daReceita(receita).selecionarCampos(
        { um: empresas.telefone1, dois: empresas.telefone2 },
        empresas,
        inArray(empresas.cnpj, cnpjs),
      )
      return linhas.flatMap((l) => [l.um, l.dois]).filter((t): t is string => !!t)
    } catch (erro) {
      if (semTabela(erro)) return []
      throw erro
    }
  }

  /**
   * As condições de cada tabela. Só o que o pedido nomeia: pelo telefone, os leads e as conversas
   * com esse número; pelo CNPJ, os leads com esse CNPJ e as conversas deles.
   */
  function condicoes(alvo: AlvoDoApagamento, contatos: string[]) {
    const numeros = variantes(contatos)
    const dosLeads =
      alvo.tipo === 'cnpj'
        ? eq(leads.cnpj, alvo.valor)
        : naLista(leads.telefone, variantes([alvo.valor]))
    const idsDosLeads = contas.selecionarCampos({ id: leads.id }, leads, dosLeads)
    const dasConversas =
      alvo.tipo === 'cnpj'
        ? inArray(conversas.leadId, idsDosLeads)
        : (or(
            naLista(conversas.telefone, variantes([alvo.valor])),
            inArray(conversas.leadId, idsDosLeads),
          ) as SQL)
    const idsDasConversas = contas.selecionarCampos({ id: conversas.id }, conversas, dasConversas)
    return {
      numeros,
      dosLeads,
      dasConversas,
      dasMensagens: inArray(mensagens.conversaId, idsDasConversas),
      dosAvisos: avisosDosContatos(numeros),
    }
  }

  /** O que o pedido apaga, sem apagar nada. */
  async function levantar(alvo: AlvoDoApagamento): Promise<LevantamentoDoApagamento> {
    const cnpjs: string[] = []
    const cnpjsEncontrados = new Set<string>()
    const telefones = new Set<string>()
    const contatos = new Set<string>()
    const juntar = (destino: Set<string>, lista: (string | null)[]) => {
      for (const telefone of lista) {
        if (!telefone) continue
        const normalizado = telefoneDeComparacao(telefone)
        if (normalizado) destino.add(normalizado)
      }
    }

    if (alvo.tipo === 'telefone') {
      telefones.add(alvo.valor)
      contatos.add(alvo.valor)
      const comCnpj = await contas.selecionarCampos(
        { cnpj: leads.cnpj },
        leads,
        and(naLista(leads.telefone, variantes([alvo.valor])), isNotNull(leads.cnpj)) as SQL,
      )
      for (const { cnpj } of comCnpj) if (cnpj) cnpjsEncontrados.add(cnpj)
    } else {
      cnpjs.push(alvo.valor)
      const dosLeads = await contas.selecionarCampos(
        { telefone: leads.telefone },
        leads,
        eq(leads.cnpj, alvo.valor),
      )
      const dasConversas = await contas.selecionarCampos(
        { telefone: conversas.telefone },
        conversas,
        and(
          isNotNull(conversas.telefone),
          inArray(
            conversas.leadId,
            contas.selecionarCampos({ id: leads.id }, leads, eq(leads.cnpj, alvo.valor)),
          ),
        ) as SQL,
      )
      const daEmpresa = [...dosLeads.map((l) => l.telefone), ...dasConversas.map((c) => c.telefone)]
      juntar(contatos, daEmpresa)
      juntar(telefones, [...daEmpresa, ...(await telefonesNaReceita([alvo.valor]))])
    }

    const listaDeTelefones = [...telefones].sort()
    const listaDeContatos = [...contatos].sort()
    const onde = condicoes(alvo, listaDeContatos)
    const bloqueados = variantes(listaDeTelefones)
    const porConta = sql<number>`count(*)`

    const [porLeads, porConversas, porMensagens, leadsFora, conversasFora] = await Promise.all([
      contas
        .selecionarCampos({ contaId: leads.contaId, n: porConta }, leads, onde.dosLeads)
        .groupBy(leads.contaId),
      contas
        .selecionarCampos({ contaId: conversas.contaId, n: porConta }, conversas, onde.dasConversas)
        .groupBy(conversas.contaId),
      contas
        .selecionarCampos({ contaId: mensagens.contaId, n: porConta }, mensagens, onde.dasMensagens)
        .groupBy(mensagens.contaId),
      contas.contar(
        leads,
        and(
          naLista(leads.telefone, bloqueados),
          // Lead sem CNPJ deixa a comparação nula: conta como fora do pedido.
          sql`coalesce(not (${onde.dosLeads}), 1)`,
        ) as SQL,
      ),
      contas.contar(
        conversas,
        and(
          naLista(conversas.telefone, bloqueados),
          // `lead_id` nulo deixa o `in` nulo: a conversa sem lead conta como fora do pedido.
          sql`coalesce(not (${onde.dasConversas}), 1)`,
        ) as SQL,
      ),
    ])
    const resumo = new Map<string, ContaNoApagamento>()
    const daConta = (contaId: string) => {
      let linha = resumo.get(contaId)
      if (!linha) {
        linha = { contaId: contaId as IdConta, nome: null, leads: 0, conversas: 0, mensagens: 0 }
        resumo.set(contaId, linha)
      }
      return linha
    }
    for (const { contaId, n } of porLeads) daConta(contaId).leads = Number(n)
    for (const { contaId, n } of porConversas) daConta(contaId).conversas = Number(n)
    for (const { contaId, n } of porMensagens) daConta(contaId).mensagens = Number(n)

    // No máximo 90 nomes por consulta (o D1 aceita 100 parâmetros).
    const ids = [...resumo.keys()]
    for (let i = 0; i < ids.length; i += 90) {
      const nomes = await plataforma.selecionarCampos(
        { id: usuarios.id, nome: usuarios.nome },
        usuarios,
        inArray(usuarios.id, ids.slice(i, i + 90)),
      )
      for (const { id, nome } of nomes) daConta(id).nome = nome
    }

    const [reservasAchadas, verificacoes, avisos, vistas, jaBloqueados, jaSuprimidos] =
      await Promise.all([
        plataforma.contar(reservas, naLista(reservas.telefone, onde.numeros)),
        plataforma.contar(
          verificacoesDeWhatsapp,
          naLista(verificacoesDeWhatsapp.telefone, onde.numeros),
        ),
        plataforma.contar(avisosRecebidos, onde.dosAvisos),
        cnpjs.length ? contas.contar(empresasVistas, inArray(empresasVistas.cnpj, cnpjs)) : 0,
        plataforma.contar(
          bloqueios,
          and(
            naLista(bloqueios.telefone, listaDeTelefones),
            eq(bloqueios.motivo, 'pedido'),
            isNull(bloqueios.origemConta),
          ) as SQL,
        ),
        cnpjs.length
          ? plataforma.contar(
              cnpjsSuprimidos,
              and(
                inArray(cnpjsSuprimidos.cnpj, cnpjs),
                eq(cnpjsSuprimidos.motivo, 'pedido_de_apagamento'),
              ) as SQL,
            )
          : 0,
      ])

    return {
      alvo,
      cnpjs,
      telefones: listaDeTelefones,
      contatos: listaDeContatos,
      cnpjsEncontrados: [...cnpjsEncontrados].sort(),
      foraDoPedido: { leads: leadsFora, conversas: conversasFora },
      contas: [...resumo.values()].sort(
        (a, b) =>
          b.conversas - a.conversas || b.leads - a.leads || a.contaId.localeCompare(b.contaId),
      ),
      outros: { reservas: reservasAchadas, verificacoes, avisos, empresasVistas: vistas },
      jaBloqueados,
      jaSuprimidos,
    }
  }

  return {
    levantar,

    /**
     * Apaga a empresa em todas as contas, bloqueia os telefones, suprime os CNPJs e grava a
     * auditoria, tudo num lote só (atômico no D1). `confirmacao` é o telefone ou o CNPJ digitado
     * de novo pelo fundador; `justificativa`, o motivo (obrigatório, fica na auditoria).
     */
    async apagar(pedido: {
      alvo: AlvoDoApagamento
      confirmacao: string
      justificativa: string | undefined
      autor: IdConta
      agora: Instante
    }): Promise<ResultadoDoApagamento> {
      const confirmado = alvoDoApagamento(pedido.confirmacao)
      if (
        !confirmado ||
        confirmado.tipo !== pedido.alvo.tipo ||
        confirmado.valor !== pedido.alvo.valor
      ) {
        return { ok: false, motivo: 'confirmacao_diferente' }
      }
      const justificativa = justificativaValida(pedido.justificativa)
      if (!justificativa) return { ok: false, motivo: 'sem_motivo' }

      const levantamento = await levantar(pedido.alvo)
      if (jaAtendido(levantamento)) return { ok: true, registro: null, levantamento }

      const { agora } = pedido
      const { cnpjs, telefones } = levantamento
      const onde = condicoes(pedido.alvo, levantamento.contatos)
      const soma = (campo: 'leads' | 'conversas' | 'mensagens') =>
        levantamento.contas.reduce((total, conta) => total + conta[campo], 0)
      const registro: RegistroDeAcaoAdministrativa = {
        id: crypto.randomUUID(),
        tipo: 'apagar_empresa',
        contaAlvo: null,
        telefone: pedido.alvo.tipo === 'telefone' ? pedido.alvo.valor : null,
        detalhe: {
          justificativa,
          alvo: pedido.alvo.tipo,
          cnpj: pedido.alvo.tipo === 'cnpj' ? pedido.alvo.valor : null,
          cnpjs,
          telefones,
          contas: levantamento.contas.length,
          leads: soma('leads'),
          conversas: soma('conversas'),
          mensagens: soma('mensagens'),
          ...levantamento.outros,
          // Só as contagens do que ficou: os CNPJs achados pelo telefone não entram (o pedido não
          // os nomeia).
          foraDoPedido: levantamento.foraDoPedido,
        },
        autor: pedido.autor,
        criadoEm: agora,
      }

      // A ordem importa (chaves estrangeiras): as conversas saem antes dos leads, senão perderiam
      // o vínculo (`lead_id` é `set null`) e não seriam achadas pelo CNPJ. Mensagens e passagens
      // saem em cascata com a conversa; a fila de envio, com o lead.
      await plataforma.lote([
        plataforma.inserir(acoesAdministrativas, registro),
        ...(cnpjs.length
          ? [
              plataforma
                .inserir(
                  cnpjsSuprimidos,
                  cnpjs.map((cnpj) => ({
                    cnpj,
                    motivo: 'pedido_de_apagamento' as const,
                    criadoEm: agora,
                  })),
                )
                // Se já estava suprimido por um pedido de parar, o motivo muda e a data fica.
                .onConflictDoUpdate({
                  target: cnpjsSuprimidos.cnpj,
                  set: { motivo: 'pedido_de_apagamento' },
                }),
            ]
          : []),
        // Em partes de 20 linhas (4 parâmetros cada): o D1 aceita no máximo 100 por consulta.
        ...partes(telefones, 20).map((parte) =>
          plataforma
            .inserir(
              bloqueios,
              parte.map((telefone) => ({
                telefone,
                motivo: 'pedido' as const,
                origemConta: null,
                criadoEm: agora,
              })),
            )
            // A recusa de uma conta pode ser desfeita se o lead voltar com interesse; o pedido,
            // sem conta de origem, não.
            .onConflictDoUpdate({
              target: bloqueios.telefone,
              set: { motivo: 'pedido', origemConta: null },
            }),
        ),
        contas.apagar(conversas, onde.dasConversas),
        contas.apagar(leads, onde.dosLeads),
        plataforma.apagar(reservas, naLista(reservas.telefone, onde.numeros)),
        plataforma.apagar(
          verificacoesDeWhatsapp,
          naLista(verificacoesDeWhatsapp.telefone, onde.numeros),
        ),
        plataforma.apagar(avisosRecebidos, onde.dosAvisos),
        ...(cnpjs.length
          ? [contas.apagar(empresasVistas, inArray(empresasVistas.cnpj, cnpjs))]
          : []),
      ])
      return { ok: true, registro, levantamento }
    },
  }
}

export type MotivoDaRecusaDoApagamento =
  /** O telefone ou CNPJ digitado na confirmação não é o do pedido. */
  | 'confirmacao_diferente'
  /** Sem o motivo (a justificativa), o apagamento não é feito. */
  | 'sem_motivo'

export type ResultadoDoApagamento =
  | {
      ok: true
      /** `null`: o pedido já tinha sido atendido e nada mudou (não grava outra auditoria). */
      registro: RegistroDeAcaoAdministrativa | null
      levantamento: LevantamentoDoApagamento
    }
  | { ok: false; motivo: MotivoDaRecusaDoApagamento }
