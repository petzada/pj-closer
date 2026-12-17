// Repositório de conexões de WhatsApp: uma conexão viva por VENDEDOR (a restrição
// `conexoes_viva_por_vendedor_uq` garante no banco). Conexão removida fica como histórico.
//
// Duas portas:
// - `repositorioDeConexoes(d1, contaId, vendedorId)`: tudo o que se faz com a conexão de um
//   vendedor da conta, mais `vivasDaConta()` e `historicoDaConta()` para quem age na conta inteira
//   (expurgo, reembolso, nome da instância). Nunca existe "a conexão ativa da conta".
// - `conexaoPelaInstancia(d1, instancia)` e `registrarEstadoPelaInstancia(...)`: a entrada de
//   avisos do provedor chega sem conta e descobre a conta pela instância (`entreContas`).
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
} from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { EstadoDaConexao, EstadoNoProvedor, NomeDoProvedor } from '../../../contratos/whatsapp'
import { daConta, entreContas, type Linha } from '../../dono'
import { conexoes } from '../../esquema'

export type Conexao = Linha<typeof conexoes>

/** Estados de onde a conexão não sai mais. */
const FINAIS: readonly EstadoDaConexao[] = ['banida', 'removida']

export interface MudancaDeEstado {
  estado: EstadoNoProvedor
  numero?: string | null
  motivo?: string | null
  /**
   * Horário do fato no provedor (ms), quando veio de um aviso. Só ele entra na comparação de
   * ordem (#146): consulta ao provedor não traz horário e não mexe em `reconectadaEm`.
   */
  horario?: number | null
}

/** Horário do provedor adiantado além disto é descartado (não fica gravado para sempre). */
const ADIANTAMENTO_MAXIMO_MS = 5 * 60_000

/** Horário do provedor aproveitável: presente e não adiantado demais em relação a `agora`. */
function horarioValido(horario: number | null | undefined, agora: number): number | null {
  return horario != null && horario <= agora + ADIANTAMENTO_MAXIMO_MS ? horario : null
}

/**
 * O aviso de queda é mais antigo que a última vez que a conexão foi vista aberta (#146): chegou
 * fora de ordem, depois da reconexão seguinte, e não vale. Sem horário no aviso ou sem reconexão
 * registrada, vale como sempre.
 */
export function quedaAnteriorAReconexao(
  atual: Partial<Pick<Conexao, 'reconectadaEm'>>,
  horario: number | null | undefined,
): boolean {
  return horario != null && atual.reconectadaEm != null && horario < atual.reconectadaEm
}

function maisRecente(a: number | null | undefined, b: number | null): number | null {
  if (a == null) return b
  if (b == null) return a
  return Math.max(a, b)
}

/**
 * Campos a gravar quando o provedor informa um estado. `null` quando nada muda: `conectando` e
 * `inexistente` não alteram o estado gravado (o primeiro é passageiro; o segundo quem trata é a
 * rotina de saúde), e estados finais nunca são sobrescritos.
 */
export function alteracaoPeloProvedor(
  atual: Pick<Conexao, 'estado' | 'numero'> &
    Partial<Pick<Conexao, 'conectadaEm' | 'reconectadaEm' | 'numeroAConferirDesde'>>,
  mudanca: MudancaDeEstado,
  agora: number,
): Partial<Omit<Conexao, 'id' | 'contaId'>> | null {
  if (FINAIS.includes(atual.estado)) return null
  switch (mudanca.estado) {
    case 'conectada':
      return {
        // Número a conferir (#160): a espera conta da volta, não de quando o QR code apareceu.
        ...(atual.estado !== 'conectada' && atual.numeroAConferirDesde != null
          ? { numeroAConferirDesde: agora }
          : {}),
        estado: 'conectada',
        numero: mudanca.numero ?? atual.numero,
        // A PRIMEIRA vez que a conexão abriu (#116): quedas, voltas e sincronizações da tela não
        // regravam. É a âncora da carência antes da primeira mensagem (`shared/regras/inicio.ts`).
        conectadaEm: atual.conectadaEm ?? agora,
        // Só horário do provedor, o mesmo relógio (cortado no segundo) dos avisos de queda: o
        // nosso `agora` faria ignorar uma queda real do mesmo segundo. A mais recente vence
        // (aviso de conectada também chega fora de ordem).
        reconectadaEm: maisRecente(atual.reconectadaEm, horarioValido(mudanca.horario, agora)),
        motivoDaQueda: null,
        atualizadoEm: agora,
      }
    case 'desconectada':
      if (atual.estado === 'desconectada') return null
      if (quedaAnteriorAReconexao(atual, mudanca.horario)) return null
      return {
        estado: 'desconectada',
        desconectadaEm: agora,
        motivoDaQueda: mudanca.motivo ?? null,
        atualizadoEm: agora,
      }
    case 'aguardando_qr':
      if (atual.estado === 'aguardando_qr') return null
      return { estado: 'aguardando_qr', atualizadoEm: agora }
    default:
      return null
  }
}

