// Interface do provedor de WhatsApp. Todo o resto do código fala só com ela. A implementação do
// WhatsMiau é da T10 (`shared/whatsapp`); o Evolution auto-hospedado é a alternativa prevista.
//
// Números de telefone trafegam sempre só com dígitos, com DDI: `5511999990000`.
//
// Destino de envio: telefone ou o identificador do contato (JID) como veio no aviso. O WhatsApp às
// vezes entrega a resposta do lead só com um código opaco (`...@lid`), sem telefone: para
// responder, usa-se esse código como veio, sem tentar convertê-lo em número.

export const PROVEDORES_DE_WHATSAPP = ['whatsmiau'] as const
export type NomeDoProvedor = (typeof PROVEDORES_DE_WHATSAPP)[number]

export const ESTADOS_NO_PROVEDOR = [
  'inexistente',
  'aguardando_qr',
  'conectando',
  'conectada',
  'desconectada',
] as const
/** Estado da conexão como o provedor informa agora. */
export type EstadoNoProvedor = (typeof ESTADOS_NO_PROVEDOR)[number]

export const ESTADOS_DA_CONEXAO = [
  'criada',
  'aguardando_qr',
  'conectada',
  'desconectada',
  'banida',
  'removida',
] as const
/** Estado da conexão gravado no banco (`conexoes.estado`). `banida` e `removida` são finais. */
export type EstadoDaConexao = (typeof ESTADOS_DA_CONEXAO)[number]

export interface SituacaoDaConexao {
  estado: EstadoNoProvedor
  /** Número conectado, quando o provedor informa. */
  numero: string | null
}

export interface QrDaConexao {
  /**
   * Imagem pronta para `<img src>`: `data:image/png;base64,...`. `null`: o provedor ainda está
   * gerando o QR code (ou retomando a sessão salva) e pede para esperar.
   */
  imagem: string | null
  /**
   * Código de pareamento (8 caracteres) para digitar no WhatsApp, em "Conectar com número de
   * telefone". Só vem quando o pedido leva o número, e só na chamada que gerou o código: nas
   * seguintes o provedor responde sem ele enquanto o mesmo código ainda vale.
   */
  codigo?: string | null
  /** O provedor recebeu o número e não gerou o código: número recusado, ou pareamento indisponível. */
  falhaDoCodigo?: 'numero_invalido' | 'indisponivel'
}

export interface EnvioAceito {
  /** Identificador da mensagem no provedor, quando ele devolve. É o mesmo que volta nos avisos. */
  idProvedor: string | null
}

export interface NumeroVerificado {
  numero: string
  temWhatsApp: boolean
  /** Identificador do contato no WhatsApp, quando existe. */
  jid: string | null
}

/** Como achar uma mídia recebida para baixá-la depois. Opaco para quem não é o provedor. */
export interface ReferenciaDeMidia {
  idMensagem: string
  tipoMime: string | null
  /** O que mais o provedor precisar para baixar (por exemplo, a chave da mensagem). */
  dados?: Record<string, unknown>
}

export interface MidiaBaixada {
  bytes: ArrayBuffer
  tipoMime: string
}

export interface ContatoDoAviso {
  /** Telefone do contato. `null` quando o WhatsApp só informa o código opaco (`@lid`). */
  telefone: string | null
  /** Identificador do contato no WhatsApp, como veio. */
  jid: string
  nome: string | null
}

export type ConteudoDaMensagem =
  | { tipo: 'texto'; texto: string }
  | { tipo: 'audio'; midia: ReferenciaDeMidia; segundos: number | null }
  | { tipo: 'imagem'; midia: ReferenciaDeMidia; legenda: string | null }
  | { tipo: 'outro'; descricao: string }

interface BaseDoAviso {
  provedor: NomeDoProvedor
  instancia: string
  /**
   * Identificador único do aviso no provedor. É a chave que impede processar o mesmo aviso duas
   * vezes (`avisos_recebidos.id_provedor`).
   */
  idUnico: string
  /** Horário do fato no WhatsApp, em milissegundos (o provedor informa em segundos). */
  horarioProvedor: number | null
}

export type AvisoNormalizado =
  /** Mensagem que um contato mandou para o número conectado. */
  | (BaseDoAviso & {
      tipo: 'mensagem_recebida'
      idMensagem: string
      contato: ContatoDoAviso
      conteudo: ConteudoDaMensagem
    })
  /**
   * Mensagem que saiu do número conectado. Inclui o eco das enviadas pela API: quem consome compara
   * `idMensagem` com as mensagens que o próprio PJ Closer enviou; o que sobrar foi digitado pelo
   * usuário no aparelho, e o bot se cala naquela conversa.
   */
  | (BaseDoAviso & {
      tipo: 'mensagem_enviada'
      idMensagem: string
      contato: ContatoDoAviso
      conteudo: ConteudoDaMensagem
    })
  /** Mudança de estado da conexão (queda, reconexão, QR pendente). */
  | (BaseDoAviso & {
      tipo: 'conexao'
      estado: EstadoNoProvedor
      motivo: string | null
      /**
       * Número conectado (só dígitos, com DDI), quando o aviso informa. É a única fonte do número:
       * nenhuma consulta do provedor o devolve (no WhatsMiau, vem em `wuid` com `state = open`).
       */
      numero: string | null
    })

