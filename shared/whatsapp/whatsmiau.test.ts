// Testes do provedor com respostas simuladas: nenhuma chamada sai para o WhatsMiau de verdade.
import { describe, expect, it } from 'vitest'
import { ErroDoProvedor } from '../contratos/whatsapp'
import { destinoDoContato } from '../contratos/whatsapp'
import {
  ProvedorWhatsmiau,
  desembrulhar,
  erroDaResposta,
  nomeDeInstancia,
  numeroDoDestino,
  provedorDoAmbiente,
  urlDeAvisos,
} from './whatsmiau'

interface Chamada {
  url: string
  metodo: string
  cabecalhos: Record<string, string>
  corpo: unknown
}

type Resposta = { status?: number; corpo?: unknown; tipo?: string } | Error

/** `fetch` falso: devolve as respostas na ordem e registra as chamadas. */
function simulado(...respostas: Resposta[]) {
  const chamadas: Chamada[] = []
  const fila = [...respostas]
  const buscar = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    chamadas.push({
      url: String(entrada),
      metodo: init?.method ?? 'GET',
      cabecalhos: (init?.headers ?? {}) as Record<string, string>,
      corpo: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    const proxima = fila.shift() ?? { status: 200, corpo: {} }
    if (proxima instanceof Error) throw proxima
    const status = proxima.status ?? 200
    const corpo =
      proxima.corpo === undefined || status === 204
        ? null
        : typeof proxima.corpo === 'string'
          ? proxima.corpo
          : JSON.stringify(proxima.corpo)
    return new Response(corpo, {
      status,
      headers: proxima.tipo ? { 'content-type': proxima.tipo } : {},
    })
  }) as typeof fetch
  const provedor = new ProvedorWhatsmiau({
    apiKey: 'chave-falsa',
    baseUrl: 'https://api.whatsmiau.teste',
    fetch: buscar,
  })
  return { provedor, chamadas }
}

async function falhaDe(promessa: Promise<unknown>): Promise<ErroDoProvedor> {
  try {
    await promessa
  } catch (erro) {
    if (erro instanceof ErroDoProvedor) return erro
    throw erro
  }
  throw new Error('era esperado um erro')
}

describe('configuração', () => {
  it('monta a raiz com /v2 e manda a chave no cabeçalho apikey', async () => {
    const { provedor, chamadas } = simulado({ corpo: { id: 'x', state: 'open' } })
    await provedor.estadoDaConexao('pj-closer-a')
    expect(chamadas[0].url).toBe(
      'https://api.whatsmiau.teste/v2/instance/connectionState/pj-closer-a',
    )
    expect(chamadas[0].cabecalhos.apikey).toBe('chave-falsa')
  })

  it('não duplica /v2 e falha sem chave', () => {
    expect(
      () => new ProvedorWhatsmiau({ apiKey: '', baseUrl: 'https://api.whatsmiau.teste' }),
    ).toThrow(/WHATSMIAU_API_KEY/)
    const provedor = provedorDoAmbiente({
      WHATSMIAU_API_KEY: 'k',
      WHATSMIAU_BASE_URL: 'https://api.whatsmiau.teste/v2/',
    })
    expect(provedor.nome).toBe('whatsmiau')
  })

  it('nome da instância e endereço dos avisos', () => {
    expect(nomeDeInstancia('abcDEF123')).toBe('pj-closer-abcDEF123')
    expect(nomeDeInstancia('a'.repeat(60))).toHaveLength(40)
    expect(nomeDeInstancia('ção é/x')).toBe('pj-closer-caoex')
    expect(() => nomeDeInstancia('///')).toThrow()
    expect(urlDeAvisos('https://motor.teste/', 's3gr3do')).toBe(
      'https://motor.teste/avisos/whatsmiau/s3gr3do',
    )
    expect(() => urlDeAvisos('https://motor.teste', '')).toThrow(/WHATSMIAU_WEBHOOK_SECRET/)
  })
})

