// Repositório do perfil de oferta (o agente de cada vendedor). Fala com o banco só por `daConta`.
//
// Lê e grava `perfis_dos_vendedores` (a tabela antiga, `perfis_de_oferta`, saiu na migration 0052).
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm'
import {
  MAXIMO_DE_PERGUNTAS_FREQUENTES,
  type PerfilParaOAgente,
  type PerguntaFrequente,
} from '../../../contratos/agente'
import type { IdConta } from '../../../contratos/conta'
import { ehTrilhaDeOferta, trilhaDaOferta, type TrilhaDeOferta } from '../../../contratos/oferta'
import {
  NOME_DO_VENDEDOR_PADRAO,
  nomeDoVendedorPelaTrilha,
  type IdVendedor,
} from '../../../contratos/vendedor'
import { daConta, type Linha } from '../../dono'
import { perfisDosVendedores, vendedores } from '../../esquema'

export type PerfilDeOferta = Linha<typeof perfisDosVendedores>

/** Texto do perfil e campos derivados, como saem da redação revisada pelo usuário. */
export interface PerfilRevisado {
  nomeDeApresentacao: string
  texto: string
  precoAPartirDeCentavos: number | null
  portfolioUrl: string | null
}

/** A trilha da oferta como vale para a conta (já com o padrão aplicado). */
export interface OfertaDaConta {
  /** Sem trilha gravada: `sites`. */
  trilha: TrilhaDeOferta
  /**
   * A trilha como foi gravada, sem o padrão: `null` nas contas de antes das trilhas (e enquanto a
   * conta nova não escolheu).
   */
  trilhaEscolhida: TrilhaDeOferta | null
}

/** Caminho JSON de uma chave de `respostas`. Só nomes simples: o caminho vai dentro do SQL. */
function caminhoDa(chave: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(chave)) throw new Error('Chave de resposta inválida.')
  return `$.${chave}`
}