export type TipoDeAviso = AvisoNormalizado['tipo']

export type Presenca = 'digitando' | 'parado'

/**
 * Para quem vai o envio:
 * - `{ telefone }`: só dígitos, com DDI (`5511999990000`). É o caso da abordagem.
 * - `{ jid }`: identificador do contato como veio no aviso (`ContatoDoAviso.jid`), por exemplo
 *   `5511999990000@s.whatsapp.net` ou o código opaco `123456789012345@lid`. Serve para responder a
 *   quem chegou sem telefone. Grupos e listas de transmissão são recusados.
 */
export type DestinoDoEnvio = { telefone: string } | { jid: string }

/**
 * Destino para responder a um contato de aviso: o telefone, quando o aviso trouxe; senão, o JID
 * como veio (`@lid`).
 */
export function destinoDoContato(
  contato: Pick<ContatoDoAviso, 'telefone' | 'jid'>,
): DestinoDoEnvio {
  return contato.telefone ? { telefone: contato.telefone } : { jid: contato.jid }
}

export interface ProvedorWhatsApp {
  readonly nome: NomeDoProvedor

  /** Cria a conexão (uma por conta) e aponta os avisos dela para `urlDeAvisos`. Não falha se já existir. */
  criarConexao(entrada: { instancia: string; urlDeAvisos: string }): Promise<void>

  /** Remove a conexão no provedor. Não falha se ela não existir. */
  removerConexao(instancia: string): Promise<void>

  /**
   * QR code para conectar o número (`imagem` vazia enquanto o provedor ainda o prepara), ou `null`
   * se a conexão já está aberta.
   */
  obterQr(instancia: string, opcoes?: { numero?: string }): Promise<QrDaConexao | null>

  estadoDaConexao(instancia: string): Promise<SituacaoDaConexao>

  /** Envia texto para um telefone ou para o JID do contato (inclusive `@lid`). */
  enviarTexto(
    instancia: string,
    envio: { para: DestinoDoEnvio; texto: string },
  ): Promise<EnvioAceito>

  /** Mostra "digitando" para o contato por `duracaoMs`. Falha aqui nunca deve impedir o envio. */
  enviarPresenca(
    instancia: string,
    envio: { para: DestinoDoEnvio; presenca: Presenca; duracaoMs?: number },
  ): Promise<void>

  /** Confere, em um único lote, quais números têm WhatsApp. Devolve um item por número pedido. */
  verificarNumeros(instancia: string, numeros: string[]): Promise<NumeroVerificado[]>

  /**
   * Lê o corpo de um aviso (webhook) e devolve os fatos que interessam. Lista vazia para o que deve
   * ser ignorado (grupos, listas de transmissão, eventos desconhecidos). Função pura: sem rede.
   */
  normalizarAviso(corpo: unknown): AvisoNormalizado[]

  baixarMidia(instancia: string, midia: ReferenciaDeMidia): Promise<MidiaBaixada>
}

export const CODIGOS_DE_ERRO_DO_PROVEDOR = [
  'nao_autorizado',
  'conexao_inexistente',
  'conexao_fechada',
  'numero_invalido',
  'limite_de_taxa',
  'indisponivel',
  /**
   * O WhatsApp recusou o envio com o erro 463 (sem documentação oficial). A leitura disponível é
   * que o número, ou a sessão do aparelho vinculado, está impedido de INICIAR conversas com
   * contatos novos por um tempo, o que acontece com chip novo. A conexão segue aberta. Repetir na
   * hora não adianta e pode piorar: `tentarDeNovo` é sempre `false`.
   */
  'restricao_de_envio',
  /**
   * O provedor recusou criar uma conexão nova por limite do plano (todas as conexões contratadas
   * em uso). Só se resolve contratando mais no provedor: `tentarDeNovo` é sempre `false`.
   */
  'limite_de_conexoes',
  'desconhecido',
] as const
export type CodigoDeErroDoProvedor = (typeof CODIGOS_DE_ERRO_DO_PROVEDOR)[number]

/** Falha ao falar com o provedor. `tentarDeNovo` diz se vale repetir a mesma chamada mais tarde. */
export class ErroDoProvedor extends Error {
  constructor(
    public readonly codigo: CodigoDeErroDoProvedor,
    mensagem: string,
    public readonly tentarDeNovo: boolean,
    public readonly status?: number,
  ) {
    super(mensagem)
    this.name = 'ErroDoProvedor'
  }
}
