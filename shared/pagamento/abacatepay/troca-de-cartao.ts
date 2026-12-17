// Trocar o cartão de uma assinatura ativa e em dia no cartão (decisões, seção 20, 09/12/2026).
//
// A AbacatePay não guarda cartão sem cobrar: o token permanente (`cardToken`) só vem na resposta de
// uma cobrança, e não há validação sem cobrança, pré-autorização nem captura separada na
// documentação (conferida em 09/12/2026). Por isso a troca faz uma cobrança de validação de
// R$ 1,00 (o mínimo da API) no cartão novo e pede a devolução na hora (`reembolsarCobranca`; a
// conciliação do motor pede de novo a devolução que ficou sem resposta). Regras:
// - Só para assinatura ativa, em dia, no cartão e sem cancelamento. Quem está com a renovação
//   recusada usa o "pagar com outro cartão" (`pagarRenovacaoNoCartao`), que já troca o cartão.
// - A troca não muda preço, plano, período nem a data da próxima cobrança.
// - A validação fica em `trocas_de_cartao`, fora de `pagamentos`: nunca conta como mensalidade,
//   subida, venda (rastreio da Meta), garantia ou reembolso da garantia.
// - Chave própria (`chaveDaTroca`, em `metadata`), gravada antes do envio: o aviso e a resposta da
//   cobrança aplicam a mesma troca uma vez só (`aplicarCobrancaDaTroca`).
// - O token e o cadastro do titular só mudam depois de a validação passar, numa gravação
//   condicional (`gravarCartaoNaAssinatura`). Recusada, fica o cartão de antes.
// - Se a devolução falhar, o fundador é avisado no Telegram e devolve à mão; o cartão novo vale
//   mesmo assim.
// - Conta no teto de tentativas com o cartão da pessoa (o mesmo da adesão: 5 em 24 horas, somando
//   as trocas e os pagamentos que ela iniciou).
// - Vendedores adicionais e complemento de sites têm cartão próprio e não mudam aqui.
import type { D1Database } from '@cloudflare/workers-types'
import type { CicloDaAssinatura } from '../../contratos/assinatura'
import type { IdConta } from '../../contratos/conta'
import type { Instante } from '../../contratos/tempo'
import { repositorioDeAssinaturas } from '../../db/repos/assinaturas/assinaturas'
import {
  repositorioDeTrocasDeCartao,
  type LimiteDasTrocas,
  type TrocaDeCartao,
} from '../../db/repos/assinaturas/trocas-de-cartao'
import { avisarContestacao, avisarFundador } from '../../db/repos/fundador/avisos'
import {
  CAMPO_DA_CHAVE,
  COBRANCA_SEM_RESPOSTA_APOS_MS,
  JANELA_DAS_TENTATIVAS_NO_CARTAO_MS,
  JANELA_DE_COBRANCA_EM_ANDAMENTO_MS,
  PAGINAS_NA_BUSCA_INTERATIVA,
  PROVEDOR,
  TETO_DE_TENTATIVAS_NO_CARTAO,
  buscarCobrancasPorChave,
  celularValido,
  chaveDaCobranca,
  chaveDaTroca,
  cpfValido,
  ehChaveDeAdesao,
  ehRecusa,
  enviarCobranca,
  soDigitos,
} from './cartao'
import {
  jaReembolsada,
  type ApiDaAbacatePay,
  type CobrancaNoCartao,
  type DadosDoPagador,
} from './cliente'

/** O valor da cobrança de validação: o mínimo que a AbacatePay aceita no cartão (R$ 1,00). */
export const VALOR_DA_VALIDACAO_CENTAVOS = 100

const LIMITE_DAS_TROCAS: LimiteDasTrocas = {
  teto: TETO_DE_TENTATIVAS_NO_CARTAO,
  janelaMs: JANELA_DAS_TENTATIVAS_NO_CARTAO_MS,
  // Os pagamentos que a própria pessoa inicia (adesão, "pagar agora", subida): mesmo padrão do teto
  // da adesão (`LIMITE_DA_ADESAO`).
  padraoDosPagamentos: 'cartao:%:adesao:%',
  provedor: PROVEDOR,
  janelaDaPendenteMs: JANELA_DE_COBRANCA_EM_ANDAMENTO_MS,
}

/** Quantos pagamentos recentes da conta são lidos para contar as tentativas (como no cartão). */
const PAGAMENTOS_CONFERIDOS = 40

