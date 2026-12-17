// Porta de pagamento da tela de assinatura: tudo o que a tela precisa dos provedores, numa
// interface pequena. A tela nunca chama as rotas de `/api/pagamento` direto; os testes passam uma
// porta simulada.
//
// Rotas chamadas (donas: T40 cartão/AbacatePay e T41 Pix Automático/Woovi):
// As duas rotas que cobram (Pix e cartão) levam `aceitouOsTermos: true`: a tela mostra junto do
// botão de pagar o texto passivo dos Termos, da Política e do aviso de risco (`AceiteAoPagar`), e o
// servidor grava os aceites que faltam. Sem eles: 403 com `erro` (vira `recusado`).
// - POST /api/pagamento/pix/iniciar   { cpf, telefone, endereco: { cep, rua, numero, bairro,
//                                       cidade, uf, complemento? }, aceitouOsTermos: true }
//     200 { situacao: 'aguardando_autorizacao', copiaECola, linkDePagamento, valorCentavos, validoAte }
//     200 { situacao: 'isenta' } · 409 { situacao: 'ja_assinante', erro }
//     409 { situacao: 'cartao_em_andamento', erro } (troca do cartão para o Pix com cobrança aberta)
//     422 { erro, campos } · 503 não configurada · 502 falha no provedor
//     502 { erro, motivo: 'fora_do_ar', repetir: true }: falha passageira na borda do provedor, nada
//       foi criado; a porta repete sozinha (`PAUSAS_DO_PIX_INSTAVEL_MS`) antes de devolver o erro
// - POST /api/pagamento/pix/cancelar  (sem corpo)  200 { ok: true } · 409 · 502
//     502 { erro, motivo: 'fora_do_ar', repetir: true }: a Woovi barrou o pedido (429, borda) e nada
//       foi cancelado lá; `cancelarAssinatura` repete sozinha, como no início
// - POST /api/pagamento/cartao/preparar { ciclo, parcelas }
//     200 { resultado: 'reservada' | 'reativar', valorCentavos, ciclo, parcelas }
//       (no anual, `valorCentavos` é o total das parcelas: é o `amount` do abacatepay.js)
//     200 { resultado: 'isenta' }
//     409 { resultado: 'ja_assinante' | 'pix_em_andamento', erro }
//     503 não configurada
//     erro com `codigo` (plano anual, seção 17): `anual_indisponivel` (chave desligada),
//       `anual_com_assinatura_em_vigor`, `parcelas_invalidas`
// - POST /api/pagamento/cartao  { token, cpf, celular, consentimento: true, aceitouOsTermos: true,
//                                 ciclo, parcelas }
//     200 { resultado: 'pago' } · 202 { resultado: 'processando' } · 402 { resultado: 'recusado', erro }
//     409 { resultado: 'ja_assinante' | 'em_andamento', erro } · 400 { erro }
//     409 { resultado: 'valor_mudou', erro, valorCentavos } (preço mudou depois do preparo)
// Planos (seção 20): com a chave `configuracoes.planos` ligada, a tela manda `plano` ('inicial' ou
// 'crescimento') no corpo do Pix, do preparo e da cobrança do cartão; desligada, não manda nada. O
// preparo devolve o `plano` da reserva. 409 `plano_indisponivel` (a chave saiu do ar com a tela
// aberta) e 400 `plano_invalido` viram `plano_indisponivel`: nada foi cobrado.
//
// O valor a pagar vem sempre da resposta dessas rotas (que leem a assinatura no servidor). Rota que
// ainda não existe (404) ou provedor sem configuração (503) viram `indisponivel`: a tela diz que o
// pagamento ainda não está disponível e nada é cobrado.
//
// A confirmação não depende do provedor: a tela consulta GET /api/assinatura (T15).
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import type { AssinaturaNaTela, MeioNaTela } from '@/app/api/assinatura/_lib/visao'
import {
  PLANOS_DA_ASSINATURA,
  type EscolhaDoPlano,
  type MotivoDeSaida,
  type PlanoDaAssinatura,
} from '@shared/contratos/assinatura'
import { buscarEnderecoPeloCep, type EnderecoDoCep } from './cep'

