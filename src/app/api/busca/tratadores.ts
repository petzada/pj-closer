// O que cada rota de busca faz, sem a sessão: recebe a conta e as dependências prontas. As rotas
// (`route.ts`) só ligam a sessão e o ambiente; os testes chamam estas funções direto.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import type { IdConta } from '@shared/contratos/conta'
import type { ModeloDeIA } from '@shared/contratos/ia'
import { conferirNomeEditado } from '@shared/agente/nome-da-empresa'
import type { ProvedorWhatsApp } from '@shared/contratos/whatsapp'
import { mensagemDeCotaEsgotada } from '@shared/cotas/busca'
import { mensagemDeEstoqueCheio } from '@shared/cotas/estoque'
import { estoqueDaConta, usoDoMes } from '@shared/cotas/uso'
import { repositorioDeLeads } from '@shared/db/repos/leads/leads'
import { municipioPorCodigo } from '@shared/db/repos/receita/base'
import { buscarLeads } from '@shared/places/busca'
import { erro, lerCorpo, respostaDoErro } from './comum'
import {
  buscaNovaNaTela,
  buscasAnteriores,
  donosNaTela,
  instanciaConectada,
  reabrirBusca,
  semSitePadrao,
} from './servico'
import type { BuscaNaTela, BuscasAnterioresNaTela, NomeEditado } from './tipos'

export interface Contexto {
  d1: D1Database
  contaId: IdConta
}

export interface DependenciasDaRotaDeBusca {
  provedor: Pick<ProvedorWhatsApp, 'verificarNumeros'>
  /** Banco da Receita (binding `RECEITA`), só leitura: a tabela `municipios` diz a cidade e a UF. */
  receita: D1Database
  /** `GOOGLE_MAPS_API_KEY`. Fica só no servidor. */
  chaveDoMaps: string | undefined
  /** Injetável nos testes. */
  fetch?: typeof fetch
  /**
   * Modelo da triagem de nicho e do nome para conversa (o mais barato, com o uso gravado na conta).
   * Ausente ou `null`: a busca segue sem triagem (`sem_triagem`).
   */
  modeloDaTriagem?: () => ModeloDeIA | null
}

const TAMANHO_MAXIMO = 80

export const esquemaDaBusca = z.object({
  nicho: z
    .string('Diga que tipo de empresa você procura.')
    .trim()
    .min(2, 'Diga que tipo de empresa você procura.')
    .max(TAMANHO_MAXIMO, 'Use menos palavras no tipo de empresa.'),
  /** Código do município da Receita, escolhido no campo de cidade (autocompletar ou CEP). */
  municipio: z
    .string('Escolha a cidade na lista.')
    .trim()
    .regex(/^[0-9A-Za-z]{1,12}$/, 'Escolha a cidade na lista.'),
  /**
   * Opção "Só empresas sem site" (issue #398): só quem não tem site e quem só tem rede social,
   * delivery ou cardápio digital. Desligada por padrão. Não muda o gasto: a busca conta igual na cota.
   */
  semSite: z.boolean('Marque ou desmarque "Só empresas sem site".').default(false),
})

const CIDADE_DESCONHECIDA =
  'Não encontramos esta cidade. Escolha a cidade na lista e tente de novo.'

/**
 * `POST /api/busca`: busca no Google Maps ("nicho em Cidade, UF", RF10) e devolve as empresas que
 * dá para abordar. A cidade vem da tabela `municipios` pelo código, nunca do texto do pedido.
 */
