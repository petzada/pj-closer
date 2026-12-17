// Conexão do Google Agenda (E6.1) com o Google simulado: nenhuma chamada à API real.
import { describe, expect, it } from 'vitest'
import { decifrar } from '../contratos/cifragem'
import { repositorioDeAgendas } from '../db/repos/agendas/agendas'
import { bancoDeTeste, criarContaDeTeste, criarResponsavelDeTeste } from '../db/testes/isolamento'
import {
  cabecalhoDoCookie,
  concluirConexao,
  cookieDaConexao,
  desafioDoVerificador,
  iniciarConexao,
  lerConexaoEmAndamento,
  retornoSeguro,
  type PedidoDeConclusao,
} from './conexao'
import { ESCOPOS_DA_AGENDA } from './google'
import { AMBIENTE_DE_TESTE, googleSimulado } from './testes/google-simulado'

const RETORNO = 'https://app.exemplo.test/api/agenda/retorno'
const T0 = Date.UTC(2026, 11, 14, 12)

async function cenario() {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'agenda')
  const responsavelId = await criarResponsavelDeTeste(d1, contaId)
  const google = googleSimulado()
  google.codigos.set('codigo-bom', {
    tokenDeRenovacao: 'renovacao-de-teste',
    email: 'responsavel@exemplo.invalid',
  })
  const { endereco, cookie } = await iniciarConexao({
    clientId: AMBIENTE_DE_TESTE.GOOGLE_CLIENT_ID,
    chaveDeCifragem: AMBIENTE_DE_TESTE.CHAVE_DE_CIFRAGEM,
    enderecoDeRetorno: RETORNO,
    responsavelId,
    voltar: '/convite/agenda?voltou=1',
    emailSugerido: 'responsavel@exemplo.invalid',
    agora: T0,
  })
  const emAndamento = (await lerConexaoEmAndamento(cookie, AMBIENTE_DE_TESTE.CHAVE_DE_CIFRAGEM))!
  const concluir = (
    mudar: Partial<PedidoDeConclusao> = {},
    parametros: Record<string, string> = {},
  ) =>
    concluirConexao({
      d1,
      contaId,
      responsavelId,
      visao: { responsavelId },
      ambiente: AMBIENTE_DE_TESTE,
      google: google.cliente(),
      emAndamento,
      parametros: new URLSearchParams({
        code: 'codigo-bom',
        state: emAndamento.estado,
        ...parametros,
      }),
      enderecoDeRetorno: RETORNO,
      agora: T0 + 60_000,
      ...mudar,
    })
  const agendas = () => repositorioDeAgendas(d1, contaId, { gestor: true }).listar()
  return { d1, contaId, responsavelId, google, endereco, cookie, emAndamento, concluir, agendas }
}

