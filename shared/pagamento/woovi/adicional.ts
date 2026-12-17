// Vendedor adicional pelo Pix Automático na Woovi (decisões, seção 16; task V3).
//
// Uma recorrência por adicional, com autorização própria no banco e pagamento na aprovação. O
// Banco Central permite uma recorrência por CONTRATO (não por CPF): cada uma leva o seu `comment`
// (`comentarioDoAdicional`) e o seu `correlationID` (`pj-closer-v-<idDoAdicional>-<uuid>`), que a
// leitura da assinatura (`contaDoIdentificador`) não confunde. O mesmo pagador (CPF) é reaproveitado
// pela Woovi. Os avisos procuram primeiro o adicional, depois a assinatura (`processar.ts`).
//
// O valor sai do adicional (R$ 37 travado), nunca do navegador.
import type { IdConta } from '../../contratos/conta'
import { idConta } from '../../contratos/conta'
import type { MotivoDaCompraRecusada } from '../../assinatura/adicional'
import {
  contaDoAdicional,
  donoDaRecorrenciaDeAdicional,
  marcarRecorrenciaEncerrada,
  recorrenciasDeAdicionaisParaEncerrar,
  repositorioDeCobrancaDosAdicionais,
} from '../../db/repos/adicionais/cobranca'
import { avisarAdicionalParaReembolsar } from '../../db/repos/fundador/avisos'
import type { Adicional } from '../../db/repos/adicionais/adicionais'
import type { ClienteWoovi, Parcela, Recorrencia } from './cliente'
import {
  adicionalDoIdentificador,
  comentarioDoAdicional,
  diaDaCobrancaNaWoovi,
  exigirWoovi,
  identificadorDoAdicional,
  type DependenciasDoPix,
} from './dependencias'
import { encerrarRecorrenciaAntiga } from './encerrar'
import { diaQueAWooviPede, PixAbertoAoMesmoTempo, type DadosDoPagador } from './iniciar'

/** O mesmo formato do desfecho de `processar.ts` (sem importar, para não fechar ciclo). */
type Desfecho = { ok: true } | { ok: false; motivo: string; alerta?: boolean }
const PRONTO: Desfecho = { ok: true }
const ignorar = (motivo: string, alerta = false): Desfecho => ({ ok: false, motivo, alerta })

export interface DonoDoAdicional {
  contaId: IdConta
  adicionalId: string
}

/**
 * O adicional dono de uma recorrência: pela vinculada; senão, pelo nosso identificador lido na
 * própria Woovi (recorrência criada e não vinculada). `null` = não é de adicional (é da assinatura
 * ou de ninguém).
 */
export async function adicionalDaRecorrencia(
  deps: DependenciasDoPix,
  woovi: ClienteWoovi,
  idRecorrencia: string,
  jaConsultada?: Recorrencia | null,
): Promise<DonoDoAdicional | null> {
  const vinculado = await donoDaRecorrenciaDeAdicional(deps.d1, idRecorrencia)
  if (vinculado) return vinculado
  const recorrencia =
    jaConsultada !== undefined ? jaConsultada : await woovi.obterRecorrencia(idRecorrencia)
  const adicionalId = adicionalDoIdentificador(recorrencia?.identificador ?? null)
  if (!adicionalId) return null
  const contaId = await contaDoAdicional(deps.d1, adicionalId)
  return contaId ? { contaId: idConta(contaId), adicionalId } : null
}

function pendenteDeAutorizacao(r: Recorrencia): boolean {
  return r.status === 'ACTIVE' && r.autorizacao === 'CREATED' && Boolean(r.copiaECola)
}

export type ResultadoDoInicioDoAdicional =
  | {
      situacao: 'aguardando_autorizacao'
      adicionalId: string
      copiaECola: string
      linkDePagamento: string | null
      valorCentavos: number
      validoAte: number
    }
  /** A autorização já foi dada: o pagamento está chegando (ou já entrou). */
  | { situacao: 'confirmando'; adicionalId: string }
  | { situacao: 'nao_pode'; motivo: MotivoDaCompraRecusada }
  /** Uma cobrança no cartão desta compra ainda está sem resposta: espere antes do Pix. */
  | { situacao: 'cartao_em_andamento' }