export function repositorioDePerfil(d1: D1Database, contaId: IdConta, vendedorId: IdVendedor) {
  const escopo = daConta(d1, contaId)
  const doVendedor = eq(perfisDosVendedores.vendedorId, vendedorId)
  const doVendedorE = (onde: SQL) => and(doVendedor, onde) as SQL
  const ler = () => escopo.primeiro(perfisDosVendedores, doVendedor)

  async function garantir(agora: number): Promise<void> {
    await escopo
      .inserir(perfisDosVendedores, { vendedorId, criadoEm: agora, atualizadoEm: agora })
      .onConflictDoNothing()
  }

  return {
    /** Cria o perfil vazio, se o vendedor ainda não tem (nunca apaga o que já existe). */
    garantir,

    obter(): Promise<PerfilDeOferta | null> {
      return ler()
    },

    /**
     * Grava as respostas da entrevista (substitui as anteriores). O texto revisado não muda.
     *
     * `manter` lista chaves internas cujo valor JÁ GRAVADO vence o que veio em `respostas` (e que
     * continuam ausentes se não estavam gravadas). A troca acontece dentro do próprio UPDATE: quem
     * leu as respostas, demorou e gravou de volta não desfaz o que `trocarResposta` gravou nesse
     * meio-tempo (a trava da prévia do onboarding).
     */
    async salvarRespostas(
      respostas: Record<string, string>,
      agora: number,
      opcoes: { manter?: string[] } = {},
    ): Promise<PerfilDeOferta | null> {
      await garantir(agora)
      const manter = opcoes.manter ?? []
      if (manter.length === 0) {
        await escopo.atualizar(perfisDosVendedores, { respostas, atualizadoEm: agora }, doVendedor)
        return ler()
      }
      let novas: SQL = sql`json(${JSON.stringify(respostas)})`
      for (const chave of manter) {
        const caminho = caminhoDa(chave)
        const gravado = sql`json_extract(${perfisDosVendedores.respostas}, ${caminho})`
        novas = sql`case when ${gravado} is null then json_remove(${novas}, ${caminho})
          else json_set(${novas}, ${caminho}, ${gravado}) end`
      }
      await escopo.atualizar(
        perfisDosVendedores,
        { respostas: novas as never, atualizadoEm: agora },
        doVendedor,
      )
      return ler()
    },

    /**
     * Troca UMA chave de `respostas` só se ela ainda guarda exatamente `esperado` (`null`: a chave
     * não existe). `novo` nulo tira a chave. Devolve se trocou.
     *
     * É um compara-e-troca num único UPDATE: a condição vai no WHERE, então o banco decide e grava
     * no mesmo comando. De vários pedidos simultâneos que leram o mesmo valor, só o primeiro
     * encontra a linha; para os outros o valor já mudou e nenhuma linha é alterada. As outras
     * chaves de `respostas` não são tocadas. Sem perfil gravado, não troca nada.
     */
    async trocarResposta(
      chave: string,
      esperado: string | null,
      novo: string | null,
      agora: number,
    ): Promise<boolean> {
      const caminho = caminhoDa(chave)
      const respostas =
        novo === null
          ? sql`json_remove(${perfisDosVendedores.respostas}, ${caminho})`
          : sql`json_set(${perfisDosVendedores.respostas}, ${caminho}, ${novo})`
      const trocadas = await escopo
        .atualizar(
          perfisDosVendedores,
          { respostas: respostas as never, atualizadoEm: agora },
          doVendedorE(
            sql`json_extract(${perfisDosVendedores.respostas}, ${caminho}) is ${esperado}`,
          ),
        )
        .returning({ vendedorId: perfisDosVendedores.vendedorId })
      return trocadas.length > 0
    },

    /** Grava o perfil depois que o usuário revisou o texto redigido pela IA. */
    async salvarRevisado(perfil: PerfilRevisado, agora: number): Promise<PerfilDeOferta | null> {
      const texto = perfil.texto.trim()
      const nome = perfil.nomeDeApresentacao.trim()
      if (!texto) throw new Error('O texto do perfil está vazio.')
      if (!nome) throw new Error('Informe em nome de quem o assistente fala.')
      await garantir(agora)
      await escopo.atualizar(
        perfisDosVendedores,
        {
          nomeDeApresentacao: nome,
          texto,
          precoAPartirDeCentavos: perfil.precoAPartirDeCentavos,
          portfolioUrl: perfil.portfolioUrl,
          revisadoEm: agora,
          atualizadoEm: agora,
        },
        doVendedor,
      )
      return ler()
    },

    /** Estilos de abordagem escolhidos (identificadores de `shared/agente/estilos.ts`). */
    async salvarEstilos(estilos: string[], agora: number): Promise<PerfilDeOferta | null> {
      await garantir(agora)
      await escopo.atualizar(
        perfisDosVendedores,
        { estilos: [...new Set(estilos)], atualizadoEm: agora },
        doVendedor,
      )
      return ler()
    },

    /**
     * Grava a trilha escolhida (onboarding ou Conta). O vendedor que ainda tem um nome automático
     * passa a ter o nome da trilha ("Sites e sistemas", "Marketing digital" ou "Meu vendedor"); o
     * nome escolhido pela pessoa não muda.
     */
    async salvarTrilha(trilha: TrilhaDeOferta, agora: number): Promise<PerfilDeOferta | null> {
      if (!ehTrilhaDeOferta(trilha)) throw new Error('Trilha de oferta inválida.')
      await garantir(agora)
      await escopo.lote([
        escopo.atualizar(perfisDosVendedores, { trilha, atualizadoEm: agora }, doVendedor),
        escopo.atualizar(
          vendedores,
          { nome: nomeDoVendedorPelaTrilha(trilha), atualizadoEm: agora },
          and(
            eq(vendedores.id, vendedorId),
            inArray(vendedores.nome, [
              NOME_DO_VENDEDOR_PADRAO,
              nomeDoVendedorPelaTrilha('sites'),
              nomeDoVendedorPelaTrilha('marketing'),
            ]),
          ) as SQL,
        ),
      ])
      return ler()
    },

    /** A trilha da oferta, com o padrão das contas antigas (sem perfil ou sem trilha: sites). */
    async oferta(): Promise<OfertaDaConta> {
      const perfil = await ler()
      return {
        trilha: trilhaDaOferta(perfil?.trilha),
        trilhaEscolhida: perfil?.trilha ?? null,
      }
    },

    /**
     * O perfil como o agente lê. `null` enquanto o usuário não revisou um texto. As respostas da
     * entrevista e o que o usuário ensinou (temas 3 e 5) só vêm preenchidos: campo vazio não entra
     * no prompt.
     */
    async paraOAgente(): Promise<PerfilParaOAgente | null> {
      const perfil = await ler()
      if (!perfil?.texto || !perfil.nomeDeApresentacao || perfil.revisadoEm === null) return null
      const respostas = Object.fromEntries(
        Object.entries(perfil.respostas ?? {}).filter(([, valor]) => valor?.trim()),
      )
      const texto = (valor: string | null) => (valor?.trim() ? valor.trim() : null)
      const ensino = {
        comoEuFalo: texto(perfil.comoEuFalo),
        garantia: texto(perfil.garantia),
        condicoes: texto(perfil.condicoes),
        materialParaEnviar: texto(perfil.materialParaEnviar),
      }
      return {
        nomeDeApresentacao: perfil.nomeDeApresentacao,
        texto: perfil.texto,
        precoAPartirDeCentavos: perfil.precoAPartirDeCentavos,
        portfolioUrl: perfil.portfolioUrl,
        trilha: trilhaDaOferta(perfil.trilha),
        ...(Object.keys(respostas).length ? { respostasDaEntrevista: respostas } : {}),
        ...Object.fromEntries(Object.entries(ensino).filter(([, valor]) => valor !== null)),
        ...(perfil.perguntasFrequentes.length
          ? { perguntasFrequentes: perfil.perguntasFrequentes }
          : {}),
      }
    },

    /**
     * Grava o que o usuário ensina ao vendedor (temas 3 e 5). Só os campos presentes mudam; texto
     * vazio apaga o campo. A conferência (tamanho, link, promessa) é de quem chama
     * (`problemasDoEnsino`).
     */
    async salvarEnsino(ensino: AlteracaoDoEnsino, agora: number): Promise<PerfilDeOferta | null> {
      await garantir(agora)
      const vazioViraNulo = (valor: string | null | undefined) =>
        valor === undefined ? undefined : valor?.trim() ? valor.trim() : null
      const alteracao = {
        comoEuFalo: vazioViraNulo(ensino.comoEuFalo),
        garantia: vazioViraNulo(ensino.garantia),
        condicoes: vazioViraNulo(ensino.condicoes),
        materialParaEnviar: vazioViraNulo(ensino.materialParaEnviar),
        perguntasFrequentes: ensino.perguntasFrequentes?.map((par) => ({
          pergunta: par.pergunta.trim(),
          resposta: par.resposta.trim(),
        })),
      }
      await escopo.atualizar(
        perfisDosVendedores,
        {
          ...Object.fromEntries(Object.entries(alteracao).filter(([, v]) => v !== undefined)),
          atualizadoEm: agora,
        },
        doVendedor,
      )
      return ler()
    },

    /**
     * Acrescenta uma pergunta frequente no fim da lista, só se ainda cabe
     * (`MAXIMO_DE_PERGUNTAS_FREQUENTES`). A conferência do teto vai no próprio UPDATE: dois pedidos
     * ao mesmo tempo não passam do teto. Devolve se acrescentou.
     */
    async adicionarPerguntaFrequente(par: PerguntaFrequente, agora: number): Promise<boolean> {
      await garantir(agora)
      const novo = JSON.stringify({ pergunta: par.pergunta.trim(), resposta: par.resposta.trim() })
      const lista = sql`json_insert(${perfisDosVendedores.perguntasFrequentes}, '$[#]', json(${novo}))`
      const alteradas = await escopo
        .atualizar(
          perfisDosVendedores,
          { perguntasFrequentes: lista as never, atualizadoEm: agora },
          doVendedorE(
            sql`json_array_length(${perfisDosVendedores.perguntasFrequentes}) < ${MAXIMO_DE_PERGUNTAS_FREQUENTES}`,
          ),
        )
        .returning({ vendedorId: perfisDosVendedores.vendedorId })
      return alteradas.length > 0
    },
  }
}

/** Campos do ensino que `salvarEnsino` grava: ausente não muda; texto vazio apaga. */
export interface AlteracaoDoEnsino {
  comoEuFalo?: string | null
  garantia?: string | null
  condicoes?: string | null
  materialParaEnviar?: string | null
  perguntasFrequentes?: PerguntaFrequente[]
}