export function repositorioDeConexoes(d1: D1Database, contaId: IdConta, vendedorId: IdVendedor) {
  const escopo = daConta(d1, contaId)
  const doVendedor = eq(conexoes.vendedorId, vendedorId)
  const viva = and(doVendedor, isNull(conexoes.removidaEm)) as SQL

  return {
    /** A conexão viva do vendedor (não removida), ou `null`. */
    obterAtiva(): Promise<Conexao | null> {
      return escopo.primeiro(conexoes, viva)
    },

    /** Todas as conexões do vendedor, a mais recente primeiro (inclui as removidas). */
    async historico(): Promise<Conexao[]> {
      return escopo
        .selecionar(conexoes, doVendedor)
        .orderBy(desc(conexoes.criadoEm), desc(conexoes.id))
    },

    /**
     * Todas as conexões da conta, de todos os vendedores, a mais recente primeiro (inclui as
     * removidas). É o que conta o nome da instância: dois vendedores nunca geram o mesmo nome.
     */
    async historicoDaConta(): Promise<Conexao[]> {
      return escopo.selecionar(conexoes).orderBy(desc(conexoes.criadoEm), desc(conexoes.id))
    },

    /** As conexões vivas de todos os vendedores da conta (expurgo, reembolso, vencimento). */
    async vivasDaConta(): Promise<Conexao[]> {
      return escopo
        .selecionar(conexoes, isNull(conexoes.removidaEm))
        .orderBy(asc(conexoes.criadoEm), asc(conexoes.id))
    },

    /**
     * Registra a conexão nova do vendedor. Se já existe uma viva, devolve a existente sem criar
     * outra (a criação pode ser repetida).
     */
    async registrar(
      dados: { instancia: string; provedor?: NomeDoProvedor },
      agora: number,
    ): Promise<Conexao> {
      const existente = await escopo.primeiro(conexoes, viva)
      if (existente) return existente
      await escopo
        .inserir(conexoes, {
          id: crypto.randomUUID(),
          vendedorId,
          provedor: dados.provedor ?? 'whatsmiau',
          instancia: dados.instancia,
          estado: 'criada',
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
      const criada = await escopo.primeiro(conexoes, viva)
      if (!criada) throw new Error('Não foi possível registrar a conexão.')
      return criada
    },

    /** Aplica o estado lido do provedor à conexão viva. Devolve a conexão como ficou. */
    async registrarEstado(mudanca: MudancaDeEstado, agora: number): Promise<Conexao | null> {
      const atual = await escopo.primeiro(conexoes, viva)
      if (!atual) return null
      const alteracao = alteracaoPeloProvedor(atual, mudanca, agora)
      if (!alteracao) return atual
      await escopo.atualizar(conexoes, alteracao, eq(conexoes.id, atual.id))
      return escopo.primeiro(conexoes, eq(conexoes.id, atual.id))
    },

    /**
     * Número a conferir (#160): a conexão viva, que já conectou alguma vez, vai ser pareada de novo
     * (QR code novo ou queda 401) e pode voltar com outro número. O motor não inicia mensagens
     * por ela até o monitor de saúde conferir o número (`liberarNumeroAConferir`).
     */
    async marcarNumeroAConferir(agora: number): Promise<void> {
      await escopo.atualizar(
        conexoes,
        { numeroAConferirDesde: agora },
        and(viva, isNotNull(conexoes.conectadaEm), notInArray(conexoes.estado, [...FINAIS])) as SQL,
      )
    },

    /**
     * Tira a marca de número a conferir gravada até `ate` (inclusive). Uma marca mais nova, de um
     * pareamento que começou depois da leitura, fica.
     */
    async liberarNumeroAConferir(conexaoId: string, ate: number): Promise<void> {
      await escopo.atualizar(
        conexoes,
        { numeroAConferirDesde: null },
        and(eq(conexoes.id, conexaoId), lte(conexoes.numeroAConferirDesde, ate)) as SQL,
      )
    },

    /**
     * O usuário pediu para conectar (`/numero`): regrava `atualizado_em` da conexão viva ainda não
     * conectada. É o sinal de uso que impede a rotina de conexões paradas
     * (`shared/db/repos/conexoes/paradas.ts`) de remover a instância enquanto ele lê o QR code.
     */
    async marcarPedidoDeConexao(agora: number): Promise<void> {
      await escopo.atualizar(
        conexoes,
        { atualizadoEm: agora },
        and(
          viva,
          ne(conexoes.estado, 'conectada'),
          notInArray(conexoes.estado, [...FINAIS]),
        ) as SQL,
      )
    },

    /** Marca a conexão viva como banida (decisão do monitor de saúde). Estado final. */
    async marcarBanida(motivo: string | null, agora: number): Promise<Conexao | null> {
      const atual = await escopo.primeiro(conexoes, viva)
      if (!atual || FINAIS.includes(atual.estado)) return atual
      await escopo.atualizar(
        conexoes,
        { estado: 'banida', motivoDaQueda: motivo, desconectadaEm: agora, atualizadoEm: agora },
        eq(conexoes.id, atual.id),
      )
      return escopo.primeiro(conexoes, eq(conexoes.id, atual.id))
    },

    /**
     * Marca como removida a conexão `conexaoId` da conta (depois de removê-la no provedor). É pelo
     * id, nunca "a viva": quem removeu a instância no provedor sabe qual era, e uma conexão nova
     * criada no meio-tempo não pode ser marcada por engano. Libera o vendedor para conectar um
     * número novo; leads e histórico ficam. Repetir não muda a data.
     */
    async marcarRemovida(
      conexaoId: string,
      agora: number,
      /** Por que saiu, quando a tela precisa explicar (`MOTIVO_NUMERO_DE_OUTRO_VENDEDOR`). */
      motivo?: string,
    ): Promise<Conexao | null> {
      await escopo.atualizar(
        conexoes,
        {
          estado: 'removida',
          removidaEm: agora,
          atualizadoEm: agora,
          ...(motivo ? { motivoDaQueda: motivo } : {}),
        },
        and(eq(conexoes.id, conexaoId), isNull(conexoes.removidaEm)) as SQL,
      )
      return escopo.primeiro(conexoes, eq(conexoes.id, conexaoId))
    },
  }
}

/**
 * Motivo gravado na conexão desfeita porque o número conectado já é de outro vendedor da conta
 * (seção 16): a tela do número explica e pede outro número.
 */
export const MOTIVO_NUMERO_DE_OUTRO_VENDEDOR = 'numero_de_outro_vendedor'

/**
 * Números conectados (ou já conhecidos) das conexões vivas da conta, de todos os vendedores, com
 * o vendedor de cada um. Os números dos vendedores da mesma conta se ignoram entre si, e a fila
 * pula a empresa cujo telefone é um deles.
 */
export async function numerosDosVendedoresDaConta(
  d1: D1Database,
  contaId: IdConta,
): Promise<{ conexaoId: string; vendedorId: IdVendedor; numero: string }[]> {
  const linhas = await daConta(d1, contaId).selecionarCampos(
    { conexaoId: conexoes.id, vendedorId: conexoes.vendedorId, numero: conexoes.numero },
    conexoes,
    and(isNull(conexoes.removidaEm), isNotNull(conexoes.numero)) as SQL,
  )
  return linhas.flatMap((l) => (l.numero ? [{ ...l, numero: l.numero }] : []))
}

/**
 * Instâncias vivas no provedor, de todas as contas e vendedores (as não removidas). Para o aviso de
 * capacidade do WhatsMiau na manutenção (seção 16, regra 10).
 */
export async function instanciasVivas(d1: D1Database): Promise<number> {
  return entreContas(d1, 'manutenção: capacidade das instâncias do WhatsMiau').contar(
    conexoes,
    isNull(conexoes.removidaEm),
  )
}

const MOTIVO_DOS_AVISOS =
  'entrada de avisos do provedor: o aviso chega sem conta e a conta sai da conexão'

/**
 * Nomes de instância que um aviso pode estar indicando. Observado em produção (nov/2026): o
 * WhatsMiau manda nos avisos o nome da instância com um sufixo da conta dele no provedor
 * (`pj-closer-<conta>_df138d13`), e não o `instanceName` usado na criação (`pj-closer-<conta>`). O nome
 * que o PJ Closer cria nunca tem `_` (ver `nomeDeInstancia`), então o sufixo `_<hexadecimal>` sai sem
 * risco de confundir duas contas. O nome exato vem primeiro.
 */
export function instanciasDoAviso(instancia: string): string[] {
  const semSufixo = /^(.+)_[0-9a-f]{6,16}$/i.exec(instancia)?.[1]
  return semSufixo ? [instancia, semSufixo] : [instancia]
}

/** Entre as conexões achadas, a do nome exato; senão, a do nome sem o sufixo do provedor. */
function aMaisProxima(linhas: Conexao[], instancia: string): Conexao | null {
  return linhas.find((linha) => linha.instancia === instancia) ?? linhas[0] ?? null
}

/**
 * Conexão de uma instância, em qualquer conta. Só para a entrada de avisos do provedor. Inclui a
 * conexão removida (avisos atrasados ainda precisam achar a conta para serem ignorados).
 */
export async function conexaoPelaInstancia(
  d1: D1Database,
  instancia: string,
): Promise<Conexao | null> {
  const linhas = await entreContas(d1, MOTIVO_DOS_AVISOS).selecionar(
    conexoes,
    inArray(conexoes.instancia, instanciasDoAviso(instancia)),
  )
  return aMaisProxima(linhas, instancia)
}

/**
 * Aplica um aviso de conexão do provedor à conexão viva da instância. Devolve a conexão como ficou,
 * ou `null` se a instância não existe ou já foi removida.
 */
export async function registrarEstadoPelaInstancia(
  d1: D1Database,
  instancia: string,
  mudanca: MudancaDeEstado,
  agora: number,
): Promise<(Conexao & { quedaForaDeOrdem: boolean }) | null> {
  const escopo = entreContas(d1, MOTIVO_DOS_AVISOS)
  const vivas = and(
    inArray(conexoes.instancia, instanciasDoAviso(instancia)),
    isNull(conexoes.removidaEm),
  ) as SQL
  const atual = aMaisProxima(await escopo.selecionar(conexoes, vivas), instancia)
  if (!atual) return null
  const horario = mudanca.estado === 'desconectada' ? (mudanca.horario ?? null) : null
  // Decidido na linha lida ANTES de gravar (#146).
  if (horario !== null && quedaAnteriorAReconexao(atual, horario)) {
    return { ...atual, quedaForaDeOrdem: true }
  }
  const alteracao = alteracaoPeloProvedor(atual, mudanca, agora)
  if (!alteracao) return { ...atual, quedaForaDeOrdem: false }
  // A queda só grava se nenhuma reconexão mais nova entrou no meio (consumidores em paralelo).
  const alvo = and(
    eq(conexoes.id, atual.id),
    isNull(conexoes.removidaEm),
    horario !== null
      ? or(isNull(conexoes.reconectadaEm), lte(conexoes.reconectadaEm, horario))
      : undefined,
  ) as SQL
  await escopo.atualizar(conexoes, alteracao, alvo)
  const [depois] = await escopo.selecionar(conexoes, eq(conexoes.id, atual.id)).limit(1)
  if (!depois) return null
  const perdeuParaReconexao =
    horario !== null && depois.estado !== 'desconectada' && quedaAnteriorAReconexao(depois, horario)
  return { ...depois, quedaForaDeOrdem: perdeuParaReconexao }
}
