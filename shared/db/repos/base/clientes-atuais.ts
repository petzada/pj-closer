// Clientes atuais da conta (RF13) em `empresas_ocultas`, motivo `cliente_da_conta`, só por
// `daConta`. As regras da planilha ficam em `shared/base/clientes-atuais.ts`.
//
// O cliente com CNPJ ganha também o `lugar_id` da Receita (`receita:<cnpj>`): é por ele que a busca
// da Receita reconhece a empresa oculta (`repositorioDeOcultos.filtrarCandidatos`). O e-mail, em
// minúsculas, tira da abordagem o lead com o mesmo e-mail (decisão na #124). Ele não é chave da
// linha: dois clientes com o mesmo e-mail (um contador, um e-mail de grupo) continuam duas linhas,
// e só a primeira guarda o e-mail (o índice é único por conta).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import { type ClienteAtual, MAXIMO_DE_CLIENTES_POR_IMPORTACAO } from '../../../base/clientes-atuais'
import type { IdConta } from '../../../contratos/conta'
import { lugarIdDaReceita } from '../../../contratos/receita'
import type { Instante } from '../../../contratos/tempo'
import { daConta, type Linha } from '../../dono'
import { empresasOcultas } from '../../esquema'
import { emailDaChave } from '../ocultos/ocultos'
import { telefoneDeComparacao } from '../protecao/protecao'

/** Clientes por ida ao banco: quatro chaves por cliente cabem nos 100 parâmetros do D1. */
const LOTE = 24

interface Chaves {
  telefone: string | null
  cnpj: string | null
  lugarId: string | null
  email: string | null
}

/** As chaves que dizem que duas linhas são a mesma empresa. O e-mail fica de fora. */
const CAMPOS_DAS_CHAVES = ['telefone', 'cnpj', 'lugarId'] as const

function chavesDoCliente(cliente: ClienteAtual): Chaves {
  return {
    // Mesmo formato das ocultas à mão (`repositorioDeOcultos`), para a busca comparar.
    telefone: cliente.telefone ? telefoneDeComparacao(cliente.telefone) : null,
    cnpj: cliente.cnpj,
    lugarId: cliente.cnpj ? lugarIdDaReceita(cliente.cnpj) : null,
    email: emailDaChave(cliente.email),
  }
}

function casa(linha: Chaves, chaves: Chaves): boolean {
  return CAMPOS_DAS_CHAVES.some((campo) => !!chaves[campo] && linha[campo] === chaves[campo])
}

type Escopo = ReturnType<typeof daConta>

/** As ocultas da conta que casam com algum cliente da parte (até `LOTE` clientes). */
async function ocultasQueCasam(
  escopo: Escopo,
  parte: { chaves: Chaves }[],
): Promise<(Chaves & { id: string })[]> {
  const telefones = [...new Set(parte.flatMap(({ chaves }) => chaves.telefone ?? []))]
  const cnpjs = [...new Set(parte.flatMap(({ chaves }) => chaves.cnpj ?? []))]
  const lugares = [...new Set(parte.flatMap(({ chaves }) => chaves.lugarId ?? []))]
  const emails = [...new Set(parte.flatMap(({ chaves }) => chaves.email ?? []))]
  const condicoes: SQL[] = []
  if (telefones.length) condicoes.push(inArray(empresasOcultas.telefone, telefones))
  if (cnpjs.length) condicoes.push(inArray(empresasOcultas.cnpj, cnpjs))
  if (lugares.length) condicoes.push(inArray(empresasOcultas.lugarId, lugares))
  if (emails.length) condicoes.push(inArray(empresasOcultas.email, emails))
  if (!condicoes.length) return []
  return escopo.selecionarCampos(
    {
      id: empresasOcultas.id,
      telefone: empresasOcultas.telefone,
      cnpj: empresasOcultas.cnpj,
      lugarId: empresasOcultas.lugarId,
      email: empresasOcultas.email,
    },
    empresasOcultas,
    or(...condicoes) as SQL,
  )
}

