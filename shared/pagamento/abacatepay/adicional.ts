// Vendedor adicional no cartão pela AbacatePay (decisões, seção 16; task V3).
//
// Cobrança à parte da assinatura, com chave própria (`adicional:<id>:...`) e pagamentos próprios
// (`pagamentos_de_adicionais`). O cartão é o salvo da assinatura (com uma CÓPIA do token no
// adicional, porque o da assinatura é apagado no cancelamento, na troca de meio e no reembolso) ou
// outro cartão (o `ctok_` do abacatepay.js; o token permanente que a cobrança devolve vira a cópia).
// - Compra (cliente presente): `adicional:<id>:compra:<aleatório>`. No máximo 3 em 24 h por conta.
//   A mesma chave vale para a pessoa pagar na tela a cobrança recusada ("tentar de novo agora") e o
//   adicional vencido (`pagarAdicionalNoCartao`): contam no mesmo teto e a recusa delas nunca conta
//   como a nova tentativa automática.
// - Renovação e nova tentativa: `adicional:<id>:<fim do período>:<próxima cobrança>`.
// O valor sai sempre do adicional (R$ 37 travado), nunca do navegador.
import type { D1Database } from '@cloudflare/workers-types'
import {
  JANELA_DAS_COMPRAS_DO_ADICIONAL_MS,
  TETO_DE_COMPRAS_DO_ADICIONAL_NO_CARTAO,
  pagamentoPossivelDoAdicional,
  type MotivoDaCompraRecusada,
} from '../../assinatura/adicional'
import { NOVA_TENTATIVA_MS } from '../../assinatura/plano'
import type { IdConta } from '../../contratos/conta'
import type { Instante } from '../../contratos/tempo'
import type { Adicional } from '../../db/repos/adicionais/adicionais'
import {
  dadosDoAdicional,
  PADRAO_DAS_COBRANCAS_PELA_PESSOA,
  repositorioDeCobrancaDosAdicionais,
  type LimiteDasCompras,
} from '../../db/repos/adicionais/cobranca'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import { avisarAdicionalParaReembolsar, avisarContestacao } from '../../db/repos/fundador/avisos'
import {
  CAMPO_DA_CHAVE,
  MENSAGEM_DE_RECUSA,
  PROVEDOR,
  celularValido,
  cpfValido,
  ehRecusa,
  enviarCobranca,
  soDigitos,
  type ResultadoDaAplicacao,
} from './cartao'
import type { ApiDaAbacatePay, CobrancaNoCartao, DadosDoPagador } from './cliente'

export function chaveDaCompraDoAdicional(adicionalId: string): string {
  return `adicional:${adicionalId}:compra:${crypto.randomUUID()}`
}

export function chaveDaRenovacaoDoAdicional(
  adicionalId: string,
  periodoAte: Instante | null,
  proximaCobrancaEm: Instante,
): string {
  return `adicional:${adicionalId}:${periodoAte ?? 'sem-periodo'}:${proximaCobrancaEm}`
}

/** O id do adicional na chave (`null` se a chave não é de adicional). */
export function adicionalDaChave(chave: string): string | null {
  const achado = /^adicional:([^:]+):/.exec(chave)
  return achado ? achado[1]! : null
}

export function ehChaveDeCompraDoAdicional(chave: string): boolean {
  return /^adicional:[^:]+:compra:/.test(chave)
}

/** Os 4 últimos dígitos que o provedor devolve (`lastFour`), ou `null` se vierem fora do formato. */
export function finalDoCartao(lastFour: string | null | undefined): string | null {
  const digitos = (lastFour ?? '').replace(/\D/g, '')
  return digitos.length === 4 ? digitos : null
}

/**
 * O teto de compras, conferido no lote que grava a cobrança. Uma cobrança de adicional ainda
 * pendente (sem resposta do provedor) barra outra até a conciliação resolver: nunca cobra duas vezes
 * um cartão que pode já ter sido cobrado.
 */
const LIMITE_DA_COMPRA: LimiteDasCompras = {
  teto: TETO_DE_COMPRAS_DO_ADICIONAL_NO_CARTAO,
  janelaMs: JANELA_DAS_COMPRAS_DO_ADICIONAL_MS,
  padraoDasTentativas: PADRAO_DAS_COBRANCAS_PELA_PESSOA,
  janelaDaPendenteMs: JANELA_DAS_COMPRAS_DO_ADICIONAL_MS,
}

