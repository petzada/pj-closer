import { describe, expect, it } from 'vitest'
import { idVendedor } from '../../contratos/vendedor'
import { semanaDaSegunda, type SituacaoDoVendedor } from './regras'
import { montarEmailDoVendedorParado, montarResumoSemanal, periodoDaSemana } from './textos'

const SITE = 'https://pjcloser.com'
const DESCADASTRO = `${SITE}/api/email/descadastro?t=abc`
/** Nada disso entra nos e-mails do vendedor (decisão do fundador, #675). */
const PROIBIDO = /R\$|\d+ ?%|desconto|preço|cancel|garantia|reembols|média|outros clientes|promo/i

function vendedor(parcial: Partial<SituacaoDoVendedor> = {}): SituacaoDoVendedor {
  return {
    vendedorId: idVendedor('conta-1'),
    nome: 'Meu vendedor',
    conexao: 'conectada',
    conectadaEm: 0,
    pausado: false,
    naFila: 120,
    naFilaPausada: 0,
    ultimoEnvioEm: 0,
    diasDeEnvio: [1, 2, 3, 4, 5],
    ...parcial,
  }
}

describe('e-mail do vendedor parado', () => {
  const base = {
    variosVendedores: false,
    primeiroNome: 'Ana',
    site: SITE,
    linkDeDescadastro: DESCADASTRO,
  }

  it('diz o que parou e leva à tela que resolve, em nome do Marcio, com o selo vermelho', () => {
    const casos = [
      ['desconectado', 'Conectar o número', `${SITE}/numero`],
      ['bloqueado', 'Conectar outro número', `${SITE}/numero`],
      ['fila_vazia', 'Buscar empresas', `${SITE}/buscar`],
      ['pausado', 'Ver e retomar', `${SITE}/numero`],
      ['sem_envio', 'Abrir o PJ Closer', `${SITE}/inicio`],
    ] as const
    for (const [motivo, botao, link] of casos) {
      const { assunto, texto, html } = montarEmailDoVendedorParado({
        ...base,
        parados: [{ vendedorId: 'conta-1', nome: 'Meu vendedor', motivo }],
      })
      expect(texto.startsWith('Oi, Ana. Aqui é o Marcio, do PJ Closer.')).toBe(true)
      expect(texto).toContain(link)
      expect(html).toContain(`href="${link}"`)
      expect(html).toContain(botao)
      expect(html).toContain('Envios parados')
      expect(html).toContain(`href="${DESCADASTRO}"`)
      expect(`${assunto}\n${texto}`).not.toMatch(PROIBIDO)
    }
  })

  it('com mais de um vendedor parado: a lista, o nome de cada um e o link com o vendedor', () => {
    const { assunto, texto } = montarEmailDoVendedorParado({
      ...base,
      variosVendedores: true,
      parados: [
        { vendedorId: 'v-sites', nome: 'Sites e sistemas', motivo: 'fila_vazia' },
        { vendedorId: 'conta-1', nome: 'Meu vendedor', motivo: 'desconectado' },
      ],
    })
    expect(assunto).toBe('Seus vendedores estão parados')
    expect(texto).toContain('- Meu vendedor: o WhatsApp não está conectado.')
    expect(texto).toContain('- Sites e sistemas: acabaram as empresas da fila.')
    // O mais grave vira o botão.
    expect(texto).toContain('O WhatsApp do vendedor “Meu vendedor” não está conectado.')
    expect(texto).toContain(`${SITE}/numero?vendedor=conta-1`)
  })
})