/**
 * Sem gravar: quantos dos clientes seriam novos e quantos já estão na lista da conta (casam com uma
 * oculta, de uma importação anterior ou excluída à mão). Para a prévia da importação.
 */
export async function conferirClientesAtuais(
  d1: D1Database,
  contaId: IdConta,
  clientes: ClienteAtual[],
): Promise<{ novos: number; jaNaLista: number }> {
  const escopo = daConta(d1, contaId)
  let jaNaLista = 0
  for (let i = 0; i < clientes.length; i += LOTE) {
    const parte = clientes
      .slice(i, i + LOTE)
      .map((cliente) => ({ chaves: chavesDoCliente(cliente) }))
    const existentes = await ocultasQueCasam(escopo, parte)
    jaNaLista += parte.filter(({ chaves }) =>
      existentes.some((linha) => casa(linha, chaves)),
    ).length
  }
  return { novos: clientes.length - jaNaLista, jaNaLista }
}

/**
 * Grava os clientes como empresas ocultas da conta, em lotes do D1. Repetir é seguro. O cliente
 * que casa com uma oculta que já existe (por esta importação ou por uma exclusão à mão), pelo
 * telefone, pelo CNPJ ou pelo `lugar_id` (nunca pelo e-mail), não vira outra linha: a existente
 * ganha as chaves que faltam e que nenhuma outra oculta da conta usa, como em `repositorioDeOcultos.ocultar`. Assim a
 * empresa oculta à mão pelo telefone passa a sair também pelo CNPJ. Devolve quantas linhas novas
 * entraram.
 */
export async function importarClientesAtuais(
  d1: D1Database,
  contaId: IdConta,
  clientes: ClienteAtual[],
  agora: Instante,
): Promise<number> {
  if (clientes.length > MAXIMO_DE_CLIENTES_POR_IMPORTACAO) {
    throw new RangeError(
      `Importação com mais de ${MAXIMO_DE_CLIENTES_POR_IMPORTACAO} clientes: divida a planilha.`,
    )
  }
  const escopo = daConta(d1, contaId)
  let entraram = 0
  for (let i = 0; i < clientes.length; i += LOTE) {
    const parte = clientes.slice(i, i + LOTE).map((cliente) => ({
      cliente,
      chaves: chavesDoCliente(cliente),
    }))
    const existentes = await ocultasQueCasam(escopo, parte)

    const insercoes = []
    const alteracoes = []
    for (const { cliente, chaves } of parte) {
      const achadas = existentes.filter((linha) => casa(linha, chaves))
      // O e-mail só entra se nenhuma outra oculta da conta nem outro cliente do lote já o usa (a
      // consulta trouxe toda oculta com um dos e-mails da parte, e as novas entram em `existentes`).
      const emailLivre =
        chaves.email !== null && !existentes.some((linha) => linha.email === chaves.email)
      if (achadas.length === 0) {
        const nova = { id: crypto.randomUUID(), ...chaves, email: emailLivre ? chaves.email : null }
        existentes.push(nova)
        insercoes.push(
          escopo
            .inserir(empresasOcultas, {
              ...nova,
              nome: cliente.nome,
              motivo: 'cliente_da_conta',
              criadoEm: agora,
            })
            .onConflictDoNothing()
            .returning(),
        )
        continue
      }
      // Completa a principal com as chaves que faltam e que nenhuma outra oculta já usa.
      const [principal] = achadas
      const faltam: Partial<Chaves> = {}
      for (const campo of CAMPOS_DAS_CHAVES) {
        const valor = chaves[campo]
        if (valor && principal[campo] === null && !achadas.some((a) => a[campo] === valor)) {
          faltam[campo] = valor
          principal[campo] = valor
        }
      }
      if (emailLivre && principal.email === null) {
        faltam.email = chaves.email
        principal.email = chaves.email
      }
      if (Object.keys(faltam).length > 0) {
        alteracoes.push(
          escopo.atualizar(empresasOcultas, faltam, eq(empresasOcultas.id, principal.id)),
        )
      }
    }
    const consultas = [...insercoes, ...alteracoes]
    if (consultas.length === 0) continue
    const [primeira, ...demais] = consultas
    const resultados = await escopo.lote([primeira!, ...demais])
    entraram += resultados
      .slice(0, insercoes.length)
      .reduce((total, linhas) => total + (linhas as unknown[]).length, 0)
  }
  return entraram
}

