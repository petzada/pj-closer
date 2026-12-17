import { describe, expect, it } from 'vitest'
import { normalizarAviso, nomeDoEvento } from './avisos'

const INSTANCIA = 'pj-closer-conta-a'
const LEAD = '5511999990000@s.whatsapp.net'

function mensagem(
  chave: Record<string, unknown>,
  conteudo: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    event: 'messages.upsert',
    instance: INSTANCIA,
    date_time: '2026-11-11T12:00:00.000Z',
    sender: '5511888880000@s.whatsapp.net',
    data: {
      key: { id: 'MSG1', fromMe: false, remoteJid: LEAD, ...chave },
      pushName: 'Padaria do Zé',
      status: 'received',
      message: conteudo,
      messageTimestamp: 1_700_000_000,
      instanceId: INSTANCIA,
      ...extra,
    },
  }
}

describe('normalizarAviso: mensagens', () => {
  it('lê texto recebido', () => {
    expect(normalizarAviso(mensagem({}, { conversation: 'oi, tudo bem?' }))).toEqual([
      {
        provedor: 'whatsmiau',
        instancia: INSTANCIA,
        idUnico: `mensagem:${INSTANCIA}:MSG1`,
        horarioProvedor: 1_700_000_000_000,
        tipo: 'mensagem_recebida',
        idMensagem: 'MSG1',
        contato: { telefone: '5511999990000', jid: LEAD, nome: 'Padaria do Zé' },
        conteudo: { tipo: 'texto', texto: 'oi, tudo bem?' },
      },
    ])
  })

  it('lê texto estendido e mensagens embrulhadas (temporárias)', () => {
    const [estendida] = normalizarAviso(mensagem({}, { extendedTextMessage: { text: 'com link' } }))
    expect(estendida).toMatchObject({ conteudo: { tipo: 'texto', texto: 'com link' } })

    const [temporaria] = normalizarAviso(
      mensagem({}, { ephemeralMessage: { message: { conversation: 'some em 24h' } } }),
    )
    expect(temporaria).toMatchObject({ conteudo: { tipo: 'texto', texto: 'some em 24h' } })
  })

  it('mensagem enviada pelo aparelho do usuário (fromMe) vira mensagem_enviada, sem o nome do usuário', () => {
    const [aviso] = normalizarAviso(mensagem({ fromMe: true }, { conversation: 'aqui é o dono' }))
    expect(aviso).toMatchObject({
      tipo: 'mensagem_enviada',
      idMensagem: 'MSG1',
      contato: { telefone: '5511999990000', jid: LEAD, nome: null },
      conteudo: { tipo: 'texto', texto: 'aqui é o dono' },
    })
  })

  it('lê áudio com a referência para baixar', () => {
    const [aviso] = normalizarAviso(
      mensagem(
        {},
        {
          audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: 7, ptt: true },
          mediaUrl: 'https://midia.whatsmiau.teste/a.ogg',
        },
        { messageType: 'audioMessage' },
      ),
    )
    expect(aviso).toMatchObject({
      tipo: 'mensagem_recebida',
      conteudo: {
        tipo: 'audio',
        segundos: 7,
        midia: {
          idMensagem: 'MSG1',
          tipoMime: 'audio/ogg; codecs=opus',
          dados: {
            url: 'https://midia.whatsmiau.teste/a.ogg',
            chave: { id: 'MSG1', remoteJid: LEAD, fromMe: false },
          },
        },
      },
    })
  })

  it('lê imagem com legenda e com mediaUrl no nível de data', () => {
    const [aviso] = normalizarAviso(
      mensagem(
        {},
        { imageMessage: { mimetype: 'image/jpeg', caption: 'nosso cardápio' } },
        { messageType: 'imageMessage', mediaUrl: 'https://midia.whatsmiau.teste/i.jpg' },
      ),
    )
    expect(aviso).toMatchObject({
      conteudo: {
        tipo: 'imagem',
        legenda: 'nosso cardápio',
        midia: { tipoMime: 'image/jpeg', dados: { url: 'https://midia.whatsmiau.teste/i.jpg' } },
      },
    })
  })

  it('guarda a mídia que vem em base64 no próprio aviso', () => {
    const [aviso] = normalizarAviso(
      mensagem({}, { imageMessage: { mimetype: 'image/png' }, base64: 'AAEC' }),
    )
    expect(aviso).toMatchObject({ conteudo: { midia: { dados: { base64: 'AAEC' } } } })
  })

  it('outros tipos viram "outro" com descrição', () => {
    const [video] = normalizarAviso(
      mensagem({}, { videoMessage: { caption: 'olha' } }, { messageType: 'videoMessage' }),
    )
    expect(video).toMatchObject({ conteudo: { tipo: 'outro', descricao: 'vídeo: olha' } })
    const [figurinha] = normalizarAviso(mensagem({}, { stickerMessage: {} }))
    expect(figurinha).toMatchObject({ conteudo: { tipo: 'outro', descricao: 'figurinha' } })
    const [reacao] = normalizarAviso(
      mensagem({}, { reactionMessage: { text: '👍', key: { id: 'X' } } }),
    )
    expect(reacao).toMatchObject({ conteudo: { tipo: 'outro', descricao: 'reação 👍' } })
  })

  it('contato só com @lid: telefone null e o código preservado', () => {
    const [aviso] = normalizarAviso(
      mensagem({ remoteJid: '123456789012345@lid' }, { conversation: 'oi' }),
    )
    expect(aviso).toMatchObject({
      contato: { telefone: null, jid: '123456789012345@lid', nome: 'Padaria do Zé' },
    })
  })

  it('contato @lid com telefone alternativo usa o telefone', () => {
    for (const campo of [
      { chave: { remoteJidAlt: LEAD } },
      { chave: { senderPn: LEAD } },
      { dados: { senderPn: LEAD } },
    ]) {
      const [aviso] = normalizarAviso(
        mensagem(
          { remoteJid: '987@lid', ...(campo.chave ?? {}) },
          { conversation: 'oi' },
          campo.dados ?? {},
        ),
      )
      expect(aviso).toMatchObject({ contato: { telefone: '5511999990000', jid: '987@lid' } })
    }
  })

  it('ignora grupos, status, canais, protocolo, mensagem vazia e sem identificador', () => {
    expect(normalizarAviso(mensagem({ remoteJid: '123-456@g.us' }, { conversation: 'x' }))).toEqual(
      [],
    )
    expect(
      normalizarAviso(mensagem({ remoteJid: 'status@broadcast' }, { conversation: 'x' })),
    ).toEqual([])
    expect(normalizarAviso(mensagem({ remoteJid: '1@newsletter' }, { conversation: 'x' }))).toEqual(
      [],
    )
    expect(normalizarAviso(mensagem({}, { protocolMessage: { type: 0 } }))).toEqual([])
    expect(normalizarAviso(mensagem({}, {}))).toEqual([])
    expect(normalizarAviso(mensagem({ id: undefined }, { conversation: 'x' }))).toEqual([])
    expect(normalizarAviso(mensagem({ remoteJid: undefined }, { conversation: 'x' }))).toEqual([])
  })

  it('o mesmo aviso repetido gera o mesmo idUnico', () => {
    const a = normalizarAviso(mensagem({}, { conversation: 'oi' }))
    const b = normalizarAviso({ ...mensagem({}, { conversation: 'oi' }), date_time: 'outro' })
    expect(a[0].idUnico).toBe(b[0].idUnico)
  })

  it('aceita o nome do evento em maiúsculas e várias mensagens no mesmo aviso', () => {
    const corpo = {
      event: 'MESSAGES_UPSERT',
      instance: INSTANCIA,
      data: [
        { key: { id: 'A', remoteJid: LEAD }, message: { conversation: '1' } },
        { key: { id: 'B', remoteJid: LEAD }, message: { conversation: '2' } },
      ],
    }
    expect(normalizarAviso(corpo).map((aviso) => aviso.idUnico)).toEqual([
      `mensagem:${INSTANCIA}:A`,
      `mensagem:${INSTANCIA}:B`,
    ])
  })

  it('tipos de conteúdo que não tratamos viram "outro" com o nome em português', () => {
    const descricao = (conteudo: Record<string, unknown>) =>
      normalizarAviso(mensagem({}, conteudo)).map((aviso) =>
        aviso.tipo === 'conexao' ? null : aviso.conteudo,
      )
    expect(descricao({ documentMessage: { fileName: 'a.pdf' } })).toEqual([
      { tipo: 'outro', descricao: 'documento' },
    ])
    expect(
      descricao({
        documentWithCaptionMessage: { message: { documentMessage: { caption: 'nf' } } },
      }),
    ).toEqual([{ tipo: 'outro', descricao: 'documento: nf' }])
    expect(descricao({ ptvMessage: { seconds: 3 } })).toEqual([
      { tipo: 'outro', descricao: 'vídeo' },
    ])
    expect(descricao({ locationMessage: { degreesLatitude: -23.5 } })).toEqual([
      { tipo: 'outro', descricao: 'localização' },
    ])
    expect(descricao({ contactMessage: { displayName: 'Zé' } })).toEqual([
      { tipo: 'outro', descricao: 'contato' },
    ])
    expect(descricao({ pollCreationMessageV3: { name: 'Qual dia?' } })).toEqual([
      { tipo: 'outro', descricao: 'enquete' },
    ])
  })

  it('resposta a botão ou lista vira o texto escolhido', () => {
    const [aviso] = normalizarAviso(
      mensagem({}, { buttonsResponseMessage: { selectedDisplayText: 'Quero saber mais' } }),
    )
    expect(aviso).toMatchObject({ conteudo: { tipo: 'texto', texto: 'Quero saber mais' } })
    expect(normalizarAviso(mensagem({}, { listResponseMessage: {} }))).toEqual([])
  })

  it('sem conteúdo reconhecível não vira mensagem (o "[unknown]" da sincronização)', () => {
    // formato visto em produção: messageType "unknown" e nenhum corpo de conteúdo
    expect(
      normalizarAviso(
        mensagem({ fromMe: true }, {}, { messageType: 'unknown', status: 'SERVER_ACK' }),
      ),
    ).toEqual([])
    expect(normalizarAviso(mensagem({}, {}, { messageType: 'videoMessage' }))).toEqual([])
    for (const conteudo of [
      { messageContextInfo: { deviceListMetadata: {} } },
      { senderKeyDistributionMessage: { groupId: 'x' } },
      { protocolMessage: { type: 'HISTORY_SYNC_NOTIFICATION', historySyncNotification: {} } },
      { protocolMessage: { type: 'APP_STATE_SYNC_KEY_SHARE', appStateSyncKeyShare: {} } },
      { pollUpdateMessage: { vote: { encPayload: 'x' } } },
      { keepInChatMessage: {} },
      { pinInChatMessage: {} },
      { encReactionMessage: {} },
      { callLogMesssage: {} },
      { reactionMessage: { text: '', key: { id: 'X' } } },
      { videoMessage: null },
    ]) {
      expect(normalizarAviso(mensagem({}, conteudo, { messageType: 'unknown' }))).toEqual([])
    }
  })

  describe('conversa consigo mesmo', () => {
    const PROPRIO = '5511888880000@s.whatsapp.net'

    it('fromMe para o próprio número do sender é ignorada, com ou sem conteúdo', () => {
      for (const conteudo of [{}, { conversation: 'nota para mim' }]) {
        expect(
          normalizarAviso(
            mensagem({ fromMe: true, remoteJid: PROPRIO }, conteudo, { messageType: 'unknown' }),
          ),
        ).toEqual([])
      }
    })

    it('compara sem o nono dígito, com o aparelho no JID e pelo @lid', () => {
      const corpo = (chave: Record<string, unknown>, sender: string) => ({
        ...mensagem({ fromMe: true, ...chave }, { conversation: 'x' }),
        sender,
      })
      // número conectado de conta antiga, sem o nono dígito
      expect(
        normalizarAviso(
          corpo({ remoteJid: '5511991234567@s.whatsapp.net' }, '551191234567@s.whatsapp.net'),
        ),
      ).toEqual([])
      expect(
        normalizarAviso(corpo({ remoteJid: PROPRIO }, '5511888880000:12@s.whatsapp.net')),
      ).toEqual([])
      expect(normalizarAviso(corpo({ remoteJid: '777@lid' }, '777@lid'))).toEqual([])
      expect(
        normalizarAviso(corpo({ remoteJid: '777@lid', remoteJidAlt: PROPRIO }, PROPRIO)),
      ).toEqual([])
    })

    it('não ignora mensagem do usuário pelo aparelho para um lead nem mensagem de um lead', () => {
      const [doAparelho] = normalizarAviso(mensagem({ fromMe: true }, { conversation: 'oi, Zé' }))
      expect(doAparelho).toMatchObject({ tipo: 'mensagem_enviada', contato: { jid: LEAD } })
      const [doLead] = normalizarAviso(mensagem({}, { conversation: 'oi' }))
      expect(doLead).toMatchObject({ tipo: 'mensagem_recebida', contato: { jid: LEAD } })
      // `sender` só vale em mensagem fromMe: recebida com sender igual ao contato continua valendo
      const [comSenderDoLead] = normalizarAviso({
        ...mensagem({}, { conversation: 'oi' }),
        sender: LEAD,
      })
      expect(comSenderDoLead).toMatchObject({ tipo: 'mensagem_recebida' })
    })

    it('sem sender no aviso, mantém o comportamento (quem decide é o motor)', () => {
      const semSender: Record<string, unknown> = {
        ...mensagem({ fromMe: true, remoteJid: PROPRIO }, { conversation: 'x' }),
      }
      delete semSender.sender
      expect(normalizarAviso(semSender)).toHaveLength(1)
    })
  })

  it('sem messageTimestamp, usa o horário do envio', () => {
    const [aviso] = normalizarAviso(
      mensagem({}, { conversation: 'oi' }, { messageTimestamp: undefined }),
    )
    expect(aviso.horarioProvedor).toBe(Date.parse('2026-11-11T12:00:00.000Z'))
  })
})