/** Respostas que valem para os dois meios. */
export type SemPagamento =
  /** Rota ou provedor ainda não disponível. Nada foi cobrado nem reservado. */
  | { tipo: 'indisponivel' }
  /** `anual`: a recusa foi do plano anual, que é só para quem ainda não assina. */
  | { tipo: 'ja_assinante'; anual?: boolean }
  | { tipo: 'isenta' }
  /** O plano anual saiu do ar (chave desligada) ou o servidor não o reservou. Nada foi cobrado. */
  | { tipo: 'anual_indisponivel' }
  /**
   * O plano pedido não pode ser vendido: a chave dos planos saiu do ar com a tela aberta ou, com
   * `invalido`, o servidor não reconheceu o plano. Nada foi cobrado.
   */
  | { tipo: 'plano_indisponivel'; invalido?: boolean }
  /** O pedido foi recusado, com a mensagem pronta para a tela (e por campo, se houver). */
  | {
      tipo: 'recusado'
      mensagem: string
      campos: Record<string, string>
      /** O provedor está fora do ar ou instável (não é erro nos dados de quem paga). */
      foraDoAr?: boolean
      /**
       * A operadora do cartão recusou a cobrança (402): nada foi cobrado. Falha de rede, pagamento
       * em andamento e teto de tentativas também chegam como `recusado`, mas sem esta marca.
       */
      doCartao?: boolean
    }

export interface DadosDoPagador {
  cpf: string
  /** Ausente no formulário curto do Pix (#548). */
  telefone?: string
  endereco: {
    cep: string
    rua: string
    numero: string
    bairro: string
    cidade: string
    uf: string
    complemento?: string
  }
}

export interface PixParaAutorizar {
  tipo: 'aguardando'
  copiaECola: string
  /** Página do provedor com o QR code. A rota devolve só o texto do código, sem imagem. */
  linkDoQrCode: string | null
  valorCentavos: number
  validoAte: number | null
  /** O plano da reserva, quando a rota o devolve. Pode não ser o pedido (cobrança sem resposta). */
  plano?: PlanoDaAssinatura
}
export type InicioDoPix = PixParaAutorizar | SemPagamento

export type CobrancaNoCartao =
  | { tipo: 'pago' }
  /** O banco ainda não respondeu: a tela espera a confirmação pela situação da assinatura. */
  | { tipo: 'processando' }
  /** O preço mudou depois do preparo (oferta abriu ou venceu). Nada cobrado: novo token. */
  | { tipo: 'valor_mudou'; valorCentavos: number; mensagem: string }
  | SemPagamento

/**
 * Vaga reservada no cartão, com o valor que o servidor vai cobrar. `plano`: o da reserva, quando a
 * rota o devolve (pedido com plano). Pode não ser o pedido se uma cobrança anterior ainda está sem
 * resposta.
 */
export type PreparoDoCartao =
  { tipo: 'pronto'; valorCentavos: number; plano?: PlanoDaAssinatura } | SemPagamento

export interface PortaDePagamento {
  /** O meio pode ser oferecido agora? Não cobra nem reserva nada. */
  disponivel(meio: MeioNaTela): Promise<boolean>
  /** `plano`: o plano escolhido (seção 20). Sem ele, o corpo vai como antes dos planos. */
  iniciarPix(dados: DadosDoPagador, plano?: PlanoDaAssinatura): Promise<InicioDoPix>
  /**
   * Reserva a vaga para o cartão e devolve o valor da cobrança. O formulário seguro da AbacatePay
   * é montado com esse valor (o token do cartão leva o valor que será cobrado). Sem `escolha`, o
   * mensal. No anual, o valor é o total das parcelas: trocou as parcelas, prepara de novo.
   */
  prepararCartao(escolha?: EscolhaDoPlano): Promise<PreparoDoCartao>
  /**
   * Cobra o cartão com o token de uso único que o formulário seguro gerou no navegador. O número do
   * cartão nunca passa pelo nosso servidor.
   */
  assinarComCartao(dados: {
    token: string
    cpf: string
    celular: string
    /** O valor com que o token foi gerado (o de `prepararCartao`). */
    valorCentavos: number
    /** O plano preparado. Sem ela, o mensal. */
    escolha?: EscolhaDoPlano
  }): Promise<CobrancaNoCartao>
  /** A assinatura já está ativa (pagamento confirmado no servidor)? */
  jaConfirmou(): Promise<boolean>
  /**
   * Rua, bairro, cidade e estado do CEP, para o formulário do Pix pedir só o número. `null` se não
   * achou. Sem ela, o formulário fica todo à mão.
   */
  buscarEndereco?(cep: string): Promise<EnderecoDoCep | null>
}

