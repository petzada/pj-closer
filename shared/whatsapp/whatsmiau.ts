// Implementação de `ProvedorWhatsApp` (shared/contratos/whatsapp.ts) para o WhatsMiau.
// Documentação: https://whatsmiau.dev/docs (base `https://api.whatsmiau.dev`, API `/v2`, header
// `apikey`). O nome da instância é o `instanceName` escolhido na criação.
import {
  ErroDoProvedor,
  type CodigoDeErroDoProvedor,
  type DestinoDoEnvio,
  type EnvioAceito,
  type MidiaBaixada,
  type NumeroVerificado,
  type ProvedorWhatsApp,
  type QrDaConexao,
  type ReferenciaDeMidia,
  type SituacaoDaConexao,
} from '../contratos/whatsapp'
import { estadoDoProvedor, normalizarAviso } from './avisos'
import { ehConversaIgnorada, ehLid, mesmoNumero, soDigitos, telefoneDoJid } from './numero'

/** Eventos que o PJ Closer pede ao WhatsMiau. Sem eles, nenhum aviso é entregue. */
export const EVENTOS_DE_AVISO = ['messages.upsert', 'connection.update'] as const

/** Limite do WhatsMiau para `delay` em envio e presença. */
const ATRASO_MAXIMO_MS = 110_000
const TEMPO_LIMITE_PADRAO_MS = 20_000

export interface ConfigDoWhatsmiau {
  apiKey: string
  /** Padrão: `https://api.whatsmiau.dev`. Com ou sem `/v2` no fim. */
  baseUrl?: string
  /** Para testes: substitui o `fetch` global. */
  fetch?: typeof fetch
  /** Tempo máximo de cada chamada. Padrão: 20 s (a presença soma a própria duração). */
  tempoLimiteMs?: number
}

type Registro = Record<string, unknown>

function registro(valor: unknown): Registro {
  return valor && typeof valor === 'object' && !Array.isArray(valor) ? (valor as Registro) : {}
}

function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim().length > 0 ? valor.trim() : null
}

function raizDaApi(baseUrl: string | undefined): string {
  const raiz = (baseUrl?.trim() || 'https://api.whatsmiau.dev').replace(/\/+$/, '')
  return /\/v\d+$/.test(raiz) ? raiz : `${raiz}/v2`
}

/** Nome de instância aceito pelo WhatsMiau: letras, dígitos, `.`, `-`, `_`; até 40 caracteres. */
export function nomeDeInstancia(contaId: string): string {
  const limpo = contaId
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]/g, '')
  if (!/[A-Za-z0-9]/.test(limpo)) throw new Error('Conta sem caracteres válidos para a conexão.')
  return `pj-closer-${limpo}`.slice(0, 40)
}

/** Endereço que recebe os avisos do WhatsMiau no motor. */
export function urlDeAvisos(motorUrl: string, segredo: string): string {
  if (!segredo) throw new Error('WHATSMIAU_WEBHOOK_SECRET não configurado.')
  return `${motorUrl.replace(/\/+$/, '')}/avisos/whatsmiau/${encodeURIComponent(segredo)}`
}

function resumo(corpo: unknown): string {
  if (corpo === null || corpo === undefined) return ''
  const bruto = typeof corpo === 'string' ? corpo : JSON.stringify(corpo)
  return bruto.slice(0, 300)
}

/** O corpo inteiro em texto, sem cortar (para procurar códigos que podem vir no fim). */
function textoCompleto(corpo: unknown): string {
  if (corpo === null || corpo === undefined) return ''
  if (typeof corpo === 'string') return corpo
  try {
    return JSON.stringify(corpo)
  } catch {
    return String(corpo)
  }
}

/**
 * Tira o embrulho que o WhatsMiau põe em algumas respostas. Observado na API real (nov/2026) em
 * `POST /chat/whatsappNumbers`: `{"response":"[{\"exists\":true,...}]\n"}`, isto é, um objeto com
 * `response` em texto contendo o JSON do resultado. Regras:
 * - `response` em texto com JSON válido: devolve o JSON lido;
 * - `response` já objeto ou lista: devolve-o;
 * - sem `response`, ou `response` vazio, nulo ou texto que não é JSON: devolve o corpo como veio.
 */