// ---------------------------------------------------------------------------------------------
// Aplicar o status da cobrança (resposta da criação, aviso ou conciliação)
// ---------------------------------------------------------------------------------------------

/**
 * Leva o status da cobrança do adicional para o repositório. Idempotente (amarrado à chave).
 * `cobranca` veio da API, nunca só do corpo de um aviso. Dinheiro que entrou e não pôde ser
 * aplicado avisa o fundador para devolver à mão.
 */
export async function aplicarCobrancaDoAdicional(
  d1: D1Database,
  contaId: IdConta,
  chave: string,
  cobranca: CobrancaNoCartao,
  agora: Instante,
): Promise<ResultadoDaAplicacao> {
  const adicionalId = adicionalDaChave(chave)
  if (!adicionalId) return 'ignorado'
  const repo = repositorioDeCobrancaDosAdicionais(d1, contaId)
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora }
  const registro = { contaId, adicionalId, cobrancaId: cobranca.id }

  // Outro cartão aprovado na compra (ou no pagamento pela tela): o token permanente vira a cópia do
  // adicional. Em toda cobrança aprovada, o final do cartão fica para a tela.
  if (cobranca.status === 'APPROVED' || cobranca.status === 'PAID') {
    const atual = await repo.obter(adicionalId)
    if (atual && atual.meio === 'cartao') {
      const token =
        cobranca.cardToken && ehChaveDeCompraDoAdicional(chave) ? cobranca.cardToken : undefined
      const final = finalDoCartao(cobranca.lastFour)
      const novoToken = token !== undefined && atual.idNoProvedor !== token
      const novoFinal = final !== null && atual.finalDoCartao !== final
      if (novoToken || novoFinal) {
        await repo.vincularProvedor(adicionalId, {
          ...(novoToken ? { idNoProvedor: token } : {}),
          ...(novoFinal ? { finalDoCartao: final } : {}),
          agora,
        })
      }
    }
  }

  switch (cobranca.status) {
    case 'APPROVED':
    case 'PAID': {
      const r = await repo.registrarPagamentoConfirmado({
        ...fato,
        adicionalId,
        valorCentavos: cobranca.amount,
        pagoEm: agora,
      })
      switch (r.resultado) {
        case 'aplicado':
          return 'pago'
        case 'repetido':
          return 'repetido'
        case 'valor_divergente':
        case 'sem_vaga':
          console.error('ALERTA vendedor adicional pago no cartão e não aplicado', {
            ...registro,
            resultado: r.resultado,
          })
          await avisarAdicionalParaReembolsar(
            d1,
            contaId,
            {
              referencia: chave,
              valorCentavos: cobranca.amount,
              motivo:
                r.resultado === 'sem_vaga'
                  ? 'cartão pago com o vendedor já vencido ou sem vaga'
                  : 'cartão pago abaixo do preço do vendedor',
            },
            agora,
          )
          return r.resultado
        default:
          console.error('cobrança de adicional sem adicional correspondente', registro)
          return 'ignorado'
      }
    }
    case 'FAILED':
    case 'CANCELLED':
    case 'EXPIRED':
      await repo.registrarFalhaDeCobranca({
        ...fato,
        adicionalId,
        valorCentavos: cobranca.amount,
        erro: 'Cobrança recusada pelo cartão.',
        pelaPessoa: ehChaveDeCompraDoAdicional(chave),
      })
      return 'recusado'
    case 'REFUNDED': {
      const r = await repo.registrarEstorno(fato)
      if (r.resultado === 'aplicado') return 'estornado'
      if (r.resultado === 'repetido') return 'repetido'
      await repo.registrarFalhaDeCobranca({
        ...fato,
        adicionalId,
        erro: 'Cobrança estornada pelo provedor.',
      })
      return 'estornado'
    }
    case 'UNDER_DISPUTE':
      console.error('ALERTA contestação aberta numa cobrança de vendedor adicional', registro)
      await avisarContestacao(
        d1,
        contaId,
        {
          provedor: PROVEDOR,
          fase: 'aberta',
          referencia: cobranca.id,
          valorCentavos: cobranca.amount,
        },
        agora,
      )
      return 'disputa'
    default:
      return 'pendente'
  }
}

// ---------------------------------------------------------------------------------------------
// Compra (cliente presente)
// ---------------------------------------------------------------------------------------------

