import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS, MINUTO_MS } from '@shared/contratos/tempo'
import {
  descreverProximoEnvio,
  descreverTaxaDeResposta,
  explicarPausa,
  inicioDoPeriodo,
  lerPeriodo,
  situacaoDoNumero,
  sugerirProximoPasso,
  type SituacaoDaConta,
} from './regras'

// Quarta-feira, 11/11/2026, 12h em Brasília.
const AGORA = Date.UTC(2026, 10, 11, 15, 0)
const MEIA_NOITE = Date.UTC(2026, 10, 11, 3, 0)

const RODANDO: SituacaoDaConta = {
  numero: 'conectado',
  pausa: null,
  campanhasAtivas: 2,
  campanhasPausadas: 0,
  naFilaDasAtivas: 18,
  naFilaDasPausadas: 0,
}

describe('próximo passo sugerido', () => {
  it('sem número conectado: conectar', () => {
    const passo = sugerirProximoPasso({ ...RODANDO, numero: 'sem_numero' })
    expect(passo.tipo).toBe('conectar')
    expect(passo.acao).toEqual({ href: '/numero', rotulo: 'Conectar o número' })
  })

  it('sem número vem antes de qualquer outra coisa', () => {
    const passo = sugerirProximoPasso({
      ...RODANDO,
      numero: 'sem_numero',
      pausa: 'recusas',
      campanhasAtivas: 0,
      naFilaDasAtivas: 0,
    })
    expect(passo.tipo).toBe('conectar')
  })

  it('fila acabando (#675): ouro com o motivo, mas a pausa da pessoa vem antes', () => {
    const filaAcabando = {
      dados: {
        motivo: 'desligado' as const,
        naFila: 7,
        nicho: 'Salão',
        cidade: 'Campinas',
        renovaEm: null,
      },
      campanhaId: 'c1',
    }
    const passo = sugerirProximoPasso({ ...RODANDO, filaAcabando })
    expect(passo.tipo).toBe('fila_acabando')
    expect(passo.acao).toEqual({
      href: '/campanhas/c1#busca-automatica',
      rotulo: 'Ligar a busca automática',
    })
    expect(sugerirProximoPasso({ ...RODANDO, pausa: 'usuario', filaAcabando }).tipo).toBe(
      'retomar_envios',
    )
  })

  it('número caído ou bloqueado: reconectar', () => {
    expect(sugerirProximoPasso({ ...RODANDO, numero: 'desconectado' }).tipo).toBe('reconectar')
    expect(sugerirProximoPasso({ ...RODANDO, numero: 'banido' }).tipo).toBe('reconectar')
    expect(sugerirProximoPasso({ ...RODANDO, pausa: 'conexao_caiu' }).tipo).toBe('reconectar')
  })

  it('pausado por saúde: rever a abordagem, nas campanhas', () => {
    for (const pausa of ['recusas', 'silencio'] as const) {
      const passo = sugerirProximoPasso({ ...RODANDO, pausa })
      expect(passo.tipo).toBe('rever_abordagem')
      expect(passo.acao?.href).toBe('/campanhas')
    }
  })

  it('pausa por assinatura e pausa manual têm saída própria', () => {
    expect(sugerirProximoPasso({ ...RODANDO, pausa: 'assinatura' })).toMatchObject({
      tipo: 'regularizar_assinatura',
      acao: { href: '/conta' },
    })
    expect(sugerirProximoPasso({ ...RODANDO, pausa: 'usuario' })).toMatchObject({
      tipo: 'retomar_envios',
      acao: { href: '/numero' },
    })
  })

  it('restrição do WhatsApp (erro 463) e pausa da administração têm saída própria', () => {
    const restricao = sugerirProximoPasso({ ...RODANDO, pausa: 'restricao_do_whatsapp' })
    expect(restricao).toMatchObject({ tipo: 'aquecer_numero', acao: { href: '/numero' } })
    expect(restricao.descricao).toMatch(/começar conversas novas/)
    expect(restricao.descricao).toMatch(/foto e nome no perfil/)
    expect(explicarPausa('restricao_do_whatsapp').oQueFazer).toMatch(/tenta de novo sozinho/)
    expect(sugerirProximoPasso({ ...RODANDO, pausa: 'administracao' }).tipo).toBe(
      'falar_com_o_suporte',
    )
    expect(explicarPausa('administracao').motivo).toBe('administracao')
  })

  it('campanhas rodando: nada a fazer, sem botão', () => {
    const passo = sugerirProximoPasso(RODANDO)
    expect(passo.tipo).toBe('nada_a_fazer')
    expect(passo.acao).toBeNull()
  })

  it('sem campanha: buscar empresas', () => {
    const passo = sugerirProximoPasso({ ...RODANDO, campanhasAtivas: 0, naFilaDasAtivas: 0 })
    expect(passo.tipo).toBe('buscar')
    expect(passo.acao?.href).toBe('/buscar')
    expect(passo.descricao).toMatch(/ainda não tem campanhas/)
  })

  it('fila vazia: buscar mais empresas', () => {
    const passo = sugerirProximoPasso({ ...RODANDO, naFilaDasAtivas: 0 })
    expect(passo.tipo).toBe('buscar')
    expect(passo.descricao).toMatch(/Não há mais empresas para abordar/)
  })

  it('só campanhas pausadas com empresas na fila: retomar uma campanha', () => {
    const passo = sugerirProximoPasso({
      ...RODANDO,
      campanhasAtivas: 0,
      naFilaDasAtivas: 0,
      campanhasPausadas: 1,
      naFilaDasPausadas: 7,
    })
    expect(passo.tipo).toBe('retomar_campanha')
    expect(passo.acao?.href).toBe('/campanhas')
  })
})