export function desembrulhar(corpo: unknown): unknown {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return corpo
  if (!Object.prototype.hasOwnProperty.call(corpo, 'response')) return corpo
  const interno = (corpo as Registro).response
  if (typeof interno === 'string') {
    const limpo = interno.trim()
    if (!limpo) return corpo
    try {
      return JSON.parse(limpo) as unknown
    } catch {
      return corpo
    }
  }
  return interno && typeof interno === 'object' ? interno : corpo
}

/** Traduz a resposta de erro do WhatsMiau num `ErroDoProvedor`. */
export function erroDaResposta(status: number, corpo: unknown, operacao: string): ErroDoProvedor {
  const detalhe = resumo(corpo)
  // O embrulho em texto escapa as aspas (`\"exists\"`): procura também no conteúdo desembrulhado.
  const interno = desembrulhar(corpo)
  const minusculo = (interno === corpo ? detalhe : `${detalhe} ${resumo(interno)}`).toLowerCase()
  const erro = (codigo: CodigoDeErroDoProvedor, tentarDeNovo: boolean, explicacao: string) =>
    new ErroDoProvedor(
      codigo,
      `WhatsMiau (${operacao}): ${explicacao} [${status}]${detalhe ? ` ${detalhe}` : ''}`,
      tentarDeNovo,
      status,
    )

  // Limite do plano ao criar conexão: o formato exato da recusa do WhatsMiau não está documentado,
  // então vale qualquer resposta de criação que fale em limite, cota ou plano.
  if (
    operacao === 'criar conexão' &&
    /limit|limite|quota|cota|exceed|excede|maximum|m[aá]ximo|\bplan\b|\bplano\b|upgrade/.test(
      minusculo,
    )
  )
    return erro('limite_de_conexoes', false, 'limite de conexões do plano atingido')
  if (status === 401 || status === 403) return erro('nao_autorizado', false, 'chave recusada')
  if (status === 423) return erro('nao_autorizado', false, 'conexão suspensa no provedor')
  if (status === 404) return erro('conexao_inexistente', false, 'conexão não encontrada')
  if (status === 429) return erro('limite_de_taxa', true, 'limite de chamadas atingido')
  // Erro 463 do WhatsApp, observado em produção (nov/2026) num chip novo, com a conexão aberta:
  // `HTTP 500 {"error":"whatsmiau error: {\"error\":{},...,\"errorMessage\":\"server returned
  // error 463\"}\n"}`. Procura no corpo inteiro (o embrulho em texto pode passar do resumo).
  if (/\berror\W{0,3}463\b/i.test(textoCompleto(corpo)))
    return erro(
      'restricao_de_envio',
      false,
      'o WhatsApp recusou o envio (erro 463: número impedido de iniciar conversas agora)',
    )
  if (
    /connection closed|not connected|disconnected|instance.*(closed|close)|conex[aã]o fechada/.test(
      minusculo,
    )
  )
    return erro('conexao_fechada', false, 'conexão fechada')
  if (
    status === 400 &&
    /"exists"\s*:\s*false|not.*whatsapp|invalid.*(number|jid)|n[uú]mero inv[aá]lido/.test(minusculo)
  )
    return erro('numero_invalido', false, 'número sem WhatsApp ou inválido')
  if (status === 408 || status >= 500) return erro('indisponivel', true, 'provedor indisponível')
  return erro('desconhecido', false, 'resposta inesperada')
}

/**
 * Valor do campo `number` do WhatsMiau para um destino, ou `null` se o destino não serve.
 * - telefone: só dígitos (10 a 15);
 * - JID de pessoa (`...@s.whatsapp.net`): o telefone dele, só dígitos, como a documentação pede;
 * - código opaco (`...@lid`): vai inteiro, sem o sufixo de aparelho (`123:4@lid` vira `123@lid`).
 *   A documentação do `sendText` só descreve telefone; o `@lid` segue a convenção do WhatsMiau de
 *   aceitar o JID completo no lugar do número (validar com o número de teste no marco A).
 */
export function numeroDoDestino(destino: DestinoDoEnvio): string | null {
  if ('telefone' in destino) {
    const numero = soDigitos(destino.telefone)
    return /^\d{10,15}$/.test(numero) ? numero : null
  }
  const jid = destino.jid.trim()
  if (!jid.includes('@') || ehConversaIgnorada(jid)) return null
  if (ehLid(jid)) {
    const codigo = soDigitos(jid)
    return /^\d{5,25}$/.test(codigo) ? `${codigo}@lid` : null
  }
  if (/@(s\.whatsapp\.net|c\.us)$/.test(jid)) return telefoneDoJid(jid)
  return null
}