export interface PedidoDeCompraNoCartao {
  contaId: IdConta
  /** Nome e e-mail da sessão (só para outro cartão, que cadastra o pagador). */
  usuario: { nome: string; email: string }
  /** `salvo`: o cartão da assinatura. Senão, outro cartão (`ctok_`, CPF e celular). */
  cartao: 'salvo' | { token: unknown; cpf: unknown; celular: unknown }
  consentimento: unknown
  agora: Instante
}

export type ResultadoDaCompraNoCartao =
  | { resultado: 'pago'; adicionalId: string }
  | { resultado: 'processando'; adicionalId: string }
  | { resultado: 'recusado'; adicionalId: string; erro: string }
  | { resultado: 'invalido'; erro: string }
  | { resultado: 'em_andamento'; erro: string }
  | { resultado: 'sem_cartao_salvo'; erro: string }
  | { resultado: 'nao_pode'; motivo: MotivoDaCompraRecusada }
  | { resultado: 'limite'; erro: string }
  | { resultado: 'sem_vaga'; adicionalId: string; erro: string }

const MENSAGEM_DO_LIMITE =
  'Foram muitas tentativas de pagamento com cartão em pouco tempo. Por segurança, tente de novo mais tarde.'

/** O cartão salvo da assinatura (token permanente e cliente no provedor), se houver. */
async function cartaoSalvo(d1: D1Database, contaId: IdConta) {
  const assinatura = await repositorioDeAssinaturas(d1, contaId).obter()
  if (
    !assinatura ||
    assinatura.provedor !== PROVEDOR ||
    assinatura.meio !== 'cartao' ||
    !assinatura.idNoProvedor ||
    !assinatura.idDoClienteNoProvedor
  ) {
    return null
  }
  return { cardToken: assinatura.idNoProvedor, clienteId: assinatura.idDoClienteNoProvedor }
}

async function pagadorDoCliente(api: ApiDaAbacatePay, clienteId: string): Promise<DadosDoPagador> {
  const cliente = await api.obterCliente(clienteId)
  return {
    name: cliente.name,
    email: cliente.email,
    taxId: cliente.taxId,
    cellphone: cliente.cellphone,
  }
}

/**
 * Compra de um vendedor adicional no cartão. Abre (ou reaproveita) a vaga `pendente` com o teto de
 * 2 atômico, grava a cobrança com o teto de 3 tentativas em 24 h atômico, cobra e aplica. Quem
 * chama confere antes a chave de lançamento.
 */