/** O plano de sempre: as rotas de antes do anual ignoram os dois campos. */
const MENSAL: EscolhaDoPlano = { ciclo: 'mensal', parcelas: 1 }

const ROTAS = {
  pix: '/api/pagamento/pix/iniciar',
  cancelarPix: '/api/pagamento/pix/cancelar',
  prepararCartao: '/api/pagamento/cartao/preparar',
  cartao: '/api/pagamento/cartao',
  assinatura: '/api/assinatura',
  cancelamento: '/api/assinatura/cancelamento',
  permanencia: '/api/assinatura/permanencia',
} as const

/**
 * Pausas antes de repetir o início do Pix quando a rota diz `repetir` (a proteção da Woovi barrou o
 * pedido antes da API; nada foi criado nem cobrado). A pessoa vê "Gerando o Pix…" nesse tempo, em
 * vez de um erro que some sozinho alguns segundos depois.
 */
export const PAUSAS_DO_PIX_INSTAVEL_MS: readonly number[] = [3_000, 6_000, 10_000]

const esperarDeVerdade = (ms: number) => new Promise<void>((pronto) => setTimeout(pronto, ms))

/** Traduz um erro das rotas de pagamento. O que não é conhecido vira `recusado` com a mensagem. */
function semPagamento(falha: unknown): SemPagamento {
  if (!(falha instanceof ErroDoPedido)) {
    return { tipo: 'recusado', mensagem: mensagemDoErro(falha), campos: {} }
  }
  if (falha.status === 404 || falha.status === 405 || falha.status === 503) {
    return { tipo: 'indisponivel' }
  }
  // Recusas do plano anual (seção 17) vêm com `codigo`.
  const codigo = falha.corpo.codigo
  if (codigo === 'anual_indisponivel') return { tipo: 'anual_indisponivel' }
  if (codigo === 'anual_com_assinatura_em_vigor') return { tipo: 'ja_assinante', anual: true }
  if (codigo === 'parcelas_invalidas') {
    return {
      tipo: 'recusado',
      mensagem: 'Não conseguimos continuar com essas parcelas. Tente de novo.',
      campos: {},
    }
  }
  const motivo = falha.corpo.situacao ?? falha.corpo.resultado
  if (motivo === 'ja_assinante') return { tipo: 'ja_assinante' }
  // Planos (seção 20): o Pix responde em `situacao` e o cartão em `resultado`.
  if (motivo === 'plano_indisponivel') return { tipo: 'plano_indisponivel' }
  if (motivo === 'plano_invalido') return { tipo: 'plano_indisponivel', invalido: true }
  return {
    tipo: 'recusado',
    mensagem: falha.message,
    campos: falha.campos,
    ...(falha.corpo.motivo === 'fora_do_ar' ? { foraDoAr: true } : {}),
    ...(falha.status === 402 ? { doCartao: true } : {}),
  }
}

/** A rota existe? Um GET numa rota que só aceita POST responde 405; rota inexistente, 404. */
async function rotaExiste(caminho: string): Promise<boolean> {
  try {
    const resposta = await fetch(caminho, { method: 'GET', cache: 'no-store' })
    return resposta.status !== 404
  } catch {
    return false
  }
}

/**
 * A porta de verdade, sobre as rotas do servidor. `chavePublicaDoCartao` é a chave `pk_` da
 * AbacatePay (`ABACATEPAY_PUBLIC_KEY`), que o formulário seguro do cartão (`cartao-seguro.tsx`)
 * usa para tokenizar no navegador. Sem ela o cartão fica indisponível, com mensagem clara, e
 * nenhuma rota de cartão é chamada; o Pix segue funcionando.
 */
