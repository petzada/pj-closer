// A busca de empresas novas pela base da Receita (R2.1 a R2.10, R3.2, R3.3, R3.7, R3.8, R4.2,
// R4.3, R6.1, R6.2). Os passos, do mais barato ao mais caro:
//   1. filtros (novos ou de uma busca anterior, para as "próximas 60"), cota e trava de estoque;
//   2. reserva da busca na cota, antes de qualquer trabalho;
//   3. candidatas lidas em blocos pela ordem do índice `empresas_busca_idx` (celular primeiro, da
//      mais recente para a mais antiga). O banco da Receita é outro D1, sem junção com o
//      principal: cada bloco é filtrado lá (CNPJs suprimidos, empresas já vistas pela conta,
//      telefones bloqueados ou reservados por outra conta e números sem WhatsApp no cache), até
//      juntar 60 ou acabar a base;
//   4. WhatsApp dos dois telefones de cada uma pelo mesmo caminho da busca do Google: cache global
//      de 30 dias e um lote só no provedor para o resto. Fica o número com WhatsApp; com os dois,
//      o celular. A verificação que falha deixa a empresa como "não confirmado"; 10 ou mais
//      números e nenhum com WhatsApp é anomalia (nada vai ao cache);
//   5. a empresa sem WhatsApp é descartada e não é guardada (R3.6); as com WhatsApp viram lead
//      livre (ou enriquecem o lead que a conta já tinha no telefone, R3.8); as 60 lidas entram em
//      `empresas_vistas`, e a busca seguinte traz as 60 seguintes.
import type { D1Database } from '@cloudflare/workers-types'
import {
  MINIMO_PARA_ANOMALIA,
  type EstadoDoWhatsapp,
  type SituacaoDaVerificacao,
} from '../../contratos/busca'
import type { IdConta } from '../../contratos/conta'
import {
  EMPRESAS_POR_BUSCA_DA_RECEITA,
  lugarIdDaReceita,
  type Atividade,
  type EmpresaDaReceita,
  type FiltrosDaReceita,
  type Municipio,
  type PedidoDeBuscaDaReceita,
  type RespostaDaBuscaDaReceita,
} from '../../contratos/receita'
import type { NumeroVerificado, ProvedorWhatsApp } from '../../contratos/whatsapp'
import { mensagemDeEstoqueCheio } from '../../cotas/estoque'
import {
  cotaDaReceita,
  limiteDaReserva,
  mensagemDeCotaDaReceitaEsgotada,
  podeBuscarNaReceita,
} from '../../cotas/receita'
import { estoqueDaConta } from '../../cotas/uso'
import { cacheDeVerificacao } from '../../db/repos/leads/verificacoes'
import { cnpjsSuprimidosEntre } from '../../db/repos/protecao/cnpjs-suprimidos'
import { repositorioDeOcultos } from '../../db/repos/ocultos/ocultos'
import { repositorioDeBloqueios, repositorioDeReservas } from '../../db/repos/protecao/protecao'
import {
  blocoDeCandidatas,
  cnaesPorCodigos,
  municipioPorCodigo,
  type EmpresaDaBase,
} from '../../db/repos/receita/base'
import { repositorioDeBuscasDaReceita, type BuscaDaReceita } from '../../db/repos/receita/buscas'
import { cnpjsJaVistos, registrarEmpresasVistas } from '../../db/repos/receita/empresas-vistas'
import { casarRespostas, escolherNumero } from '../../places/busca'
import {
  ErroDaBuscaDaReceita,
  filtrosValidos,
  MENSAGENS_DA_RECEITA,
  nichoValido,
  nomeExibido,
} from './comum'

export interface DependenciasDaBuscaDaReceita {
  /** Banco principal. */
  d1: D1Database
  /** Banco da Receita (`ambiente().RECEITA`), só leitura. */
  receita: D1Database
  /** Conta que busca. Sai sempre da sessão. */
  contaId: IdConta
  provedor: Pick<ProvedorWhatsApp, 'verificarNumeros'>
  /** Conexão de WhatsApp da própria conta. Sem ela, a busca recusa antes de gastar a cota. */
  instancia: string | null
  /** Injetável nos testes. */
  agora?: () => number
}

/** Candidatas lidas da base por vez. */
export const TAMANHO_DO_BLOCO = 200
/** Teto de blocos por busca: com quase tudo já visto, a busca para em vez de varrer a cidade. */
export const MAXIMO_DE_BLOCOS = 15

interface Candidata {
  empresa: EmpresaDaBase
  /** Os telefones que ainda podem ter WhatsApp, na ordem da base. */
  telefones: string[]
}