describe('criar e remover conexão', () => {
  it('cria só com o nome (como a T00), aponta os avisos e liga "ignorar grupos" depois', async () => {
    const { provedor, chamadas } = simulado(
      { corpo: { id: 'pj-closer-a', state: 'connecting' } },
      {},
      {},
    )
    await provedor.criarConexao({ instancia: 'pj-closer-a', urlDeAvisos: 'https://motor/avisos' })
    expect(chamadas.map((c) => `${c.metodo} ${c.url}`)).toEqual([
      'POST https://api.whatsmiau.teste/v2/instance/create',
      'POST https://api.whatsmiau.teste/v2/webhook/set/pj-closer-a',
      'PUT https://api.whatsmiau.teste/v2/instance/update/pj-closer-a',
    ])
    // Nada além do nome na criação: os demais parâmetros podem mudar o tipo de aparelho.
    expect(chamadas[0].corpo).toEqual({ instanceName: 'pj-closer-a' })
    expect(chamadas[2].corpo).toEqual({ groupsIgnore: true })
    expect(chamadas[1].corpo).toEqual({
      webhook: {
        enabled: true,
        url: 'https://motor/avisos',
        events: ['messages.upsert', 'connection.update'],
        base64: false,
      },
    })
  })

  it('não falha se a conexão já existe', async () => {
    for (const resposta of [
      { status: 409, corpo: { error: 'conflict' } },
      { status: 400, corpo: { message: 'Instance already exists' } },
      { status: 403, corpo: { response: { message: ['This name is already in use'] } } },
    ]) {
      const { provedor, chamadas } = simulado(resposta, {}, {})
      await provedor.criarConexao({ instancia: 'pj-closer-a', urlDeAvisos: 'https://motor/avisos' })
      expect(chamadas).toHaveLength(3)
    }
  })

  it('falha ao ligar "ignorar grupos" não impede a conexão', async () => {
    const { provedor, chamadas } = simulado({}, {}, { status: 500, corpo: 'erro interno' })
    await expect(
      provedor.criarConexao({ instancia: 'pj-closer-a', urlDeAvisos: 'https://motor/avisos' }),
    ).resolves.toBeUndefined()
    expect(chamadas).toHaveLength(3)
  })

  it('configurar os avisos sempre manda os dois eventos de que o PJ Closer precisa', async () => {
    const { provedor, chamadas } = simulado({})
    await provedor.configurarAvisos('pj-closer-a', 'https://motor/avisos')
    expect((chamadas[0].corpo as { webhook: { events: string[] } }).webhook.events).toEqual([
      'messages.upsert',
      'connection.update',
    ])
  })

  it('outros erros na criação sobem', async () => {
    const { provedor } = simulado({ status: 400, corpo: { message: 'instanceName inválido' } })
    const erro = await falhaDe(
      provedor.criarConexao({ instancia: 'pj-closer-a', urlDeAvisos: 'https://motor/avisos' }),
    )
    expect(erro.codigo).toBe('desconhecido')
    expect(erro.status).toBe(400)
  })

  it('remove, sem falhar se não existe ou se já está sendo removida', async () => {
    const { provedor, chamadas } = simulado({}, { status: 404 }, { status: 409 })
    await provedor.removerConexao('pj-closer-a')
    await provedor.removerConexao('pj-closer-a')
    await provedor.removerConexao('pj-closer-a')
    expect(chamadas[0]).toMatchObject({
      metodo: 'DELETE',
      url: 'https://api.whatsmiau.teste/v2/instance/delete/pj-closer-a',
    })
  })

  it('remoção não confirmada pelo provedor pode ser repetida', async () => {
    const { provedor } = simulado({ status: 502, corpo: 'core não confirmou' })
    const erro = await falhaDe(provedor.removerConexao('pj-closer-a'))
    expect(erro).toMatchObject({ codigo: 'indisponivel', tentarDeNovo: true })
  })
})

