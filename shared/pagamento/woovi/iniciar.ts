// Início da assinatura por Pix Automático: reserva a vaga, cria a recorrência na Woovi e devolve o
// que a tela mostra para o usuário autorizar no banco (copia e cola e link com o QR code).
//
// O valor sai da assinatura gravada (`precoCentavos`, decidido em `reservarVaga`: o preço único de
// R$ 97, com a oferta que valer). Nada que vem do navegador decide valor, plano ou período: dele só vêm os
// dados do pagador que a Woovi exige (CPF, telefone e endereço), que não ficam no nosso banco.
//
// Sem motor de recorrência nosso: a primeira parcela é paga na própria autorização e as seguintes
// a Woovi cobra sozinha, todo mês, no mesmo dia. Os resultados chegam pelos avisos (`processar.ts`).
import { VALIDADE_DA_RESERVA_MS } from '../../assinatura'
import type { PlanoDaAssinatura } from '../../contratos/assinatura'
import type { IdConta } from '../../contratos/conta'
import {
  JANELA_DA_COBRANCA_PENDENTE_MS,
  repositorioDeAssinaturas,
  type Assinatura,
} from '../../db/repos/assinaturas/assinaturas'
import { planosLigados } from '../../db/repos/assinaturas/planos'
import { conferirTrocaDeMeio, prepararTrocaDeMeio } from '../troca'
import { ErroDaWoovi, type EnderecoDoPagador, type Recorrencia } from './cliente'
import { conferirParcelasDaRecorrencia } from './conferencia'
import { encerrarRecorrenciaAntiga } from './encerrar'
import {
  diaDaCobrancaNaWoovi,
  exigirWoovi,
  identificadorDaRecorrencia,
  planoDe,
  type DependenciasDoPix,
} from './dependencias'

export interface DadosDoPagador {
  /** CPF, só dígitos. */
  cpf: string
  /** Telefone com DDI, só dígitos. Ausente no formulário curto (#548). */
  telefone?: string
  endereco: EnderecoDoPagador
}

export type ResultadoDoInicio =
  | {
      situacao: 'aguardando_autorizacao'
      copiaECola: string
      linkDePagamento: string | null
      valorCentavos: number
      /** Até quando a vaga fica reservada esperando a autorização (ms). */
      validoAte: number
    }
  | { situacao: 'isenta' }
  /** Já assina, ou a autorização já foi dada e a confirmação está chegando. */
  | { situacao: 'ja_assinante'; motivo: 'em_dia' | 'confirmando' }
  /**
   * A assinatura vinha pelo cartão e há uma cobrança nele ainda sem resposta: espere o resultado
   * antes de trocar para o Pix (sem cobrança dupla).
   */
  | { situacao: 'cartao_em_andamento' }
  /** Completo pedido com a chave `planos` desligada (seção 20). Nada reservado nem criado. */
  | { situacao: 'plano_indisponivel' }

const COMENTARIO = 'Assinatura mensal PJ Closer'

function pendenteDeAutorizacao(r: Recorrencia): boolean {
  return r.status === 'ACTIVE' && r.autorizacao === 'CREATED' && Boolean(r.copiaECola)
}

/**
 * Dois inícios do Pix da mesma conta ao mesmo tempo, e o que ficou não tem mais QR code para
 * mostrar. Nada foi cobrado; a rota responde 409 pedindo para tentar de novo.
 */
export class PixAbertoAoMesmoTempo extends Error {
  constructor() {
    super('Outro pagamento pelo Pix foi aberto ao mesmo tempo; tente de novo.')
    this.name = 'PixAbertoAoMesmoTempo'
  }
}

/** O dia da cobrança que a Woovi pede na recusa de `dayGenerateCharge`, ou `null`. */
export function diaQueAWooviPede(erro: unknown): number | null {
  if (!(erro instanceof ErroDaWoovi) || erro.status !== 400) return null
  const dia = Number(erro.motivo?.match(/dayGenerateCharge\D{1,40}?(\d{1,2})(?!\d)/i)?.[1])
  return Number.isInteger(dia) && dia >= 1 && dia <= 31 ? dia : null
}

/** Há cobrança da assinatura ainda sem resposta (a mesma janela que trava a reserva)? */
async function cobrancaSemResposta(
  repo: ReturnType<typeof repositorioDeAssinaturas>,
  agora: number,
): Promise<boolean> {
  return (await repo.historico(5)).some(
    (p) => p.estado === 'pendente' && agora - p.criadoEm < JANELA_DA_COBRANCA_PENDENTE_MS,
  )
}

