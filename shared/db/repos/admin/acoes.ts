// Ações do painel administrativo (TS7) e a auditoria delas. São as únicas escritas do painel:
// pausar e retomar os envios de uma conta, tirar um número da lista de bloqueio global, isentar
// uma conta da cobrança e marcar conta de teste. Toda ação
// que muda algo grava uma linha em `acoes_administrativas` com quem fez, o alvo, a justificativa e
// como estava antes. Ação que não muda nada (conta já pausada pela administração, número fora da
// lista) não grava.
//
// A pausa da administração prevalece: entra por cima da pausa do cliente, da de proteção e das do
// agendador, e só a administração a desfaz. A retomada devolve a conta ao estado de antes (se o
// cliente tinha pausado, continua pausada pelo cliente).
//
// Só o fundador chega aqui: as rotas de `/api/admin` passam por `comFundador`, e o autor sai sempre
// da sessão. A conta-alvo vem do pedido (é a exceção do painel).
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, inArray, type SQL } from 'drizzle-orm'
import {
  TAMANHO_MAXIMO_DA_JUSTIFICATIVA,
  type AcaoAdministrativa,
  type DetalheDaAcaoAdministrativa,
  type RegistroDeAcaoAdministrativa,
  type TipoDeAcaoAdministrativa,
} from '../../../contratos/admin'
import { PRECO_CENTAVOS } from '../../../assinatura'
import {
  PROVEDORES_DE_PAGAMENTO,
  type MeioDePagamento,
  type ProvedorDePagamento,
} from '../../../contratos/assinatura'
import { MOTIVOS_DE_PAUSA, type MotivoDePausa } from '../../../contratos/campanha'
import { idConta, type IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import {
  acoesAdministrativas,
  assinaturas,
  bloqueios,
  configuracoes,
  contas,
  pagamentos,
  usuarios,
} from '../../esquema'
import { repositorioDeCobrancaDosAdicionais } from '../adicionais/cobranca'
import { repositorioDeEnvio } from '../campanhas/envio'
import { contaTemMarcaDeTesteGratis } from '../exclusao/exclusao'
import { telefoneDeComparacao } from '../protecao/protecao'
import {
  apagarDepoisDoTrialEm,
  pedidoSuspensoDaConta,
  pedidoQueVoltaSemAIsencao,
} from './fim-do-trial'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

/** Chave em `configuracoes`: os avisos do provedor recebidos até este instante saem dos alertas. */
export const CHAVE_DOS_AVISOS_REVISADOS = 'avisos_revisados_ate'

/** Quantas ações o histórico traz por padrão e no máximo. */
export const ACOES_NO_HISTORICO = 25
export const LIMITE_DO_HISTORICO = 50

export type MotivoDaRecusaDaAcao =
  /** A conta-alvo não existe. */
  | 'conta_inexistente'
  /** Os envios já estavam pausados pela administração: vale a pausa que já existe. */
  | 'ja_pausada'
  /** Não há pausa da administração para desfazer (sem pausa, ou pausa de outro motivo). */
  | 'sem_pausa_administrativa'
  | 'telefone_invalido'
  /** O número não está na lista de bloqueio. */
  | 'nao_bloqueado'
  /** A conta já está isenta (ou é a do fundador). */
  | 'ja_isenta'
  /** A conta não tem isenção dada pelo painel para tirar. */
  | 'sem_isencao'
  /** A conta tem assinatura paga em andamento: cancele no provedor antes de isentar. */
  | 'assinatura_paga'
  /** A conta já estava (ou já não estava) marcada como de teste. */
  | 'sem_mudanca'
  /** Prazo do trial fora de 1 a 30 dias. */
  | 'dias_invalidos'
  /**
   * A conta já teve trial, ou o e-mail ou o WhatsApp dela são de quem excluiu uma conta nos últimos
   * 12 meses (marca contra novo teste grátis): um novo pede confirmação (`repetir`).
   */
  | 'ja_teve_trial'
  /** Não há trial em curso para encerrar. */
  | 'sem_trial'

export type ResultadoDaAcaoAdministrativa =
  | { ok: true; registro: RegistroDeAcaoAdministrativa }
  | {
      ok: false
      motivo: MotivoDaRecusaDaAcao
      /** Em `ja_pausada` e `sem_pausa_administrativa`: a pausa em vigor (`null` = sem pausa). */
      pausaAtual?: MotivoDePausa | null
    }

/** A pausa em vigor numa conta: o motivo e desde quando. */
interface PausaEmVigor {
  motivo: MotivoDePausa
  pausadoEm: number | null
}

/** Uma linha do histórico, com os nomes para a tela. */
export interface AcaoNoHistorico extends RegistroDeAcaoAdministrativa {
  nomeDoAutor: string
  /** `null`: a ação não tem conta-alvo, ou a conta já foi apagada. */
  nomeDaContaAlvo: string | null
}

export interface FiltroDoHistorico {
  limite?: number
  contaAlvo?: string
  tipos?: readonly TipoDeAcaoAdministrativa[]
}

/** Justificativa aparada e dentro do tamanho; vazia vira "sem justificativa". */
export function justificativaValida(texto: string | undefined): string | undefined {
  const aparada = texto?.trim().slice(0, TAMANHO_MAXIMO_DA_JUSTIFICATIVA)
  return aparada ? aparada : undefined
}

/**
 * @param autor conta do fundador que está agindo (sempre a da sessão).
 */
export function repositorioDeAcoesAdministrativas(d1: D1Database, autor: IdConta) {
  const plataforma = global(d1)

  function novoRegistro(
    tipo: TipoDeAcaoAdministrativa,
    alvo: { contaAlvo?: string; telefone?: string },
    detalhe: DetalheDaAcaoAdministrativa,
    agora: Instante,
  ): RegistroDeAcaoAdministrativa {
    return {
      id: crypto.randomUUID(),
      tipo,
      contaAlvo: alvo.contaAlvo ?? null,
      telefone: alvo.telefone ?? null,
      detalhe,
      autor,
      criadoEm: agora,
    }
  }

  /**
   * Como a conta estava quando a administração pausou: sai da auditoria da última pausa
   * (`pausaAnterior` e `pausadaDesde`). `null` = os envios estavam rodando.
   */
  async function pausaAntesDaAdministracao(contaAlvo: IdConta): Promise<PausaEmVigor | null> {
    const [ultima] = await plataforma
      .selecionar(
        acoesAdministrativas,
        and(
          eq(acoesAdministrativas.contaAlvo, contaAlvo),
          eq(acoesAdministrativas.tipo, 'pausar_envios'),
        ),
      )
      .orderBy(desc(acoesAdministrativas.criadoEm), desc(acoesAdministrativas.id))
      .limit(1)
    const motivo = ultima?.detalhe?.pausaAnterior
    if (
      typeof motivo !== 'string' ||
      motivo === 'administracao' ||
      !(MOTIVOS_DE_PAUSA as readonly string[]).includes(motivo)
    )
      return null
    const desde = ultima?.detalhe?.pausadaDesde
    return {
      motivo: motivo as MotivoDePausa,
      pausadoEm: typeof desde === 'number' ? desde : null,
    }
  }

  async function pausarOuRetomar(
    acao: Extract<AcaoAdministrativa, { tipo: 'pausar_envios' | 'retomar_envios' }>,
    agora: Instante,
  ): Promise<ResultadoDaAcaoAdministrativa> {
    if (!acao.contaAlvo) return { ok: false, motivo: 'conta_inexistente' }
    const contaAlvo = idConta(acao.contaAlvo)
    if (!(await daConta(d1, contaAlvo).primeiro(contas))) {
      return { ok: false, motivo: 'conta_inexistente' }
    }
    const envio = repositorioDeEnvio(d1, contaAlvo, vendedorPrincipalDa(contaAlvo))
    const pausaEmVigor = async (): Promise<PausaEmVigor | null> => {
      const estado = await envio.obterEstado()
      if (!estado?.pausado) return null
      // Pausa antiga sem motivo gravado: é tratada como pausa do usuário, como na tela Número.
      return { motivo: estado.motivoDaPausa ?? 'usuario', pausadoEm: estado.pausadoEm }
    }
    const antes = await pausaEmVigor()
    const pausar = acao.tipo === 'pausar_envios'

    // A pausa da administração entra por cima de qualquer outra (do cliente, de proteção, do
    // agendador). A retomada só desfaz a pausa da administração e devolve a conta ao estado em
    // que estava antes dela, lido da auditoria da pausa.
    const devolvida = pausar ? null : await pausaAntesDaAdministracao(contaAlvo)
    const mudou = pausar
      ? await envio.pausar('administracao', agora)
      : await envio.devolverPausaAnterior(devolvida, agora)
    if (!mudou) {
      return {
        ok: false,
        motivo: pausar ? 'ja_pausada' : 'sem_pausa_administrativa',
        pausaAtual: (await pausaEmVigor())?.motivo ?? null,
      }
    }

    const registro = novoRegistro(
      acao.tipo,
      { contaAlvo },
      {
        justificativa: justificativaValida(acao.justificativa),
        pausaAnterior: antes?.motivo ?? null,
        ...(pausar
          ? { pausadaDesde: antes?.pausadoEm ?? null }
          : { pausaDevolvida: (await pausaEmVigor())?.motivo ?? null }),
      },
      agora,
    )
    try {
      await plataforma.inserir(acoesAdministrativas, registro)
    } catch (erro) {
      // A pausa é do repositório de envio e não cabe no mesmo lote da auditoria. Ação sem registro
      // não fica: desfaz e devolve o erro.
      if (pausar) await envio.devolverPausaAnterior(antes, agora)
      else await envio.pausar('administracao', agora)
      throw erro
    }
    return { ok: true, registro }
  }

  async function removerBloqueio(
    acao: Extract<AcaoAdministrativa, { tipo: 'remover_bloqueio' }>,
    agora: Instante,
  ): Promise<ResultadoDaAcaoAdministrativa> {
    const telefone = telefoneDeComparacao(acao.telefone ?? '')
    if (!telefone) return { ok: false, motivo: 'telefone_invalido' }
    const doNumero = eq(bloqueios.telefone, telefone)
    const bloqueio = await plataforma.primeiro(bloqueios, doNumero)
    if (!bloqueio) return { ok: false, motivo: 'nao_bloqueado' }

    const registro = novoRegistro(
      'remover_bloqueio',
      { telefone },
      {
        justificativa: justificativaValida(acao.justificativa),
        motivoDoBloqueio: bloqueio.motivo,
        origemDoBloqueio: bloqueio.origemConta,
        bloqueadoEm: bloqueio.criadoEm,
      },
      agora,
    )
    // Remoção e auditoria no mesmo lote: ou as duas valem, ou nenhuma.
    await plataforma.lote([
      plataforma.apagar(bloqueios, doNumero),
      plataforma.inserir(acoesAdministrativas, registro),
    ])
    return { ok: true, registro }
  }

  /**
   * O que limpa a marca de cancelamento pedido pelo usuário (`cancelada_em` e `apagar_em`), para
   * entrar no mesmo lote da ação. Trial e isenção são acesso dado pelo fundador depois do
   * cancelamento: sem isto, o expurgo apagaria a conta na data marcada, com o acesso em vigor. É
   * o que o pagamento confirmado já faz (`acertarMarcaDeCancelamento`, em `repos/assinaturas`).
   * As marcas que saíram ficam na auditoria. No trial elas voltam se ele acabar sem pagamento;
   * na isenção, quando ela é removida (as duas regras em `fim-do-trial.ts`).
   */
  function marcasDeCancelamento(conta: { canceladaEm: number | null; apagarEm: number | null }) {
    if (conta.canceladaEm === null && conta.apagarEm === null) return { limpar: {}, detalhe: {} }
    return {
      limpar: { canceladaEm: null, apagarEm: null },
      detalhe: { canceladaEmAnterior: conta.canceladaEm, apagarEmAnterior: conta.apagarEm },
    }
  }

  /**
   * Como a cobrança da conta era antes da isenção: o meio, o provedor e o preço que a isenção
   * sobrescreve. Sai da auditoria da última isenção; isenção antiga, sem esses campos, recua para
   * o meio e o provedor do último pagamento da linha e para o preço cheio.
   */
  async function cobrancaAntesDaIsencao(
    contaAlvo: IdConta,
    assinaturaId: string,
  ): Promise<{
    meio: Exclude<MeioDePagamento, 'isenta'>
    provedor: ProvedorDePagamento | null
    precoCentavos: number
    fundador: boolean
  }> {
    const [isencao] = await plataforma
      .selecionar(
        acoesAdministrativas,
        and(
          eq(acoesAdministrativas.contaAlvo, contaAlvo),
          eq(acoesAdministrativas.tipo, 'isentar_conta'),
        ),
      )
      .orderBy(desc(acoesAdministrativas.criadoEm), desc(acoesAdministrativas.id))
      .limit(1)
    const [ultimo] = await daConta(d1, contaAlvo)
      .selecionar(pagamentos, eq(pagamentos.assinaturaId, assinaturaId))
      .orderBy(desc(pagamentos.criadoEm))
      .limit(1)
    const antes = isencao?.detalhe ?? {}
    const meio = antes.meioAnterior ?? ultimo?.meio
    const provedor = antes.provedorAnterior ?? ultimo?.provedor
    const preco = antes.precoAnterior
    return {
      meio: meio === 'pix_automatico' ? 'pix_automatico' : 'cartao',
      provedor: PROVEDORES_DE_PAGAMENTO.find((p) => p === provedor) ?? null,
      precoCentavos: typeof preco === 'number' && preco > 0 ? preco : PRECO_CENTAVOS,
      fundador: antes.fundadorAnterior === true,
    }
  }

  /**
   * Isenta uma conta da cobrança: a assinatura dela passa a ter o meio `isenta` (acesso completo,
   * sem cobrança e fora das contagens de pagantes). Não isenta quem tem assinatura paga em
   * andamento, para não deixar uma cobrança rodando no provedor. A marca de fundador de quem já
   * pagou fica como está (a vaga dele não volta para a fila), e a marca de cancelamento da conta
   * sai, para o expurgo não apagar uma conta com acesso.
   *
   * Remover a isenção: a conta que nunca teve cobrança volta a "sem assinatura" (a linha sai). Se
   * a linha tem pagamentos, ela fica e volta a `encerrada`, com o meio de antes: apagar a linha
   * levaria os pagamentos junto (chave estrangeira em cascata) e o ex-pagante passaria por quem
   * nunca pagou.
   */
  async function isentarOuRemover(
    acao: Extract<AcaoAdministrativa, { tipo: 'isentar_conta' | 'remover_isencao' }>,
    agora: Instante,
  ): Promise<ResultadoDaAcaoAdministrativa> {
    if (!acao.contaAlvo) return { ok: false, motivo: 'conta_inexistente' }
    const contaAlvo = idConta(acao.contaAlvo)
    const escopo = daConta(d1, contaAlvo)
    const conta = await escopo.primeiro(contas)
    if (!conta) return { ok: false, motivo: 'conta_inexistente' }
    const atual = await escopo.primeiro(assinaturas)
    const registro = (detalhe: DetalheDaAcaoAdministrativa) =>
      novoRegistro(
        acao.tipo,
        { contaAlvo },
        { justificativa: justificativaValida(acao.justificativa), ...detalhe },
        agora,
      )

    if (acao.tipo === 'isentar_conta') {
      if (conta.papel === 'fundador' || atual?.meio === 'isenta') {
        return { ok: false, motivo: 'ja_isenta' }
      }
      const pagou = atual
        ? (await escopo.contar(pagamentos, eq(pagamentos.estado, 'pago'))) > 0
        : false
      const emAndamento =
        atual !== null && atual.estado !== 'encerrada' && (atual.iniciadaEm !== null || pagou)
      if (emAndamento) return { ok: false, motivo: 'assinatura_paga' }
      const marcas = marcasDeCancelamento(conta)
      // Isenção sobre um trial que já tinha tirado a marca (em curso, ou vencido sem a rotina ter
      // passado): a isenção tira o pedido do caminho do trial, então ele segue na auditoria dela,
      // para a remoção devolver. Sem isto o pedido de apagamento se perderia.
      const herdado =
        conta.canceladaEm === null && conta.apagarEm === null
          ? await pedidoSuspensoDaConta(d1, contaAlvo)
          : null
      const feito = registro({
        assinaturaAnterior: atual?.estado ?? null,
        // O que a isenção sobrescreve na linha, para a remoção devolver.
        ...(atual
          ? {
              meioAnterior: atual.meio,
              provedorAnterior: atual.provedor,
              precoAnterior: atual.precoCentavos,
              fundadorAnterior: atual.fundador,
            }
          : {}),
        ...marcas.detalhe,
        ...(herdado
          ? {
              canceladaEmAnterior: herdado.canceladaEm,
              apagarEmAnterior: herdado.apagarEmAnterior,
              pedidoHerdadoDoTrial: true,
            }
          : {}),
      })
      const isenta = {
        estado: 'ativa' as const,
        meio: 'isenta' as const,
        precoCentavos: 0,
        provedor: null,
        idNoProvedor: null,
        novaTentativaEm: null,
        atualizadoEm: agora,
      }
      await plataforma.lote([
        atual
          ? // `fundador` não é tocado: quem já pagou com o preço de fundador segue ocupando a vaga.
            escopo.atualizar(assinaturas, isenta, eq(assinaturas.id, atual.id))
          : escopo.inserir(assinaturas, {
              id: crypto.randomUUID(),
              ...isenta,
              fundador: false,
              criadoEm: agora,
            }),
        escopo.atualizar(contas, { ...marcas.limpar, atualizadoEm: agora }),
        plataforma.inserir(acoesAdministrativas, feito),
      ])
      return { ok: true, registro: feito }
    }

    if (!atual || atual.meio !== 'isenta') return { ok: false, motivo: 'sem_isencao' }
    // O pedido de cancelamento que a isenção tirou volta a valer, como no fim do trial: a data do
    // pedido original e o apagamento 30 dias depois desta remoção.
    const canceladaEm = await pedidoQueVoltaSemAIsencao(d1, contaAlvo)
    const repor =
      canceladaEm === null ? null : { canceladaEm, apagarEm: apagarDepoisDoTrialEm(agora) }
    const reposta = repor
      ? { canceladaEmReposta: repor.canceladaEm, apagarEmReposto: repor.apagarEm }
      : {}
    const reporMarca = repor ? [escopo.atualizar(contas, { ...repor, atualizadoEm: agora })] : []
    // Qualquer pagamento ligado à linha, em qualquer estado: o pendente ainda pode ser confirmado
    // pelo provedor, e o pago ou devolvido é o que diz que a conta já pagou.
    const comPagamentos =
      (await escopo.contar(pagamentos, eq(pagamentos.assinaturaId, atual.id))) > 0
    if (!comPagamentos) {
      const feito = registro({ assinaturaDepois: null, ...reposta })
      // Nunca teve cobrança: sai a linha e a conta volta a ser um usuário sem assinatura.
      await plataforma.lote([
        escopo.apagar(assinaturas, eq(assinaturas.id, atual.id)),
        ...reporMarca,
        plataforma.inserir(acoesAdministrativas, feito),
      ])
      // Isenção removida encerra os vendedores adicionais na hora (seção 16); as recorrências do
      // Pix deles a rotina de cobrança cancela na Woovi.
      await repositorioDeCobrancaDosAdicionais(d1, contaAlvo).encerrarTodos(agora)
      return { ok: true, registro: feito }
    }
    const antes = await cobrancaAntesDaIsencao(contaAlvo, atual.id)
    const feito = registro({ assinaturaDepois: 'encerrada', ...reposta })
    await plataforma.lote([
      escopo.atualizar(
        assinaturas,
        {
          estado: 'encerrada',
          meio: antes.meio,
          provedor: antes.provedor,
          precoCentavos: antes.precoCentavos,
          // Só devolve a marca; nunca a tira de quem a tem.
          fundador: atual.fundador || antes.fundador,
          idNoProvedor: null,
          novaTentativaEm: null,
          proximaCobrancaEm: null,
          encerradaEm: atual.encerradaEm ?? agora,
          atualizadoEm: agora,
        },
        eq(assinaturas.id, atual.id),
      ),
      ...reporMarca,
      plataforma.inserir(acoesAdministrativas, feito),
    ])
    await repositorioDeCobrancaDosAdicionais(d1, contaAlvo).encerrarTodos(agora)
    return { ok: true, registro: feito }
  }

  async function marcarTeste(
    acao: Extract<AcaoAdministrativa, { tipo: 'marcar_teste' | 'desmarcar_teste' }>,
    agora: Instante,
  ): Promise<ResultadoDaAcaoAdministrativa> {
    if (!acao.contaAlvo) return { ok: false, motivo: 'conta_inexistente' }
    const contaAlvo = idConta(acao.contaAlvo)
    const escopo = daConta(d1, contaAlvo)
    const conta = await escopo.primeiro(contas)
    if (!conta) return { ok: false, motivo: 'conta_inexistente' }
    const teste = acao.tipo === 'marcar_teste'
    if (conta.teste === teste) return { ok: false, motivo: 'sem_mudanca' }
    const feito = novoRegistro(
      acao.tipo,
      { contaAlvo },
      { justificativa: justificativaValida(acao.justificativa) },
      agora,
    )
    await plataforma.lote([
      escopo.atualizar(contas, { teste, atualizadoEm: agora }),
      plataforma.inserir(acoesAdministrativas, feito),
    ])
    return { ok: true, registro: feito }
  }

  /**
   * Trial dado pelo fundador: acesso completo sem pagar até `agora + dias`. Um por conta (o segundo
   * pede `repetir`); não vale para conta isenta nem para quem já paga. Dado a quem tinha pedido o
   * cancelamento, suspende o pedido; se acabar sem pagamento (no prazo ou encerrado aqui), o
   * pedido volta com o apagamento 30 dias depois do fim do trial.
   */
  async function trial(
    acao: Extract<AcaoAdministrativa, { tipo: 'conceder_trial' | 'encerrar_trial' }>,
    agora: Instante,
  ): Promise<ResultadoDaAcaoAdministrativa> {
    if (!acao.contaAlvo) return { ok: false, motivo: 'conta_inexistente' }
    const contaAlvo = idConta(acao.contaAlvo)
    const escopo = daConta(d1, contaAlvo)
    const conta = await escopo.primeiro(contas)
    if (!conta) return { ok: false, motivo: 'conta_inexistente' }
    const justificativa = justificativaValida(acao.justificativa)

    if (acao.tipo === 'encerrar_trial') {
      if (conta.trialAte === null || conta.trialAte <= agora) {
        return { ok: false, motivo: 'sem_trial' }
      }
      // O trial tinha suspendido um pedido de cancelamento e a conta não pagou: o pedido volta a
      // valer, com o apagamento 30 dias depois deste encerramento.
      const suspenso = await pedidoSuspensoDaConta(d1, contaAlvo)
      const repor = suspenso
        ? { canceladaEm: suspenso.canceladaEm, apagarEm: apagarDepoisDoTrialEm(agora) }
        : null
      const feito = novoRegistro(
        acao.tipo,
        { contaAlvo },
        {
          justificativa,
          trialAte: conta.trialAte,
          ...(repor
            ? { canceladaEmReposta: repor.canceladaEm, apagarEmReposto: repor.apagarEm }
            : {}),
        },
        agora,
      )
      await plataforma.lote([
        escopo.atualizar(contas, { trialAte: agora, ...repor, atualizadoEm: agora }),
        plataforma.inserir(acoesAdministrativas, feito),
      ])
      return { ok: true, registro: feito }
    }

    if (!Number.isInteger(acao.dias) || acao.dias < 1 || acao.dias > 30) {
      return { ok: false, motivo: 'dias_invalidos' }
    }
    const atual = await escopo.primeiro(assinaturas)
    if (conta.papel === 'fundador' || atual?.meio === 'isenta') {
      return { ok: false, motivo: 'ja_isenta' }
    }
    const pagante =
      atual !== null &&
      (atual.estado === 'ativa' || (atual.estado === 'em_tentativa' && atual.iniciadaEm !== null))
    if (pagante) return { ok: false, motivo: 'assinatura_paga' }
    if (conta.trialAte !== null && !acao.repetir) return { ok: false, motivo: 'ja_teve_trial' }
    // Marca contra novo teste grátis (tema 11 das melhorias do feedback): o e-mail ou o WhatsApp
    // desta conta são de quem excluiu uma conta nos últimos 12 meses. Vale como "já teve trial":
    // o fundador confirma com `repetir` se quiser dar mesmo assim.
    if (!acao.repetir && (await contaTemMarcaDeTesteGratis(d1, contaAlvo, agora))) {
      return { ok: false, motivo: 'ja_teve_trial' }
    }

    const trialAte = agora + acao.dias * 24 * 60 * 60 * 1000
    // Conta que tinha pedido o cancelamento: a marca e a data de apagamento saem com o trial.
    const marcas = marcasDeCancelamento(conta)
    // Trial repetido sobre outro que já tinha tirado a marca (ainda em curso, ou vencido sem a
    // rotina ter passado): o pedido segue na auditoria deste, que passa a ser o último. Sem isto
    // o pedido de apagamento se perderia.
    const herdado =
      conta.canceladaEm === null && conta.apagarEm === null
        ? await pedidoSuspensoDaConta(d1, contaAlvo)
        : null
    const feito = novoRegistro(
      acao.tipo,
      { contaAlvo },
      {
        justificativa,
        dias: acao.dias,
        trialAte,
        trialAnterior: conta.trialAte,
        ...marcas.detalhe,
        ...(herdado
          ? {
              canceladaEmAnterior: herdado.canceladaEm,
              apagarEmAnterior: herdado.apagarEmAnterior,
              pedidoHerdadoDoTrialAnterior: true,
            }
          : {}),
      },
      agora,
    )
    await plataforma.lote([
      escopo.atualizar(contas, { trialAte, ...marcas.limpar, atualizadoEm: agora }),
      plataforma.inserir(acoesAdministrativas, feito),
    ])
    return { ok: true, registro: feito }
  }

  /** Os avisos do provedor recebidos até agora saem dos alertas do painel. */
  async function revisarAvisos(
    acao: Extract<AcaoAdministrativa, { tipo: 'revisar_avisos' }>,
    agora: Instante,
  ): Promise<ResultadoDaAcaoAdministrativa> {
    const valor = String(agora)
    const feito = novoRegistro(
      acao.tipo,
      {},
      { justificativa: justificativaValida(acao.justificativa) },
      agora,
    )
    await plataforma.lote([
      plataforma
        .inserir(configuracoes, { chave: CHAVE_DOS_AVISOS_REVISADOS, valor, atualizadoEm: agora })
        .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } }),
      plataforma.inserir(acoesAdministrativas, feito),
    ])
    return { ok: true, registro: feito }
  }

  return {
    /**
     * Grava na auditoria uma ação feita fora deste repositório (o reembolso, que fala com os
     * provedores de pagamento e de WhatsApp).
     */
    async registrar(
      tipo: TipoDeAcaoAdministrativa,
      alvo: { contaAlvo?: string; telefone?: string },
      detalhe: DetalheDaAcaoAdministrativa,
      agora: Instante,
    ): Promise<RegistroDeAcaoAdministrativa> {
      const feito = novoRegistro(tipo, alvo, detalhe, agora)
      await plataforma.inserir(acoesAdministrativas, feito)
      return feito
    },

    /** Faz a ação e grava a auditoria. Não lança por regra de negócio: devolve o motivo. */
    executar(acao: AcaoAdministrativa, agora: Instante): Promise<ResultadoDaAcaoAdministrativa> {
      switch (acao.tipo) {
        case 'remover_bloqueio':
          return removerBloqueio(acao, agora)
        case 'isentar_conta':
        case 'remover_isencao':
          return isentarOuRemover(acao, agora)
        case 'marcar_teste':
        case 'desmarcar_teste':
          return marcarTeste(acao, agora)
        case 'conceder_trial':
        case 'encerrar_trial':
          return trial(acao, agora)
        case 'revisar_avisos':
          return revisarAvisos(acao, agora)
        default:
          return pausarOuRetomar(acao, agora)
      }
    },

    /**
     * Ações mais recentes, de todos os autores. A conta que gerou um bloqueio removido fica
     * guardada na auditoria, mas não sai daqui (o painel não mostra quem bloqueou quem).
     */
    async recentes(filtro: FiltroDoHistorico = {}): Promise<AcaoNoHistorico[]> {
      const pedido = Math.trunc(Number(filtro.limite))
      const limite = Math.min(
        Number.isFinite(pedido) && pedido >= 1 ? pedido : ACOES_NO_HISTORICO,
        LIMITE_DO_HISTORICO,
      )
      const condicoes: SQL[] = []
      if (filtro.contaAlvo) condicoes.push(eq(acoesAdministrativas.contaAlvo, filtro.contaAlvo))
      if (filtro.tipos?.length)
        condicoes.push(inArray(acoesAdministrativas.tipo, [...filtro.tipos]))
      const linhas = await plataforma
        .selecionar(acoesAdministrativas, condicoes.length ? and(...condicoes) : undefined)
        .orderBy(desc(acoesAdministrativas.criadoEm), desc(acoesAdministrativas.id))
        .limit(limite)

      // No máximo 90 nomes por consulta (o D1 aceita 100 parâmetros).
      const ids = [
        ...new Set(linhas.flatMap((l) => (l.contaAlvo ? [l.autor, l.contaAlvo] : [l.autor]))),
      ]
      const pessoas = ids.length
        ? await plataforma.selecionarCampos(
            { id: usuarios.id, nome: usuarios.nome },
            usuarios,
            inArray(usuarios.id, ids.slice(0, 90)),
          )
        : []
      const nome = new Map(pessoas.map((p) => [p.id, p.nome]))

      return linhas.map((linha) => {
        const detalhe = linha.detalhe ? { ...linha.detalhe } : null
        delete detalhe?.origemDoBloqueio
        return {
          ...linha,
          detalhe,
          nomeDoAutor: nome.get(linha.autor) ?? '(conta apagada)',
          nomeDaContaAlvo: linha.contaAlvo ? (nome.get(linha.contaAlvo) ?? null) : null,
        }
      })
    },
  }
}

export type RepositorioDeAcoesAdministrativas = ReturnType<typeof repositorioDeAcoesAdministrativas>
