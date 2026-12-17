// O número do usuário como as telas mostram: estado da conexão, rampa de envios e pausa.
// Só no servidor. Componentes de navegador importam daqui apenas os tipos; os textos ficam em
// `textos.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import type { FaseDaRampa, MotivoDePausa, RitmoDeEnvio } from '@shared/contratos/campanha'
import type { IdConta, JanelaDeEnvio } from '@shared/contratos/conta'
import { ErroDoProvedor } from '@shared/contratos/whatsapp'
import { repositorioDeEnvio } from '@shared/db/repos/campanhas/envio'
import {
  MOTIVO_NUMERO_DE_OUTRO_VENDEDOR,
  repositorioDeConexoes,
  type Conexao,
} from '@shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { iniciadasNoDia, limiteAtualPorSaude, TETO_POR_SAUDE } from '@shared/regras/rampa'
import { agendaDaContaNoDia } from '@shared/regras/agenda'
import { CARENCIA_DA_CONEXAO_NOVA_MS, ritmoDaConexao } from '@shared/regras/inicio'
import { repositorioDeSaude } from '@shared/db/repos/saude/saude'
import type { Dependencias } from '../../onboarding/_lib/dependencias'
import { repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { vendedorPrincipalDa, type IdVendedor } from '@shared/contratos/vendedor'
import { desfazerNumeroRepetido } from '@shared/vendedores/numero-repetido'

/**
 * - `sem_numero`: a conta nunca começou uma conexão (ou removeu a última);
 * - `aguardando_qr`: a conexão existe e falta ler o QR code;
 * - `conectado`: tudo certo;
 * - `desconectado`: o número já esteve conectado e caiu (dá para reconectar o mesmo ou outro);
 * - `banido`: o WhatsApp bloqueou o número (só conectando outro).
 */
export type EstadoDoNumeroNaTela =
  'sem_numero' | 'aguardando_qr' | 'conectado' | 'desconectado' | 'banido'

export interface SituacaoDoNumero {
  estado: EstadoDoNumeroNaTela
  /** Número conectado (ou o último que esteve), só dígitos com DDI. */
  numero: string | null
  envio: {
    limitePorSaude: number
    emRecuperacao: boolean
    /** Limite de hoje pela saúde e pela volta de pausa, sem o ritmo escolhido. */
    limiteSemRitmo: number
    ritmo: RitmoDeEnvio
    fase: FaseDaRampa
    /**
     * O que o motor deixa iniciar hoje: o limite por saúde, menor depois de uma pausa de proteção,
     * com o ritmo escolhido e o que cabe na janela do dia.
     */
    limiteDeHoje: number
    iniciadasHoje: number
    pausado: boolean
    motivoDaPausa: MotivoDePausa | null
  }
  janela: JanelaDeEnvio
  /**
   * A última conexão foi desfeita porque o número já estava em outro vendedor da conta (seção 16):
   * a tela explica e pede outro número. Só quando o vendedor está sem conexão viva.
   */
  numeroDeOutroVendedor?: boolean
}

export function estadoNaTela(
  conexao: Pick<Conexao, 'estado' | 'conectadaEm'> | null,
): EstadoDoNumeroNaTela {
  if (!conexao) return 'sem_numero'
  switch (conexao.estado) {
    case 'conectada':
      return 'conectado'
    case 'banida':
      return 'banido'
    case 'removida':
      return 'sem_numero'
    case 'desconectada':
      // Conexão recém-criada aparece "fechada" no provedor até o QR ser lido: isso não é queda.
      return conexao.conectadaEm === null ? 'aguardando_qr' : 'desconectado'
    default:
      return 'aguardando_qr'
  }
}

/**
 * Estado resumido do número, lido só do banco: `conectado`, `pausado` (conectado, com os envios
 * parados), `desconectado` (caiu ou foi banido) ou `null` (a conta ainda não tem um número
 * conectado). A pílula do cabeçalho usa `estadoDoNumeroNaPilula`, que separa mais situações.
 */
export async function estadoDoNumeroNaCasca(
  d1: D1Database,
  contaId: IdConta,
): Promise<'conectado' | 'pausado' | 'desconectado' | null> {
  const estado = estadoNaTela(
    await repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
  )
  if (estado === 'desconectado' || estado === 'banido') return 'desconectado'
  if (estado !== 'conectado') return null
  const envio = await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).obterEstado()
  return envio?.pausado ? 'pausado' : 'conectado'
}

/** Por quanto tempo uma conexão à espera do código conta como "conectando". */
const PRAZO_DO_CONECTANDO_MS = 10 * 60_000

/**
 * Estado do número para a pílula do cabeçalho da área logada, lido só do banco, nas seis situações
 * que ela mostra: `conectado`, `conectando` (falta ler o código), `pausado` (conectado, com os
 * envios parados), `desconectado` (caiu), `bloqueado` (o WhatsApp restringiu) ou `null` (a conta
 * ainda não conectou um número, ou começou e largou há mais de dez minutos).
 */
export async function estadoDoNumeroNaPilula(
  d1: D1Database,
  contaId: IdConta,
  agora: number = Date.now(),
  /** O vendedor (já conferido contra a conta). Ausente: o principal. */
  vendedorId: IdVendedor = vendedorPrincipalDa(contaId),
): Promise<'conectado' | 'conectando' | 'pausado' | 'desconectado' | 'bloqueado' | null> {
  return (await numeroDoVendedorNaPilula(d1, contaId, vendedorId, agora)).estado
}

/**
 * O mesmo estado da pílula, com o número e o motivo da pausa: é o que a folha "Seus vendedores" e
 * as faixas de vendedor com problema leem de cada vendedor (seção 16).
 */
