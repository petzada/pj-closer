// Dublês das interfaces entre épicos da fase A (M0.4, PRD seção 13.1). Quem depende de outro épico
// testa contra o dublê até o outro chegar; quem implementa a interface pode rodar os mesmos casos
// contra a implementação real. Só para testes: nada aqui fala com banco, IA, agenda ou pagamento.
//
// | Interface               | De → para    | Contrato        | Dublê                            |
// |-------------------------|--------------|-----------------|----------------------------------|
// | Busca e amostra         | E3 → E2      | `./base`        | `buscaDeEmpresasDeTeste`         |
// | Conversa simulada       | E5 → E2      | `./onboarding`  | `simuladorDeConversaDeTeste`     |
// | Horários livres         | E6 → E2, E5, E7 | `./agenda`   | `agendaDosResponsaveisDeTeste`   |
// | Marcar reunião          | E6 → E5      | `./agenda`      | `marcadorDeReuniaoDeTeste`       |
// | Conectar a agenda       | E6 → E2      | `./agenda`      | (rota fixa, sem dublê)           |
// | Roleta                  | E7 → E5, E6  | `./desfecho`    | `roletaDeTeste`                  |
// | Checkout                | E9 → E2      | `./checkout`    | `checkoutDeTeste`                |
// | Registro do resultado   | E7 → E8, E9  | `./desfecho`    | `filaDeTeste` e `resultadoDeTeste` |
//
// Dados fictícios óbvios (o repositório é público).
import type { Queue, QueueSendOptions } from '@cloudflare/workers-types'
import type {
  AgendaDosResponsaveis,
  HorarioLivre,
  MarcadorDeReuniao,
  PedidoDeHorarios,
  PedidoDeReuniao,
} from './agenda'
import type { AmostraDoIcp, BuscaDeEmpresas, EmpresaDaAmostra } from './base'
import type { Checkout, InicioDoCheckout, PedidoDeCheckout, SituacaoDoCheckout } from './checkout'
import type { IdConta } from './conta'
import type { LeadParaRoleta, RegistroDoResultado, Roleta } from './desfecho'
import type { EventoDoMotor } from './eventos'
import type { ConversaSimulada, PedidoDeSimulacao, SimuladorDeConversa } from './onboarding'
import type { Instante } from './tempo'
import { gestorPrincipalDa, type IdUsuarioDaConta } from './usuarios-da-conta'

// ---------------------------------------------------------------------------------------------
// Fila de avisos (eventos do motor)
// ---------------------------------------------------------------------------------------------

export interface EventoPublicado {
  evento: EventoDoMotor
  /** `delaySeconds` pedido na publicação, quando houve. */
  atrasoSegundos?: number
}

/**
 * Fila de avisos de mentira para `ambiente.FILA_AVISOS`: guarda o que foi publicado, na ordem.
 * Use para conferir que um épico publica o evento do contrato (por exemplo, o E7 publicando
 * `desfecho.resultado_marcado` depois de gravar o resultado).
 */
export function filaDeTeste(): Queue<EventoDoMotor> & { publicados: EventoPublicado[] } {
  const publicados: EventoPublicado[] = []
  const guardar = (evento: EventoDoMotor, atraso?: number) =>
    publicados.push(atraso === undefined ? { evento } : { evento, atrasoSegundos: atraso })
  const metricas = { backlogCount: 0, backlogBytes: 0 }
  return {
    publicados,
    async send(evento: EventoDoMotor, opcoes?: QueueSendOptions) {
      guardar(evento, opcoes?.delaySeconds)
      return { metadata: { metrics: metricas } }
    },
    async sendBatch(mensagens, opcoes) {
      for (const mensagem of mensagens) {
        guardar(mensagem.body, mensagem.delaySeconds ?? opcoes?.delaySeconds)
      }
      return { metadata: { metrics: metricas } }
    },
    async metrics() {
      return metricas
    },
  }
}

/** Um `RegistroDoResultado` válido para teste; `parcial` troca os campos. */
export function resultadoDeTeste(
  contaId: IdConta,
  parcial: Partial<RegistroDoResultado> = {},
): RegistroDoResultado {
  return {
    desfechoId: 'desfecho-de-teste',
    resultadoPor: gestorPrincipalDa(contaId),
    resultadoEm: 0,
    resultado: 'aconteceu',
    ...parcial,
  } as RegistroDoResultado
}