describe('QR e estado', () => {
  it('devolve o QR como data URI', async () => {
    const { provedor, chamadas } = simulado(
      { corpo: { id: 'pj-closer-a', connected: false, base64: 'data:image/png;base64,QUJD' } },
      { corpo: { connected: false, base64: 'QUJD' } },
    )
    expect(await provedor.obterQr('pj-closer-a')).toEqual({ imagem: 'data:image/png;base64,QUJD' })
    expect(await provedor.obterQr('pj-closer-a')).toEqual({ imagem: 'data:image/png;base64,QUJD' })
    expect(chamadas[0].url).toBe('https://api.whatsmiau.teste/v2/instance/connect/pj-closer-a')
  })

  it('com o número, pede e devolve o código de pareamento', async () => {
    const { provedor, chamadas } = simulado(
      { corpo: { connected: false, base64: 'QUJD', pairingCode: 'ABCD-1234' } },
      { corpo: { connected: false, pairingError: 'invalid_number' } },
      { corpo: { connected: false, base64: 'QUJD' } },
    )
    expect(await provedor.obterQr('a', { numero: '5511988887777' })).toEqual({
      imagem: 'data:image/png;base64,QUJD',
      codigo: 'ABCD-1234',
    })
    expect(chamadas[0].url).toBe(
      'https://api.whatsmiau.teste/v2/instance/connect/a?number=5511988887777',
    )
    expect(await provedor.obterQr('a', { numero: '551' })).toEqual({
      imagem: null,
      codigo: null,
      falhaDoCodigo: 'numero_invalido',
    })
    // O código só vem na chamada que o gerou: nas seguintes, a resposta é a do QR.
    expect(await provedor.obterQr('a', { numero: '5511988887777' })).toEqual({
      imagem: 'data:image/png;base64,QUJD',
      codigo: null,
    })
  })

  it('conexão já aberta não tem QR', async () => {
    const { provedor } = simulado({ corpo: { connected: true } }, { status: 204 })
    expect(await provedor.obterQr('pj-closer-a')).toBeNull()
    expect(await provedor.obterQr('pj-closer-a')).toBeNull()
  })

  it('QR ainda em preparo no provedor: imagem vazia, sem erro', async () => {
    const { provedor } = simulado(
      { corpo: { connected: false, message: 'waiting for QR code generation' } },
      { corpo: { connected: false, message: 'waiting for saved session connection' } },
    )
    expect(await provedor.obterQr('a')).toEqual({ imagem: null })
    expect(await provedor.obterQr('a')).toEqual({ imagem: null })
  })

  it('erros do QR: suspensa, inexistente e resposta sem imagem', async () => {
    const { provedor } = simulado(
      { status: 423, corpo: { error: 'suspended', suspension_reason: 'billing' } },
      { status: 404, corpo: { error: 'not found' } },
      { corpo: { connected: false } },
    )
    expect(await falhaDe(provedor.obterQr('a'))).toMatchObject({
      codigo: 'nao_autorizado',
      tentarDeNovo: false,
    })
    expect(await falhaDe(provedor.obterQr('a'))).toMatchObject({ codigo: 'conexao_inexistente' })
    expect(await falhaDe(provedor.obterQr('a'))).toMatchObject({
      codigo: 'desconhecido',
      tentarDeNovo: true,
    })
  })

  it('traduz os estados da conexão', async () => {
    const { provedor } = simulado(
      { corpo: { id: 'a', state: 'open', wuid: '5511888880000@s.whatsapp.net' } },
      { corpo: { id: 'a', state: 'closed' } },
      { corpo: { id: 'a', instance: { instanceName: 'a', state: 'connecting' } } },
      { corpo: { id: 'a', state: 'qr-code' } },
      { status: 404, corpo: { error: 'not found' } },
      { corpo: { id: 'a', state: 'closed', suspended: true, suspension_reason: 'billing' } },
      { corpo: { id: 'a', state: 'open' } },
    )
    expect(await provedor.estadoDaConexao('a')).toEqual({
      estado: 'conectada',
      numero: '5511888880000',
    })
    expect(await provedor.estadoDaConexao('a')).toEqual({ estado: 'desconectada', numero: null })
    expect(await provedor.estadoDaConexao('a')).toEqual({ estado: 'conectando', numero: null })
    expect(await provedor.estadoDaConexao('a')).toEqual({ estado: 'aguardando_qr', numero: null })
    expect(await provedor.estadoDaConexao('a')).toEqual({ estado: 'inexistente', numero: null })
    expect(await provedor.estadoDaConexao('a')).toEqual({ estado: 'desconectada', numero: null })
    expect(await provedor.estadoDaConexao('a')).toEqual({ estado: 'conectada', numero: null })
  })
})