export async function comprarAdicionalNoCartao(
  deps: {
    d1: D1Database
    api: ApiDaAbacatePay
    /**
     * Encerra na Woovi a recorrência da compra aberta no Pix quando a pessoa troca para o cartão.
     * Sem ela, a troca lança (nunca deixa uma recorrência viva para trás).
     */
    encerrarRecorrencia?: (idDaRecorrencia: string) => Promise<void>
    /**
     * Confere na Woovi a parcela já paga da compra aberta no Pix (o aviso pode ter atrasado) antes
     * de trocar para o cartão: `true` se aplicou o pagamento, e então o cartão não é cobrado.
     */
    conferirRecorrencia?: (adicional: Adicional) => Promise<boolean>
  },
  pedido: PedidoDeCompraNoCartao,
): Promise<ResultadoDaCompraNoCartao> {
  const { d1, api } = deps
  const { contaId, agora } = pedido
  if (pedido.consentimento !== true) {
    return {
      resultado: 'invalido',
      erro: 'Autorize as cobranças mensais do vendedor no cartão para continuar.',
    }
  }
  // Valida tudo antes de abrir a vaga.
  let outro: { token: string; taxId: string; cellphone: string } | null = null
  let salvo: Awaited<ReturnType<typeof cartaoSalvo>> = null
  if (pedido.cartao === 'salvo') {
    salvo = await cartaoSalvo(d1, contaId)
    if (!salvo) {
      return {
        resultado: 'sem_cartao_salvo',
        erro: 'Não encontramos um cartão salvo na sua assinatura. Use outro cartão.',
      }
    }
  } else {
    const token = typeof pedido.cartao.token === 'string' ? pedido.cartao.token.trim() : ''
    if (!/^ctok_[A-Za-z0-9_-]{1,190}$/.test(token)) {
      return { resultado: 'invalido', erro: 'Dados do cartão inválidos. Tente de novo.' }
    }
    if (typeof pedido.cartao.cpf !== 'string' || !cpfValido(pedido.cartao.cpf)) {
      return { resultado: 'invalido', erro: 'Informe um CPF válido.' }
    }
    const celular =
      typeof pedido.cartao.celular === 'string' ? celularValido(pedido.cartao.celular) : null
    if (!celular) return { resultado: 'invalido', erro: 'Informe um celular válido, com DDD.' }
    outro = { token, taxId: soDigitos(pedido.cartao.cpf), cellphone: celular }
  }

  const repo = repositorioDeCobrancaDosAdicionais(d1, contaId)
  const compra = await repo.comprar({
    meio: 'cartao',
    agora,
    ...(deps.encerrarRecorrencia ? { encerrarRecorrencia: deps.encerrarRecorrencia } : {}),
    ...(deps.conferirRecorrencia ? { conferirRecorrencia: deps.conferirRecorrencia } : {}),
  })
  if (compra.resultado === 'recusada') return { resultado: 'nao_pode', motivo: compra.motivo }
  if (compra.resultado === 'ja_paga') return { resultado: 'pago', adicionalId: compra.adicional.id }
  if (compra.resultado === 'mudou')
    return { resultado: 'em_andamento', erro: 'Esta compra mudou agora. Tente de novo.' }
  const adicional: Adicional = compra.adicional

  const chave = chaveDaCompraDoAdicional(adicional.id)
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora }
  const aberta = await repo.registrarCobrancaCriada(adicional.id, fato, LIMITE_DA_COMPRA)
  if (!aberta) {
    const recentes = await repo.recentes()
    const pendente = recentes.some(
      (p) =>
        p.provedor === PROVEDOR &&
        p.estado === 'pendente' &&
        agora - p.criadoEm < JANELA_DAS_COMPRAS_DO_ADICIONAL_MS,
    )
    return pendente
      ? {
          resultado: 'em_andamento',
          erro: 'Já existe um pagamento em processamento. Aguarde alguns instantes.',
        }
      : { resultado: 'limite', erro: MENSAGEM_DO_LIMITE }
  }

  let pagador: DadosDoPagador
  let clienteId: string
  try {
    if (salvo) {
      clienteId = salvo.clienteId
      pagador = await pagadorDoCliente(api, clienteId)
    } else {
      pagador = {
        name: pedido.usuario.nome,
        email: pedido.usuario.email,
        taxId: outro!.taxId,
        cellphone: outro!.cellphone,
      }
      clienteId = (await api.criarCliente(pagador)).id
    }
  } catch (erro) {
    // Nada foi cobrado: a tentativa não pode ficar presa como pendente nem contar no teto.
    await repo.desfazerCobrancaNaoEnviada(fato)
    if (ehRecusa(erro)) {
      return { resultado: 'invalido', erro: 'Confira o CPF e o celular informados.' }
    }
    throw erro
  }
  // A cópia do cartão salvo fica no adicional já agora (sobrevive ao cancelamento da assinatura).
  await repo.vincularProvedor(adicional.id, {
    idDoClienteNoProvedor: clienteId,
    ...(salvo ? { idNoProvedor: salvo.cardToken } : {}),
    agora,
  })

  const envio = await enviarCobranca(api, {
    valorCentavos: aberta.valorCentavos,
    ...(salvo ? { cardToken: salvo.cardToken } : { token: outro!.token }),
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chave },
  })
  if (envio.tipo === 'desconhecido') return { resultado: 'processando', adicionalId: adicional.id }
  if (envio.tipo === 'recusa') {
    await repo.registrarFalhaDeCobranca({
      ...fato,
      adicionalId: adicional.id,
      erro: envio.motivo,
      pelaPessoa: true,
    })
    return { resultado: 'recusado', adicionalId: adicional.id, erro: MENSAGEM_DE_RECUSA }
  }
  switch (await aplicarCobrancaDoAdicional(d1, contaId, chave, envio.cobranca, agora)) {
    case 'pago':
    case 'repetido':
      return { resultado: 'pago', adicionalId: adicional.id }
    case 'recusado':
      return { resultado: 'recusado', adicionalId: adicional.id, erro: MENSAGEM_DE_RECUSA }
    case 'sem_vaga':
    case 'valor_divergente':
      return {
        resultado: 'sem_vaga',
        adicionalId: adicional.id,
        erro: 'Pagamento recebido, mas não deu para liberar o vendedor. Vamos devolver o valor.',
      }
    default:
      return { resultado: 'processando', adicionalId: adicional.id }
  }
}