describe('resumo semanal', () => {
  const semana = semanaDaSegunda('2026-12-21')
  const base = {
    semana,
    primeiroNome: 'Ana',
    site: SITE,
    linkDeDescadastro: DESCADASTRO,
  }

  it('o período em português, com a virada de mês', () => {
    expect(periodoDaSemana(semana)).toBe('14 a 20 de dezembro')
    expect(periodoDaSemana(semanaDaSegunda('2027-01-04'))).toBe('28 de dezembro a 3 de janeiro')
  })

  it('semana boa: os números no bloco de ouro, a fila e as conversas esperando', () => {
    const numeros = { abordadas: 42, responderam: 5, interessadas: 1 }
    const { assunto, texto, html } = montarResumoSemanal({
      ...base,
      vendedores: [{ situacao: vendedor(), numeros }],
      total: numeros,
      passo: { tipo: 'esperando_resposta', conversas: 2 },
    })
    expect(assunto).toBe('Sua semana no PJ Closer: 42 empresas abordadas')
    expect(texto).toContain('Empresas abordadas: 42')
    expect(texto).toContain('Interessadas: 1')
    expect(texto).toContain('Na fila agora: 120 empresas esperando a primeira mensagem.')
    expect(texto).toContain('2 conversas estão esperando a sua resposta.')
    expect(html).toContain('Sua semana: 14 a 20 de dezembro')
    expect(html).toContain('>interessada<')
    expect(html).toContain(`href="${SITE}/conversas"`)
    expect(html).not.toContain('Envios parados')
    expect(`${assunto}\n${texto}`).not.toMatch(PROIBIDO)
  })

  it('semana sem envio: sem bloco de zeros, com o motivo e o que fazer, sem cobrança', () => {
    const zero = { abordadas: 0, responderam: 0, interessadas: 0 }
    const vazia = vendedor({ naFila: 0 })
    const { assunto, texto, html } = montarResumoSemanal({
      ...base,
      vendedores: [{ situacao: vazia, numeros: zero }],
      total: zero,
      passo: { tipo: 'fila_vazia', vendedor: vazia },
    })
    expect(assunto).toBe('Sua semana no PJ Closer')
    expect(texto).toContain('Oi, Ana. Na semana passada, o seu vendedor não abordou empresas.')
    expect(texto).not.toContain('Empresas abordadas')
    expect(html).not.toContain('bgcolor="#f3ba32" style="margin')
    expect(texto).toContain(`${SITE}/buscar`)
    expect(`${assunto}\n${texto}`).not.toMatch(PROIBIDO)
  })

  it('campanhas pausadas pelo cliente: no lugar da fila vazia, com o botão das campanhas', () => {
    const numeros = { abordadas: 3, responderam: 0, interessadas: 0 }
    const pausou = vendedor({ naFila: 0, naFilaPausada: 1 })
    const { assunto, texto, html } = montarResumoSemanal({
      ...base,
      vendedores: [{ situacao: pausou, numeros }],
      total: numeros,
      passo: { tipo: 'campanhas_pausadas', vendedor: pausou },
    })
    expect(texto).toContain(
      'Suas campanhas estão pausadas, com 1 empresa esperando. Retome quando quiser.',
    )
    expect(texto).not.toContain('A fila está vazia')
    expect(texto).not.toContain('Busque mais empresas')
    expect(html).toContain(`href="${SITE}/campanhas"`)
    expect(html).not.toContain('Envios parados')
    expect(`${assunto}\n${texto}`).not.toMatch(PROIBIDO)

    // Com vários vendedores, o quadro diz o equivalente curto.
    const principal = vendedor({ naFila: 0, naFilaPausada: 3 })
    const outro = vendedor({ vendedorId: idVendedor('v2'), nome: 'Sites e sistemas' })
    const varios = montarResumoSemanal({
      ...base,
      vendedores: [
        { situacao: principal, numeros },
        { situacao: outro, numeros },
      ],
      total: { abordadas: 6, responderam: 0, interessadas: 0 },
      passo: { tipo: 'campanhas_pausadas', vendedor: principal },
    })
    expect(varios.texto).toContain(
      '- Meu vendedor: 3 abordadas, 0 responderam, 0 interessadas. Campanhas pausadas, 3 empresas esperando.',
    )
    expect(varios.texto).toContain(
      'As campanhas do vendedor “Meu vendedor” estão pausadas, com 3 empresas esperando.',
    )
    expect(varios.html).toContain(`href="${SITE}/campanhas?vendedor=conta-1"`)
  })

  it('vários vendedores: a soma no bloco e a linha de cada um, com o link do vendedor', () => {
    const principal = vendedor()
    const sites = vendedor({
      vendedorId: idVendedor('v-sites'),
      nome: 'Sites e sistemas',
      conexao: 'desconectada',
      naFila: 0,
    })
    const { texto, html } = montarResumoSemanal({
      ...base,
      vendedores: [
        { situacao: principal, numeros: { abordadas: 30, responderam: 4, interessadas: 1 } },
        { situacao: sites, numeros: { abordadas: 1, responderam: 0, interessadas: 0 } },
      ],
      total: { abordadas: 31, responderam: 4, interessadas: 1 },
      passo: { tipo: 'desconectado', vendedor: sites },
    })
    expect(texto).toContain(
      '- Meu vendedor: 30 abordadas, 4 responderam, 1 interessada. 120 empresas na fila.',
    )
    expect(texto).toContain(
      '- Sites e sistemas: 1 abordada, 0 responderam, 0 interessadas. Fila vazia.',
    )
    expect(texto).toContain('O WhatsApp do vendedor “Sites e sistemas” não está conectado.')
    expect(html).toContain(`href="${SITE}/numero?vendedor=v-sites"`)
    expect(html).toContain('Envios parados')
  })
})
