// Rotas da conexão do Google Agenda (E6.1). A regra mora em `shared/agenda/conexao.ts`; aqui só a
// sessão, os cookies e o redirecionamento. As duas rotas são navegação (GET), não `fetch`: levam ao
// Google e voltam para a tela.
import 'server-only'
import type { Sessao } from '@/lib/sessao'
import { visaoDaSessao } from '@/lib/sessao'
import {
  CAMINHO_DO_RETORNO_DA_AGENDA,
  cabecalhoDoCookie,
  concluirConexao,
  cookieDaConexao,
  iniciarConexao,
  lerConexaoEmAndamento,
} from '@shared/agenda/conexao'

/** Endereço de retorno cadastrado no Google: o domínio público, ou o local no `next dev`. */
function enderecoDeRetorno(sessao: Sessao): string {
  const base =
    process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : sessao.ambiente.SITE_URL
  return `${base}${CAMINHO_DO_RETORNO_DA_AGENDA}`
}

function redirecionar(destino: string, cookie: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: destino, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' },
  })
}

/** GET /api/agenda/conectar?voltar=/caminho: leva ao consentimento do Google. */
export async function conectar(requisicao: Request, sessao: Sessao): Promise<Response> {
  if (!sessao.ambiente.GOOGLE_CLIENT_ID || !sessao.ambiente.CHAVE_DE_CIFRAGEM) {
    return Response.json(
      { erro: 'A conexão do Google Agenda ainda não está configurada. Tente mais tarde.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  const { endereco, cookie } = await iniciarConexao({
    clientId: sessao.ambiente.GOOGLE_CLIENT_ID,
    chaveDeCifragem: sessao.ambiente.CHAVE_DE_CIFRAGEM,
    enderecoDeRetorno: enderecoDeRetorno(sessao),
    responsavelId: sessao.usuarioId,
    voltar: new URL(requisicao.url).searchParams.get('voltar'),
    emailSugerido: sessao.usuario.email,
    agora: Date.now(),
  })
  return redirecionar(endereco, cabecalhoDoCookie(cookie))
}

/** GET /api/agenda/retorno?code&state: grava a agenda e volta para a tela. */
export async function retorno(requisicao: Request, sessao: Sessao): Promise<Response> {
  const resultado = await concluirConexao({
    d1: sessao.ambiente.DB,
    contaId: sessao.contaId,
    responsavelId: sessao.usuarioId,
    visao: visaoDaSessao(sessao),
    ambiente: sessao.ambiente,
    emAndamento: await lerConexaoEmAndamento(
      cookieDaConexao(requisicao.headers.get('cookie')),
      sessao.ambiente.CHAVE_DE_CIFRAGEM,
    ),
    parametros: new URL(requisicao.url).searchParams,
    enderecoDeRetorno: enderecoDeRetorno(sessao),
    agora: Date.now(),
  })
  if (!resultado.conectou) {
    // Nada de token nem de código no log: só o motivo.
    console.warn('conexão da agenda não concluída', {
      evento: 'agenda_nao_conectou',
      contaId: sessao.contaId,
      motivo: resultado.motivo,
    })
  }
  // Endereço relativo ao próprio site: `voltar` já é um caminho interno conferido.
  return redirecionar(resultado.voltar, cabecalhoDoCookie(null))
}