describe('períodos', () => {
  it('lê o período do pedido', () => {
    expect(lerPeriodo(null)).toBe('7d')
    expect(lerPeriodo('')).toBe('7d')
    expect(lerPeriodo('hoje')).toBe('hoje')
    expect(lerPeriodo('tudo')).toBe('tudo')
    expect(lerPeriodo('ano')).toBeNull()
  })

  it('começa na meia-noite de Brasília e conta o dia de hoje', () => {
    expect(inicioDoPeriodo('hoje', AGORA)).toBe(MEIA_NOITE)
    expect(inicioDoPeriodo('7d', AGORA)).toBe(MEIA_NOITE - 6 * DIA_MS)
    expect(inicioDoPeriodo('30d', AGORA)).toBe(MEIA_NOITE - 29 * DIA_MS)
    expect(inicioDoPeriodo('tudo', AGORA)).toBeNull()
  })
})

describe('taxa de resposta em texto', () => {
  it('fala em "de cada 10"', () => {
    expect(descreverTaxaDeResposta(50, 10)).toBe('De cada 10 empresas abordadas, 2 responderam.')
    expect(descreverTaxaDeResposta(10, 1)).toBe('De cada 10 empresas abordadas, 1 respondeu.')
    expect(descreverTaxaDeResposta(100, 2)).toBe(
      'De cada 10 empresas abordadas, menos de 1 respondeu.',
    )
    expect(descreverTaxaDeResposta(3, 3)).toBe('Todas as empresas abordadas responderam.')
  })

  it('sem abordagens ou sem respostas, explica em vez de mostrar zero', () => {
    expect(descreverTaxaDeResposta(0, 0)).toMatch(/Nenhuma empresa foi abordada/)
    expect(descreverTaxaDeResposta(0, 2)).toMatch(/abordadas antes/)
    expect(descreverTaxaDeResposta(8, 0)).toMatch(/Ninguém respondeu ainda/)
  })
})

describe('próximo envio em linguagem aproximada', () => {
  it('nada agendado', () => {
    expect(descreverProximoEnvio(null, AGORA)).toBeNull()
  })

  it('daqui a pouco ou já vencido', () => {
    expect(descreverProximoEnvio(AGORA + 8 * MINUTO_MS, AGORA)).toBe('nos próximos minutos')
    expect(descreverProximoEnvio(AGORA - MINUTO_MS, AGORA)).toBe('nos próximos minutos')
  })

  it('mais tarde hoje, com a hora arredondada', () => {
    expect(descreverProximoEnvio(AGORA + 2 * HORA_MS + 10 * MINUTO_MS, AGORA)).toBe(
      'hoje, por volta das 14h',
    )
    expect(descreverProximoEnvio(AGORA + 40 * MINUTO_MS, AGORA)).toBe('hoje, por volta das 12h30')
  })

  it('amanhã e nos dias seguintes', () => {
    // quinta-feira, 9h em Brasília
    expect(descreverProximoEnvio(Date.UTC(2026, 10, 12, 12, 0), AGORA)).toBe('amanhã às 9h')
    // sábado, 8h30
    expect(descreverProximoEnvio(Date.UTC(2026, 10, 14, 11, 30), AGORA)).toBe('sábado às 8h30')
    // segunda-feira, 9h
    expect(descreverProximoEnvio(Date.UTC(2026, 10, 16, 12, 0), AGORA)).toBe('segunda-feira às 9h')
    expect(descreverProximoEnvio(AGORA + 9 * DIA_MS, AGORA)).toBe('em 9 dias')
  })
})

