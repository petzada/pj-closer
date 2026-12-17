// Monta, de uma vez, tudo o que a tela inicial mostra: quem precisa do usuário agora, os quatro
// números do período, como está o número de WhatsApp e o próximo passo sugerido.
//
// Só usa as consultas que os repositórios já expõem. Os quatro números saem de `contarMarcos`, numa
// consulta só, pelos horários de cada marco: valem as conversas que o bot abordou e as que o
// usuário pôs no fluxo (estas só entram em interessados e fechados).
import type { FaseDaRampa } from '@shared/contratos/campanha'
import type { MotivoDaPassagem } from '@shared/contratos/funil'
import type { Instante } from '@shared/contratos/tempo'
import { descreverEspera } from '@shared/db/repos/passagens/passagens'
import { janelaDoVendedor } from '@shared/db/repos/vendedores/vendedores'
import type { JanelaDeEnvio } from '@shared/regras/janela'
import { iniciadasNoDia, limiteAtualPorSaude } from '@shared/regras/rampa'
import {
  descreverProximoEnvio,
  descreverTaxaDeResposta,
  explicarPausa,
  inicioDoPeriodo,
  MOTIVO_DA_PASSAGEM_EM_TEXTO,
  situacaoDoNumero,
  sugerirProximoPasso,
  type ExplicacaoDaPausa,
  type Periodo,
  type ProximoPasso,
  type SituacaoDoNumero,
} from '@/app/(app)/inicio/regras'
import type { FontesDoInicio } from './fontes'
import type { DadosDoAvisoDeFila } from '@shared/aviso-de-fila'
import { dataDaRenovacao, mesDaCota } from '@shared/cotas/busca'
import { filaCurta, motivoDaFilaAcabando } from '@shared/cotas/reabastecimento'
import type { CampanhaComAndamento } from '@shared/db/repos/campanhas/campanhas'

export interface ItemQuePrecisaDeVoce {
  passagemId: string
  conversaId: string
  empresa: string
  motivo: MotivoDaPassagem
  /** O motivo em linguagem simples. */
  motivoEmTexto: string
  /** Resumo do que o lead quer, escrito pelo bot. */
  resumo: string
  /** Há quanto tempo espera: "5 min", "2 h", "1 dia". */
  espera: string
  /** Onde abrir a conversa. */
  href: string
}

export interface NumerosDoPeriodo {
  abordados: number
  responderam: number
  interessados: number
  fechados: number
  taxaDeResposta: string
}

export interface NumeroHoje {
  situacao: SituacaoDoNumero
  /** O número conectado, só dígitos, quando o provedor informou. */
  telefone: string | null
  faseDaRampa: FaseDaRampa
  /** Abordagens e retomadas que o bot iniciou hoje. */
  feitasHoje: number
  limiteDeHoje: number
  /** Em linguagem aproximada; `null` quando não há envio previsto (ou os envios estão parados). */
  proximoEnvio: string | null
  /** `null`: os envios não estão pausados. */
  pausa: ExplicacaoDaPausa | null
}

/** O vendedor da tela, na conta com mais de um (seção 16). */
export interface VendedorDoInicio {
  id: string
  nome: string
}

export interface DadosDoInicio {
  periodo: Periodo
  geradoEm: Instante
  /**
   * Com mais de um vendedor: de quem são os números e o ritmo abaixo do ouro. Ausente na conta de
   * um vendedor só.
   */
  vendedor?: VendedorDoInicio
  precisaDeVoce: {
    itens: ItemQuePrecisaDeVoce[]
    total: number
    haMais: boolean
    /** Com mais de um vendedor: quantas esperam em cada um ("2 de Sites e sistemas"). */
    porVendedor?: { nome: string; total: number }[]
  }
  numeros: NumerosDoPeriodo
  numero: NumeroHoje
  proximoPasso: ProximoPasso
}

/** Quantas passagens a lista mostra. */
export const LIMITE_DE_PENDENTES = 20

/** Onde a tela de conversas abre uma conversa. */
export function linkDaConversa(conversaId: string): string {
  return `/conversas?conversa=${encodeURIComponent(conversaId)}`
}

function faseValida(fase: number | undefined): FaseDaRampa {
  return fase === 2 || fase === 3 || fase === 4 ? fase : 1
}

/**
 * A fila acabando (#675): só lê a situação da busca automática quando a fila das ativas tem menos
 * de 1 dia de envio e há campanha de busca (a leitura a mais é pela chave, das campanhas ativas).
 */
async function lerFilaAcabando(
  fontes: FontesDoInicio,
  ativas: readonly CampanhaComAndamento[],
  naFila: number,
  limite: number,
  agora: Instante,
): Promise<{ dados: DadosDoAvisoDeFila; campanhaId: string | null } | null> {
  const deBusca = ativas
    .filter((c) => c.origem === 'busca' && c.nicho?.trim() && c.cidade?.trim())
    .sort((a, b) => a.prioridade - b.prioridade)
  if (deBusca.length === 0 || !fontes.reabastecimento || !filaCurta(naFila, limite)) return null
  try {
    const [situacoes, estoque] = await Promise.all([
      fontes.reabastecimento.situacoes(
        deBusca.map((c) => c.id),
        agora,
      ),
      fontes.estoque ? fontes.estoque(agora) : null,
    ])
    // O mesmo motivo do motor (`avisarVendedor`): a trava de estoque passa na frente.
    const motivo = motivoDaFilaAcabando(
      deBusca.map((c) => ({
        reabastecer: c.reabastecer && c.fonte !== 'receita',
        situacao: situacoes.get(c.id) ?? null,
        empresasNovas: c.fonte === 'receita',
      })),
      { estoqueTravado: estoque?.travada ?? false },
    )
    if (!motivo) return null
    const principal = deBusca[0]
    return {
      dados: {
        motivo,
        naFila,
        nicho: principal.nicho,
        cidade: principal.cidade,
        renovaEm: dataDaRenovacao(mesDaCota(agora).fim),
        ...(motivo === 'estoque' && estoque
          ? { achadas: { total: estoque.foraDeCampanha, caminho: estoque.caminho } }
          : {}),
      },
      campanhaId: principal.id,
    }
  } catch (erro) {
    // É um aviso: se a leitura falhar, o Início sai sem ele.
    console.error('Falha ao ler a busca automática no Início', erro)
    return null
  }
}

