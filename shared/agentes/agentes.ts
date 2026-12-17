// Repositório dos agentes da conta (RF15). O agente é a linha de `vendedores` (decisão do
// fundador: a tabela mantém o nome herdado); a vaga dele vem do plano (`./vagas`), não da compra
// avulsa do Garimpo (`adicionais`). Fala com o banco só por `daConta` e pelos repositórios herdados.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import { idVendedor, NOME_DO_VENDEDOR_PADRAO, type IdVendedor } from '../contratos/vendedor'
import { daConta } from '../db/dono'
import { vendedores } from '../db/esquema'
import { repositorioDeAdicionais } from '../db/repos/adicionais/adicionais'
import {
  janelaDoVendedor,
  repositorioDeVendedores,
  type Vendedor,
} from '../db/repos/vendedores/vendedores'
import { podeCriarAgente } from './vagas'

/** Tamanho máximo do nome do agente que a pessoa vê no seletor. */
export const LIMITE_DO_NOME_DO_AGENTE = 60

export type ResultadoDaCriacaoDoAgente =
  | { resultado: 'criado'; agente: Vendedor }
  /** O pedido repetido (mesmo `id`): devolve o agente já criado, sem criar outro. */
  | { resultado: 'ja_existia'; agente: Vendedor }
  /** A conta já usa todas as vagas do plano: compra um agente adicional ou sobe de plano. */
  | { resultado: 'sem_vaga' }

/** Nome limpo do agente; vazio vira o padrão ("Meu vendedor", herdado). */
export function nomeDoAgente(nome: string): string {
  const limpo = nome.replace(/\s+/g, ' ').trim().slice(0, LIMITE_DO_NOME_DO_AGENTE).trim()
  return limpo || NOME_DO_VENDEDOR_PADRAO
}

export function repositorioDeAgentes(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const herdado = repositorioDeVendedores(d1, contaId)

  /** Ids dos vendedores com vaga própria do Garimpo (`adicionais`): seguem a regra herdada. */
  async function comVagaPropria(): Promise<Set<string>> {
    return new Set((await repositorioDeAdicionais(d1, contaId).listar()).map((a) => a.vendedorId))
  }

  const repo = {
    /**
     * Os agentes que ocupam vaga do plano, o principal primeiro: todos os vendedores da conta menos
     * os adicionais comprados à parte no Garimpo, que têm a vaga e a cobrança deles.
     */
    async doPlano(): Promise<Vendedor[]> {
      const [todos, proprios] = await Promise.all([herdado.listar(), comVagaPropria()])
      return todos.filter((v) => v.papel === 'principal' || !proprios.has(v.id))
    },

    /**
     * Cria um agente na conta, se ainda cabe nas `vagas` do plano. Nasce `criando` (a pessoa monta
     * o perfil e conecta o número; `ativar`, herdado, o põe para trabalhar) e com os dias e o
     * horário do principal. O `id` é gerado no servidor por quem trata o pedido; repetir com o mesmo
     * `id` devolve `ja_existia` com o agente já criado, sem criar outro.
     *
     * A conferência da vaga e a inserção não são atômicas: dois pedidos ao mesmo tempo podem passar
     * de uma vaga. A regra de trabalho (`situacaoDoAgente`) olha as vagas de novo, então o excedente
     * nunca envia; só fica `criando` até sair.
     */
    async criar(dados: {
      id?: IdVendedor
      nome: string
      vagas: number
      agora: number
    }): Promise<ResultadoDaCriacaoDoAgente> {
      const id = dados.id ?? idVendedor(crypto.randomUUID())
      const existente = await herdado.obter(id)
      if (existente) return { resultado: 'ja_existia', agente: existente }

      if (!podeCriarAgente(await repo.doPlano(), dados.vagas)) return { resultado: 'sem_vaga' }

      const janela = janelaDoVendedor(await herdado.principal())
      await escopo
        .inserir(vendedores, {
          id,
          papel: 'adicional',
          nome: nomeDoAgente(dados.nome),
          janelaDias: [...janela.dias],
          janelaInicioMinutos: janela.inicioMinutos,
          janelaFimMinutos: janela.fimMinutos,
          estado: 'criando',
          criadoEm: dados.agora,
          atualizadoEm: dados.agora,
        })
        .onConflictDoNothing()
      const agente = await herdado.obter(id)
      // O id já era de outra conta: a inserção não entrou e o escopo não enxerga a linha alheia.
      if (!agente) throw new Error('Não foi possível criar o agente.')
      return { resultado: 'criado', agente }
    },
  }
  return repo
}