function textoDoErro(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

/** Nicho e filtros do pedido: novos, validados, ou os de uma busca anterior da conta. */
async function filtrosDoPedido(
  d1: D1Database,
  contaId: IdConta,
  pedido: PedidoDeBuscaDaReceita,
): Promise<{ nicho: string; filtros: FiltrosDaReceita }> {
  if ('repetirDe' in pedido) {
    const anterior: BuscaDaReceita | null =
      typeof pedido.repetirDe === 'string'
        ? await repositorioDeBuscasDaReceita(d1, contaId).obter(pedido.repetirDe)
        : null
    const filtros = anterior ? filtrosValidos(anterior.filtros) : null
    if (!anterior || !filtros) {
      throw new ErroDaBuscaDaReceita(
        'busca_nao_encontrada',
        MENSAGENS_DA_RECEITA.busca_nao_encontrada,
      )
    }
    return { nicho: anterior.nicho, filtros }
  }
  const nicho = nichoValido(pedido.nicho)
  const filtros = filtrosValidos(pedido.filtros)
  if (!nicho || !filtros) {
    throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
  }
  return { nicho, filtros }
}

/**
 * Lê as candidatas em blocos, na ordem do índice, e tira as que a conta não pode abordar, até
 * juntar `EMPRESAS_POR_BUSCA_DA_RECEITA` ou acabar a base. Um número bloqueado ou reservado por
 * outra conta tira a empresa inteira, como no Google; o número sem WhatsApp no cache sai da lista
 * da empresa, e a empresa sem nenhum número sobrando sai da busca.
 */
async function lerCandidatas(
  { d1, receita, contaId }: DependenciasDaBuscaDaReceita,
  filtros: FiltrosDaReceita,
  agora: number,
): Promise<{ candidatas: Candidata[]; guardadas: Map<string, boolean> }> {
  const candidatas: Candidata[] = []
  const guardadas = new Map<string, boolean>()
  const numerosTomados = new Set<string>()
  const cache = cacheDeVerificacao(d1)
  let pular = 0
  for (let bloco = 0; bloco < MAXIMO_DE_BLOCOS; bloco += 1) {
    const lidas = await blocoDeCandidatas(receita, filtros, agora, pular, TAMANHO_DO_BLOCO)
    pular += lidas.length
    const cnpjs = lidas.map((empresa) => empresa.cnpj)
    const [suprimidos, vistos] = await Promise.all([
      cnpjsSuprimidosEntre(d1, cnpjs),
      cnpjsJaVistos(d1, contaId, cnpjs),
    ])
    const naoVistas = lidas
      .filter((empresa) => !suprimidos.has(empresa.cnpj) && !vistos.has(empresa.cnpj))
      .map((empresa) => ({
        empresa,
        telefones: [...new Set([empresa.telefone1, empresa.telefone2])].filter(
          (telefone): telefone is string => Boolean(telefone),
        ),
      }))
    // Empresas que a conta excluiu (tema 1 das melhorias do feedback): fora pelo CNPJ ou por
    // qualquer um dos números.
    const visiveis = new Set(
      (
        await repositorioDeOcultos(d1, contaId).filtrarCandidatos(
          naoVistas.flatMap(({ empresa, telefones }) =>
            telefones.map((telefone) => ({ telefone, lugarId: lugarIdDaReceita(empresa.cnpj) })),
          ),
        )
      ).map((par) => `${par.lugarId} ${par.telefone}`),
    )
    const restantes = naoVistas.filter(({ empresa, telefones }) =>
      telefones.every((t) => visiveis.has(`${lugarIdDaReceita(empresa.cnpj)} ${t}`)),
    )
    const todos = restantes.flatMap((candidata) => candidata.telefones)
    const [bloqueados, reservados, noCache] = await Promise.all([
      repositorioDeBloqueios(d1).bloqueados(todos),
      repositorioDeReservas(d1).foraDaBuscaDa(contaId, todos, agora),
      cache.validas(todos, agora),
    ])
    for (const { empresa, telefones } of restantes) {
      if (candidatas.length >= EMPRESAS_POR_BUSCA_DA_RECEITA) break
      if (telefones.some((t) => bloqueados.has(t) || reservados.has(t))) continue
      // Mesmo número de outra empresa desta busca: fica com a primeira.
      const livres = telefones.filter(
        (t) => !numerosTomados.has(t) && noCache.get(t)?.temWhatsapp !== false,
      )
      if (livres.length === 0) continue
      for (const telefone of livres) {
        numerosTomados.add(telefone)
        const guardada = noCache.get(telefone)
        if (guardada) guardadas.set(telefone, guardada.temWhatsapp)
      }
      candidatas.push({ empresa, telefones: livres })
    }
    if (candidatas.length >= EMPRESAS_POR_BUSCA_DA_RECEITA || lidas.length < TAMANHO_DO_BLOCO) break
  }
  return { candidatas, guardadas }
}

/**
 * Verifica o WhatsApp dos números que o cache não sabe, num lote só, pela conexão da conta.
 * Igual à busca do Google: a falha do provedor não zera a busca (fica `falhou` e os números por
 * confirmar) e a resposta sem nenhum WhatsApp em 10 ou mais números é anomalia (nada vai ao cache).
 */
async function verificarWhatsapp(
  { d1, contaId, provedor, instancia }: DependenciasDaBuscaDaReceita,
  numeros: string[],
  guardadas: Map<string, boolean>,
  agora: number,
  contexto: { buscaId: string; nicho: string },
): Promise<{
  estados: Map<string, EstadoDoWhatsapp>
  verificacao: SituacaoDaVerificacao
  numerosVerificados: number
}> {
  const estados = new Map<string, EstadoDoWhatsapp>()
  for (const [telefone, tem] of guardadas)
    estados.set(telefone, tem ? 'confirmado' : 'sem_whatsapp')
  const aConsultar = numeros.filter((telefone) => !guardadas.has(telefone))
  if (aConsultar.length === 0) return { estados, verificacao: 'ok', numerosVerificados: 0 }

  let respostas: NumeroVerificado[]
  try {
    respostas = await provedor.verificarNumeros(instancia!, aConsultar)
  } catch (erro) {
    console.error('busca da Receita: a verificação de WhatsApp falhou', {
      evento: 'busca_receita_verificacao_falhou',
      buscaId: contexto.buscaId,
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
  const comWhatsapp = resultados.filter((resultado) => resultado.temWhatsapp).length
  if (resultados.length >= MINIMO_PARA_ANOMALIA && comWhatsapp === 0) {
    console.error('busca da Receita: nenhum número com WhatsApp entre os verificados', {
      evento: 'busca_receita_anomalia_de_whatsapp',
      buscaId: contexto.buscaId,
      contaId,
      nicho: contexto.nicho,
      numerosVerificados: resultados.length,
      comWhatsapp,
    })
    return { estados, verificacao: 'anomalia', numerosVerificados: aConsultar.length }
  }
  await cacheDeVerificacao(d1).gravar(resultados, agora)
  for (const resultado of resultados) {
    estados.set(resultado.telefone, resultado.temWhatsapp ? 'confirmado' : 'sem_whatsapp')
  }
  return { estados, verificacao: 'ok', numerosVerificados: aConsultar.length }
}

/**
 * Faz a busca da Receita e grava o resultado na conta. Recusa com `ErroDaBuscaDaReceita`
 * (`filtros_invalidos`, `busca_nao_encontrada`, `sem_conexao`, `cota_esgotada`,
 * `trava_de_estoque`). Falha do provedor de WhatsApp não é erro: as empresas saem como "não
 * confirmado". Erro inesperado devolve a reserva da cota e segue lançado.
 */
export async function buscarNaReceita(
  dependencias: DependenciasDaBuscaDaReceita,
  pedido: PedidoDeBuscaDaReceita,
): Promise<RespostaDaBuscaDaReceita> {
  const { d1, receita, contaId, instancia } = dependencias
  const relogio = dependencias.agora ?? Date.now
  const { nicho, filtros } = await filtrosDoPedido(d1, contaId, pedido)

  const [cidade, atividades] = await Promise.all([
    municipioPorCodigo(receita, filtros.municipio),
    cnaesPorCodigos(receita, filtros.cnaes),
  ])
  if (!cidade || atividades.length !== filtros.cnaes.length) {
    throw new ErroDaBuscaDaReceita('filtros_invalidos', MENSAGENS_DA_RECEITA.filtros_invalidos)
  }
  if (!instancia) {
    throw new ErroDaBuscaDaReceita('sem_conexao', MENSAGENS_DA_RECEITA.sem_conexao)
  }

  const cota = await cotaDaReceita(d1, contaId, relogio())
  if (!podeBuscarNaReceita(cota)) {
    throw new ErroDaBuscaDaReceita(
      'cota_esgotada',
      mensagemDeCotaDaReceitaEsgotada(cota, relogio()),
    )
  }
  const estoque = await estoqueDaConta(d1, contaId, relogio())
  if (estoque.travada) {
    throw new ErroDaBuscaDaReceita('trava_de_estoque', mensagemDeEstoqueCheio(estoque))
  }

  const repo = repositorioDeBuscasDaReceita(d1, contaId)
  const buscaId = await repo.reservar(
    { nicho, cidade: cidade.nome, filtros },
    relogio(),
    limiteDaReserva(cota),
  )
  if (!buscaId) {
    throw new ErroDaBuscaDaReceita(
      'cota_esgotada',
      mensagemDeCotaDaReceitaEsgotada(cota, relogio()),
    )
  }

  try {
    return await concluirBusca(dependencias, { buscaId, nicho, filtros, cidade, atividades })
  } catch (falha) {
    // Se nem a devolução der certo, o erro que vale continua sendo o primeiro.
    await repo.cancelar(buscaId).catch(() => undefined)
    throw falha
  }
}

async function concluirBusca(
  dependencias: DependenciasDaBuscaDaReceita,
  busca: {
    buscaId: string
    nicho: string
    filtros: FiltrosDaReceita
    cidade: Municipio
    atividades: Atividade[]
  },
): Promise<RespostaDaBuscaDaReceita> {
  const { d1, contaId } = dependencias
  const relogio = dependencias.agora ?? Date.now
  const { buscaId, nicho, filtros, cidade } = busca
  const descricao = new Map(busca.atividades.map((a) => [a.cnae, a.descricao]))

  const { candidatas, guardadas } = await lerCandidatas(dependencias, filtros, relogio())
  const { estados, verificacao, numerosVerificados } = await verificarWhatsapp(
    dependencias,
    candidatas.flatMap((candidata) => candidata.telefones),
    guardadas,
    relogio(),
    { buscaId, nicho },
  )

  const escolhidas = candidatas.flatMap(({ empresa, telefones }) => {
    const { telefone, whatsapp } = escolherNumero(telefones, estados)
    return whatsapp === 'sem_whatsapp' ? [] : [{ empresa, telefone, whatsapp }]
  })
  const repo = repositorioDeBuscasDaReceita(d1, contaId)
  const gravados = await repo.concluir(
    buscaId,
    {
      resultadosBrutos: candidatas.length,
      resultadosAproveitaveis: escolhidas.length,
      numerosVerificados,
      verificacao,
    },
    escolhidas.map(({ empresa, telefone, whatsapp }, i) => ({
      cnpj: empresa.cnpj,
      lugarId: lugarIdDaReceita(empresa.cnpj),
      nome: nomeExibido(empresa),
      telefone,
      categoria: descricao.get(empresa.cnae) ?? empresa.cnae,
      cidade: cidade.nome,
      abertaEm: empresa.abertaEm,
      porte: empresa.porte,
      primeiroNomeTitular: empresa.primeiroNomeTitular,
      whatsapp: whatsapp as 'confirmado' | 'nao_confirmado',
      prioridade: escolhidas.length - i,
    })),
    relogio(),
  )
  // Depois dos leads: se a gravação falhar, a conta não perde as empresas que não chegou a ver.
  await registrarEmpresasVistas(
    d1,
    contaId,
    candidatas.map((candidata) => candidata.empresa.cnpj),
    relogio(),
  )

  const porTelefone = new Map(escolhidas.map((escolhida) => [escolhida.telefone, escolhida]))
  const empresas: EmpresaDaReceita[] = gravados.flatMap(({ lead, jaEraLead }) => {
    const escolhida = porTelefone.get(lead.telefone)
    if (!escolhida) return []
    const { empresa } = escolhida
    return [
      {
        leadId: lead.id,
        cnpj: empresa.cnpj,
        nome: nomeExibido(empresa),
        categoria: descricao.get(empresa.cnae) ?? empresa.cnae,
        porte: empresa.porte,
        abertaEm: empresa.abertaEm,
        bairro: empresa.bairro,
        telefone: lead.telefone,
        whatsapp:
          lead.whatsapp === 'confirmado'
            ? 'confirmado'
            : (escolhida.whatsapp as 'confirmado' | 'nao_confirmado'),
        jaEraLead,
      },
    ]
  })

  return {
    buscaId,
    nicho,
    filtros,
    cidade,
    empresas,
    lidas: candidatas.length,
    descartadasSemWhatsapp: candidatas.length - escolhidas.length,
    verificacao,
    contouNaCota: escolhidas.length > 0,
    cota: await cotaDaReceita(d1, contaId, relogio()),
  }
}