// ---------------------------------------------------------------------------------------------
// Busca e amostra (E3 → E2)
// ---------------------------------------------------------------------------------------------

/** Uma empresa fictícia da amostra; `parcial` troca os campos. */
export function empresaDeTeste(parcial: Partial<EmpresaDaAmostra> = {}): EmpresaDaAmostra {
  return {
    cnpj: '12345678000195',
    nome: 'Empresa Fictícia',
    razaoSocial: 'Empresa Fictícia de Teste Ltda',
    cnae: '6920601',
    atividade: 'Atividades de contabilidade',
    porte: 'micro',
    municipio: 'Cidade de Teste',
    uf: 'SP',
    decisor: 'Fulano de Tal',
    site: 'https://empresa-ficticia.example',
    whatsappVerificado: true,
    origens: ['receita'],
    ...parcial,
  }
}

/**
 * Busca de mentira: devolve as empresas dadas como a amostra de qualquer ICP, e `total` (padrão: o
 * número de empresas). Guarda os pedidos em `pedidos`.
 */
export function buscaDeEmpresasDeTeste(
  empresas: EmpresaDaAmostra[] = [empresaDeTeste()],
  total: number = empresas.length,
): BuscaDeEmpresas & { pedidos: Parameters<BuscaDeEmpresas['amostra']>[] } {
  const pedidos: Parameters<BuscaDeEmpresas['amostra']>[] = []
  return {
    pedidos,
    async amostra(icp, tamanho): Promise<AmostraDoIcp> {
      pedidos.push([icp, tamanho])
      const escolhidas = empresas.slice(0, tamanho)
      const verificadas = escolhidas.filter((empresa) => empresa.whatsappVerificado !== null)
      return {
        total,
        empresas: escolhidas,
        parcelaComWhatsapp:
          verificadas.length === 0
            ? null
            : verificadas.filter((empresa) => empresa.whatsappVerificado).length /
              verificadas.length,
      }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Conversa simulada (E5 → E2)
// ---------------------------------------------------------------------------------------------

/**
 * Simulador de mentira: uma abertura, uma resposta e a pergunta de qualificação, com o nome da
 * empresa e o número da variação no texto. Nada é enviado. Guarda os pedidos em `pedidos`.
 */
export function simuladorDeConversaDeTeste(): SimuladorDeConversa & {
  pedidos: PedidoDeSimulacao[]
} {
  const pedidos: PedidoDeSimulacao[] = []
  return {
    pedidos,
    async simular(pedido): Promise<ConversaSimulada> {
      pedidos.push(pedido)
      const { empresa, variacao } = pedido
      return {
        falas: [
          { autor: 'agente', texto: `Olá, falo com a ${empresa.nome}? (variação ${variacao})` },
          { autor: 'lead', texto: 'Sim, pode falar.' },
          { autor: 'agente', texto: 'Quantas pessoas cuidam das vendas hoje?' },
        ],
      }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Horários livres (E6 → E2, E7)
// ---------------------------------------------------------------------------------------------

/**
 * Agenda de mentira: `conectados` têm agenda; `horarios` são os livres. `horariosLivres` filtra pelos
 * responsáveis conectados do pedido, pela janela e pela duração, agrupa na ordem da roleta
 * (`responsaveis`), ordena cada grupo por início e corta no máximo, como a real deve fazer.
 */
export function agendaDosResponsaveisDeTeste(
  conectados: IdUsuarioDaConta[],
  horarios: HorarioLivre[] = [],
): AgendaDosResponsaveis & { pedidos: PedidoDeHorarios[] } {
  const pedidos: PedidoDeHorarios[] = []
  return {
    pedidos,
    async estaConectada(responsavelId) {
      return conectados.includes(responsavelId)
    },
    async horariosLivres(pedido) {
      pedidos.push(pedido)
      const duracaoMs = pedido.duracaoMinutos * 60_000
      return horarios
        .filter(
          (horario) =>
            pedido.responsaveis.includes(horario.responsavelId) &&
            conectados.includes(horario.responsavelId) &&
            horario.inicioEm >= pedido.de &&
            horario.inicioEm + duracaoMs <= pedido.ate &&
            horario.fimEm - horario.inicioEm >= duracaoMs,
        )
        .map((horario) => ({ ...horario, fimEm: horario.inicioEm + duracaoMs }))
        .sort(
          (a, b) =>
            pedido.responsaveis.indexOf(a.responsavelId) -
              pedido.responsaveis.indexOf(b.responsavelId) || a.inicioEm - b.inicioEm,
        )
        .slice(0, pedido.maximo)
    },
  }
}

/**
 * Marcador de mentira (E6 → E5): devolve um desfecho por conversa, o mesmo na repetição, e publica
 * `desfecho.criado` na `fila` dada só na primeira vez, como o real deve fazer.
 */
export function marcadorDeReuniaoDeTeste(
  fila?: Queue<EventoDoMotor>,
): MarcadorDeReuniao & { marcadas: PedidoDeReuniao[] } {
  const marcadas: PedidoDeReuniao[] = []
  const porConversa = new Map<string, string>()
  return {
    marcadas,
    async marcar(pedido) {
      const existente = porConversa.get(pedido.conversaId)
      if (existente) return { desfechoId: existente }
      const desfechoId = `desfecho-de-teste-${porConversa.size + 1}`
      porConversa.set(pedido.conversaId, desfechoId)
      marcadas.push(pedido)
      await fila?.send({ tipo: 'desfecho.criado', contaId: pedido.contaId, desfechoId })
      return { desfechoId }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Roleta (E7 → E5, E6)
// ---------------------------------------------------------------------------------------------

/** Roleta de mentira: devolve sempre a ordem dada. Guarda os leads consultados em `consultas`. */
export function roletaDeTeste(ordem: IdUsuarioDaConta[]): Roleta & { consultas: LeadParaRoleta[] } {
  const consultas: LeadParaRoleta[] = []
  return {
    consultas,
    async proximosResponsaveis(lead) {
      consultas.push(lead)
      return [...ordem]
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Checkout (E9 → E2)
// ---------------------------------------------------------------------------------------------

export interface CheckoutDeTeste extends Checkout {
  pedidos: PedidoDeCheckout[]
  /** Simula a confirmação do provedor. */
  pagar(): void
  /** Simula a recusa do provedor (cartão negado, Pix expirado). */
  recusar(): void
}

/**
 * Checkout de mentira, preso a uma conta. Repetir `iniciar` com o pagamento aberto devolve o mesmo
 * pagamento (dois cliques não cobram duas vezes); depois de pago, devolve `ja_paga`. O valor é
 * fixo (`valorCentavos`), sem preço de plano: preço é do E9.
 */
export function checkoutDeTeste(
  opcoes: { valorCentavos?: number; agora?: () => Instante } = {},
): CheckoutDeTeste {
  const valorCentavos = opcoes.valorCentavos ?? 100
  const agora = opcoes.agora ?? (() => 0)
  const pedidos: PedidoDeCheckout[] = []
  let situacao: SituacaoDoCheckout = 'sem_pedido'
  let aberto: { chave: string; inicio: InicioDoCheckout } | null = null
  let numero = 0
  return {
    pedidos,
    async iniciar(pedido) {
      pedidos.push(pedido)
      if (situacao === 'paga') return { tipo: 'ja_paga' }
      const chave = JSON.stringify(pedido)
      if (aberto && aberto.chave === chave && situacao === 'aguardando') return aberto.inicio
      numero += 1
      const pagamentoId = `pagamento-de-teste-${numero}`
      const inicio: InicioDoCheckout =
        pedido.meio === 'pix'
          ? {
              tipo: 'pix',
              pagamentoId,
              valorCentavos,
              copiaECola: `pix-de-teste-${numero}`,
              expiraEm: agora() + 30 * 60_000,
            }
          : { tipo: 'cartao', pagamentoId, valorCentavos }
      aberto = { chave, inicio }
      situacao = 'aguardando'
      return inicio
    },
    async situacao() {
      return situacao
    },
    pagar() {
      situacao = 'paga'
      aberto = null
    },
    recusar() {
      situacao = 'recusada'
      aberto = null
    },
  }
}