// ---------------------------------------------------------------------------------------------
// Pagar pela tela: tentar de novo agora (cobrança recusada) e pagar o vencido
// ---------------------------------------------------------------------------------------------

export interface PedidoDePagamentoNoCartao {
  contaId: IdConta
  adicionalId: string
  usuario: { nome: string; email: string }
  /**
   * `salvo`: o cartão do adicional (a cópia guardada nele) ou, sem ela, o da assinatura. Senão,
   * outro cartão (`ctok_`, CPF e celular), que passa a ser o do adicional.
   */
  cartao: 'salvo' | { token: unknown; cpf: unknown; celular: unknown }
  consentimento: unknown
  agora: Instante
}

export type ResultadoDoPagamentoNoCartao =
  | { resultado: 'pago'; adicionalId: string }
  | { resultado: 'processando'; adicionalId: string }
  | { resultado: 'recusado'; adicionalId: string; erro: string }
  | { resultado: 'invalido'; erro: string }
  | { resultado: 'em_andamento'; erro: string }
  | { resultado: 'sem_cartao_salvo'; erro: string }
  | { resultado: 'nao_pode'; motivo: MotivoDaCompraRecusada }
  | { resultado: 'limite'; erro: string }
  | { resultado: 'nada_a_pagar'; erro: string }
  /** O vencido no Pix com a recorrência viva: quem chama a encerra na Woovi antes do cartão. */
  | { resultado: 'trocar_do_pix'; idDaRecorrencia: string }
  | { resultado: 'sem_vaga'; adicionalId: string; erro: string }

/**
 * A pessoa paga na tela um adicional pago que não está em dia (prancha 07): a cobrança recusada no
 * cartão (`em_tentativa`, "tentar de novo agora") ou o adicional vencido (até o dia 7 depois de
 * vencer, que reativa a MESMA vaga e o MESMO vendedor com o ciclo novo do pagamento).
 *
 * Chave `adicional:<id>:compra:<aleatório>`: conta no teto de 3 em 24 h e a cobrança só fica sem
 * outra pendente deste adicional (a nova tentativa automática, ao mesmo tempo, nunca cobra junto).
 * A recusa não conta como a nova tentativa automática nem vence o adicional. O valor sai do
 * adicional (R$ 37 travado). Quem chama confere antes a chave de lançamento.
 */
