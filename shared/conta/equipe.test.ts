import { describe, expect, it } from 'vitest'
import type { D1Database } from '@cloudflare/workers-types'
import type { EmailParaEnviar } from '../contratos/email'
import type { IdConta } from '../contratos/conta'
import { gestorPrincipalDa } from '../contratos/usuarios-da-conta'
import { AVISO_DE_QUEDA_NAO_SAIU } from '../agenda/agenda-dos-responsaveis'
import { repositorioDaAgendaGoogle } from '../agenda/agendas'
import { repositorioDeAgendas } from '../db/repos/agendas/agendas'
import { repositorioDeUsuariosDaConta } from '../db/repos/conta/usuarios'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelComLoginDeTeste,
} from '../db/testes/isolamento'
import { PRAZO_DO_CONVITE_MS } from './convite'
import {
  aceitarConvite,
  conferirConvite,
  convidarResponsavel,
  informarWhatsapp,
  lerEquipe,
  reenviarConvite,
  type DependenciasDoConvite,
} from './equipe'

const AGORA = 1_800_000_000_000

/** Dependências com o e-mail simulado: guarda o que sairia, sem provedor. */
function dependencias(d1: D1Database, contaId: IdConta, agora = AGORA, falhar = false) {
  const enviados: EmailParaEnviar[] = []
  const deps: DependenciasDoConvite = {
    d1,
    contaId,
    agora,
    siteUrl: 'https://exemplo.invalid',
    quemConvidou: 'Gestor Teste',
    async enviarEmail(email) {
      if (falhar) throw new Error('sem configuração')
      enviados.push(email)
    },
  }
  return { deps, enviados }
}

/** O token que foi no link do e-mail. */
function tokenDo(email: EmailParaEnviar): { conta: string; token: string } {
  const [, conta, token] = /\/convite\/([^/\s]+)\/([A-Za-z0-9_-]{43})/.exec(email.texto)!
  return { conta: decodeURIComponent(conta), token }
}

/** Um login do Google sem conta própria (como o convidado que nunca entrou). */
async function loginSemConta(d1: D1Database) {
  const outra = await criarContaDeTeste(d1, 'outra')
  const { id, login } = await criarResponsavelComLoginDeTeste(d1, outra, 'convidado')
  await repositorioDeUsuariosDaConta(d1, outra).remover(id, 1)
  return { login, email: `${login}@teste.invalid` }
}

