// E-mails da recuperação: o texto e as conferências da hora do envio, com provedor simulado.
import { describe, expect, it, vi } from 'vitest'
import { VALIDADE_DA_OFERTA_MS } from '../assinatura'
import type { IdConta } from '../contratos/conta'
import type { EmailParaEnviar, ProvedorDeEmail } from '../contratos/email'
import { MINUTO_MS } from '../contratos/tempo'
import { mudarChaveDosPlanos } from '../db/repos/assinaturas/planos'
import { repositorioDeEmails } from '../db/repos/emails/emails'
import {
  abrirOferta,
  ligarCampanha,
  repositorioDeRecuperacao,
} from '../db/repos/recuperacao/recuperacao'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { enviarEmailsPendentes } from './envio'
import { comNome } from './millionsend'
import {
  montarEmailDeRecuperacao,
  precosDaOferta,
  primeiroNome,
  type OfertaNoEmail,
} from './recuperacao'

const BASE: OfertaNoEmail = {
  numero: 1,
  lembrete: false,
  percentual: 10,
  // 15/11/2026 14:05 em Brasília
  validaAte: Date.UTC(2026, 10, 15, 17, 5),
  precoCentavos: 8_730,
  precoSemDescontoCentavos: 9_700,
  primeiroNome: 'Maria',
  perfilPronto: true,
  linkDeAssinar: 'https://pjcloser.com/assinar',
  linkDeDescadastro: 'https://pjcloser.com/api/recuperacao/descadastro?c=x&t=y',
}

describe('texto dos e-mails de recuperação', () => {
  it('a oferta cita o desconto e o prazo exato no assunto, com preço, link e descadastro', () => {
    const { assunto, texto } = montarEmailDeRecuperacao(BASE)
    expect(assunto).toBe('10% de desconto para ativar o seu PJ Closer (até 15/11 às 14:05)')
    expect(texto).toContain('Oi, Maria.')
    expect(texto).toContain('R$ 87,30 por mês, em vez de R$ 97,00')
    expect(texto).toContain('já deixou o perfil da sua oferta pronto')
    expect(texto).toContain(BASE.linkDeAssinar)
    expect(texto).toContain(`Não quer receber ofertas? ${BASE.linkDeDescadastro}`)
  })

  it('a segunda (só as abertas antes da seção 21) é a última; o lembrete da única diz quando acaba', () => {
    const ultima = montarEmailDeRecuperacao({ ...BASE, numero: 2, percentual: 25 })
    expect(ultima.assunto).toContain('Última oferta: 25% de desconto')
    expect(ultima.texto).toContain('esta é a última que eu envio')

    const lembrete = montarEmailDeRecuperacao({ ...BASE, lembrete: true, primeiroNome: '' })
    // A oferta de 10% é a única: o lembrete já é a última chamada.
    expect(lembrete.assunto).toBe(
      'Última chamada: seus 10% de desconto no PJ Closer acabam em 15/11 às 14:05',
    )
    expect(lembrete.texto.startsWith('Oi. Aqui é o Marcio')).toBe(true)
  })

  it('com os planos, a oferta é sobre o Essencial mensal e o texto diz isso', () => {
    expect(precosDaOferta(10, false)).toEqual({
      precoCentavos: 8_730,
      precoSemDescontoCentavos: 9_700,
    })
    expect(precosDaOferta(10, true)).toEqual({
      precoCentavos: 4_311,
      precoSemDescontoCentavos: 4_790,
    })
    const { texto } = montarEmailDeRecuperacao({
      ...BASE,
      ...precosDaOferta(10, true)!,
      noEssencial: true,
    })
    expect(texto).toContain('o plano Essencial mensal sai por R$ 43,11 por mês, em vez de R$ 47,90')
    // A trava: desconto que não fica abaixo do Essencial não sai (o e-mail é descartado). É o caso
    // do lembrete das ofertas de 20% e 25% de antes (R$ 54,39 e R$ 50,99 ficaram acima da tabela).
    expect(precosDaOferta(0, true)).toBeNull()
    expect(precosDaOferta(20, true)).toBeNull()
  })

  it('só usa o primeiro nome quando parece nome; o remetente troca só o nome', () => {
    expect(primeiroNome('maria SILVA')).toBe('Maria')
    expect(primeiroNome('conta-12 teste')).toBe('')
    expect(primeiroNome(null)).toBe('')
    expect(comNome('PJ Closer <suporte@pjcloser.com>', 'Marcio do PJ Closer')).toBe(
      'Marcio do PJ Closer <suporte@pjcloser.com>',
    )
    expect(comNome('PJ Closer <suporte@pjcloser.com>', undefined)).toBe(
      'PJ Closer <suporte@pjcloser.com>',
    )
  })
})

