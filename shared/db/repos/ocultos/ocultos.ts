// Empresas ocultas da conta (tema 1, item 1, de `docs/prd.md`). "Excluir
// empresa" é ocultar para sempre NA CONTA: ela não aparece nas buscas (Google e Receita), não entra
// em campanha e o motor descarta o item que já estiver na fila. Nunca toca no bloqueio global
// (`bloqueios`). Fala com o banco só por `daConta`.
//
// A chave é o telefone (formato de comparação: só dígitos, com DDI) e, quando houver, o `lugar_id`
// (do Google, ou `receita:<cnpj>`), para a empresa não voltar com outro número. Os dois índices
// únicos aceitam nulo: a empresa sem `lugar_id` ou sem telefone entra normalmente. O cliente atual
// importado (RF13) também pode guardar o e-mail (`../base/clientes-atuais.ts`): o candidato ou lead
// com o mesmo e-mail, sem caixa, fica de fora. O e-mail tira da abordagem, mas não junta linhas: a
// exclusão à mão (`ocultar`) casa só pelo telefone e pelo `lugar_id`.
//
// Quem usa:
// - A exclusão (`./excluir.ts`): `ocultar`.
// - A busca (integração à parte): `filtrarCandidatos` tira da lista os candidatos ocultos antes de
//   gravar os leads, pelo telefone e pelo `lugarId`.
// - As listas e a fila (campanhas, conversas, motor): as condições `LEAD_OCULTO` e
//   `CONVERSA_OCULTA`, e `estaOculta` para um lead só.
import type { D1Database } from '@cloudflare/workers-types'
import { desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { daConta, type Linha } from '../../dono'
import { conversas, empresasOcultas, leads } from '../../esquema'
import { telefoneDeComparacao } from '../protecao/protecao'

export type EmpresaOculta = Linha<typeof empresasOcultas>

/** O que se sabe da empresa ao ocultar. Pelo menos um dos dois (telefone ou `lugarId`). */
export interface EmpresaParaOcultar {
  telefone: string | null
  lugarId: string | null
  nome: string
}

/** O mínimo de um candidato da busca (Google ou Receita) para saber se está oculto. */
export interface CandidatoDaBusca {
  telefone?: string | null
  lugarId?: string | null
  /** Quando se sabe (lead enriquecido, planilha): casa com o e-mail do cliente atual. */
  email?: string | null
}

/** D1 aceita no máximo 100 parâmetros por consulta: listas maiores vão em partes. */
const PARTE = 90

function emPartes<T>(lista: T[], tamanho = PARTE): T[][] {
  const partes: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) partes.push(lista.slice(i, i + tamanho))
  return partes
}

/** Telefone no formato de comparação; vazio vira `null`. */
function telefoneDaChave(telefone: string | null | undefined): string | null {
  const limpo = telefone?.trim()
  if (!limpo) return null
  return telefoneDeComparacao(limpo) || null
}

function lugarDaChave(lugarId: string | null | undefined): string | null {
  return lugarId?.trim() || null
}

/** E-mail como é gravado: sem espaços nas pontas e em minúsculas; vazio vira `null`. */
export function emailDaChave(email: string | null | undefined): string | null {
  return email?.trim().toLowerCase() || null
}

/**
 * Condição de consulta: o lead (tabela `leads`, sem apelido) é de uma empresa oculta na conta dele,
 * pelo telefone, pelo `lugar_id` ou pelo e-mail (sem caixa). Para juntar às consultas que já
 * filtram a conta (`daConta`).
 */
export const LEAD_OCULTO = sql`exists (select 1 from ${empresasOcultas} where ${empresasOcultas.contaId} = ${leads.contaId} and (${empresasOcultas.telefone} = ${leads.telefone} or ${empresasOcultas.lugarId} = ${leads.lugarId} or ${empresasOcultas.email} = lower(trim(${leads.email}))))`

/**
 * Condição de consulta: a conversa (tabela `conversas`, sem apelido) é de uma empresa oculta e
 * nada chegou nela depois da exclusão. Se o lead voltar a escrever (a última mensagem é mais nova
 * que a exclusão), a conversa volta a aparecer para o usuário, sem automação (tema 1, item 2).
 */
export const CONVERSA_OCULTA = sql`exists (select 1 from ${empresasOcultas} where ${empresasOcultas.contaId} = ${conversas.contaId} and ${empresasOcultas.telefone} = ${conversas.telefone} and coalesce(${conversas.ultimaMensagemEm}, 0) <= ${empresasOcultas.criadoEm})`