describe('equipe: convite de responsável', () => {
  it('convida, manda o link por e-mail e o convidado aceita uma vez', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const convidado = await loginSemConta(d1)
    const { deps, enviados } = dependencias(d1, contaId)

    const convite = await convidarResponsavel(deps, convidado.email.toUpperCase())
    expect(convite).toMatchObject({ ok: true, emailEnviado: true })
    if (!convite.ok) throw new Error('convite recusado')
    expect(enviados).toHaveLength(1)
    expect(enviados[0].para).toBe(convidado.email)
    const { conta, token } = tokenDo(enviados[0])
    expect(conta).toBe(contaId)
    // O banco não guarda o token em claro.
    const linha = await repositorioDeUsuariosDaConta(d1, contaId).obter(convite.id)
    expect(linha?.conviteHash).not.toBe(token)

    const pedido = {
      contaId: conta,
      token,
      login: convidado.login,
      emailDoLogin: convidado.email,
      emailVerificado: true,
    }
    expect(await aceitarConvite({ d1, agora: AGORA + 1 }, pedido)).toBe('aceito')
    const aceito = await repositorioDeUsuariosDaConta(d1, contaId).obter(convite.id)
    expect(aceito).toMatchObject({
      usuarioId: convidado.login,
      estado: 'ativo',
      aceitoEm: AGORA + 1,
      conviteHash: null,
    })
    // Abrir o link de novo, já aceito, só confirma.
    expect(await aceitarConvite({ d1, agora: AGORA + 2 }, pedido)).toBe('aceito')
  })

  it('recusa e-mail incompleto e e-mail que já está na equipe', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const { deps, enviados } = dependencias(d1, contaId)
    expect(await convidarResponsavel(deps, 'joao@')).toMatchObject({
      ok: false,
      recusa: 'email_invalido',
    })
    await convidarResponsavel(deps, 'joao@exemplo.invalid')
    expect(await convidarResponsavel(deps, 'JOAO@exemplo.invalid')).toMatchObject({
      ok: false,
      recusa: 'ja_na_conta',
    })
    expect(enviados).toHaveLength(1)
  })

  it('o convite fica gravado mesmo quando o e-mail não sai', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const { deps } = dependencias(d1, contaId, AGORA, true)
    expect(await convidarResponsavel(deps, 'joao@exemplo.invalid')).toMatchObject({
      ok: true,
      emailEnviado: false,
    })
    expect((await lerEquipe(d1, contaId, AGORA)).map((m) => m.situacao)).toEqual([
      'ativo',
      'convite_pendente',
    ])
  })

  it('vence em 7 dias; o reenvio troca o link e recomeça o prazo', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const convidado = await loginSemConta(d1)
    const { deps, enviados } = dependencias(d1, contaId)
    const convite = await convidarResponsavel(deps, convidado.email)
    if (!convite.ok) throw new Error('convite recusado')
    const antigo = tokenDo(enviados[0])
    const depois = AGORA + PRAZO_DO_CONVITE_MS
    const pedido = {
      contaId: antigo.conta,
      login: convidado.login,
      emailDoLogin: convidado.email,
      emailVerificado: true,
    }

    expect(await aceitarConvite({ d1, agora: depois }, { ...pedido, token: antigo.token })).toBe(
      'vencido',
    )
    const equipe = await lerEquipe(d1, contaId, depois)
    expect(equipe[1]).toMatchObject({ situacao: 'convite_vencido', diasDoConvite: 7 })

    const reenvio = await reenviarConvite({ ...deps, agora: depois }, convite.id)
    expect(reenvio).toMatchObject({ ok: true, emailEnviado: true })
    const novo = tokenDo(enviados[1])
    expect(novo.token).not.toBe(antigo.token)
    // O link antigo deixou de valer; o novo vale.
    expect(
      await aceitarConvite({ d1, agora: depois + 1 }, { ...pedido, token: antigo.token }),
    ).toBe('invalido')
    expect(await aceitarConvite({ d1, agora: depois + 1 }, { ...pedido, token: novo.token })).toBe(
      'aceito',
    )
    // Aceito, não há mais convite para reenviar.
    expect(await reenviarConvite(deps, convite.id)).toMatchObject({
      ok: false,
      recusa: 'nao_encontrado',
    })
  })

  it('só aceita o login do e-mail convidado, sem conta própria e sem outra conta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const convidado = await loginSemConta(d1)
    const { deps, enviados } = dependencias(d1, contaId)
    await convidarResponsavel(deps, convidado.email)
    const { conta, token } = tokenDo(enviados[0])
    const agora = { d1, agora: AGORA + 1 }

    const intruso = await loginSemConta(d1)
    expect(
      await aceitarConvite(agora, {
        contaId: conta,
        token,
        login: intruso.login,
        emailDoLogin: intruso.email,
        emailVerificado: true,
      }),
    ).toBe('outro_email')

    // Quem já tem conta própria (o gestor de outra conta) não entra pelo convite.
    const dono = await criarContaDeTeste(d1, 'dono')
    expect(
      await aceitarConvite(agora, {
        contaId: conta,
        token,
        login: dono,
        emailDoLogin: convidado.email,
        emailVerificado: true,
      }),
    ).toBe('login_com_conta')

    // Login já ativo em outra conta: uma conta por login.
    const terceira = await criarContaDeTeste(d1, 'terceira')
    const ativo = await criarResponsavelComLoginDeTeste(d1, terceira, 'ativo')
    const { deps: deps2, enviados: enviados2 } = dependencias(d1, contaId)
    await convidarResponsavel(deps2, `${ativo.login}@teste.invalid`)
    const segundo = tokenDo(enviados2[0])
    expect(
      await aceitarConvite(agora, {
        contaId: segundo.conta,
        token: segundo.token,
        login: ativo.login,
        emailDoLogin: `${ativo.login}@teste.invalid`,
        emailVerificado: true,
      }),
    ).toBe('login_em_outra_conta')

    // O convite continua pendente para o login certo.
    expect(
      await aceitarConvite(agora, {
        contaId: conta,
        token,
        login: convidado.login,
        emailDoLogin: convidado.email,
        emailVerificado: true,
      }),
    ).toBe('aceito')
  })

  it('o link só vale na conta de quem convidou', async () => {
    const d1 = bancoDeTeste()
    const contaA = await criarContaDeTeste(d1, 'a')
    const contaB = await criarContaDeTeste(d1, 'b')
    const convidado = await loginSemConta(d1)
    const { deps, enviados } = dependencias(d1, contaA)
    const convite = await convidarResponsavel(deps, convidado.email)
    if (!convite.ok) throw new Error('convite recusado')
    const { token } = tokenDo(enviados[0])

    const pedido = {
      token,
      login: convidado.login,
      emailDoLogin: convidado.email,
      emailVerificado: true,
    }
    expect(await aceitarConvite({ d1, agora: AGORA }, { ...pedido, contaId: contaB })).toBe(
      'invalido',
    )
    // O gestor de B não reenvia o convite de A.
    expect(await reenviarConvite(dependencias(d1, contaB).deps, convite.id)).toMatchObject({
      ok: false,
      recusa: 'nao_encontrado',
    })
    expect((await lerEquipe(d1, contaB, AGORA)).map((m) => m.email)).not.toContain(convidado.email)
  })

  it('o WhatsApp do responsável é gravado só com dígitos e DDI', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const { id } = await criarResponsavelComLoginDeTeste(d1, contaId)
    const base = { d1, contaId, usuarioId: id, visao: { responsavelId: id }, agora: AGORA }

    expect(await informarWhatsapp(base, '(11) 3000-0000')).toMatchObject({ ok: false })
    expect(await informarWhatsapp(base, '+55 (11) 90000-0000')).toEqual({
      ok: true,
      whatsapp: '5511900000000',
    })
    const equipe = await lerEquipe(d1, contaId, AGORA)
    expect(equipe.find((m) => m.id === id)).toMatchObject({
      whatsapp: '5511900000000',
      agendaConectada: false,
    })
    // O responsável não grava o WhatsApp de outro (o do gestor).
    expect(
      await informarWhatsapp({ ...base, usuarioId: gestorPrincipalDa(contaId) }, '(11) 90000-0001'),
    ).toMatchObject({ ok: false })
  })

  it('o convite de gestor entra como gestor; o gestor convidado convida, mas não é o principal', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const convidado = await loginSemConta(d1)
    const { deps, enviados } = dependencias(d1, contaId)
    expect(await convidarResponsavel(deps, convidado.email, 'gestor')).toMatchObject({ ok: true })
    const { conta, token } = tokenDo(enviados[0])
    expect(
      await aceitarConvite(
        { d1, agora: AGORA + 1 },
        {
          contaId: conta,
          token,
          login: convidado.login,
          emailDoLogin: convidado.email,
          emailVerificado: true,
        },
      ),
    ).toBe('aceito')
    const linha = await repositorioDeUsuariosDaConta(d1, contaId).doLogin(convidado.login)
    expect(linha).toMatchObject({ papel: 'gestor', estado: 'ativo' })
    expect(linha?.id).not.toBe(gestorPrincipalDa(contaId))
    expect(
      (await lerEquipe(d1, contaId, AGORA + 1)).filter((m) => m.papel === 'gestor'),
    ).toHaveLength(2)
  })

  it('abrir o link só confere: mostra papel, empresa e quem convidou, sem aceitar', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const convidado = await loginSemConta(d1)
    const { deps, enviados } = dependencias(d1, contaId)
    const convite = await convidarResponsavel(deps, convidado.email, 'gestor')
    if (!convite.ok) throw new Error('convite recusado')
    const { conta, token } = tokenDo(enviados[0])
    const pedido = {
      contaId: conta,
      token,
      login: convidado.login,
      emailDoLogin: convidado.email,
      emailVerificado: true,
    }
    const agora = { d1, agora: AGORA + 1 }

    expect(await conferirConvite(agora, pedido)).toMatchObject({
      situacao: 'pendente',
      papel: 'gestor',
    })
    expect(await repositorioDeUsuariosDaConta(d1, contaId).obter(convite.id)).toMatchObject({
      estado: 'convidado',
      usuarioId: null,
    })
    expect(
      await conferirConvite(agora, { ...pedido, emailDoLogin: 'outro@exemplo.invalid' }),
    ).toEqual({ situacao: 'outro_email' })
    expect(await conferirConvite(agora, { ...pedido, token: 'x'.repeat(43) })).toEqual({
      situacao: 'invalido',
    })

    expect(await aceitarConvite(agora, pedido)).toBe('aceito')
    expect(await conferirConvite(agora, pedido)).toMatchObject({
      situacao: 'aceito',
      papel: 'gestor',
    })
  })

  it('e-mail sem confirmação do Google não aceita nem confere o convite', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const convidado = await loginSemConta(d1)
    const { deps, enviados } = dependencias(d1, contaId)
    const convite = await convidarResponsavel(deps, convidado.email)
    if (!convite.ok) throw new Error('convite recusado')
    const { conta, token } = tokenDo(enviados[0])
    const pedido = {
      contaId: conta,
      token,
      login: convidado.login,
      emailDoLogin: convidado.email,
      emailVerificado: false,
    }
    expect(await aceitarConvite({ d1, agora: AGORA + 1 }, pedido)).toBe('email_nao_verificado')
    expect(await conferirConvite({ d1, agora: AGORA + 1 }, pedido)).toEqual({
      situacao: 'email_nao_verificado',
    })
    expect(await repositorioDeUsuariosDaConta(d1, contaId).obter(convite.id)).toMatchObject({
      estado: 'convidado',
    })
  })

  it('o e-mail fala do botão; só o do responsável promete WhatsApp e agenda', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const { deps, enviados } = dependencias(d1, contaId)
    await convidarResponsavel(deps, 'resp@exemplo.invalid')
    await convidarResponsavel(deps, 'gestor@exemplo.invalid', 'gestor')
    const [responsavel, gestor] = enviados
    expect(responsavel.texto).toContain('Aceitar convite')
    expect(responsavel.texto).toContain('WhatsApp')
    expect(gestor.texto).toContain('Aceitar convite')
    expect(gestor.texto).toContain('como gestor')
    expect(gestor.texto).not.toContain('WhatsApp')
  })

  it('limite de 20 convites por dia por conta, contando os reenvios', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const { deps } = dependencias(d1, contaId)

    // Recusas que não enviam nada não gastam: e-mail incompleto e e-mail já na equipe.
    await convidarResponsavel(deps, 'joao@')
    const primeiro = await convidarResponsavel(deps, 'limite-0@exemplo.invalid')
    if (!primeiro.ok) throw new Error('convite recusado')
    await convidarResponsavel(deps, 'limite-0@exemplo.invalid')
    // E-mail que não saiu também não gasta.
    await convidarResponsavel(dependencias(d1, contaId, AGORA, true).deps, 'falhou@exemplo.invalid')

    for (let i = 1; i < 10; i++) {
      expect(await convidarResponsavel(deps, `limite-${i}@exemplo.invalid`)).toMatchObject({
        ok: true,
      })
    }
    for (let i = 0; i < 10; i++) {
      expect(await reenviarConvite(deps, primeiro.id)).toMatchObject({ ok: true })
    }
    // 10 convites + 10 reenvios = 20: o 21º, convite ou reenvio, é recusado.
    expect(await convidarResponsavel(deps, 'limite-21@exemplo.invalid')).toMatchObject({
      ok: false,
      recusa: 'limite_do_dia',
    })
    expect(await reenviarConvite(deps, primeiro.id)).toMatchObject({
      ok: false,
      recusa: 'limite_do_dia',
    })
    expect((await lerEquipe(d1, contaId, AGORA)).map((m) => m.email)).not.toContain(
      'limite-21@exemplo.invalid',
    )

    // Outra conta tem o próprio limite.
    const outra = await criarContaDeTeste(d1, 'outra')
    expect(
      await convidarResponsavel(dependencias(d1, outra).deps, 'outra@exemplo.invalid'),
    ).toMatchObject({ ok: true })

    // No dia seguinte (Brasília), volta a valer.
    const amanha = { ...deps, agora: AGORA + 24 * 60 * 60 * 1000 }
    expect(await convidarResponsavel(amanha, 'amanha@exemplo.invalid')).toMatchObject({ ok: true })
  })

  it('agenda caída aparece desconectada; sem o aviso ao responsável, a tela diz', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const avisado = await criarResponsavelComLoginDeTeste(d1, contaId, 'avisado')
    const semAviso = await criarResponsavelComLoginDeTeste(d1, contaId, 'sem-aviso')
    const conectado = await criarResponsavelComLoginDeTeste(d1, contaId, 'conectado')
    const agendas = repositorioDeAgendas(d1, contaId, { gestor: true })
    const google = repositorioDaAgendaGoogle(d1, contaId)
    const nova = (responsavelId: typeof avisado.id) => ({
      responsavelId,
      provedor: 'google' as const,
      email: null,
      calendarioId: 'primary',
      tokenCifrado: 'cifrado-de-teste',
      escopos: null,
    })
    const a = await agendas.conectar(nova(avisado.id), AGORA)
    const b = await agendas.conectar(nova(semAviso.id), AGORA)
    await agendas.conectar(nova(conectado.id), AGORA)
    await google.marcarExpirada(a.id, 'revogada', AGORA + 1)
    await google.marcarExpirada(b.id, 'revogada', AGORA + 1)
    await google.registrarFalha(b.id, `revogada ${AVISO_DE_QUEDA_NAO_SAIU}: fora`, AGORA + 2)

    const equipe = await lerEquipe(d1, contaId, AGORA + 3)
    const de = (id: string) => equipe.find((m) => m.id === id)
    expect(de(avisado.id)).toMatchObject({ agendaConectada: false, responsavelNaoAvisado: false })
    expect(de(semAviso.id)).toMatchObject({ agendaConectada: false, responsavelNaoAvisado: true })
    expect(de(conectado.id)).toMatchObject({ agendaConectada: true, responsavelNaoAvisado: false })
  })
})