/**
 * Abre (ou retoma) a compra pelo Pix Automático: a vaga `pendente` com o teto atômico e a
 * recorrência própria na Woovi. Devolve o que a tela mostra para autorizar no banco. Quem chama
 * confere antes a chave de lançamento (`cartao_e_pix`).
 */
export async function iniciarPixDoAdicional(
  deps: DependenciasDoPix & {
    contaId: IdConta
    usuario: { nome: string; email: string }
    agora: number
  },
  pagador: DadosDoPagador,
): Promise<ResultadoDoInicioDoAdicional> {
  const woovi = exigirWoovi(deps)
  const { contaId, agora } = deps
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, contaId)

  const aberta = await repo.compraAberta(agora)
  if (aberta) {
    const noCartao = (await repo.recentes()).some(
      (p) => p.adicionalId === aberta.id && p.provedor === 'abacatepay' && p.estado === 'pendente',
    )
    if (noCartao) return { situacao: 'cartao_em_andamento' }
  }
  const compra = await repo.comprar({ meio: 'pix_automatico', agora })
  if (compra.resultado === 'recusada') return { situacao: 'nao_pode', motivo: compra.motivo }
  // Só a troca do Pix para o cartão confere parcela; aqui, a compra mudou no meio (cobrança no
  // cartão desta compra começando): espere antes do Pix.
  if (compra.resultado === 'mudou' || compra.resultado === 'ja_paga')
    return { situacao: 'cartao_em_andamento' }
  const adicional = compra.adicional
  const validoAte = adicional.novaTentativaEm ?? agora

  return abrirRecorrenciaDoAdicional(woovi, repo, adicional, deps.usuario, pagador, {
    agora,
    validoAte,
  })
}

/**
 * A recorrência do adicional na Woovi para a pessoa autorizar: a vinculada ainda esperando a
 * autorização (o mesmo QR code), ou uma nova (a antiga, se houver, é encerrada antes). Serve à
 * compra e ao pagamento do adicional vencido (`reativarPixDoAdicional`).
 */
export async function abrirRecorrenciaDoAdicional(
  woovi: ClienteWoovi,
  repo: ReturnType<typeof repositorioDeCobrancaDosAdicionais>,
  adicional: Adicional,
  usuario: { nome: string; email: string },
  pagador: DadosDoPagador,
  opcoes: {
    agora: number
    validoAte: number
    /**
     * Pagar de novo o vencido: a recorrência antiga já autorizada não cobra mais (quem chama já
     * conferiu as parcelas dela) e sai; a nova tira a marca de cancelamento do adicional, para a
     * rede de segurança não cancelar a recorrência nova antes do pagamento.
     */
    reativando?: boolean
  },
): Promise<
  Exclude<ResultadoDoInicioDoAdicional, { situacao: 'nao_pode' | 'cartao_em_andamento' }>