describe('normalizarAviso: conexão', () => {
  function conexao(dados: Record<string, unknown>, dataHora = '2026-11-11T12:00:00.000Z') {
    return { event: 'connection.update', instance: INSTANCIA, date_time: dataHora, data: dados }
  }

  it('conexão aberta', () => {
    expect(
      normalizarAviso(
        conexao({ state: 'open', wuid: '5511888880000@s.whatsapp.net', statusReason: 200 }),
      ),
    ).toEqual([
      {
        provedor: 'whatsmiau',
        instancia: INSTANCIA,
        idUnico: `conexao:${INSTANCIA}:conectada:2026-11-11T12:00:00.000Z`,
        horarioProvedor: Date.parse('2026-11-11T12:00:00.000Z'),
        tipo: 'conexao',
        estado: 'conectada',
        motivo: null,
        numero: '5511888880000',
      },
    ])
  })

  it('número conectado vem do wuid, normalizado; sem wuid ou fora do "open", fica nulo', () => {
    const numeroDe = (dados: Record<string, unknown>) =>
      (normalizarAviso(conexao(dados))[0] as { numero: string | null }).numero
    expect(numeroDe({ state: 'open', wuid: '5511912345678:12@s.whatsapp.net' })).toBe(
      '5511912345678',
    )
    // conta antiga sem o nono dígito: só os dígitos
    expect(numeroDe({ state: 'open', wuid: '551188880000@s.whatsapp.net' })).toBe('551188880000')
    expect(numeroDe({ state: 'open', wuid: '' })).toBeNull()
    expect(numeroDe({ state: 'open' })).toBeNull()
    expect(numeroDe({ state: 'open', wuid: '12345678901@lid' })).toBeNull()
    expect(numeroDe({ state: 'close', wuid: '5511912345678@s.whatsapp.net' })).toBeNull()
  })

  it('queda com motivo', () => {
    const [aviso] = normalizarAviso(conexao({ state: 'close', wuid: '', statusReason: 401 }))
    expect(aviso).toMatchObject({
      tipo: 'conexao',
      estado: 'desconectada',
      motivo: expect.stringContaining('401'),
    })
    const [semCodigo] = normalizarAviso(conexao({ state: 'close' }))
    expect(semCodigo).toMatchObject({ estado: 'desconectada', motivo: null })
  })

  it('conectando e QR pendente', () => {
    expect(normalizarAviso(conexao({ state: 'connecting' }))[0]).toMatchObject({
      estado: 'conectando',
    })
    expect(normalizarAviso(conexao({ state: 'qr-code' }))[0]).toMatchObject({
      estado: 'aguardando_qr',
    })
  })

  it('quedas em horários diferentes são avisos diferentes', () => {
    const a = normalizarAviso(conexao({ state: 'close' }, '2026-11-11T12:00:00.000Z'))
    const b = normalizarAviso(conexao({ state: 'close' }, '2026-11-11T13:00:00.000Z'))
    expect(a[0].idUnico).not.toBe(b[0].idUnico)
  })

  it('estado desconhecido é ignorado', () => {
    expect(normalizarAviso(conexao({ state: 'algo-novo' }))).toEqual([])
  })
})

describe('normalizarAviso: o que é ignorado', () => {
  it('eventos que o PJ Closer não trata e corpos inválidos', () => {
    expect(
      normalizarAviso({ event: 'messages.update', instance: INSTANCIA, data: { status: 'READ' } }),
    ).toEqual([])
    expect(normalizarAviso({ event: 'contacts.upsert', instance: INSTANCIA, data: {} })).toEqual([])
    expect(normalizarAviso({ event: 'messages.upsert', data: {} })).toEqual([])
    expect(normalizarAviso(null)).toEqual([])
    expect(normalizarAviso('texto')).toEqual([])
    expect(normalizarAviso([])).toEqual([])
  })

  it('nome do evento', () => {
    expect(nomeDoEvento('CONNECTION_UPDATE')).toBe('connection.update')
    expect(nomeDoEvento(3)).toBeNull()
  })
})