/** Clientes por página da lista. */
export const CLIENTES_POR_PAGINA = 50

const DO_CLIENTE = eq(empresasOcultas.motivo, 'cliente_da_conta')

/**
 * Filtro da busca na lista: o nome ou o e-mail contêm o texto (sem caixa) ou, com ao menos 3
 * dígitos, o CNPJ ou o telefone contêm os dígitos. `instr` em vez de `like`: o texto da pessoa não
 * vira padrão.
 */
function filtroDaBusca(busca: string | undefined): SQL | undefined {
  const texto = busca?.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!texto) return undefined
  const digitos = texto.replace(/\D/g, '')
  const condicoes: SQL[] = [
    sql`instr(lower(${empresasOcultas.nome}), ${texto}) > 0`,
    sql`instr(coalesce(${empresasOcultas.email}, ''), ${texto}) > 0`,
  ]
  if (digitos.length >= 3) {
    condicoes.push(sql`instr(coalesce(${empresasOcultas.cnpj}, ''), ${digitos}) > 0`)
    condicoes.push(sql`instr(coalesce(${empresasOcultas.telefone}, ''), ${digitos}) > 0`)
  }
  return or(...condicoes)
}

export interface PaginaDeClientesAtuais {
  clientes: Linha<typeof empresasOcultas>[]
  /** Todos os clientes atuais da conta. */
  total: number
  /** Os que a busca acha (igual a `total` sem busca). */
  achados: number
}

/**
 * Uma página dos clientes atuais da conta, do mais recente para o mais antigo, a partir da posição
 * `inicio` (quantos a tela já tem), com a busca por nome, CNPJ ou telefone.
 */
export async function paginaDeClientesAtuais(
  d1: D1Database,
  contaId: IdConta,
  { busca, inicio = 0 }: { busca?: string; inicio?: number } = {},
): Promise<PaginaDeClientesAtuais> {
  const escopo = daConta(d1, contaId)
  const filtro = filtroDaBusca(busca)
  const onde = filtro ? (and(DO_CLIENTE, filtro) as SQL) : DO_CLIENTE
  const [clientes, total, achados] = await Promise.all([
    escopo
      .selecionar(empresasOcultas, onde)
      .orderBy(desc(empresasOcultas.criadoEm), desc(empresasOcultas.id))
      .limit(CLIENTES_POR_PAGINA)
      .offset(Math.max(0, Math.floor(inicio))),
    escopo.contar(empresasOcultas, DO_CLIENTE),
    filtro ? escopo.contar(empresasOcultas, onde) : null,
  ])
  return { clientes, total, achados: achados ?? total }
}

/**
 * Tira o cliente da lista: ele volta a poder ser abordado. Só apaga cliente atual da conta (a
 * empresa excluída à mão não sai por aqui). Devolve se apagou.
 */
export async function removerClienteAtual(
  d1: D1Database,
  contaId: IdConta,
  id: string,
): Promise<boolean> {
  const apagadas = await daConta(d1, contaId)
    .apagar(empresasOcultas, and(DO_CLIENTE, eq(empresasOcultas.id, id)) as SQL)
    .returning({ id: empresasOcultas.id })
  return apagadas.length > 0
}

/** Os clientes atuais importados pela conta, do mais antigo para o mais novo. */
export async function clientesAtuaisDaConta(
  d1: D1Database,
  contaId: IdConta,
): Promise<Linha<typeof empresasOcultas>[]> {
  return daConta(d1, contaId)
    .selecionar(empresasOcultas, eq(empresasOcultas.motivo, 'cliente_da_conta'))
    .orderBy(asc(empresasOcultas.criadoEm), asc(empresasOcultas.id))
}