export function portaDasRotas(
  chavePublicaDoCartao: string | null = null,
  /** Para testes. */
  esperar: (ms: number) => Promise<void> = esperarDeVerdade,
): PortaDePagamento {
  const cartaoLigado = Boolean(chavePublicaDoCartao?.trim())
  return {
    async disponivel(meio) {
      if (meio === 'cartao') return cartaoLigado && (await rotaExiste(ROTAS.cartao))
      return rotaExiste(ROTAS.pix)
    },

    buscarEndereco: (cep) => buscarEnderecoPeloCep(cep),

    async iniciarPix(dados, plano) {
      for (let tentativa = 0; ; tentativa++) {
        try {
          const r = await pedir<{
            situacao: string
            copiaECola?: string
            linkDePagamento?: string | null
            valorCentavos?: number
            validoAte?: number
            plano?: string
          }>(ROTAS.pix, 'POST', { ...dados, aceitouOsTermos: true, ...(plano ? { plano } : {}) })
          if (r.situacao === 'isenta') return { tipo: 'isenta' }
          if (r.situacao === 'ja_assinante') return { tipo: 'ja_assinante' }
          // Sem código e sem valor não há o que mostrar: melhor dizer que não deu do que inventar.
          if (!r.copiaECola || typeof r.valorCentavos !== 'number') return { tipo: 'indisponivel' }
          return {
            tipo: 'aguardando',
            copiaECola: r.copiaECola,
            linkDoQrCode: r.linkDePagamento ?? null,
            valorCentavos: r.valorCentavos,
            validoAte: r.validoAte ?? null,
            ...(PLANOS_DA_ASSINATURA.includes(r.plano as PlanoDaAssinatura)
              ? { plano: r.plano as PlanoDaAssinatura }
              : {}),
          }
        } catch (falha) {
          const pausa = PAUSAS_DO_PIX_INSTAVEL_MS[tentativa]
          const repetir = falha instanceof ErroDoPedido && falha.corpo.repetir === true
          if (!repetir || pausa === undefined) return semPagamento(falha)
          await esperar(pausa)
        }
      }
    },

    async prepararCartao(escolha = MENSAL) {
      if (!cartaoLigado) return { tipo: 'indisponivel' }
      try {
        // O token carrega o valor: ele tem de ser o que o servidor vai cobrar.
        const preparo = await pedir<{
          resultado: string
          valorCentavos?: number
          ciclo?: string
          parcelas?: number
          plano?: string
        }>(ROTAS.prepararCartao, 'POST', {
          ciclo: escolha.ciclo,
          parcelas: escolha.parcelas,
          ...(escolha.plano ? { plano: escolha.plano } : {}),
        })
        if (preparo.resultado === 'isenta') return { tipo: 'isenta' }
        if (typeof preparo.valorCentavos !== 'number') return { tipo: 'indisponivel' }
        // Pediu o anual e o servidor reservou outra coisa (rota sem o anual, reserva presa no
        // mensal por cobrança sem resposta): o valor não é o que a tela mostrou, então não segue.
        if (
          escolha.ciclo === 'anual' &&
          (preparo.ciclo !== 'anual' || preparo.parcelas !== escolha.parcelas)
        ) {
          return { tipo: 'anual_indisponivel' }
        }
        const planoDaReserva = PLANOS_DA_ASSINATURA.find((p) => p === preparo.plano)
        return {
          tipo: 'pronto',
          valorCentavos: preparo.valorCentavos,
          ...(planoDaReserva ? { plano: planoDaReserva } : {}),
        }
      } catch (falha) {
        return semPagamento(falha)
      }
    },

    async assinarComCartao(dados) {
      if (!cartaoLigado) return { tipo: 'indisponivel' }
      try {
        // Só o token, o CPF, o celular e o consentimento: valor, plano e período são do servidor.
        const r = await pedir<{ resultado: string }>(ROTAS.cartao, 'POST', {
          token: dados.token,
          cpf: dados.cpf,
          celular: dados.celular,
          consentimento: true,
          // O texto passivo junto do botão: "Ao pagar, você aceita os Termos de Uso..." (#392).
          aceitouOsTermos: true,
          // Só para o servidor conferir que o token vale para o preço atual; não decide o valor.
          valorCentavos: dados.valorCentavos,
          ciclo: (dados.escolha ?? MENSAL).ciclo,
          parcelas: (dados.escolha ?? MENSAL).parcelas,
          ...(dados.escolha?.plano ? { plano: dados.escolha.plano } : {}),
        })
        if (r.resultado === 'pago') return { tipo: 'pago' }
        if (r.resultado === 'isenta') return { tipo: 'isenta' }
        return { tipo: 'processando' }
      } catch (falha) {
        if (
          falha instanceof ErroDoPedido &&
          falha.status === 409 &&
          falha.corpo.resultado === 'valor_mudou' &&
          typeof falha.corpo.valorCentavos === 'number'
        ) {
          return {
            tipo: 'valor_mudou',
            valorCentavos: falha.corpo.valorCentavos,
            mensagem: falha.message,
          }
        }
        return semPagamento(falha)
      }
    },

    async jaConfirmou() {
      const tela = await pedir<AssinaturaNaTela>(ROTAS.assinatura)
      return tela.situacao === 'ativa'
    },
  }
}