function descreverDestino(destino: DestinoDoEnvio): string {
  return 'telefone' in destino ? destino.telefone : destino.jid
}

function tirarPrefixoDataUri(valor: string): string {
  const separador = valor.indexOf('base64,')
  return separador >= 0 ? valor.slice(separador + 'base64,'.length) : valor
}

function base64ParaBytes(valor: string): ArrayBuffer {
  const binario = atob(tirarPrefixoDataUri(valor).replace(/\s/g, ''))
  const bytes = new Uint8Array(binario.length)
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i)
  return bytes.buffer
}

function mimeDoDataUri(valor: string): string | null {
  const achado = /^data:([^;,]+)[;,]/.exec(valor)
  return achado ? achado[1] : null
}

export class ProvedorWhatsmiau implements ProvedorWhatsApp {
  readonly nome = 'whatsmiau' as const
  private readonly raiz: string
  private readonly buscar: typeof fetch
  private readonly tempoLimiteMs: number

  constructor(private readonly config: ConfigDoWhatsmiau) {
    if (!config.apiKey) throw new Error('WHATSMIAU_API_KEY não configurada.')
    this.raiz = raizDaApi(config.baseUrl)
    this.buscar = config.fetch ?? ((...args) => fetch(...args))
    this.tempoLimiteMs = config.tempoLimiteMs ?? TEMPO_LIMITE_PADRAO_MS
  }