describe('envio de texto', () => {
  it('envia só dígitos e devolve o identificador da mensagem', async () => {
    const { provedor, chamadas } = simulado(
      { corpo: { key: { id: 'ID1', remoteJid: '5511999990000@s.whatsapp.net', fromMe: true } } },
      { corpo: { messageId: 'ID2' } },
      { corpo: { ok: true } },
    )
    expect(
      await provedor.enviarTexto('pj-closer-a', {
        para: { telefone: '+55 11 99999-0000' },
        texto: 'Olá!',
      }),
    ).toEqual({ idProvedor: 'ID1' })
    expect(chamadas[0]).toMatchObject({
      metodo: 'POST',
      url: 'https://api.whatsmiau.teste/v2/message/sendText/pj-closer-a',
      corpo: { number: '5511999990000', text: 'Olá!' },
    })
    expect(
      await provedor.enviarTexto('a', { para: { telefone: '5511999990000' }, texto: 'x' }),
    ).toEqual({
      idProvedor: 'ID2',
    })
    expect(
      await provedor.enviarTexto('a', { para: { telefone: '5511999990000' }, texto: 'x' }),
    ).toEqual({
      idProvedor: null,
    })
  })

  it('recusa número inválido e texto vazio sem chamar o provedor', async () => {
    const { provedor, chamadas } = simulado()
    expect(
      await falhaDe(provedor.enviarTexto('a', { para: { telefone: '123' }, texto: 'x' })),
    ).toMatchObject({
      codigo: 'numero_invalido',
      tentarDeNovo: false,
    })
    await expect(
      provedor.enviarTexto('a', { para: { telefone: '5511999990000' }, texto: '  ' }),
    ).rejects.toThrow(/vazio/)
    expect(chamadas).toHaveLength(0)
  })

  it('responde a contato sem telefone pelo código @lid, como veio no aviso', async () => {
    const { provedor, chamadas } = simulado(
      { corpo: { key: { id: 'ID-LID', remoteJid: '123456789012345@lid', fromMe: true } } },
      { corpo: { key: { id: 'ID-JID' } } },
    )
    expect(
      await provedor.enviarTexto('a', { para: { jid: '123456789012345@lid' }, texto: 'Oi!' }),
    ).toEqual({ idProvedor: 'ID-LID' })
    expect(chamadas[0]).toMatchObject({
      url: 'https://api.whatsmiau.teste/v2/message/sendText/a',
      corpo: { number: '123456789012345@lid', text: 'Oi!' },
    })
    // JID de pessoa vira o telefone, só dígitos
    await provedor.enviarTexto('a', {
      para: { jid: '5511999990000:7@s.whatsapp.net' },
      texto: 'x',
    })
    expect(chamadas[1].corpo).toEqual({ number: '5511999990000', text: 'x' })
  })

  it('recusa grupo, lista de transmissão e JID estranho sem chamar o provedor', async () => {
    const { provedor, chamadas } = simulado()
    for (const jid of ['120363000000000000@g.us', 'status@broadcast', 'abc@lid', 'sem-arroba']) {
      expect(await falhaDe(provedor.enviarTexto('a', { para: { jid }, texto: 'x' }))).toMatchObject(
        { codigo: 'numero_invalido', tentarDeNovo: false },
      )
    }
    expect(chamadas).toHaveLength(0)
  })

  it('destino do contato: telefone quando o aviso trouxe, senão o JID como veio', () => {
    expect(destinoDoContato({ telefone: '5511999990000', jid: '9988@lid' })).toEqual({
      telefone: '5511999990000',
    })
    expect(destinoDoContato({ telefone: null, jid: '9988776655@lid' })).toEqual({
      jid: '9988776655@lid',
    })
    expect(numeroDoDestino({ jid: '9988776655:3@lid' })).toBe('9988776655@lid')
    expect(numeroDoDestino({ telefone: '+55 (11) 99999-0000' })).toBe('5511999990000')
  })

  it('traduz os erros do provedor', async () => {
    const { provedor } = simulado(
      {
        status: 400,
        corpo: {
          status: 400,
          error: 'Bad Request',
          response: { message: [{ exists: false, jid: '5511999990000@s.whatsapp.net' }] },
        },
      },
      { status: 400, corpo: { response: { message: ['Connection Closed'] } } },
      { status: 401, corpo: { error: 'Unauthorized' } },
      { status: 429, corpo: 'devagar' },
      { status: 500, corpo: 'erro interno' },
      new TypeError('falha de rede'),
      { status: 418, corpo: 'bule' },
    )
    const enviar = () =>
      provedor.enviarTexto('a', { para: { telefone: '5511999990000' }, texto: 'x' })
    expect(await falhaDe(enviar())).toMatchObject({ codigo: 'numero_invalido', status: 400 })
    expect(await falhaDe(enviar())).toMatchObject({
      codigo: 'conexao_fechada',
      tentarDeNovo: false,
    })
    expect(await falhaDe(enviar())).toMatchObject({ codigo: 'nao_autorizado', tentarDeNovo: false })
    expect(await falhaDe(enviar())).toMatchObject({ codigo: 'limite_de_taxa', tentarDeNovo: true })
    expect(await falhaDe(enviar())).toMatchObject({ codigo: 'indisponivel', tentarDeNovo: true })
    expect(await falhaDe(enviar())).toMatchObject({ codigo: 'indisponivel', tentarDeNovo: true })
    expect(await falhaDe(enviar())).toMatchObject({ codigo: 'desconhecido', tentarDeNovo: false })
  })

  it('erro 463 do WhatsApp (corpo real de produção) vira restrição de envio, sem nova tentativa', async () => {
    // Corpo exato devolvido pelo WhatsMiau em nov/2026, com a conexão aberta.
    const corpoReal =
      '{"error":"whatsmiau error: {\\"error\\":{},\\"message\\":\\"failed to send text\\",\\"errorMessage\\":\\"server returned error 463\\"}\\n"}'
    const { provedor } = simulado({ status: 500, corpo: corpoReal })
    const erro = await falhaDe(
      provedor.enviarTexto('a', { para: { telefone: '5511999990000' }, texto: 'oi' }),
    )
    expect(erro).toMatchObject({ codigo: 'restricao_de_envio', tentarDeNovo: false, status: 500 })
    expect(erro.message).toContain('463')

    // Já lido como objeto, como texto puro ou com outro status: o mesmo código.
    expect(erroDaResposta(500, JSON.parse(corpoReal), 'enviar texto').codigo).toBe(
      'restricao_de_envio',
    )
    expect(erroDaResposta(400, 'server returned error 463', 'enviar texto').codigo).toBe(
      'restricao_de_envio',
    )
    // Outro número no texto não confunde.
    expect(erroDaResposta(500, { error: 'server returned error 4630' }, 'x').codigo).toBe(
      'indisponivel',
    )
    expect(erroDaResposta(500, { error: 'falhou em 463 ms' }, 'x').codigo).toBe('indisponivel')
  })

  it('reconhece o limite de conexões do plano ao criar conexão', () => {
    // O formato exato da recusa não é documentado: vale falar em limite, cota ou plano.
    for (const [status, corpo] of [
      [403, { error: 'instance limit reached for your plan' }],
      [400, { message: 'Limite de instâncias atingido' }],
      [402, 'quota exceeded'],
      [500, { error: 'maximum number of instances' }],
    ] as const) {
      const erro = erroDaResposta(status, corpo, 'criar conexão')
      expect(erro).toMatchObject({ codigo: 'limite_de_conexoes', tentarDeNovo: false })
    }
    // Fora da criação, o mesmo texto não muda o código de sempre.
    expect(erroDaResposta(429, { error: 'rate limit' }, 'enviar texto').codigo).toBe(
      'limite_de_taxa',
    )
  })

  it('a mensagem de erro não carrega a chave', () => {
    const erro = erroDaResposta(500, { detalhe: 'x' }, 'teste')
    expect(erro.message).not.toContain('chave-falsa')
    expect(erro.message).toContain('teste')
  })
})