/**
 * Cancela a assinatura. No Pix Automático a recorrência vive no provedor: a rota do Pix cancela lá
 * e registra aqui; se ela falhar, nada é cancelado (para o banco não continuar cobrando uma
 * assinatura que a tela diz estar cancelada). Depois, a rota da assinatura registra o cancelamento
 * (repetir não muda nada), apaga o cartão guardado quando o meio é cartão e devolve a situação nova.
 */
/** Resposta à pergunta "por que você está cancelando?". Os dois campos são opcionais. */
export interface MotivoDoCancelamento {
  motivo?: MotivoDeSaida
  comentario?: string
  /** A janela mostrou a oferta de permanência: cancelar mesmo assim gasta a oferta. */
  viuOferta?: boolean
}

export async function cancelarAssinatura(
  meio: MeioNaTela | null,
  resposta: MotivoDoCancelamento = {},
  /** Para testes. */
  esperar: (ms: number) => Promise<void> = esperarDeVerdade,
): Promise<AssinaturaNaTela> {
  if (meio === 'pix_automatico') {
    for (let tentativa = 0; ; tentativa++) {
      try {
        await pedir(ROTAS.cancelarPix, 'POST')
        break
      } catch (falha) {
        // Sem a rota do Pix não existe recorrência no provedor para cancelar.
        if (falha instanceof ErroDoPedido && falha.status === 404) break
        // A Woovi barrou o pedido antes de mudar algo (429, borda): repete sozinha um tempo.
        const pausa = PAUSAS_DO_PIX_INSTAVEL_MS[tentativa]
        const repetir = falha instanceof ErroDoPedido && falha.corpo.repetir === true
        if (!repetir || pausa === undefined) throw falha
        await esperar(pausa)
      }
    }
  }
  const comentario = resposta.comentario?.trim() || undefined
  return pedir<AssinaturaNaTela>(ROTAS.cancelamento, 'POST', {
    confirmar: true,
    ...(resposta.motivo ? { motivo: resposta.motivo } : {}),
    ...(comentario ? { comentario } : {}),
    ...(resposta.viuOferta ? { viuOferta: true } : {}),
  })
}

/**
 * Aceita os 30% nas 2 próximas mensalidades em vez de cancelar. Não cancela nada; devolve a
 * situação nova (com o desconto) para a tela.
 */
export async function aceitarOfertaDePermanencia(comentario?: string): Promise<AssinaturaNaTela> {
  const texto = comentario?.trim() || undefined
  await pedir(ROTAS.permanencia, 'POST', { aceitar: true, ...(texto ? { comentario: texto } : {}) })
  return pedir<AssinaturaNaTela>('/api/assinatura', 'GET')
}

/** Pausa as campanhas que estão rodando (alternativa de quem não tem tempo de atender). */
export async function pausarCampanhas(ids: string[]): Promise<void> {
  for (const id of ids) {
    try {
      await pedir(`/api/campanhas/${encodeURIComponent(id)}`, 'PATCH', { acao: 'pausar' })
    } catch (falha) {
      // Campanha que já não estava rodando (pausada noutra aba) não é erro.
      if (!(falha instanceof ErroDoPedido) || falha.status !== 409) throw falha
    }
  }
}