function provedorSimulado() {
  const enviados: EmailParaEnviar[] = []
  const provedor: ProvedorDeEmail = {
    enviar: vi.fn(async (email: EmailParaEnviar) => {
      enviados.push(email)
      return { idNoProvedor: `id-${enviados.length}` }
    }),
  }
  return { provedor, enviados }
}

async function enviar(agora: number) {
  const { provedor, enviados } = provedorSimulado()
  // A fila do banco de teste é compartilhada: esvazia em várias passadas.
  for (let i = 0; i < 20; i++) {
    const resumo = await enviarEmailsPendentes({
      d1: bancoDeTeste(),
      provedor: () => provedor,
      siteUrl: 'https://pjcloser.com',
      agora,
    })
    if (resumo.enviados + resumo.descartados + resumo.falharam + resumo.devolvidos === 0) break
  }
  return enviados
}

const daOferta = async (contaId: IdConta) =>
  (await repositorioDeEmails(bancoDeTeste(), contaId).listar()).find(
    (email) => email.tipo === 'recuperacao_oferta',
  )

describe('envio dos e-mails de recuperação', () => {
  it('a oferta sai em nome do Marcio; o lembrete, 6 horas antes do fim', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const contaId = await criarContaDeTeste(d1, 'oferta')
    await abrirOferta(d1, contaId, 1, agora)
    const para = `${contaId}@teste.invalid`

    const primeira = (await enviar(agora)).filter((e) => e.para === para)
    expect(primeira).toHaveLength(1)
    expect(primeira[0].nomeDoRemetente).toBe('Marcio do PJ Closer')
    expect(primeira[0].assunto).toContain('10% de desconto')
    expect(primeira[0].texto).toContain(`c=${contaId}`)

    const lembrete = (await enviar(agora + VALIDADE_DA_OFERTA_MS - 6 * 60 * MINUTO_MS)).filter(
      (e) => e.para === para,
    )
    expect(lembrete).toHaveLength(1)
    expect(lembrete[0].assunto).toContain('acabam em')
  })

  it('não sai para quem recusou ofertas, nem com a campanha desligada', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const recusou = await criarContaDeTeste(d1, 'recusou')
    await abrirOferta(d1, recusou, 1, agora)
    const repo = repositorioDeRecuperacao(d1, recusou)
    await repo.recusarOfertas((await repo.obter(1))!.token, agora)
    expect((await enviar(agora)).filter((e) => e.para === `${recusou}@teste.invalid`)).toEqual([])
    expect(await daOferta(recusou)).toMatchObject({
      estado: 'descartado',
      erro: 'a pessoa pediu para não receber ofertas',
    })

    const desligada = await criarContaDeTeste(d1, 'desligada')
    await abrirOferta(d1, desligada, 1, agora)
    await ligarCampanha(d1, false, agora)
    try {
      expect(await enviar(agora)).toEqual([])
      expect((await daOferta(desligada))?.estado).toBe('descartado')
    } finally {
      await ligarCampanha(d1, true, agora)
    }
  })

  it('com a chave dos planos ligada, a oferta de 10% sai sobre o Essencial', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    const fundador = await criarContaDeTeste(d1, 'fundador-planos')
    const contaId = await criarContaDeTeste(d1, 'planos')
    await abrirOferta(d1, contaId, 1, agora)
    await mudarChaveDosPlanos(d1, 'ligado', fundador, agora)
    try {
      const enviados = (await enviar(agora)).filter((e) => e.para === `${contaId}@teste.invalid`)
      expect(enviados).toHaveLength(1)
      expect(enviados[0].texto).toContain('R$ 43,11 por mês, em vez de R$ 47,90')
    } finally {
      await mudarChaveDosPlanos(d1, 'desligado', fundador, agora)
    }
  })
})