describe('presença', () => {
  it('manda "digitando" com a duração e "parado" como disponível', async () => {
    const { provedor, chamadas } = simulado({}, {})
    await provedor.enviarPresenca('a', {
      para: { telefone: '5511999990000' },
      presenca: 'digitando',
      duracaoMs: 3_000,
    })
    await provedor.enviarPresenca('a', {
      para: { telefone: '5511999990000' },
      presenca: 'parado',
      duracaoMs: 999_999,
    })
    expect(chamadas[0]).toMatchObject({
      url: 'https://api.whatsmiau.teste/v2/chat/sendPresence/a',
      corpo: { number: '5511999990000', presence: 'composing', type: 'text', delay: 3_000 },
    })
    expect(chamadas[1].corpo).toEqual({
      number: '5511999990000',
      presence: 'available',
      delay: 110_000,
    })
  })

  it('manda presença para o código @lid e ignora destino inválido', async () => {
    const { provedor, chamadas } = simulado({})
    await provedor.enviarPresenca('a', { para: { jid: '123456789012345@lid' }, presenca: 'parado' })
    await provedor.enviarPresenca('a', { para: { jid: 'x@g.us' }, presenca: 'digitando' })
    expect(chamadas).toHaveLength(1)
    expect(chamadas[0].corpo).toEqual({ number: '123456789012345@lid', presence: 'available' })
  })

  it('nunca lança, mesmo com o provedor fora do ar', async () => {
    const { provedor } = simulado({ status: 500 }, new TypeError('rede'))
    await expect(
      provedor.enviarPresenca('a', { para: { telefone: '5511999990000' }, presenca: 'digitando' }),
    ).resolves.toBeUndefined()
    await expect(
      provedor.enviarPresenca('a', { para: { telefone: '5511999990000' }, presenca: 'digitando' }),
    ).resolves.toBeUndefined()
  })
})