export const RECUSA_NA_TROCA = 'O cartão recusou a confirmação. Nada foi cobrado.'
/** Outra troca da conta ainda espera a confirmação: este cartão não foi cobrado. */
const EM_ANDAMENTO_NA_TROCA =
  'Já existe uma troca de cartão em confirmação. Este cartão não foi cobrado.'

// ---------------------------------------------------------------------------------------------
// Quem pode trocar
// ---------------------------------------------------------------------------------------------

export type TrocaEmAberto =
  | {
      pode: true
      ciclo: CicloDaAssinatura
      /** A próxima cobrança, que já sai do cartão novo (a data não muda com a troca). */
      proximaCobrancaEm: Instante | null
      valorDaValidacaoCentavos: number
    }
  | { pode: false }

/**
 * A conta pode trocar o cartão agora? Só com a assinatura ativa (em dia), no cartão, iniciada e sem
 * cancelamento. A renovação recusada (`em_tentativa`) tem o caminho próprio. Não grava nada.
 */
export async function trocaDeCartaoEmAberto(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<TrocaEmAberto> {
  const repo = repositorioDeAssinaturas(d1, contaId)
  const assinatura = await repo.obter()
  if (
    !assinatura ||
    assinatura.meio !== 'cartao' ||
    assinatura.iniciadaEm === null ||
    assinatura.canceladaEm !== null
  ) {
    return { pode: false }
  }
  if ((await repo.resumo(agora)).situacao !== 'ativa') return { pode: false }
  return {
    pode: true,
    ciclo: assinatura.ciclo,
    proximaCobrancaEm: assinatura.proximaCobrancaEm,
    valorDaValidacaoCentavos: VALOR_DA_VALIDACAO_CENTAVOS,
  }
}

/** A última troca das últimas 24 horas, para o recado em Conta › Assinatura. */
export type UltimaTrocaDeCartao = {
  /** `nao_concluida`: recusada, sem resposta ou paga sem trocar (o cartão de antes continua). */
  situacao: 'em_confirmacao' | 'trocado' | 'nao_concluida'
  /** A cobrança de validação pode ter saído (e é devolvida): nunca na recusa nem na que não saiu. */
  cobrancaPodeTerSaido: boolean
  em: Instante
}

export async function ultimaTrocaDeCartao(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<UltimaTrocaDeCartao | null> {
  const [ultima] = await repositorioDeTrocasDeCartao(d1, contaId).desde(
    agora - JANELA_DAS_TENTATIVAS_NO_CARTAO_MS,
  )
  if (!ultima) return null
  return {
    situacao:
      ultima.estado === 'pendente'
        ? 'em_confirmacao'
        : ultima.estado === 'trocado'
          ? 'trocado'
          : 'nao_concluida',
    cobrancaPodeTerSaido: ultima.estado !== 'recusada' && ultima.estado !== 'sem_resposta',
    em: ultima.criadoEm,
  }
}

// ---------------------------------------------------------------------------------------------
// Aplicar o resultado da cobrança de validação (resposta da criação, aviso ou busca)
// ---------------------------------------------------------------------------------------------

export type ResultadoDaAplicacaoDaTroca =
  /** A validação passou e o cartão novo virou o da assinatura. */
  | 'trocado'
  /** A validação passou, mas a assinatura mudou no meio: o cartão de antes continua. */
  | 'nao_trocado'
  | 'recusado'
  | 'disputa'
  | 'pendente'
  /** A troca já tinha sido fechada (aviso repetido): nada mudou. */
  | 'repetido'
  /** Chave que não é de troca desta conta. */
  | 'ignorado'

/**
 * Leva o status da cobrança de validação para a troca. Idempotente: a troca só fecha uma vez
 * (`concluir` condicional) e a devolução só é pedida uma vez (`pedirEstorno` condicional).
 * `cobranca` precisa ter vindo da API (resposta da criação ou `get`), nunca só do corpo do aviso.
 */
export async function aplicarCobrancaDaTroca(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  contaId: IdConta,
  chave: string,
  cobranca: CobrancaNoCartao,
  agora: Instante,
): Promise<ResultadoDaAplicacaoDaTroca> {
  const { d1 } = deps
  const trocas = repositorioDeTrocasDeCartao(d1, contaId)
  const troca = await trocas.porChave(chave)
  if (!troca) return 'ignorado'
  if (!troca.cobrancaId) await trocas.registrarCobranca(chave, cobranca.id, agora)

  switch (cobranca.status) {
    case 'APPROVED':
    case 'PAID':
    case 'REFUNDED': {
      // Aprovada (ou já devolvida, o que só acontece depois de aprovada): a validação passou.
      const resultado =
        troca.estado === 'pendente'
          ? await fecharTrocaAprovada(d1, contaId, troca, cobranca, agora)
          : 'repetido'
      if (cobranca.status === 'REFUNDED') await trocas.registrarEstorno(chave, agora)
      else await devolverValidacao(deps, contaId, troca, cobranca, agora)
      return resultado
    }
    case 'FAILED':
    case 'CANCELLED':
    case 'EXPIRED':
      return (await trocas.concluir(chave, 'recusada', agora, 'Recusada pelo cartão.'))
        ? 'recusado'
        : 'repetido'
    case 'UNDER_DISPUTE':
      console.error('ALERTA contestação aberta na validação da troca de cartão', {
        contaId,
        chave,
        cobrancaId: cobranca.id,
      })
      // A troca que ainda esperava resposta fecha sem trocar (não fica "em confirmação" para
      // sempre); o cartão de antes continua. O fundador cuida da contestação.
      await trocas.concluir(chave, 'nao_trocado', agora, 'Contestação aberta na confirmação.')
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

/**
 * A validação passou: grava o cartão novo se a assinatura ainda é a mesma, no cartão, sem
 * cancelamento, ainda valendo, e nenhuma troca mais nova já valeu. Senão, a troca fecha sem trocar.
 */
async function fecharTrocaAprovada(
  d1: D1Database,
  contaId: IdConta,
  troca: TrocaDeCartao,
  cobranca: CobrancaNoCartao,
  agora: Instante,
): Promise<ResultadoDaAplicacaoDaTroca> {
  const trocas = repositorioDeTrocasDeCartao(d1, contaId)
  const repo = repositorioDeAssinaturas(d1, contaId)
  const assinatura = await repo.obter()
  const situacao = (await repo.resumo(agora)).situacao
  const motivo = !assinatura
    ? 'Sem assinatura.'
    : assinatura.id !== troca.assinaturaId
      ? 'A assinatura mudou.'
      : assinatura.meio !== 'cartao'
        ? 'A assinatura saiu do cartão.'
        : assinatura.canceladaEm !== null
          ? 'A assinatura foi cancelada.'
          : situacao !== 'ativa' && situacao !== 'em_tentativa'
            ? 'A assinatura não está valendo.'
            : !cobranca.cardToken
              ? 'O provedor não devolveu o cartão.'
              : (await trocas.outraValeuDepois(troca))
                ? 'Outra troca mais nova já valeu.'
                : null
  if (motivo) {
    console.warn('troca de cartão: validação paga e cartão não trocado', { contaId, motivo })
    return (await trocas.concluir(troca.chave, 'nao_trocado', agora, motivo))
      ? 'nao_trocado'
      : 'repetido'
  }
  // O cartão e o cadastro do titular dele só mudam aqui, com a validação paga, numa gravação
  // condicional (a mesma assinatura, no cartão, sem cancelamento): um cancelamento ou uma troca de
  // meio entre a leitura acima e a gravação não recebe o cartão novo.
  const gravou = await trocas.gravarCartaoNaAssinatura({
    assinaturaId: troca.assinaturaId,
    provedor: PROVEDOR,
    idNoProvedor: cobranca.cardToken!,
    idDoClienteNoProvedor: troca.idDoClienteNoProvedor,
    agora,
  })
  if (!gravou) {
    console.warn('troca de cartão: a assinatura mudou na gravação; cartão não trocado', { contaId })
    return (await trocas.concluir(troca.chave, 'nao_trocado', agora, 'A assinatura mudou.'))
      ? 'nao_trocado'
      : 'repetido'
  }
  return (await trocas.concluir(troca.chave, 'trocado', agora)) ? 'trocado' : 'repetido'
}

/**
 * Devolve a validação, uma vez só. Se o provedor recusar ou falhar, o fundador é avisado no
 * Telegram (uma vez por troca) e devolve à mão; o cartão novo vale mesmo assim.
 */
async function devolverValidacao(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  contaId: IdConta,
  troca: TrocaDeCartao,
  cobranca: CobrancaNoCartao,
  agora: Instante,
): Promise<void> {
  const trocas = repositorioDeTrocasDeCartao(deps.d1, contaId)
  if (troca.estornadaEm !== null || !(await trocas.pedirEstorno(troca.chave, agora))) return
  await pedirDevolucaoAoProvedor(deps, contaId, troca.chave, cobranca.id, cobranca.amount, agora)
}

/**
 * Pede a devolução ao provedor e grava o resultado. Idempotente no provedor ("já reembolsada" conta
 * como devolvida). Na falha, grava o erro e avisa o fundador (uma vez por troca).
 */
async function pedirDevolucaoAoProvedor(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  contaId: IdConta,
  chave: string,
  cobrancaId: string,
  valorCentavos: number,
  agora: Instante,
): Promise<'devolvida' | 'falhou'> {
  const trocas = repositorioDeTrocasDeCartao(deps.d1, contaId)
  try {
    await deps.api.reembolsarCobranca(cobrancaId, 'Confirmação do cartão: devolução automática.')
    await trocas.registrarEstorno(chave, agora)
    return 'devolvida'
  } catch (erro) {
    if (jaReembolsada(erro)) {
      await trocas.registrarEstorno(chave, agora)
      return 'devolvida'
    }
    const mensagem = erro instanceof Error ? erro.message.slice(0, 200) : 'desconhecido'
    console.error('ALERTA devolução da validação da troca de cartão falhou', {
      contaId,
      cobrancaId,
    })
    await trocas.registrarErroDoEstorno(chave, mensagem, agora)
    await avisarFundador(
      deps.d1,
      {
        chave: `troca-de-cartao-devolucao:${chave}`,
        texto: [
          '⚠️ Devolução da confirmação do cartão falhou',
          `Conta: ${contaId}`,
          `Valor: R$ ${(valorCentavos / 100).toFixed(2).replace('.', ',')}`,
          `Cobrança no provedor: ${cobrancaId}`,
          `Erro: ${mensagem}`,
          'Devolva o valor pelo painel da AbacatePay.',
        ].join('\n'),
      },
      agora,
    )
    return 'falhou'
  }
}

/**
 * Devolução pedida e sem resposta (o Worker caiu entre gravar o pedido e ouvir o provedor): a
 * conciliação do motor pede de novo. O provedor responde "já reembolsada" se a primeira saiu.
 */
export async function retomarDevolucaoDaTroca(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  troca: TrocaDeCartao,
  agora: Instante,
): Promise<'devolvida' | 'falhou' | 'ignorada'> {
  if (troca.estornadaEm !== null || !troca.cobrancaId || troca.estornoPedidoEm === null) {
    return 'ignorada'
  }
  return pedirDevolucaoAoProvedor(
    deps,
    troca.contaId as IdConta,
    troca.chave,
    troca.cobrancaId,
    troca.valorCentavos,
    agora,
  )
}

// ---------------------------------------------------------------------------------------------
// A troca pedida pela pessoa
// ---------------------------------------------------------------------------------------------

export interface PedidoDeTrocaDeCartao {
  contaId: IdConta
  /** Nome e e-mail da sessão (login), nunca do corpo do pedido. */
  usuario: { nome: string; email: string }
  /** `ctok_...` do cartão novo, gerado com o valor da validação. */
  token: unknown
  /** CPF e celular do titular, os mesmos com que o token foi gerado. */
  cpf: unknown
  celular: unknown
  /** A autorização da validação e das próximas cobranças da assinatura no cartão novo. */
  consentimento: unknown
  agora: Instante
}

export type ResultadoDaTrocaDeCartao =
  | { resultado: 'trocado' }
  /** Sem resposta do provedor: o aviso fecha a troca. O cartão de antes vale até lá. */
  | { resultado: 'processando' }
  | { resultado: 'recusado'; erro: string }
  | { resultado: 'invalido'; erro: string }
  | { resultado: 'em_andamento'; erro: string }
  | { resultado: 'limite'; erro: string; liberaEm: Instante }
  /** Quem não pode trocar (sem assinatura ativa no cartão), ou a assinatura mudou no meio. */
  | { resultado: 'indisponivel' }

/** `limite` se a conta já fez o teto de tentativas com o cartão na janela; senão `null`. */
async function conferirTetoDaTroca(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<Extract<ResultadoDaTrocaDeCartao, { resultado: 'limite' }> | null> {
  const desde = agora - JANELA_DAS_TENTATIVAS_NO_CARTAO_MS
  const [trocas, pagamentos] = await Promise.all([
    repositorioDeTrocasDeCartao(d1, contaId).desde(desde),
    repositorioDeAssinaturas(d1, contaId).historico(PAGAMENTOS_CONFERIDOS),
  ])
  const instantes = [
    ...trocas.map((t) => t.criadoEm),
    ...pagamentos
      .filter(
        (p) =>
          p.provedor === PROVEDOR &&
          p.idNoProvedor !== null &&
          ehChaveDeAdesao(p.idNoProvedor) &&
          p.criadoEm > desde,
      )
      .map((p) => p.criadoEm),
  ].sort((a, b) => b - a)
  if (instantes.length < TETO_DE_TENTATIVAS_NO_CARTAO) return null
  // Libera quando a mais antiga das que contam sair da janela.
  const liberaEm = instantes[TETO_DE_TENTATIVAS_NO_CARTAO - 1]! + JANELA_DAS_TENTATIVAS_NO_CARTAO_MS
  const horas = Math.max(1, Math.ceil((liberaEm - agora) / (60 * 60_000)))
  console.warn('troca de cartão: teto de tentativas atingido', {
    contaId,
    tentativas: instantes.length,
  })
  return {
    resultado: 'limite',
    erro: `Foram muitas tentativas com cartão em pouco tempo. Por segurança, tente de novo em ${horas === 1 ? '1 hora' : `${horas} horas`}. O seu cartão de antes continua valendo.`,
    liberaEm,
  }
}

/**
 * Troca pendente há mais de 2 minutos (sem resposta do provedor): antes de abrir outra, descobre o
 * que houve com ela pela listagem, como no pagamento (`resolverCobrancaPendente`). `true`: resolvida
 * (fechada agora ou não saiu); `false`: ainda sem resposta.
 */
async function resolverTrocaPendente(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  contaId: IdConta,
  troca: TrocaDeCartao,
  agora: Instante,
): Promise<boolean> {
  const trocas = repositorioDeTrocasDeCartao(deps.d1, contaId)
  try {
    const busca = await buscarCobrancasPorChave(
      deps.api,
      [{ chave: troca.chave, criadoEm: troca.criadoEm }],
      { paginas: PAGINAS_NA_BUSCA_INTERATIVA },
    )
    const listada = busca.encontradas.get(troca.chave)
    if (!listada) {
      if (!busca.naoSaiu(troca.chave) || agora - troca.criadoEm < COBRANCA_SEM_RESPOSTA_APOS_MS) {
        return false
      }
      await trocas.concluir(troca.chave, 'sem_resposta', agora, 'Sem confirmação da AbacatePay.')
      return true
    }
    // A listagem não traz o token do cartão: a cobrança completa traz.
    const completa = await deps.api.obterCobranca(listada.id)
    if (chaveDaCobranca(completa) !== troca.chave) return false
    const r = await aplicarCobrancaDaTroca(deps, contaId, troca.chave, completa, agora)
    return r !== 'pendente' && r !== 'disputa'
  } catch (erro) {
    console.error('troca de cartão pendente: consulta falhou', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
    return false
  }
}

/**
 * "Trocar cartão" de quem tem a assinatura ativa no cartão: valida o cartão novo com a cobrança de
 * R$ 1,00, troca o cartão e devolve o valor. Ver as regras no topo deste arquivo.
 */
export async function trocarCartaoDaAssinatura(
  deps: { d1: D1Database; api: ApiDaAbacatePay },
  pedido: PedidoDeTrocaDeCartao,
): Promise<ResultadoDaTrocaDeCartao> {
  const { d1, api } = deps
  const { contaId, agora } = pedido
  const token = typeof pedido.token === 'string' ? pedido.token.trim() : ''
  if (!/^ctok_[A-Za-z0-9_-]{1,190}$/.test(token)) {
    return { resultado: 'invalido', erro: 'Dados do cartão inválidos. Tente de novo.' }
  }
  if (pedido.consentimento !== true) {
    return { resultado: 'invalido', erro: 'Autorize as cobranças no cartão novo para continuar.' }
  }
  if (typeof pedido.cpf !== 'string' || !cpfValido(pedido.cpf)) {
    return { resultado: 'invalido', erro: 'Informe um CPF válido.' }
  }
  const celular = typeof pedido.celular === 'string' ? celularValido(pedido.celular) : null
  if (!celular) return { resultado: 'invalido', erro: 'Informe um celular válido, com DDD.' }

  if (!(await trocaDeCartaoEmAberto(d1, contaId, agora)).pode) return { resultado: 'indisponivel' }

  const trocas = repositorioDeTrocasDeCartao(d1, contaId)
  const pendente = await trocas.pendente()
  if (pendente) {
    if (agora - pendente.criadoEm < JANELA_DE_COBRANCA_EM_ANDAMENTO_MS) {
      return { resultado: 'em_andamento', erro: EM_ANDAMENTO_NA_TROCA }
    }
    // Sem resposta há mais de 2 minutos: descobre o que houve antes de cobrar outra validação. Se
    // continua sem resposta, este cartão não é cobrado (a tela diz que há outra em confirmação).
    if (!(await resolverTrocaPendente(deps, contaId, pendente, agora))) {
      return { resultado: 'em_andamento', erro: EM_ANDAMENTO_NA_TROCA }
    }
  }

  // Teto de tentativas iniciadas pela pessoa. Antes de qualquer chamada ao provedor.
  const barrada = await conferirTetoDaTroca(d1, contaId, agora)
  if (barrada) return barrada

  const assinatura = await repositorioDeAssinaturas(d1, contaId).obter()
  if (!assinatura) return { resultado: 'indisponivel' }
  const pagador: DadosDoPagador = {
    name: pedido.usuario.nome,
    email: pedido.usuario.email,
    taxId: soDigitos(pedido.cpf),
    cellphone: celular,
  }
  const chave = chaveDaTroca(assinatura.id)
  const aberta = await trocas.abrir(
    {
      assinaturaId: assinatura.id,
      chave,
      valorCentavos: VALOR_DA_VALIDACAO_CENTAVOS,
      idDoClienteNoProvedor: null,
      agora,
    },
    LIMITE_DAS_TROCAS,
  )
  if (!aberta) {
    // Outro pedido da conta passou na frente (troca pendente) ou completou o teto agora.
    return (
      (await conferirTetoDaTroca(d1, contaId, agora)) ?? {
        resultado: 'em_andamento',
        erro: EM_ANDAMENTO_NA_TROCA,
      }
    )
  }

  // O cadastro do titular do cartão novo, só depois de a troca abrir (pedido barrado não deixa
  // cliente sem uso no provedor); só vira o da assinatura se a troca valer.
  try {
    await trocas.registrarCliente(chave, (await api.criarCliente(pagador)).id, agora)
  } catch (erro) {
    // Nada foi cobrado: a troca sai do banco e não conta como tentativa.
    await trocas.desfazer(chave)
    if (ehRecusa(erro)) {
      return { resultado: 'invalido', erro: 'Confira o CPF e o celular informados.' }
    }
    throw erro
  }

  const envio = await enviarCobranca(api, {
    valorCentavos: aberta.valorCentavos,
    token,
    pagador,
    metadata: { [CAMPO_DA_CHAVE]: chave },
  })
  if (envio.tipo === 'desconhecido') return { resultado: 'processando' }
  if (envio.tipo === 'recusa') {
    await trocas.concluir(chave, 'recusada', agora, envio.motivo)
    return { resultado: 'recusado', erro: RECUSA_NA_TROCA }
  }
  switch (await aplicarCobrancaDaTroca(deps, contaId, chave, envio.cobranca, agora)) {
    case 'trocado':
      return { resultado: 'trocado' }
    case 'recusado':
      return { resultado: 'recusado', erro: RECUSA_NA_TROCA }
    case 'nao_trocado':
      return { resultado: 'indisponivel' }
    case 'repetido': {
      // O aviso chegou antes da resposta e já fechou a troca: vale o que ficou gravado.
      const estado = (await trocas.porChave(chave))?.estado
      if (estado === 'trocado') return { resultado: 'trocado' }
      if (estado === 'recusada') return { resultado: 'recusado', erro: RECUSA_NA_TROCA }
      return estado === 'nao_trocado' ? { resultado: 'indisponivel' } : { resultado: 'processando' }
    }
    default:
      return { resultado: 'processando' }
  }
}
