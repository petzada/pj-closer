import { describe, expect, it } from 'vitest'
import { daConta } from '../db/dono'
import { contas } from '../db/esquema'
import { repositorioDePerfil } from '../db/repos/perfil/perfil'
import { ligarCampanha } from '../db/repos/recuperacao/recuperacao'
import { bancoDeTeste, criarContaDeTeste } from '../db/testes/isolamento'
import { prometeResultado } from '../agente/regras'
import {
  montarLembreteDeOnboarding,
  pendenciaDoOnboarding,
  prepararLembreteDeOnboarding,
  type ContaNoLembrete,
} from './onboarding'
import { vendedorPrincipalDa } from '../contratos/vendedor'

const PARADA: ContaNoLembrete = {
  etapa: 'entrevista',
  respostas: {},
  perfilRevisado: false,
  temEstiloEPreco: false,
  whatsappPessoal: null,
}

describe('o que falta no onboarding', () => {
  it('segue a ordem do onboarding e lista só as obrigatórias que faltam', () => {
    const empresas = { nicho: 'Clínicas', cidade: 'Santo André', nomes: ['Bella Pele', 'Renova'] }
    expect(pendenciaDoOnboarding({ ...PARADA, etapa: 'aceite' })).toEqual({ etapa: 'nicho' })
    expect(pendenciaDoOnboarding({ ...PARADA, etapa: 'aceite', empresas })).toEqual({
      etapa: 'empresas',
      empresas,
    })
    // O preço é opcional (#613): não entra no que falta.
    expect(pendenciaDoOnboarding({ ...PARADA, respostas: { apresentacao: 'Marcio' } })).toEqual({
      etapa: 'perguntas',
      faltam: ['o que você vende'],
      empresas: null,
    })
    const respondidas = { apresentacao: 'Marcio', oferta: 'Sites' }
    expect(pendenciaDoOnboarding({ ...PARADA, respostas: respondidas })).toEqual({
      etapa: 'perfil',
      empresas: null,
    })
    expect(
      pendenciaDoOnboarding({ ...PARADA, respostas: respondidas, perfilRevisado: true, empresas }),
    ).toEqual({ etapa: 'estilos', empresas })
  })

  it('quem já chegou à assinatura não tem pendência', () => {
    expect(pendenciaDoOnboarding({ ...PARADA, etapa: 'conexao' })).toBeNull()
    expect(pendenciaDoOnboarding({ ...PARADA, etapa: 'concluido' })).toBeNull()
  })
})

describe('texto do lembrete', () => {
  it('cita as empresas que a busca grátis achou', () => {
    const { assunto, texto } = montarLembreteDeOnboarding({
      numero: 1,
      pendencia: {
        etapa: 'empresas',
        empresas: {
          nicho: 'Clínicas de estética',
          cidade: 'Santo André',
          nomes: ['Bella Pele', 'Renova', 'Lumi', 'Vita', 'Face', 'Derma'],
        },
      },
      primeiroNome: 'Maria',
      linkDeContinuar: 'https://pjcloser.com/comecar',
      linkDeDescadastro: null,
    })
    expect(assunto).toBe('6 empresas de clínicas de estética em Santo André estão esperando')
    expect(texto).toContain('O PJ Closer já achou Bella Pele, Renova, Lumi e mais 3.')
  })

  it('diz o que falta, leva ao /comecar e não oferece desconto', () => {
    const { assunto, texto } = montarLembreteDeOnboarding({
      numero: 1,
      pendencia: {
        etapa: 'perguntas',
        faltam: ['o que você vende', 'o seu preço "a partir de"'],
        empresas: null,
      },
      primeiroNome: 'Maria',
      linkDeContinuar: 'https://pjcloser.com/comecar',
      linkDeDescadastro: 'https://pjcloser.com/api/email/descadastro?t=abc',
    })
    expect(assunto).toBe('Faltam 2 respostas para o seu vendedor ficar pronto')
    expect(texto).toContain('Oi, Maria.')
    expect(texto).toContain('o que você vende e o seu preço "a partir de"')
    expect(texto).toContain('https://pjcloser.com/comecar')
    expect(texto).toContain(
      'Não quero mais receber estes e-mails: https://pjcloser.com/api/email/descadastro?t=abc',
    )
    expect(texto).not.toMatch(/desconto|%/)
    expect(prometeResultado(texto)).toBe(false)
  })

  it('o segundo avisa que é o último', () => {
    const { assunto, texto } = montarLembreteDeOnboarding({
      numero: 2,
      pendencia: { etapa: 'perfil', empresas: null },
      primeiroNome: '',
      linkDeContinuar: 'https://pjcloser.com/comecar',
      linkDeDescadastro: null,
    })
    expect(assunto).toMatch(/^Último lembrete: /)
    expect(texto).toMatch(/^Oi\. /)
    expect(texto).toContain('último lembrete')
    // Sem o segredo, o rodapé volta a pedir para responder o e-mail.
    expect(texto).toContain('Não quer receber? Responda este e-mail pedindo para parar.')
  })
})

describe('na hora do envio', () => {
  it('monta com o que falta agora e descarta quem seguiu adiante', async () => {
    const d1 = bancoDeTeste()
    await ligarCampanha(d1, true, Date.now())
    const contaId = await criarContaDeTeste(d1, 'lembrete-envio')
    await daConta(d1, contaId).atualizar(contas, { onboardingEtapa: 'entrevista' })
    await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).salvarRespostas(
      { apresentacao: 'Marcio', _previa: '{}' },
      Date.now(),
    )
    const contexto = { siteUrl: 'https://pjcloser.com', nome: 'marcio silva' }

    const pronto = await prepararLembreteDeOnboarding(d1, { contaId, numero: 1 }, contexto)
    expect('texto' in pronto && pronto.texto.assunto).toBe(
      'Falta 1 resposta para o seu vendedor ficar pronto',
    )

    await daConta(d1, contaId).atualizar(contas, { onboardingEtapa: 'conexao' })
    expect(await prepararLembreteDeOnboarding(d1, { contaId, numero: 1 }, contexto)).toEqual({
      descartar: 'a pessoa já passou dessa etapa do onboarding',
    })
  })
})