describe('verificação de números em lote', () => {
  it('confere todos numa chamada e devolve um item por número pedido', async () => {
    const { provedor, chamadas } = simulado({
      corpo: [
        { exists: true, jid: '5511999990000@s.whatsapp.net', number: '5511999990000' },
        { exists: false, jid: '5511988880000@s.whatsapp.net', number: '5511988880000' },
        // conta antiga, devolvida sem o nono dígito
        { exists: true, jid: '551177770000@s.whatsapp.net', number: '5511977770000' },
      ],
    })
    const resultado = await provedor.verificarNumeros('pj-closer-a', [
      '5511999990000',
      '5511988880000',
      '5511977770000',
      '5511966660000',
      '5511999990000',
    ])
    expect(chamadas).toHaveLength(1)
    expect(chamadas[0]).toMatchObject({
      url: 'https://api.whatsmiau.teste/v2/chat/whatsappNumbers/pj-closer-a',
      corpo: { numbers: ['5511999990000', '5511988880000', '5511977770000', '5511966660000'] },
    })
    expect(resultado).toEqual([
      { numero: '5511999990000', temWhatsApp: true, jid: '5511999990000@s.whatsapp.net' },
      { numero: '5511988880000', temWhatsApp: false, jid: null },
      { numero: '5511977770000', temWhatsApp: true, jid: '551177770000@s.whatsapp.net' },
      { numero: '5511966660000', temWhatsApp: false, jid: null },
      { numero: '5511999990000', temWhatsApp: true, jid: '5511999990000@s.whatsapp.net' },
    ])
  })

  it('casa pelo jid quando a resposta não traz o número', async () => {
    const { provedor } = simulado({
      corpo: { numbers: [{ exists: true, jid: '5511999990000@s.whatsapp.net' }] },
    })
    expect(await provedor.verificarNumeros('a', ['11999990000'])).toEqual([
      { numero: '11999990000', temWhatsApp: true, jid: '5511999990000@s.whatsapp.net' },
    ])
  })

  it('lista vazia não chama o provedor; erro do provedor sobe', async () => {
    const { provedor, chamadas } = simulado({
      status: 400,
      corpo: { message: 'Connection Closed' },
    })
    expect(await provedor.verificarNumeros('a', [])).toEqual([])
    expect(chamadas).toHaveLength(0)
    expect(await falhaDe(provedor.verificarNumeros('a', ['5511999990000']))).toMatchObject({
      codigo: 'conexao_fechada',
    })
  })
})

// Formatos reais observados na API do WhatsMiau em nov/2026 (dígitos trocados por fictícios).
const LISTA_REAL = [
  {
    exists: true,
    jid: '5511999990000@s.whatsapp.net',
    lid: '123456789012345@lid',
    number: '5511999990000',
  },
  { exists: false, jid: '5511988880000@s.whatsapp.net', number: '5511988880000' },
]

describe('desembrulhar', () => {
  it('lê `response` em texto com JSON, inclusive com quebra de linha no fim', () => {
    expect(desembrulhar({ response: `${JSON.stringify(LISTA_REAL)}\n` })).toEqual(LISTA_REAL)
    expect(desembrulhar({ response: '{"state":"open"}' })).toEqual({ state: 'open' })
  })

  it('usa `response` que já é objeto ou lista', () => {
    expect(desembrulhar({ response: LISTA_REAL })).toEqual(LISTA_REAL)
    expect(desembrulhar({ response: { state: 'open' } })).toEqual({ state: 'open' })
  })

  it('preserva o corpo sem embrulho, com texto inválido, vazio ou nulo', () => {
    const semEmbrulho = { key: { id: 'X' } }
    expect(desembrulhar(semEmbrulho)).toBe(semEmbrulho)
    expect(desembrulhar(LISTA_REAL)).toBe(LISTA_REAL)
    expect(desembrulhar('texto')).toBe('texto')
    expect(desembrulhar(null)).toBeNull()
    for (const corpo of [{ response: 'não é json' }, { response: '  ' }, { response: null }]) {
      expect(desembrulhar(corpo)).toBe(corpo)
    }
  })

  it('o erro embrulhado em texto ainda é reconhecido', () => {
    const corpo = { response: JSON.stringify([{ exists: false, number: '5511999990000' }]) }
    expect(erroDaResposta(400, corpo, 'enviar texto').codigo).toBe('numero_invalido')
  })
})