export async function pagarAdicionalNoCartao(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  pedido: PedidoDePagamentoNoCartao,
): Promise<ResultadoDoPagamentoNoCartao> {
  const { d1, api } = deps
  const { contaId, agora } = pedido
  if (pedido.consentimento !== true) {
    return {
      resultado: 'invalido',
      erro: 'Autorize as cobranças mensais do vendedor no cartão para continuar.',
    }
  }
  const repo = repositorioDeCobrancaDosAdicionais(d1, contaId)
  let adicional = await repo.obter(pedido.adicionalId)
  const possivel = adicional
    ? pagamentoPossivelDoAdicional(dadosDoAdicional(adicional), agora)
    : null
  if (!adicional || !possivel) {
    return { resultado: 'nada_a_pagar', erro: 'Este vendedor não tem pagamento em aberto.' }
  }
  const motivo = await repo.motivoParaReativar(adicional, agora)
  if (motivo === 'vendedor_encerrado') {
    return { resultado: 'nada_a_pagar', erro: 'Este vendedor já foi encerrado.' }
  }
  if (motivo) return { resultado: 'nao_pode', motivo }

  // Valida o cartão antes de mexer em qualquer coisa.
  let outro: { token: string; taxId: string; cellphone: string } | null = null
  let salvo: { cardToken: string; clienteId: string; daAssinatura: boolean } | null = null
  if (pedido.cartao === 'salvo') {
    if (adicional.meio === 'cartao' && adicional.idNoProvedor && adicional.idDoClienteNoProvedor) {
      salvo = {
        cardToken: adicional.idNoProvedor,
        clienteId: adicional.idDoClienteNoProvedor,
        daAssinatura: false,
      }
    } else {
      const daAssinatura = await cartaoSalvo(d1, contaId)
      if (daAssinatura) salvo = { ...daAssinatura, daAssinatura: true }
    }
    if (!salvo) {
      return {
        resultado: 'sem_cartao_salvo',
        erro: 'Não encontramos um cartão salvo para este vendedor. Use outro cartão.',
      }
    }
  } else {
    const token = typeof pedido.cartao.token === 'string' ? pedido.cartao.token.trim() : ''
    if (!/^ctok_[A-Za-z0-9_-]{1,190}$/.test(token)) {
      return { resultado: 'invalido', erro: 'Dados do cartão inválidos. Tente de novo.' }
    }
    if (typeof pedido.cartao.cpf !== 'string' || !cpfValido(pedido.cartao.cpf)) {
      return { resultado: 'invalido', erro: 'Informe um CPF válido.' }
    }
    const celular =
      typeof pedido.cartao.celular === 'string' ? celularValido(pedido.cartao.celular) : null
    if (!celular) return { resultado: 'invalido', erro: 'Informe um celular válido, com DDD.' }
    outro = { token, taxId: soDigitos(pedido.cartao.cpf), cellphone: celular }
  }

  // O vencido que era do Pix passa para o cartão (a recorrência viva sai antes, por quem chama).
  if (adicional.meio !== 'cartao') {
    if (adicional.meio === 'pix_automatico' && adicional.idNoProvedor) {
      return { resultado: 'trocar_do_pix', idDaRecorrencia: adicional.idNoProvedor }
    }
    const trocado = await repo.trocarMeioDoVencido(adicional.id, 'cartao', agora)
    if (!trocado) {
      return { resultado: 'em_andamento', erro: 'Este vendedor mudou agora. Tente de novo.' }
    }
    adicional = trocado
  }

  const chave = chaveDaCompraDoAdicional(adicional.id)
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora }
  const aberta = await repo.registrarCobrancaCriada(adicional.id, fato, LIMITE_DA_COMPRA)
  if (!aberta) {
    const recentes = await repo.recentes()
    const pendente = recentes.some(
      (p) =>
        p.provedor === PROVEDOR &&
        p.estado === 'pendente' &&
        agora - p.criadoEm < JANELA_DAS_COMPRAS_DO_ADICIONAL_MS,
    )
    return pendente
      ? {
          resultado: 'em_andamento',
          erro: 'Já existe um pagamento deste vendedor em processamento. Aguarde alguns instantes.',
        }
      : { resultado: 'limite', erro: MENSAGEM_DO_LIMITE }
  }

  let pagador: DadosDoPagador
  let clienteId: string
  try {
    if (salvo) {
      clienteId = salvo.clienteId
      pagador = await pagadorDoCliente(api, clienteId)
    } else {
      pagador = {
        name: pedido.usuario.nome,
        email: pedido.usuario.email,
        taxId: outro!.taxId,
        cellphone: outro!.cellphone,
      }
      clienteId = (await api.criarCliente(pagador)).id
    }
  } catch (erro) {
    // Nada foi cobrado: a tentativa sai e a nova tentativa automática volta a valer.
    await repo.desfazerCobrancaNaoEnviada(fato)
    await repo.devolverNovaTentativa(adicional.id, agora)
    if (ehRecusa(erro)) {
      return { resultado: 'invalido', erro: 'Confira o CPF e o celular informados.' }
    }
    throw erro
  }
  // O cartão da assinatura vira a cópia do adicional já agora (como na compra).
  if (salvo?.daAssinatura) {
    await repo.vincularProvedor(adicional.id, {
      idNoProvedor: salvo.cardToken,
      idDoClienteNoProvedor: clienteId,
      finalDoCartao: null,
      agora,
    })
  }

  const envio = await enviarCobranca(api, {
    valorCentavos: aberta.valorCentavos,
    ...(salvo ? { cardToken: salvo.cardToken } : { token: outro!.token }),
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chave },
  })
  if (envio.tipo === 'desconhecido') return { resultado: 'processando', adicionalId: adicional.id }
  if (envio.tipo === 'recusa') {
    await repo.registrarFalhaDeCobranca({
      ...fato,
      adicionalId: adicional.id,
      erro: envio.motivo,
      pelaPessoa: true,
    })
    return { resultado: 'recusado', adicionalId: adicional.id, erro: MENSAGEM_DE_RECUSA }
  }
  const aplicado = await aplicarCobrancaDoAdicional(d1, contaId, chave, envio.cobranca, agora)
  switch (aplicado) {
    case 'pago':
    case 'repetido':
      // Outro cartão: o cliente dele no provedor passa a ser o do adicional (o token já passou).
      if (outro) {
        await repo.vincularProvedor(adicional.id, { idDoClienteNoProvedor: clienteId, agora })
      }
      return { resultado: 'pago', adicionalId: adicional.id }
    case 'recusado':
      return { resultado: 'recusado', adicionalId: adicional.id, erro: MENSAGEM_DE_RECUSA }
    case 'sem_vaga':
    case 'valor_divergente':
      return {
        resultado: 'sem_vaga',
        adicionalId: adicional.id,
        erro: 'Pagamento recebido, mas não deu para liberar o vendedor. Vamos devolver o valor.',
      }
    default:
      return { resultado: 'processando', adicionalId: adicional.id }
  }
}