export async function numeroDoVendedorNaPilula(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: number = Date.now(),
): Promise<{
  estado: 'conectado' | 'conectando' | 'pausado' | 'desconectado' | 'bloqueado' | null
  numero: string | null
  motivoDaPausa: MotivoDePausa | null
}> {
  const conexao = await repositorioDeConexoes(d1, contaId, vendedorId).obterAtiva()
  const estado = estadoNaTela(conexao)
  const numero = conexao?.numero ?? null
  if (estado === 'sem_numero') return { estado: null, numero: null, motivoDaPausa: null }
  if (estado === 'aguardando_qr') {
    // Quem abriu o código e desistiu não fica "Conectando…" para sempre: passado o prazo, a pílula
    // volta a dizer que falta conectar.
    const recente = conexao !== null && agora - conexao.atualizadoEm <= PRAZO_DO_CONECTANDO_MS
    return { estado: recente ? 'conectando' : null, numero, motivoDaPausa: null }
  }
  if (estado === 'banido') return { estado: 'bloqueado', numero, motivoDaPausa: null }
  if (estado === 'desconectado') return { estado: 'desconectado', numero, motivoDaPausa: null }
  const envio = await repositorioDeEnvio(d1, contaId, vendedorId).obterEstado()
  return envio?.pausado
    ? { estado: 'pausado', numero, motivoDaPausa: envio.motivoDaPausa ?? null }
    : { estado: 'conectado', numero, motivoDaPausa: null }
}

/**
 * O provedor confirmou a conexão aberta: a pausa "o número caiu" sai na hora
 * (`tirarPausaDaQueda` do repositório de envio). Sem isso ela só saía na revisão do agendador, até
 * 10 minutos depois (mais a fila dele), e as telas seguiam pedindo para reconectar um número já
 * conectado.
 */
export async function tirarPausaDaQueda(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: number,
): Promise<void> {
  await repositorioDeEnvio(d1, contaId, vendedorId).tirarPausaDaQueda(agora)
}

/**
 * Lê a situação do número. Com `sincronizar`, pergunta antes ao provedor como a conexão está e
 * grava o que mudou (o aviso do provedor pode atrasar ou se perder). Se o provedor não responder,
 * vale o que está gravado.
 */
export async function lerSituacaoDoNumero(
  deps: Dependencias,
  opcoes: { sincronizar: boolean },
): Promise<SituacaoDoNumero> {
  const vendedorId = deps.vendedorId ?? vendedorPrincipalDa(deps.contaId)
  const conexoes = repositorioDeConexoes(deps.d1, deps.contaId, vendedorId)
  let conexao = await conexoes.obterAtiva()

  if (opcoes.sincronizar && conexao && conexao.estado !== 'banida') {
    try {
      const provedor = deps.provedor()
      const noProvedor = await provedor.estadoDaConexao(conexao.instancia)
      conexao = (await conexoes.registrarEstado(noProvedor, deps.agora)) ?? conexao
      // Seção 16: o mesmo número em dois vendedores da conta é recusado (sai a conexão mais nova).
      if (
        await desfazerNumeroRepetido(
          deps.d1,
          conexao,
          (instancia) => provedor.removerConexao(instancia),
          deps.agora,
        )
      )
        conexao = await conexoes.obterAtiva()
      else if (noProvedor.estado === 'conectada' && conexao.estado === 'conectada')
        await tirarPausaDaQueda(deps.d1, deps.contaId, vendedorId, deps.agora)
    } catch (falha) {
      if (!(falha instanceof ErroDoProvedor)) throw falha
    }
  }

  const [conta, envio] = await Promise.all([
    repositorioDeContas(deps.d1, deps.contaId).obter(),
    repositorioDeEnvio(deps.d1, deps.contaId, vendedorId).obterEstado(),
  ])
  if (!conta) throw new Error('Conta não encontrada.')

  const fase = (envio?.faseDaRampa ?? 1) as FaseDaRampa
  const janela = await repositorioDeVendedores(deps.d1, deps.contaId).janela(vendedorId)
  const teto = limiteAtualPorSaude(envio)
  const inicio = conexao
    ? await repositorioDeSaude(deps.d1, deps.contaId, vendedorId).inicioDaConexao(conexao)
    : null
  const limiteDeHoje = inicio
    ? agendaDaContaNoDia(
        vendedorId,
        deps.agora,
        janela,
        teto,
        ritmoDaConexao(inicio, deps.agora).periodo !== 'normal',
        inicio.inicioDaSessao + CARENCIA_DA_CONEXAO_NOVA_MS,
      ).length
    : teto
  return {
    estado: estadoNaTela(conexao),
    numero: conexao?.numero ?? null,
    envio: {
      fase,
      limitePorSaude: Math.min(TETO_POR_SAUDE, envio?.limitePorSaude ?? 30),
      limiteSemRitmo: limiteAtualPorSaude(envio ? { ...envio, ritmoDeEnvio: null } : null),
      ritmo: envio?.ritmoDeEnvio ?? 'automatico',
      limiteDeHoje,
      emRecuperacao: envio?.limiteReduzido != null,
      iniciadasHoje: envio ? iniciadasNoDia(envio, deps.agora) : 0,
      pausado: envio?.pausado ?? false,
      motivoDaPausa: envio?.pausado ? (envio.motivoDaPausa ?? null) : null,
    },
    janela,
    ...(!conexao &&
    (await conexoes.historico())[0]?.motivoDaQueda === MOTIVO_NUMERO_DE_OUTRO_VENDEDOR
      ? { numeroDeOutroVendedor: true }
      : {}),
  }
}