describe('próximo envio com a janela da conta', () => {
  // Padrão: de segunda a sexta, das 9h às 18h.
  const PADRAO = { dias: [1, 2, 3, 4, 5], inicioMinutos: 9 * 60, fimMinutos: 18 * 60 }
  // De segunda a sábado, das 8h às 20h.
  const AMPLA = { dias: [1, 2, 3, 4, 5, 6], inicioMinutos: 8 * 60, fimMinutos: 20 * 60 }
  /** Instante em Brasília: dia de novembro de 2026, hora e minuto locais. */
  const em = (dia: number, hora: number, minuto = 0) => Date.UTC(2026, 10, dia, hora + 3, minuto)

  it('começo do dia, horário gravado já passou e a janela não abriu: hoje a partir da abertura', () => {
    const agora = em(11, 7) // quarta, 7h
    expect(descreverProximoEnvio(agora - HORA_MS, agora, { janela: PADRAO })).toBe(
      'hoje a partir das 9h',
    )
    expect(descreverProximoEnvio(agora, agora, { janela: AMPLA })).toBe('hoje a partir das 8h')
  })

  it('janela aberta e horário vencido: nos próximos minutos', () => {
    expect(descreverProximoEnvio(AGORA - MINUTO_MS, AGORA, { janela: PADRAO })).toBe(
      'nos próximos minutos',
    )
  })

  it('mais tarde hoje dentro da janela: hora aproximada, como antes', () => {
    expect(
      descreverProximoEnvio(AGORA + 2 * HORA_MS + 10 * MINUTO_MS, AGORA, { janela: PADRAO }),
    ).toBe('hoje, por volta das 14h')
  })

  it('depois do fim da janela: amanhã a partir da abertura', () => {
    const agora = em(11, 19) // quarta, 19h
    expect(descreverProximoEnvio(agora - HORA_MS, agora, { janela: PADRAO })).toBe(
      'amanhã a partir das 9h',
    )
  })

  it('horário gravado no último minuto da janela vai para a próxima abertura', () => {
    const agora = em(11, 17, 50)
    expect(descreverProximoEnvio(em(11, 17, 59) + 30_000, agora, { janela: PADRAO })).toBe(
      'amanhã a partir das 9h',
    )
  })

  it('fim de semana: pula os dias fora da janela, e domingo nunca tem envio', () => {
    const sextaNoite = em(13, 19)
    expect(descreverProximoEnvio(sextaNoite, sextaNoite, { janela: PADRAO })).toBe(
      'segunda-feira a partir das 9h',
    )
    const sabado = em(14, 10)
    expect(descreverProximoEnvio(sabado, sabado, { janela: AMPLA })).toBe('nos próximos minutos')
    const domingo = em(15, 10)
    expect(descreverProximoEnvio(domingo, domingo, { janela: AMPLA })).toBe(
      'amanhã a partir das 8h',
    )
  })

  it('horário gravado num dia seguinte, na abertura: diz "a partir de"', () => {
    expect(descreverProximoEnvio(em(12, 9), AGORA, { janela: PADRAO })).toBe(
      'amanhã a partir das 9h',
    )
    expect(descreverProximoEnvio(em(16, 9), AGORA, { janela: PADRAO })).toBe(
      'segunda-feira a partir das 9h',
    )
  })

  it('limite de hoje atingido: só amanhã, na abertura da janela', () => {
    expect(
      descreverProximoEnvio(AGORA, AGORA, { janela: PADRAO, limiteDeHojeAtingido: true }),
    ).toBe('amanhã a partir das 9h')
  })

  it('janela inválida é ignorada: vale só o horário gravado', () => {
    const agora = em(11, 7)
    const invalida = { dias: [0], inicioMinutos: 9 * 60, fimMinutos: 18 * 60 }
    expect(descreverProximoEnvio(agora, agora, { janela: invalida })).toBe('nos próximos minutos')
  })
})

describe('número e pausa', () => {
  it('traduz o estado da conexão', () => {
    expect(situacaoDoNumero(null)).toBe('sem_numero')
    expect(situacaoDoNumero('aguardando_qr')).toBe('sem_numero')
    expect(situacaoDoNumero('conectada')).toBe('conectado')
    expect(situacaoDoNumero('desconectada')).toBe('desconectado')
    // recém-criada, esperando o QR code: o provedor diz "fechada", mas não é queda
    expect(situacaoDoNumero('desconectada', false)).toBe('sem_numero')
    expect(situacaoDoNumero('banida')).toBe('banido')
  })

  it('toda pausa tem motivo, o que fazer e uma saída', () => {
    for (const motivo of [
      'recusas',
      'silencio',
      'conexao_caiu',
      'assinatura',
      'usuario',
    ] as const) {
      const pausa = explicarPausa(motivo)
      expect(pausa.motivo).toBe(motivo)
      expect(pausa.explicacao.length).toBeGreaterThan(20)
      expect(pausa.oQueFazer.length).toBeGreaterThan(20)
      expect(pausa.acao.href).toMatch(/^\/(numero|conta)$/)
    }
    expect(explicarPausa('recusas').acao.href).toBe('/numero')
    expect(explicarPausa(null).motivo).toBe('usuario')
  })
})