// ---------------------------------------------------------------------------------------------
// Renovação e nova tentativa (sem o cliente presente)
// ---------------------------------------------------------------------------------------------

export type ResultadoDaRenovacaoDoAdicional =
  | ResultadoDaAplicacao
  | 'em_andamento'
  | 'desconhecido'
  /** A assinatura está em nova tentativa: a renovação do adicional espera (seção 16). */
  | 'esperando_assinatura'
  /** A assinatura não está em dia nem em nova tentativa: o adicional não cobra. */
  | 'sem_assinatura'

/**
 * Cobra a cópia do cartão guardada no adicional. Só envia quem criou agora a linha da chave. Com a
 * assinatura em nova tentativa, espera (o adicional fica em tentativa sem vencer antes dela); com a
 * assinatura fora do dia, não cobra (a cascata cancela os adicionais).
 */
export async function cobrarRenovacaoDoAdicional(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  devida: { contaId: IdConta; adicionalId: string },
  agora: Instante,
): Promise<ResultadoDaRenovacaoDoAdicional> {
  const { d1, api } = deps
  const repo = repositorioDeCobrancaDosAdicionais(d1, devida.contaId)
  const adicional = await repo.obter(devida.adicionalId)
  if (
    !adicional ||
    adicional.origem !== 'paga' ||
    adicional.meio !== 'cartao' ||
    adicional.canceladoEm !== null ||
    adicional.proximaCobrancaEm === null ||
    adicional.proximaCobrancaEm > agora
  ) {
    return 'em_andamento'
  }
  const { situacao } = await repositorioDeAssinaturas(d1, devida.contaId).resumo(agora)
  if (situacao === 'em_tentativa') {
    await repo.esperarAssinatura(adicional.id, agora + NOVA_TENTATIVA_MS, agora)
    return 'esperando_assinatura'
  }
  if (situacao !== 'ativa' && situacao !== 'isenta') return 'sem_assinatura'

  const chave = chaveDaRenovacaoDoAdicional(
    adicional.id,
    adicional.periodoAte,
    adicional.proximaCobrancaEm,
  )
  const aberta = await repo.registrarCobrancaCriada(adicional.id, {
    provedor: PROVEDOR,
    idNoProvedor: chave,
    agora,
  })
  if (!aberta || aberta.pagamento.estado !== 'pendente' || aberta.pagamento.criadoEm !== agora) {
    return 'em_andamento'
  }
  const fato = { provedor: PROVEDOR, idNoProvedor: chave, agora, adicionalId: adicional.id }
  const cardToken = adicional.idNoProvedor
  const clienteId = adicional.idDoClienteNoProvedor
  if (!cardToken || !clienteId) {
    await repo.registrarFalhaDeCobranca({ ...fato, erro: 'Nenhum cartão salvo no vendedor.' })
    return 'recusado'
  }
  let pagador: DadosDoPagador
  try {
    pagador = await pagadorDoCliente(api, clienteId)
  } catch (erro) {
    if (!ehRecusa(erro)) return 'desconhecido'
    await repo.registrarFalhaDeCobranca({ ...fato, erro: 'Cliente não encontrado no provedor.' })
    return 'recusado'
  }
  const envio = await enviarCobranca(api, {
    valorCentavos: aberta.valorCentavos,
    cardToken,
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chave },
  })
  if (envio.tipo === 'desconhecido') return 'desconhecido'
  if (envio.tipo === 'recusa') {
    await repo.registrarFalhaDeCobranca({ ...fato, erro: envio.motivo })
    return 'recusado'
  }
  return aplicarCobrancaDoAdicional(d1, devida.contaId, chave, envio.cobranca, agora)
}