export async function fazerBusca(
  requisicao: Request,
  { d1, contaId }: Contexto,
  dependencias: DependenciasDaRotaDeBusca,
): Promise<Response> {
  const { dados: pedido, falha } = await lerCorpo(requisicao, esquemaDaBusca)
  if (falha) return falha
  try {
    const municipio = await municipioPorCodigo(dependencias.receita, pedido.municipio)
    if (!municipio) return erro(CIDADE_DESCONHECIDA, 400, 'pedido_invalido')
    const busca = {
      nicho: pedido.nicho,
      cidade: municipio.nome,
      uf: municipio.uf,
      municipio: municipio.codigo,
      semSite: pedido.semSite,
    }
    // Cota do mês (T43): esgotada, a busca é recusada antes de chamar o Google.
    const cota = await usoDoMes(d1, contaId, Date.now())
    if (!cota.podeBuscar) return erro(mensagemDeCotaEsgotada(cota), 429, 'cota_esgotada')
    // Estoque de leads: com a fila cheia para os próximos dias, a busca nova espera a fila baixar.
    const estoque = await estoqueDaConta(d1, contaId)
    if (estoque.travada) return erro(mensagemDeEstoqueCheio(estoque), 409, 'estoque_cheio')
    // Sem nenhum vendedor conectado, `buscarLeads` recusa antes de gastar a chamada ao Google.
    const instancia = await instanciaConectada(d1, contaId)
    // A conferência acima só lê. A reserva grava o gasto antes de chamar o Google e confere a
    // cota na mesma transação, para pedidos simultâneos não passarem do teto.
    let buscaReservada: string | undefined
    if (instancia) {
      const reserva = await repositorioDeLeads(d1, contaId).reservarBusca(
        { nicho: busca.nicho, cidade: busca.cidade, semSite: busca.semSite },
        Date.now(),
        cota.limite,
      )
      if (reserva === null) {
        const esgotada = await usoDoMes(d1, contaId, Date.now())
        return erro(mensagemDeCotaEsgotada(esgotada), 429, 'cota_esgotada')
      }
      buscaReservada = reserva
    }
    const { provedor, chaveDoMaps, fetch, modeloDaTriagem } = dependencias
    const resultado = await buscarLeads(
      { d1, contaId, instancia, provedor, chaveDoMaps, fetch, buscaReservada, modeloDaTriagem },
      busca,
    )
    // A busca nova pode trazer empresa que a conta já tinha e já usou: uma consulta diz quais
    // continuam livres.
    const ids = resultado.leads.map((lead) => lead.id)
    const [livres, donos] = await Promise.all([
      repositorioDeLeads(d1, contaId).livresEntre(ids),
      donosNaTela(d1, contaId, ids),
    ])
    const resposta: BuscaNaTela = {
      ...buscaNovaNaTela(busca, resultado, livres, donos),
      cota: await usoDoMes(d1, contaId, Date.now()),
    }
    return Response.json(resposta)
  } catch (falhaDaBusca) {
    return respostaDoErro(falhaDaBusca)
  }
}

/** `GET /api/busca`: últimas buscas da conta que ainda têm empresas não usadas. */
export async function listarBuscasAnteriores({ d1, contaId }: Contexto): Promise<Response> {
  try {
    const [buscas, estoque, semSite] = await Promise.all([
      buscasAnteriores(d1, contaId),
      estoqueDaConta(d1, contaId),
      semSitePadrao(d1, contaId),
    ])
    const resposta: BuscasAnterioresNaTela = { buscas, estoque, semSitePadrao: semSite }
    return Response.json(resposta)
  } catch (falha) {
    return respostaDoErro(falha)
  }
}

/** `GET /api/busca/[id]`: reabre uma busca já feita, só com as empresas ainda não usadas. */
export async function reabrir({ d1, contaId }: Contexto, buscaId: string): Promise<Response> {
  try {
    const busca = await reabrirBusca(d1, contaId, buscaId)
    if (!busca) return erro('Não encontramos esta busca.', 404)
    return Response.json(busca)
  } catch (falha) {
    return respostaDoErro(falha)
  }
}

export const esquemaDoNome = z.object({
  nome: z.string('Escreva o nome da empresa.'),
})

/**
 * `PATCH /api/busca/empresas/[id]/nome`: o usuário edita o nome da empresa como se fala na conversa
 * (tema 9, item 2), na lista da busca ou na fila da campanha. Grava o nome e a marca de editado: a
 * IA nunca mais mexe nele. A empresa precisa ser da conta da sessão.
 */
export async function editarNome(
  requisicao: Request,
  { d1, contaId }: Contexto,
  leadId: string,
): Promise<Response> {
  const { dados, falha } = await lerCorpo(requisicao, esquemaDoNome)
  if (falha) return falha
  const conferido = conferirNomeEditado(dados.nome)
  if (conferido.erro !== undefined) return erro(conferido.erro, 400, 'pedido_invalido')
  try {
    const lead = await repositorioDeLeads(d1, contaId).editarNomeNaConversa(
      leadId,
      conferido.nome,
      Date.now(),
    )
    if (!lead) return erro('Não encontramos esta empresa.', 404)
    const resposta: NomeEditado = { id: lead.id, nomeNaConversa: conferido.nome, nomeEditado: true }
    return Response.json(resposta)
  } catch (falhaAoGravar) {
    return respostaDoErro(falhaAoGravar)
  }
}