describe('conexão do Google Agenda', () => {
  it('o início pede a agenda offline, com state e PKCE guardados no cookie', async () => {
    const { endereco, emAndamento, cookie } = await cenario()
    const url = new URL(endereco)
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    const p = url.searchParams
    expect(p.get('redirect_uri')).toBe(RETORNO)
    expect(p.get('access_type')).toBe('offline')
    expect(p.get('prompt')).toBe('consent')
    for (const escopo of ESCOPOS_DA_AGENDA) expect(p.get('scope')).toContain(escopo)
    expect(p.get('state')).toBe(emAndamento.estado)
    expect(p.get('code_challenge')).toBe(await desafioDoVerificador(emAndamento.verificador))
    expect(p.get('code_challenge_method')).toBe('S256')
    expect(emAndamento.voltar).toBe('/convite/agenda?voltou=1')
    // O cookie vai e volta pelo cabeçalho.
    const cabecalho = cabecalhoDoCookie(cookie)
    expect(cabecalho).toContain('HttpOnly')
    expect(cabecalho).toContain('Path=/api/agenda')
    expect(cookieDaConexao(`outro=1; ${cabecalho.split(';')[0]}`)).toBe(cookie)
  })

  it('a volta grava a agenda com o token cifrado e o e-mail do Google', async () => {
    const { concluir, agendas, google } = await cenario()
    const resultado = await concluir()
    expect(resultado).toMatchObject({ conectou: true, voltar: '/convite/agenda?voltou=1' })
    const [agenda] = await agendas()
    expect(agenda).toMatchObject({
      estado: 'conectada',
      email: 'responsavel@exemplo.invalid',
      calendarioId: 'primary',
    })
    expect(agenda.tokenCifrado).not.toContain('renovacao-de-teste')
    expect(await decifrar(agenda.tokenCifrado, AMBIENTE_DE_TESTE.CHAVE_DE_CIFRAGEM, 'agenda')).toBe(
      'renovacao-de-teste',
    )
    // A troca levou o verificador do PKCE.
    expect(google.pedidos[0].corpo).toContain('code_verifier=')
  })

  it('recusa state trocado, outro responsável, volta vencida e consentimento negado', async () => {
    const { concluir, agendas, d1, contaId } = await cenario()
    expect(await concluir({}, { state: 'outro' })).toMatchObject({
      conectou: false,
      motivo: 'estado_diferente',
    })
    const outro = await criarResponsavelDeTeste(d1, contaId)
    expect(await concluir({ responsavelId: outro, visao: { responsavelId: outro } })).toMatchObject(
      {
        motivo: 'outro_responsavel',
      },
    )
    expect(await concluir({ agora: T0 + 11 * 60_000 })).toMatchObject({ motivo: 'expirou' })
    expect(await concluir({}, { error: 'access_denied' })).toMatchObject({
      motivo: 'google_recusou',
    })
    expect(await concluir({ emAndamento: null })).toMatchObject({
      motivo: 'sem_conexao_em_andamento',
      voltar: '/inicio',
    })
    expect(await agendas()).toEqual([])
  })

  it('sem a permissão da agenda (desmarcada no consentimento) não conecta', async () => {
    const { concluir, agendas, google } = await cenario()
    google.codigos.set('codigo-bom', {
      tokenDeRenovacao: 'renovacao-de-teste',
      email: 'responsavel@exemplo.invalid',
      escopos: 'openid email',
    })
    expect(await concluir()).toMatchObject({ conectou: false, motivo: 'sem_permissao_da_agenda' })
    expect(await agendas()).toEqual([])
  })

  it('código recusado pelo Google ou sem chave de cifragem não conecta e não lança', async () => {
    const { concluir, agendas } = await cenario()
    expect(await concluir({}, { code: 'codigo-velho' })).toMatchObject({
      conectou: false,
      motivo: 'falha_ao_conectar',
    })
    expect(
      await concluir({ ambiente: { ...AMBIENTE_DE_TESTE, CHAVE_DE_CIFRAGEM: undefined } }),
    ).toMatchObject({ conectou: false, motivo: 'falha_ao_conectar' })
    expect(await agendas()).toEqual([])
  })

  it('reconectar troca a agenda viva (a expirada sai)', async () => {
    const { concluir, agendas } = await cenario()
    await concluir()
    await concluir()
    expect(await agendas()).toHaveLength(1)
  })

  it('o retorno só aceita caminho interno', () => {
    expect(retornoSeguro('/onboarding?x=1#fim')).toBe('/onboarding?x=1#fim')
    for (const ruim of [
      'https://exemplo.invalid',
      '//exemplo.invalid',
      '/\\exemplo.invalid',
      '/\t/exemplo.invalid',
      '/\n/exemplo.invalid',
      '/\r/exemplo.invalid',
      '/.//exemplo.invalid',
      null,
    ]) {
      expect(retornoSeguro(ruim)).toBe('/inicio')
    }
  })

  it('o retorno decodificado da query também é conferido', () => {
    const voltar = (query: string) => new URLSearchParams(query).get('voltar')
    expect(retornoSeguro(voltar('voltar=%2Fequipe%3Fa%3D1'))).toBe('/equipe?a=1')
    for (const ruim of [
      'voltar=%2F%09%2Fexemplo.invalid',
      'voltar=%2F%0A%2Fexemplo.invalid',
      'voltar=%2F%2Fexemplo.invalid',
      'voltar=%2F%5Cexemplo.invalid',
      'voltar=https%3A%2F%2Fexemplo.invalid',
      'voltar=%2F%2E%2F%2Fexemplo.invalid',
    ]) {
      expect(retornoSeguro(voltar(ruim))).toBe('/inicio')
    }
  })

  it('o cookie é assinado: alterado, sem assinatura ou de outra chave não vale', async () => {
    const { cookie } = await cenario()
    const chave = AMBIENTE_DE_TESTE.CHAVE_DE_CIFRAGEM
    expect(await lerConexaoEmAndamento(cookie, chave)).not.toBeNull()
    const [carga, assinatura] = cookie.split('.')
    const original = JSON.parse(atob(carga.replace(/-/g, '+').replace(/_/g, '/')))
    const forjada = btoa(JSON.stringify({ ...original, voltar: '/outro' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    expect(await lerConexaoEmAndamento(`${forjada}.${assinatura}`, chave)).toBeNull()
    expect(await lerConexaoEmAndamento(carga, chave)).toBeNull()
    expect(await lerConexaoEmAndamento(cookie, btoa('outra-chave-de-teste-com-32-byte'))).toBeNull()
    expect(await lerConexaoEmAndamento('lixo', chave)).toBeNull()
  })

  it('voltar perigoso cai no padrão, mesmo quando o Google recusa', async () => {
    const { concluir, emAndamento } = await cenario()
    const perigoso = { ...emAndamento, voltar: retornoSeguro('/\t/exemplo.invalid') }
    expect(await concluir({ emAndamento: perigoso }, { error: 'access_denied' })).toMatchObject({
      motivo: 'google_recusou',
      voltar: '/inicio',
    })
  })
})