export async function iniciarPixAutomatico(
  deps: DependenciasDoPix & {
    contaId: IdConta
    usuario: { nome: string; email: string }
    agora: number
  },
  pagador: DadosDoPagador,
  /**
   * Plano (seção 20). Sem ele, Essencial, como antes. O Completo vai pelo preço de tabela
   * (R$ 97, seção 21): a recorrência leva esse valor todo mês. A Woovi não muda o valor de uma
   * recorrência criada sem `minimumValue`: subir e descer pelo Pix pede autorização nova.
   */
  opcoes: { plano?: PlanoDaAssinatura } = {},
): Promise<ResultadoDoInicio> {
  // Chave dos planos desligada: o Completo não é vendido (nada é reservado nem criado na Woovi).
  if (opcoes.plano === 'crescimento' && !(await planosLigados(deps.d1))) {
    return { situacao: 'plano_indisponivel' }
  }
  // Sem Woovi configurada não reserva vaga: o usuário não conseguiria pagar.
  const woovi = exigirWoovi(deps)
  const { agora, contaId } = deps
  const repo = repositorioDeAssinaturas(deps.d1, contaId)
  const troca = { d1: deps.d1, contaId, plano: planoDe(deps), woovi }

  // Quem vinha pelo cartão troca para o Pix aqui: o cartão guardado sai antes de abrir a
  // recorrência (sem cobrança dupla). Uma cobrança no cartão ainda sem resposta segura a troca;
  // a conferência vem antes da reserva, que numa reserva no prazo já grava o meio novo.
  if ((await conferirTrocaDeMeio(troca, 'pix_automatico', agora)).resultado !== 'pronta') {
    return { situacao: 'cartao_em_andamento' }
  }
  // A recorrência vinculada antes da reserva. Se a reserva for refeita (venceu, ou o preço mudou),
  // o vínculo some, mas a recorrência continua viva na Woovi e precisa ser encerrada mesmo assim.
  const antes = await repo.obter()
  const recorrenciaDeAntes = antes?.provedor === 'woovi' ? antes.idNoProvedor : null
  if (recorrenciaDeAntes && antes?.iniciadaEm === null) {
    // Reserva (no prazo ou vencida) com a recorrência já autorizada: a primeira parcela pode ter
    // sido paga sem o aviso chegar. Confere na Woovi ainda com o vínculo, antes de a reserva ser
    // refeita, e aplica o que estiver pago pelo caminho do aviso.
    const anterior = await woovi.obterRecorrencia(recorrenciaDeAntes)
    if (anterior?.autorizacao === 'APPROVED' && anterior.status === 'ACTIVE') {
      const conferida = await conferirParcelasDaRecorrencia(deps, contaId, anterior.id, agora)
      if (conferida.aplicadas > 0) return { situacao: 'ja_assinante', motivo: 'em_dia' }
    }
  }
  // O Pix Automático é só do mensal (seção 17). Reserva do anual com uma cobrança no cartão ainda
  // sem resposta: a reserva não troca de ciclo (`reservarVaga`) e a recorrência sairia mensal pelo
  // preço do ano. Espera o resultado do cartão, como na troca de meio.
  if (antes?.ciclo === 'anual' && (await cobrancaSemResposta(repo, agora))) {
    return { situacao: 'cartao_em_andamento' }
  }
  const reserva = await repo.reservarVaga({
    meio: 'pix_automatico',
    agora,
    ...(opcoes.plano ? { plano: opcoes.plano } : {}),
  })
  switch (reserva.resultado) {
    case 'isenta':
      return { situacao: 'isenta' }
    case 'ja_assinante':
      return { situacao: 'ja_assinante', motivo: 'em_dia' }
  }
  // Defesa: a recorrência é mensal e nunca leva o preço do ano.
  if (reserva.assinatura.ciclo !== 'mensal') return { situacao: 'cartao_em_andamento' }
  // Defesa: com uma cobrança no cartão sem resposta a reserva não troca de plano; a recorrência
  // nunca sai num plano que a pessoa não escolheu.
  if (reserva.assinatura.plano !== (opcoes.plano ?? 'inicial')) {
    return { situacao: 'cartao_em_andamento' }
  }
  const trocado = await prepararTrocaDeMeio(troca, 'pix_automatico', agora)
  if (trocado.resultado === 'pagamento_em_andamento') return { situacao: 'cartao_em_andamento' }
  const assinatura: Assinatura = (await repo.obter()) ?? reserva.assinatura
  const valorCentavos = assinatura.precoCentavos
  const validoAte =
    reserva.resultado === 'reservada' && assinatura.novaTentativaEm !== null
      ? assinatura.novaTentativaEm
      : agora + VALIDADE_DA_RESERVA_MS

  // Já existe uma recorrência desta assinatura na Woovi (vinculada, ou a que a reserva refeita
  // desvinculou)?
  const vinculada =
    assinatura.provedor === 'woovi' && assinatura.idNoProvedor ? assinatura.idNoProvedor : null
  if (!vinculada && recorrenciaDeAntes) {
    // A reserva refeita desvinculou a recorrência antiga (o que ela tinha de pago já foi conferido
    // acima): encerra na Woovi, para ela nunca cobrar junto com a nova.
    await encerrarRecorrenciaAntiga(woovi, recorrenciaDeAntes)
  }
  if (vinculada) {
    const anterior = await woovi.obterRecorrencia(vinculada)
    if (anterior && pendenteDeAutorizacao(anterior) && anterior.valorCentavos === valorCentavos) {
      // Segundo clique, ou a pessoa voltou à tela: o mesmo QR code, sem criar outra recorrência.
      return {
        situacao: 'aguardando_autorizacao',
        copiaECola: anterior.copiaECola!,
        linkDePagamento: anterior.linkDePagamento,
        valorCentavos,
        validoAte,
      }
    }
    if (anterior?.autorizacao === 'APPROVED' && anterior.status === 'ACTIVE') {
      // Reserva no prazo e já autorizada: o pagamento da primeira parcela está a caminho.
      if (reserva.resultado === 'reservada')
        return { situacao: 'ja_assinante', motivo: 'confirmando' }
    }
    // Recorrência antiga ainda viva (valor mudou, ou reativação depois de falha): encerra antes de
    // abrir outra, para a Woovi nunca cobrar duas vezes.
    await encerrarRecorrenciaAntiga(woovi, vinculada, anterior)
  }
  // O vínculo visto antes de criar: se outro início passar na frente, este perde a corrida.
  const vinculoVisto = {
    provedor: assinatura.provedor,
    idNoProvedor: assinatura.idNoProvedor,
  }

  const nova = {
    valorCentavos,
    identificador: identificadorDaRecorrencia(contaId),
    comentario: COMENTARIO,
    pagador: {
      nome: deps.usuario.nome,
      email: deps.usuario.email,
      documento: pagador.cpf,
      telefone: pagador.telefone,
      endereco: pagador.endereco,
    },
  }
  let recorrencia: Recorrencia
  try {
    recorrencia = await woovi.criarRecorrencia({
      ...nova,
      diaDaCobranca: diaDaCobrancaNaWoovi(agora),
    })
  } catch (erro) {
    // A Woovi diz qual dia aceita ("dayGenerateCharge deve ser 25..."). Acontece na virada do dia
    // dela (21h de Brasília), quando o pedido começou num dia e chegou no outro, ou se o fuso dela
    // mudar. A recusa é um 400: nada foi criado, e o pedido se repete uma vez com o dia pedido.
    const dia = diaQueAWooviPede(erro)
    if (dia === null) throw erro
    recorrencia = await woovi.criarRecorrencia({ ...nova, diaDaCobranca: dia })
  }
  const venceu = await repo.vincularRecorrenciaSe({
    provedor: 'woovi',
    idNoProvedor: recorrencia.id,
    esperado: vinculoVisto,
    agora,
  })
  if (!venceu) {
    // Dois cliques ao mesmo tempo: o outro início vinculou primeiro. Esta recorrência sai da Woovi
    // (nunca duas autorizações vivas) e a tela mostra a que ficou.
    await encerrarRecorrenciaAntiga(woovi, recorrencia.id, recorrencia)
    const atual = await repo.obter()
    const ficou =
      atual?.provedor === 'woovi' && atual.idNoProvedor
        ? await woovi.obterRecorrencia(atual.idNoProvedor)
        : null
    if (ficou && pendenteDeAutorizacao(ficou)) {
      return {
        situacao: 'aguardando_autorizacao',
        copiaECola: ficou.copiaECola!,
        linkDePagamento: ficou.linkDePagamento,
        valorCentavos: ficou.valorCentavos ?? valorCentavos,
        validoAte,
      }
    }
    throw new PixAbertoAoMesmoTempo()
  }
  if (!recorrencia.copiaECola) {
    throw new Error('A Woovi criou a recorrência sem o código de autorização.')
  }
  return {
    situacao: 'aguardando_autorizacao',
    copiaECola: recorrencia.copiaECola,
    linkDePagamento: recorrencia.linkDePagamento,
    valorCentavos,
    validoAte,
  }
}