> {
  const { agora, validoAte } = opcoes
  const valorCentavos = adicional.precoCentavos
  const vinculada = adicional.provedor === 'woovi' ? adicional.idNoProvedor : null
  if (vinculada) {
    const anterior = await woovi.obterRecorrencia(vinculada)
    if (anterior && pendenteDeAutorizacao(anterior) && anterior.valorCentavos === valorCentavos) {
      // Segundo clique, ou a pessoa voltou à tela: o mesmo QR code.
      return {
        situacao: 'aguardando_autorizacao',
        adicionalId: adicional.id,
        copiaECola: anterior.copiaECola!,
        linkDePagamento: anterior.linkDePagamento,
        valorCentavos,
        validoAte,
      }
    }
    if (
      !opcoes.reativando &&
      anterior?.autorizacao === 'APPROVED' &&
      anterior.status === 'ACTIVE'
    ) {
      return { situacao: 'confirmando', adicionalId: adicional.id }
    }
    await encerrarRecorrenciaAntiga(woovi, vinculada, anterior)
  }

  const nova = {
    valorCentavos,
    identificador: identificadorDoAdicional(adicional.id),
    comentario: comentarioDoAdicional(adicional.id),
    pagador: {
      nome: usuario.nome,
      email: usuario.email,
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
    const dia = diaQueAWooviPede(erro)
    if (dia === null) throw erro
    recorrencia = await woovi.criarRecorrencia({ ...nova, diaDaCobranca: dia })
  }
  const venceu = await repo.vincularRecorrenciaSe(adicional.id, {
    idNoProvedor: recorrencia.id,
    esperado: vinculada,
    agora,
    ...(opcoes.reativando ? { limparCancelamento: true } : {}),
  })
  if (!venceu) {
    await encerrarRecorrenciaAntiga(woovi, recorrencia.id, recorrencia)
    const atual = await repo.obter(adicional.id)
    const ficou = atual?.idNoProvedor ? await woovi.obterRecorrencia(atual.idNoProvedor) : null
    if (ficou && pendenteDeAutorizacao(ficou)) {
      return {
        situacao: 'aguardando_autorizacao',
        adicionalId: adicional.id,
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
    adicionalId: adicional.id,
    copiaECola: recorrencia.copiaECola,
    linkDePagamento: recorrencia.linkDePagamento,
    valorCentavos,
    validoAte,
  }
}

/**
 * Parcela conferida na Woovi como paga, de uma recorrência de adicional: ativa ou renova aquele
 * vendedor. Pagamento atrasado (compra expirada) ativa se ainda couber; senão, e no valor abaixo do
 * preço, o fundador é avisado para devolver à mão. Idempotente pela parcela.
 */
export async function aplicarParcelaPagaDoAdicional(
  deps: DependenciasDoPix,
  dono: DonoDoAdicional,
  parcela: Parcela,
  idRecorrencia: string,
  agora: number,
  valorDoAviso: number | null = null,
): Promise<Desfecho> {
  const valorCentavos = parcela.valorCentavos ?? valorDoAviso
  if (valorCentavos === null) return ignorar('conferir à mão: parcela paga sem valor', true)
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, dono.contaId)
  // Só a recorrência vinculada ao adicional no Pix paga por ele (ou a recém-criada que ainda não
  // foi vinculada, num adicional no Pix sem vínculo). Parcela de uma recorrência que ficou para
  // trás (a pessoa trocou para o cartão, ou abriu outra) não soma mês: o fundador devolve e a
  // recorrência é encerrada.
  const atual = await repo.obter(dono.adicionalId)
  if (
    atual &&
    (atual.meio !== 'pix_automatico' ||
      (atual.idNoProvedor !== null && atual.idNoProvedor !== idRecorrencia))
  ) {
    if (!(await repo.pagamentoNoProvedor('woovi', parcela.id))) {
      await cancelarRecorrenciaDoAdicional(deps.woovi, idRecorrencia)
      await avisarAdicionalParaReembolsar(
        deps.d1,
        dono.contaId,
        {
          referencia: parcela.id,
          valorCentavos,
          motivo: 'Pix de uma recorrência que não é mais a do vendedor (troca de meio)',
        },
        agora,
      )
    }
    return ignorar('reembolso manual: Pix de recorrência que não é mais a do vendedor', true)
  }
  const fato = await repo.registrarPagamentoConfirmado({
    provedor: 'woovi',
    idNoProvedor: parcela.id,
    adicionalId: dono.adicionalId,
    valorCentavos,
    pagoEm: agora,
    agora,
  })
  switch (fato.resultado) {
    case 'aplicado':
    case 'repetido': {
      const atual = await repo.obter(dono.adicionalId)
      if (atual && atual.meio === 'pix_automatico' && atual.idNoProvedor !== idRecorrencia) {
        await repo.vincularProvedor(dono.adicionalId, { idNoProvedor: idRecorrencia, agora })
      }
      return PRONTO
    }
    case 'valor_divergente':
    case 'sem_vaga': {
      const motivo =
        fato.resultado === 'sem_vaga'
          ? 'Pix do vendedor pago sem vaga (vencido, expirado sem caber no teto ou assinatura fora do dia)'
          : 'Pix do vendedor pago abaixo do preço'
      await avisarAdicionalParaReembolsar(
        deps.d1,
        dono.contaId,
        { referencia: parcela.id, valorCentavos, motivo },
        agora,
      )
      return ignorar(`reembolso manual: ${motivo}`, true)
    }
    case 'sem_adicional':
      return ignorar('reembolso manual: parcela de vendedor adicional que não existe mais', true)
    case 'pagamento_desconhecido':
      return ignorar('conferir à mão: parcela de vendedor adicional sem pagamento registrado', true)
  }
}

/**
 * Parcela recusada (já conferida na Woovi como não paga): a mesma tolerância da assinatura no Pix
 * (a Woovi só avisa depois das novas tentativas dela), então vence aquele vendedor na hora.
 */
export async function aplicarFalhaDoAdicional(
  deps: DependenciasDoPix,
  dono: DonoDoAdicional,
  parcela: Parcela,
  idRecorrencia: string,
  agora: number,
  dados: { valorCentavos: number | null; motivo: string | null },
): Promise<Desfecho> {
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, dono.contaId)
  const adicional = await repo.obter(dono.adicionalId)
  if (!adicional) return ignorar('recusa de vendedor adicional que não existe mais')
  if (adicional.meio !== 'pix_automatico' || adicional.idNoProvedor !== idRecorrencia) {
    return ignorar('recusa de uma recorrência que não é mais a do vendedor adicional')
  }
  const fato = await repo.registrarFalhaDeCobranca({
    provedor: 'woovi',
    idNoProvedor: parcela.id,
    adicionalId: dono.adicionalId,
    valorCentavos: parcela.valorCentavos ?? dados.valorCentavos ?? undefined,
    erro: `Pix Automático recusado pelo banco${dados.motivo ? ` (${dados.motivo})` : ''}`,
    definitiva: true,
    agora,
  })
  return fato.resultado === 'aplicado' || fato.resultado === 'repetido'
    ? PRONTO
    : ignorar('recusa de vendedor adicional sem efeito')
}

/** Autorização cancelada ou recusada no banco: cancela aquele adicional (a compra aberta encerra). */
export async function aplicarCancelamentoDoAdicional(
  deps: DependenciasDoPix,
  dono: DonoDoAdicional,
  idRecorrencia: string,
  agora: number,
): Promise<Desfecho> {
  const repo = repositorioDeCobrancaDosAdicionais(deps.d1, dono.contaId)
  const adicional = await repo.obter(dono.adicionalId)
  if (
    !adicional ||
    adicional.meio !== 'pix_automatico' ||
    adicional.idNoProvedor !== idRecorrencia
  ) {
    return ignorar('cancelamento de uma recorrência que não é a do vendedor adicional')
  }
  await repo.registrarCancelamento(dono.adicionalId, agora)
  return PRONTO
}

/** Cancela na Woovi, se viva, a recorrência de um adicional que não cobra mais. Nunca lança. */
export async function cancelarRecorrenciaDoAdicional(
  woovi: ClienteWoovi | null,
  idRecorrencia: string,
): Promise<boolean> {
  if (!woovi) return false
  try {
    await encerrarRecorrenciaAntiga(woovi, idRecorrencia)
    return true
  } catch (erro) {
    console.error('recorrência do vendedor adicional não cancelada na Woovi; a rotina refaz', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
    return false
  }
}

/**
 * Rede de segurança de toda cascata (rotina de cobrança): confere na Woovi as recorrências dos
 * adicionais cancelados ou encerrados ainda não marcadas, cancela a que ainda estiver viva e marca
 * (sem janela de data: a que falhou fica para a próxima rodada). Inclui a autorização não aprovada
 * em 24 h (a compra expirou).
 */
export async function encerrarRecorrenciasDosAdicionais(
  deps: DependenciasDoPix,
): Promise<{ conferidas: number; falhas: number }> {
  if (!deps.woovi) return { conferidas: 0, falhas: 0 }
  const lista = await recorrenciasDeAdicionaisParaEncerrar(deps.d1)
  let falhas = 0
  for (const item of lista) {
    if (await cancelarRecorrenciaDoAdicional(deps.woovi, item.idRecorrencia)) {
      await marcarRecorrenciaEncerrada(deps.d1, item.contaId, item.adicionalId, item.idRecorrencia)
    } else falhas += 1
  }
  return { conferidas: lista.length, falhas }
}