export function repositorioDeOcultos(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  /** A linha que casa com o telefone ou com o `lugarId`, se houver. */
  async function existentes(telefone: string | null, lugarId: string | null) {
    const chaves: SQL[] = []
    if (telefone) chaves.push(eq(empresasOcultas.telefone, telefone))
    if (lugarId) chaves.push(eq(empresasOcultas.lugarId, lugarId))
    if (!chaves.length) return []
    return escopo.selecionar(empresasOcultas, or(...chaves) as SQL)
  }

  return {
    /**
     * Oculta a empresa na conta. Idempotente: a empresa já oculta (pelo telefone ou pelo
     * `lugarId`) ganha a chave que faltava (se nenhuma outra linha a usa) e a data da exclusão
     * passa a ser `agora`, para a conversa em que o lead voltou a escrever sumir de novo
     * (`CONVERSA_OCULTA`). Lança erro se não vier telefone nem `lugarId`.
     */
    async ocultar(empresa: EmpresaParaOcultar, agora: number): Promise<EmpresaOculta> {
      const telefone = telefoneDaChave(empresa.telefone)
      const lugarId = lugarDaChave(empresa.lugarId)
      if (!telefone && !lugarId) throw new Error('Empresa sem telefone e sem lugar para ocultar.')
      const nome = empresa.nome.trim().slice(0, 200) || 'Empresa'

      const achadas = await existentes(telefone, lugarId)
      if (!achadas.length) {
        await escopo
          .inserir(empresasOcultas, {
            id: crypto.randomUUID(),
            telefone,
            lugarId,
            nome,
            criadoEm: agora,
          })
          .onConflictDoNothing()
        const [gravada] = await existentes(telefone, lugarId)
        if (!gravada) throw new Error('Não foi possível ocultar a empresa.')
        return gravada
      }

      const telefoneLivre = telefone !== null && !achadas.some((a) => a.telefone === telefone)
      const lugarLivre = lugarId !== null && !achadas.some((a) => a.lugarId === lugarId)
      const [principal] = achadas
      // Excluir à mão um cliente atual importado passa a linha a `excluida`: senão, tirar o cliente
      // da lista (`removerClienteAtual`) apagaria também a exclusão.
      await escopo.atualizar(
        empresasOcultas,
        {
          criadoEm: agora,
          motivo: 'excluida',
          ...(telefoneLivre && principal.telefone === null ? { telefone } : {}),
          ...(lugarLivre && principal.lugarId === null ? { lugarId } : {}),
        },
        eq(empresasOcultas.id, principal.id),
      )
      if (achadas.length > 1) {
        await escopo.atualizar(
          empresasOcultas,
          { criadoEm: agora, motivo: 'excluida' },
          inArray(
            empresasOcultas.id,
            achadas.slice(1).map((a) => a.id),
          ),
        )
      }
      return (await escopo.primeiro(empresasOcultas, eq(empresasOcultas.id, principal.id)))!
    },

    /** A empresa (pelo telefone, pelo `lugarId` ou pelo e-mail) está oculta na conta? */
    async estaOculta(empresa: CandidatoDaBusca): Promise<boolean> {
      const achadas = await existentes(
        telefoneDaChave(empresa.telefone),
        lugarDaChave(empresa.lugarId),
      )
      if (achadas.length > 0) return true
      const email = emailDaChave(empresa.email)
      return (
        email !== null &&
        (await escopo.contar(empresasOcultas, eq(empresasOcultas.email, email))) > 0
      )
    },

    /**
     * Tira da lista os candidatos da busca (Google ou Receita) que a conta ocultou, pelo telefone
     * (comparado no formato de comparação), pelo `lugarId` ou, quando o candidato tem, pelo e-mail
     * (sem caixa). Mantém a ordem e os demais campos. Uma ida ao banco a cada 30 candidatos. A
     * busca chama antes de gravar os leads.
     */
    async filtrarCandidatos<T extends CandidatoDaBusca>(candidatos: T[]): Promise<T[]> {
      if (!candidatos.length) return candidatos
      const telefones = new Set<string>()
      const lugares = new Set<string>()
      const emails = new Set<string>()
      const unicos = (valores: (string | null)[]) => [
        ...new Set(valores.filter((v): v is string => v !== null)),
      ]
      // Em partes de 30: o telefone, o lugar e o e-mail de cada candidato cabem nos 90 parâmetros.
      for (const parte of emPartes(candidatos, PARTE / 3)) {
        const fones = unicos(parte.map((c) => telefoneDaChave(c.telefone)))
        const lugaresDaParte = unicos(parte.map((c) => lugarDaChave(c.lugarId)))
        const emailsDaParte = unicos(parte.map((c) => emailDaChave(c.email)))
        const chaves: SQL[] = []
        if (fones.length) chaves.push(inArray(empresasOcultas.telefone, fones))
        if (lugaresDaParte.length) chaves.push(inArray(empresasOcultas.lugarId, lugaresDaParte))
        if (emailsDaParte.length) chaves.push(inArray(empresasOcultas.email, emailsDaParte))
        if (!chaves.length) continue
        const linhas = await escopo.selecionarCampos(
          {
            telefone: empresasOcultas.telefone,
            lugarId: empresasOcultas.lugarId,
            email: empresasOcultas.email,
          },
          empresasOcultas,
          or(...chaves) as SQL,
        )
        for (const linha of linhas) {
          if (linha.telefone) telefones.add(linha.telefone)
          if (linha.lugarId) lugares.add(linha.lugarId)
          if (linha.email) emails.add(linha.email)
        }
      }
      if (!telefones.size && !lugares.size && !emails.size) return candidatos
      return candidatos.filter((c) => {
        const telefone = telefoneDaChave(c.telefone)
        const lugarId = lugarDaChave(c.lugarId)
        const email = emailDaChave(c.email)
        return (
          !(telefone && telefones.has(telefone)) &&
          !(lugarId && lugares.has(lugarId)) &&
          !(email && emails.has(email))
        )
      })
    },

    /** As empresas ocultas da conta, da exclusão mais recente para a mais antiga. */
    async listar(limite = 100): Promise<EmpresaOculta[]> {
      return escopo
        .selecionar(empresasOcultas)
        .orderBy(desc(empresasOcultas.criadoEm))
        .limit(Math.min(Math.max(limite, 1), 500))
    },
  }
}

export type RepositorioDeOcultos = ReturnType<typeof repositorioDeOcultos>