export async function carregarInicio(
  fontes: FontesDoInicio,
  periodo: Periodo,
  agora: Instante = Date.now(),
  /**
   * Conta com mais de um vendedor: o vendedor da tela (as `fontes` já são as dele) e os nomes de
   * todos, para o ouro dizer de quem é cada conversa que espera.
   */
  varios?: { vendedor: VendedorDoInicio; nomes: ReadonlyMap<string, string> },
): Promise<DadosDoInicio> {
  const desde = inicioDoPeriodo(periodo, agora)
  const [pendentes, campanhas, estado, conexao, contagem, principal] = await Promise.all([
    // Uma a mais que o limite, só para saber se há mais do que a lista mostra.
    fontes.passagens.listarPendentes(agora, LIMITE_DE_PENDENTES + 1),
    fontes.campanhas.listar({ incluirArquivadas: true }),
    fontes.envio.obterEstado(),
    fontes.conexoes.obterAtiva(),
    // `desde` nulo ("desde sempre") conta tudo.
    fontes.conversas.contarMarcos(desde),
    // A janela de envio do vendedor principal, para dizer quando sai o próximo envio.
    fontes.vendedores.principal(),
  ])

  const situacao = situacaoDoNumero(conexao?.estado, conexao ? conexao.conectadaEm !== null : true)
  const conectado = situacao === 'conectado'
  const fase = faseValida(estado?.faseDaRampa)
  const pausa = estado?.pausado ? explicarPausa(estado.motivoDaPausa) : null
  const ativas = campanhas.filter((c) => c.estado === 'ativa')
  const pausadas = campanhas.filter((c) => c.estado === 'pausada')
  const naFila = (lista: typeof campanhas) =>
    lista.reduce((soma, c) => soma + c.andamento.naFila, 0)

  const feitasHoje = estado ? iniciadasNoDia(estado, agora) : 0
  // O mesmo limite que o motor aplica: a rampa da conta.
  const limiteDeHoje = limiteAtualPorSaude(estado)
  const janela: JanelaDeEnvio | null = principal ? janelaDoVendedor(principal) : null

  const filaAcabando = await lerFilaAcabando(fontes, ativas, naFila(ativas), limiteDeHoje, agora)

  const visiveis = pendentes.slice(0, LIMITE_DE_PENDENTES)
  const porVendedor = new Map<string, { nome: string; total: number }>()
  if (varios) {
    for (const pendente of visiveis) {
      const atual = porVendedor.get(pendente.vendedorId)
      const nome = varios.nomes.get(pendente.vendedorId) ?? 'outro vendedor'
      porVendedor.set(pendente.vendedorId, { nome, total: (atual?.total ?? 0) + 1 })
    }
  }
  return {
    periodo,
    geradoEm: agora,
    ...(varios ? { vendedor: varios.vendedor } : {}),
    precisaDeVoce: {
      ...(varios ? { porVendedor: [...porVendedor.values()] } : {}),
      itens: visiveis.map((p) => ({
        passagemId: p.passagemId,
        conversaId: p.conversaId,
        empresa: p.empresa,
        motivo: p.motivo,
        motivoEmTexto: MOTIVO_DA_PASSAGEM_EM_TEXTO[p.motivo] ?? 'Espera você',
        resumo: p.resumo,
        espera: descreverEspera(p.esperandoHaMs),
        href: linkDaConversa(p.conversaId),
      })),
      total: visiveis.length,
      haMais: pendentes.length > LIMITE_DE_PENDENTES,
    },
    numeros: {
      ...contagem,
      taxaDeResposta: descreverTaxaDeResposta(contagem.abordados, contagem.responderam),
    },
    numero: {
      situacao,
      telefone: conexao?.numero ?? null,
      faseDaRampa: fase,
      feitasHoje,
      limiteDeHoje,
      proximoEnvio:
        conectado && !pausa
          ? descreverProximoEnvio(estado?.proximoEnvioEm ?? null, agora, {
              janela,
              limiteDeHojeAtingido: feitasHoje >= limiteDeHoje,
            })
          : null,
      pausa,
    },
    proximoPasso: sugerirProximoPasso({
      numero: situacao,
      pausa: estado?.pausado ? (estado.motivoDaPausa ?? 'usuario') : null,
      campanhasAtivas: ativas.length,
      campanhasPausadas: pausadas.length,
      naFilaDasAtivas: naFila(ativas),
      naFilaDasPausadas: naFila(pausadas),
      filaAcabando,
    }),
  }
}