describe('respostas reais do WhatsMiau', () => {
  const pedidos = ['5511999990000', '5511988880000']
  const esperado = [
    { numero: '5511999990000', temWhatsApp: true, jid: '5511999990000@s.whatsapp.net' },
    { numero: '5511988880000', temWhatsApp: false, jid: null },
  ]

  it('verificação: lista embrulhada em texto (formato de produção)', async () => {
    const { provedor } = simulado({
      corpo: { response: `${JSON.stringify(LISTA_REAL)}\n` },
      tipo: 'application/json',
    })
    expect(await provedor.verificarNumeros('a', pedidos)).toEqual(esperado)
  })

  it('verificação: lista embrulhada em objeto e sem embrulho', async () => {
    for (const corpo of [{ response: LISTA_REAL }, LISTA_REAL]) {
      const { provedor } = simulado({ corpo })
      expect(await provedor.verificarNumeros('a', pedidos)).toEqual(esperado)
    }
  })

  it('verificação: usa o @lid quando não vem o JID de telefone, sem casar número por ele', async () => {
    const { provedor } = simulado({
      corpo: {
        response: JSON.stringify([
          { exists: true, lid: '551199999000012@lid', number: '5511999990000' },
        ]),
      },
    })
    expect(await provedor.verificarNumeros('a', ['5511999990000'])).toEqual([
      { numero: '5511999990000', temWhatsApp: true, jid: '551199999000012@lid' },
    ])
    // sem `number`, o @lid sozinho não identifica o telefone pedido
    const sem = simulado({ corpo: [{ exists: true, lid: '551199999000012@lid' }] })
    expect(await sem.provedor.verificarNumeros('a', ['5511999990000'])).toEqual([
      { numero: '5511999990000', temWhatsApp: false, jid: null },
    ])
  })

  it('verificação: resposta sem lista falha em vez de marcar todos como sem WhatsApp', async () => {
    for (const corpo of [{ response: 'não é json' }, { response: '{"ok":true}' }, {}]) {
      const { provedor } = simulado({ corpo })
      expect(await falhaDe(provedor.verificarNumeros('a', pedidos))).toMatchObject({
        codigo: 'desconhecido',
        tentarDeNovo: true,
      })
    }
  })

  it('estado: formato real não traz o número conectado', async () => {
    const real = {
      id: 'pj-closer-a',
      instance: { instanceName: 'pj-closer-a', state: 'open' },
      state: 'open',
    }
    for (const corpo of [real, { response: JSON.stringify(real) }, { response: real }]) {
      const { provedor } = simulado({ corpo })
      expect(await provedor.estadoDaConexao('pj-closer-a')).toEqual({
        estado: 'conectada',
        numero: null,
      })
    }
    const comNumero = simulado({
      corpo: { response: JSON.stringify({ ...real, wuid: '5511999990000@s.whatsapp.net' }) },
    })
    expect(await comNumero.provedor.estadoDaConexao('pj-closer-a')).toEqual({
      estado: 'conectada',
      numero: '5511999990000',
    })
  })

  it('estado: string inválida no embrulho cai em desconectada', async () => {
    const { provedor } = simulado({ corpo: { response: 'não é json' } })
    expect(await provedor.estadoDaConexao('a')).toEqual({ estado: 'desconectada', numero: null })
  })

  it('envio: identificador em key.id, com ou sem embrulho', async () => {
    const real = {
      contextInfo: { quotedMessage: {} },
      instanceId: 'pj-closer-a',
      key: { fromMe: true, id: '3EB0AAAABBBBCCCCDDDD11', remoteJid: '5511999990000' },
      message: { conversation: 'oi' },
      messageTimestamp: 1762800000,
      messageType: 'conversation',
      pushName: '',
      source: '',
      status: 'sent',
    }
    for (const corpo of [real, { response: JSON.stringify(real) }, { response: real }]) {
      const { provedor } = simulado({ corpo })
      expect(
        await provedor.enviarTexto('a', { para: { telefone: '5511999990000' }, texto: 'oi' }),
      ).toEqual({ idProvedor: '3EB0AAAABBBBCCCCDDDD11' })
    }
    const invalido = simulado({ corpo: { response: 'não é json' } })
    expect(
      await invalido.provedor.enviarTexto('a', {
        para: { telefone: '5511999990000' },
        texto: 'oi',
      }),
    ).toEqual({ idProvedor: null })
  })

  it('QR: imagem embrulhada e conexão já aberta embrulhada', async () => {
    const qr = { id: 'a', connected: false, base64: 'data:image/png;base64,QUJD' }
    for (const corpo of [qr, { response: JSON.stringify(qr) }, { response: qr }]) {
      const { provedor } = simulado({ corpo })
      expect(await provedor.obterQr('a')).toEqual({ imagem: 'data:image/png;base64,QUJD' })
    }
    const aberta = simulado({ corpo: { response: JSON.stringify({ id: 'a', connected: true }) } })
    expect(await aberta.provedor.obterQr('a')).toBeNull()
    const invalido = simulado({ corpo: { response: 'não é json' } })
    expect(await falhaDe(invalido.provedor.obterQr('a'))).toMatchObject({ codigo: 'desconhecido' })
  })

  it('criação: "já existe" embrulhado em texto não é erro', async () => {
    const { provedor } = simulado(
      { status: 400, corpo: { response: JSON.stringify({ message: 'instance already exists' }) } },
      { corpo: { webhook: { enabled: true } } },
    )
    await expect(
      provedor.criarConexao({ instancia: 'a', urlDeAvisos: 'https://motor/avisos/w/s' }),
    ).resolves.toBeUndefined()
  })
})