  private async chamar(
    operacao: string,
    metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
    caminho: string,
    corpo?: unknown,
    opcoes: { aceitar?: number[]; tempoExtraMs?: number } = {},
  ): Promise<{ status: number; corpo: unknown }> {
    let resposta: Response
    try {
      resposta = await this.buscar(`${this.raiz}${caminho}`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', apikey: this.config.apiKey },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(this.tempoLimiteMs + (opcoes.tempoExtraMs ?? 0)),
      })
    } catch (falha) {
      const motivo = falha instanceof Error ? falha.message : String(falha)
      throw new ErroDoProvedor(
        'indisponivel',
        `WhatsMiau (${operacao}): sem resposta (${motivo})`,
        true,
      )
    }
    const bruto = await resposta.text()
    let lido: unknown = null
    if (bruto) {
      try {
        lido = JSON.parse(bruto) as unknown
      } catch {
        lido = bruto
      }
    }
    if (!resposta.ok && !opcoes.aceitar?.includes(resposta.status)) {
      throw erroDaResposta(resposta.status, lido, operacao)
    }
    // Ponto único de leitura: toda resposta aceita passa pelo desembrulho.
    return { status: resposta.status, corpo: desembrulhar(lido) }
  }

  private caminho(acao: string, instancia: string): string {
    if (!instancia) throw new Error('Instância vazia.')
    return `${acao}/${encodeURIComponent(instancia)}`
  }

  /**
   * Cria a conexão como a prova técnica (T00) fazia: só com `instanceName`. Hipótese a confirmar em
   * produção (nov/2026): criada com `syncFullHistory`, `alwaysOnline`, `readMessages`, `saveMedia`,
   * `rejectCall` e `webhook` no mesmo pedido, o aparelho aparecia no celular como "Google Chrome",
   * sem opção de nome, e a conexão caía sozinha (aparelho removido, erro 463 no envio). Com só o
   * nome, o celular pedia um nome para o aparelho. O candidato principal é `syncFullHistory`, que
   * só existe na criação. Por isso, depois de criar:
   * - os avisos vão por `configurarAvisos` (`POST /webhook/set`), como na T00;
   * - ignorar grupos vai por `PUT /instance/update` (`groupsIgnore`), a rota de comportamento da
   *   documentação. `saveMedia` fica no padrão do provedor (ligado); os demais, idem.
   */
  async criarConexao(entrada: { instancia: string; urlDeAvisos: string }): Promise<void> {
    const { status, corpo } = await this.chamar(
      'criar conexão',
      'POST',
      '/instance/create',
      { instanceName: entrada.instancia },
      // Já existir não é erro: a conexão é uma por conta e a criação pode ser repetida.
      { aceitar: [400, 403, 409] },
    )
    if (status === 400 || status === 403) {
      const detalhe = resumo(corpo).toLowerCase()
      if (!/already|exist|j[aá] existe|in use|em uso|duplicat/.test(detalhe)) {
        throw erroDaResposta(status, corpo, 'criar conexão')
      }
    }
    // Sempre reaponta os avisos: cobre a conexão que já existia com outro endereço.
    await this.configurarAvisos(entrada.instancia, entrada.urlDeAvisos)
    await this.ignorarGrupos(entrada.instancia)
  }

  /**
   * Liga `groupsIgnore` pela rota de comportamento (`PUT /instance/update/:nome`). Não impede a
   * conexão se falhar: o PJ Closer já descarta avisos de grupo na normalização.
   */
  private async ignorarGrupos(instancia: string): Promise<void> {
    try {
      await this.chamar('ignorar grupos', 'PUT', this.caminho('/instance/update', instancia), {
        groupsIgnore: true,
      })
    } catch (falha) {
      console.warn('whatsmiau: não foi possível ligar "ignorar grupos" na conexão', {
        erro: falha instanceof Error ? falha.message.slice(0, 300) : String(falha),
      })
    }
  }

  /** Aponta os avisos da conexão para `url` com os eventos que o PJ Closer trata. */
  async configurarAvisos(instancia: string, url: string): Promise<void> {
    await this.chamar('configurar avisos', 'POST', this.caminho('/webhook/set', instancia), {
      webhook: { enabled: true, url, events: [...EVENTOS_DE_AVISO], base64: false },
    })
  }

  async removerConexao(instancia: string): Promise<void> {
    // 404: já não existe. 409: a remoção já está em andamento no provedor.
    await this.chamar(
      'remover conexão',
      'DELETE',
      this.caminho('/instance/delete', instancia),
      undefined,
      { aceitar: [404, 409] },
    )
  }

  /**
   * Com `numero` (só dígitos, com DDI), o WhatsMiau também pede ao WhatsApp o código de pareamento
   * (`pairingCode`), para quem conecta pelo próprio celular e não tem como ler o QR code. Trocar de
   * um jeito para o outro derruba a tentativa em andamento no provedor: quem pede com número segue
   * pedindo com número.
   */
  async obterQr(instancia: string, opcoes?: { numero?: string }): Promise<QrDaConexao | null> {
    const numero = opcoes?.numero
    const { status, corpo } = await this.chamar(
      'obter QR',
      'GET',
      this.caminho('/instance/connect', instancia) +
        (numero ? `?number=${encodeURIComponent(numero)}` : ''),
      undefined,
      { aceitar: [204] },
    )
    if (status === 204) return null
    const dados = registro(corpo)
    const mensagem = texto(dados.message)?.toLowerCase() ?? ''
    if (dados.connected === true || mensagem.includes('already connected')) return null
    const imagem =
      texto(dados.base64) ?? texto(registro(dados.qrcode).base64) ?? texto(dados.qr_base64)
    // Logo depois de criar (ou reconectar) a conexão, o WhatsMiau responde sem imagem e pede para
    // esperar: `{"connected":false,"message":"waiting for QR code generation"}` ou `"waiting for
    // saved session connection"` (observados em produção, nov/2026). Não é falha: o QR vem depois.
    const codigo = texto(dados.pairingCode) ?? null
    const falha = texto(dados.pairingError)
    const doCodigo: Pick<QrDaConexao, 'codigo' | 'falhaDoCodigo'> = numero
      ? {
          codigo,
          ...(falha
            ? { falhaDoCodigo: falha === 'invalid_number' ? 'numero_invalido' : 'indisponivel' }
            : {}),
        }
      : {}
    if (!imagem && dados.connected === false && mensagem.startsWith('waiting')) {
      return { imagem: null, ...doCodigo }
    }
    // Com número, a resposta pode trazer só o código (ou só a recusa dele), sem a imagem.
    if (!imagem && numero && (codigo || falha)) return { imagem: null, ...doCodigo }
    if (!imagem) {
      throw new ErroDoProvedor(
        'desconhecido',
        `WhatsMiau (obter QR): resposta sem QR ${resumo(corpo)}`,
        true,
        status,
      )
    }
    return {
      imagem: imagem.startsWith('data:') ? imagem : `data:image/png;base64,${imagem}`,
      ...doCodigo,
    }
  }

  async estadoDaConexao(instancia: string): Promise<SituacaoDaConexao> {
    const { status, corpo } = await this.chamar(
      'estado da conexão',
      'GET',
      this.caminho('/instance/connectionState', instancia),
      undefined,
      { aceitar: [404] },
    )
    if (status === 404) return { estado: 'inexistente', numero: null }
    // Formato real: `{ id, instance: { instanceName, state }, state: "open" }`, sem o número
    // conectado. O número só chega no aviso `connection.update` (`wuid`); os campos abaixo ficam
    // para o caso de o provedor passar a informá-lo aqui.
    const dados = registro(corpo)
    const instanciaInformada = registro(dados.instance)
    const estado =
      estadoDoProvedor(dados.state) ?? estadoDoProvedor(instanciaInformada.state) ?? 'desconectada'
    const numero =
      estado === 'conectada'
        ? (telefoneDoJid(texto(dados.wuid)) ??
          telefoneDoJid(texto(dados.owner)) ??
          telefoneDoJid(texto(instanciaInformada.wuid)) ??
          telefoneDoJid(texto(instanciaInformada.owner)) ??
          telefoneDoJid(texto(dados.number)))
        : null
    // Conexão suspensa (cobrança, administração) vem como `closed` com `suspended: true`.
    return { estado: dados.suspended === true ? 'desconectada' : estado, numero }
  }

  async enviarTexto(
    instancia: string,
    envio: { para: DestinoDoEnvio; texto: string },
  ): Promise<EnvioAceito> {
    const numero = numeroDoDestino(envio.para)
    if (!numero) {
      throw new ErroDoProvedor(
        'numero_invalido',
        `Destino inválido para envio: ${descreverDestino(envio.para)}`,
        false,
      )
    }
    if (!envio.texto.trim()) throw new Error('Texto vazio.')
    const { corpo } = await this.chamar(
      'enviar texto',
      'POST',
      this.caminho('/message/sendText', instancia),
      { number: numero, text: envio.texto },
    )
    // Formato real: `{ key: { fromMe, id, remoteJid }, message, messageTimestamp, status: "sent", ... }`.
    const dados = registro(corpo)
    const id =
      texto(registro(dados.key).id) ??
      texto(dados.id) ??
      texto(dados.messageId) ??
      texto(registro(dados.data).id) ??
      texto(registro(registro(dados.data).key).id)
    return { idProvedor: id }
  }

  /** Nunca lança: a falha da presença não pode impedir o envio que vem depois. */
  async enviarPresenca(
    instancia: string,
    envio: { para: DestinoDoEnvio; presenca: 'digitando' | 'parado'; duracaoMs?: number },
  ): Promise<void> {
    const numero = numeroDoDestino(envio.para)
    if (!numero) return
    const duracao = Math.max(0, Math.min(envio.duracaoMs ?? 0, ATRASO_MAXIMO_MS))
    try {
      await this.chamar(
        'presença',
        'POST',
        this.caminho('/chat/sendPresence', instancia),
        {
          number: numero,
          presence: envio.presenca === 'digitando' ? 'composing' : 'available',
          ...(envio.presenca === 'digitando' ? { type: 'text' } : {}),
          ...(duracao > 0 ? { delay: duracao } : {}),
        },
        // O provedor só responde depois da duração pedida.
        { tempoExtraMs: duracao },
      )
    } catch {
      // ignorada de propósito
    }
  }

  async verificarNumeros(instancia: string, numeros: string[]): Promise<NumeroVerificado[]> {
    if (numeros.length === 0) return []
    const pedidos = numeros.map((numero) => soDigitos(numero))
    const unicos = [...new Set(pedidos.filter((numero) => numero.length >= 8))]
    const encontrados: { numero: string | null; jid: string | null; existe: boolean }[] = []

    if (unicos.length > 0) {
      const { corpo } = await this.chamar(
        'verificar números',
        'POST',
        this.caminho('/chat/whatsappNumbers', instancia),
        { numbers: unicos },
      )
      // Formato real (já desembrulhado por `chamar`): lista de
      // `{ exists, jid: "55...@s.whatsapp.net", lid: "...@lid", number: "55..." }`.
      const dados = registro(corpo)
      const lista = Array.isArray(corpo)
        ? corpo
        : [dados.numbers, dados.data, dados.result].find((valor) => Array.isArray(valor))
      if (!Array.isArray(lista)) {
        // Sem lista reconhecível, marcar todos como "sem WhatsApp" envenenaria o cache de
        // verificações: falha e deixa para outra vez.
        throw new ErroDoProvedor(
          'desconhecido',
          `WhatsMiau (verificar números): resposta sem lista ${resumo(corpo)}`,
          true,
        )
      }
      for (const item of lista as unknown[]) {
        const linha = registro(item)
        // Sem o JID de telefone, o código opaco (`@lid`) ainda serve para responder ao contato.
        const jid = texto(linha.jid) ?? texto(linha.wuid) ?? texto(linha.lid)
        const numero = texto(linha.number) ?? texto(linha.phone) ?? telefoneDoJid(jid)
        const existe = linha.exists ?? linha.onWhatsapp ?? linha.isValid ?? linha.valid
        encontrados.push({
          numero: numero ? soDigitos(numero) : null,
          jid,
          existe: existe === true,
        })
      }
    }

    return pedidos.map((numero) => {
      const exato = encontrados.find((achado) => achado.numero === numero)
      const parecido =
        exato ??
        encontrados.find(
          (achado) =>
            (achado.numero !== null && mesmoNumero(achado.numero, numero)) ||
            (achado.jid !== null && !ehLid(achado.jid) && mesmoNumero(achado.jid, numero)),
        )
      const temWhatsApp = parecido?.existe === true
      return { numero, temWhatsApp, jid: temWhatsApp ? (parecido?.jid ?? null) : null }
    })
  }

  normalizarAviso(corpo: unknown) {
    return normalizarAviso(corpo)
  }

  /**
   * Baixa a mídia de um aviso. Ordem: o conteúdo que veio no próprio aviso (`base64`), o endereço
   * público `mediaUrl` que o WhatsMiau manda nos avisos e, por último, a rota de compatibilidade com
   * o Evolution (`/chat/getBase64FromMediaMessage`), que a documentação do WhatsMiau não descreve.
   */
  async baixarMidia(instancia: string, midia: ReferenciaDeMidia): Promise<MidiaBaixada> {
    const dados = midia.dados ?? {}
    const embutido = texto(dados.base64)
    if (embutido) {
      return {
        bytes: base64ParaBytes(embutido),
        tipoMime: midia.tipoMime ?? mimeDoDataUri(embutido) ?? 'application/octet-stream',
      }
    }

    const url = texto(dados.url)
    if (url && /^https:\/\//i.test(url)) {
      // A chave só vai junto quando o endereço é do próprio WhatsMiau.
      const mesmaOrigem = new URL(url).origin === new URL(this.raiz).origin
      let resposta: Response | null = null
      try {
        resposta = await this.buscar(url, {
          method: 'GET',
          headers: mesmaOrigem ? { apikey: this.config.apiKey } : {},
          signal: AbortSignal.timeout(this.tempoLimiteMs),
        })
      } catch {
        resposta = null
      }
      if (resposta?.ok) {
        const tipo = resposta.headers.get('content-type')
        return {
          bytes: await resposta.arrayBuffer(),
          tipoMime: midia.tipoMime ?? tipo ?? 'application/octet-stream',
        }
      }
    }

    const chave = registro(dados.chave)
    const { corpo } = await this.chamar(
      'baixar mídia',
      'POST',
      this.caminho('/chat/getBase64FromMediaMessage', instancia),
      {
        message: { key: { ...chave, id: texto(chave.id) ?? midia.idMensagem } },
        convertToMp4: false,
      },
    )
    const resposta = registro(corpo)
    const base64 = texto(resposta.base64) ?? (typeof corpo === 'string' ? texto(corpo) : null)
    if (!base64) {
      throw new ErroDoProvedor(
        'desconhecido',
        `WhatsMiau (baixar mídia): resposta sem conteúdo ${resumo(corpo)}`,
        false,
      )
    }
    return {
      bytes: base64ParaBytes(base64),
      tipoMime:
        midia.tipoMime ??
        texto(resposta.mimetype) ??
        mimeDoDataUri(base64) ??
        'application/octet-stream',
    }
  }
}

export function criarProvedorWhatsmiau(config: ConfigDoWhatsmiau): ProvedorWhatsmiau {
  return new ProvedorWhatsmiau(config)
}

/** Provedor a partir das variáveis do Worker (`WHATSMIAU_API_KEY`, `WHATSMIAU_BASE_URL`). */
export function provedorDoAmbiente(ambiente: {
  WHATSMIAU_API_KEY: string
  WHATSMIAU_BASE_URL?: string
}): ProvedorWhatsmiau {
  return new ProvedorWhatsmiau({
    apiKey: ambiente.WHATSMIAU_API_KEY,
    baseUrl: ambiente.WHATSMIAU_BASE_URL,
  })
}