describe('normalizarAviso pelo provedor', () => {
  it('é a mesma função pura, sem rede', () => {
    const { provedor, chamadas } = simulado()
    expect(
      provedor.normalizarAviso({
        event: 'messages.upsert',
        instance: 'a',
        data: {
          key: { id: 'M', remoteJid: '5511999990000@s.whatsapp.net' },
          message: { conversation: 'oi' },
        },
      }),
    ).toHaveLength(1)
    expect(chamadas).toHaveLength(0)
  })
})

describe('baixar mídia', () => {
  const texto = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes)

  it('usa o base64 que veio no aviso, sem rede', async () => {
    const { provedor, chamadas } = simulado()
    const midia = await provedor.baixarMidia('a', {
      idMensagem: 'M',
      tipoMime: null,
      dados: { base64: 'data:audio/ogg;base64,T0xB' },
    })
    expect(texto(midia.bytes)).toBe('OLA')
    expect(midia.tipoMime).toBe('audio/ogg')
    expect(chamadas).toHaveLength(0)
  })

  it('baixa pelo mediaUrl, sem mandar a chave para outro domínio', async () => {
    const { provedor, chamadas } = simulado({ corpo: 'conteudo', tipo: 'audio/ogg' })
    const midia = await provedor.baixarMidia('a', {
      idMensagem: 'M',
      tipoMime: 'audio/ogg; codecs=opus',
      dados: { url: 'https://cdn.whatsmiau.teste/m.ogg' },
    })
    expect(texto(midia.bytes)).toBe('conteudo')
    expect(midia.tipoMime).toBe('audio/ogg; codecs=opus')
    expect(chamadas[0].url).toBe('https://cdn.whatsmiau.teste/m.ogg')
    expect(chamadas[0].cabecalhos.apikey).toBeUndefined()
  })

  it('manda a chave quando o mediaUrl é da própria API', async () => {
    const { provedor, chamadas } = simulado({ corpo: 'x', tipo: 'image/jpeg' })
    const midia = await provedor.baixarMidia('a', {
      idMensagem: 'M',
      tipoMime: null,
      dados: { url: 'https://api.whatsmiau.teste/media/m.jpg' },
    })
    expect(midia.tipoMime).toBe('image/jpeg')
    expect(chamadas[0].cabecalhos.apikey).toBe('chave-falsa')
  })

  it('se o mediaUrl falhar, pede o conteúdo ao provedor pela chave da mensagem', async () => {
    const { provedor, chamadas } = simulado(
      { status: 404 },
      { corpo: { base64: 'T0xB', mimetype: 'image/jpeg' } },
    )
    const midia = await provedor.baixarMidia('a', {
      idMensagem: 'M',
      tipoMime: null,
      dados: {
        url: 'https://cdn.whatsmiau.teste/m.jpg',
        chave: { id: 'M', remoteJid: '5511999990000@s.whatsapp.net', fromMe: false },
      },
    })
    expect(texto(midia.bytes)).toBe('OLA')
    expect(midia.tipoMime).toBe('image/jpeg')
    expect(chamadas[1]).toMatchObject({
      metodo: 'POST',
      url: 'https://api.whatsmiau.teste/v2/chat/getBase64FromMediaMessage/a',
      corpo: {
        message: { key: { id: 'M', remoteJid: '5511999990000@s.whatsapp.net', fromMe: false } },
      },
    })
  })

  it('ignora mediaUrl sem https e falha clara quando não há conteúdo', async () => {
    const { provedor, chamadas } = simulado({ corpo: {} }, { status: 500 })
    const erro = await falhaDe(
      provedor.baixarMidia('a', { idMensagem: 'M', tipoMime: null, dados: { url: 'http://x/y' } }),
    )
    expect(erro.codigo).toBe('desconhecido')
    expect(chamadas[0].url).toContain('/chat/getBase64FromMediaMessage/a')
    expect(
      await falhaDe(provedor.baixarMidia('a', { idMensagem: 'M', tipoMime: null })),
    ).toMatchObject({ codigo: 'indisponivel' })
  })
})
