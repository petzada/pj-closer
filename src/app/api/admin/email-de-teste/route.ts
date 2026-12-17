// POST /api/admin/email-de-teste: manda um e-mail de teste pela MillionSend para o contato do
// fundador (`CONTATO_DE_PRIVACIDADE`). Só o fundador; para qualquer outra conta a rota não existe.
import { ErroDoEmail } from '@shared/contratos/email'
import { montarEmailDeTeste, provedorDeEmailDoAmbiente } from '@shared/email'
import { comFundador } from '@/lib/sessao'
import { CONTATO_DE_PRIVACIDADE } from '@/content/legal/empresa'

export const POST = comFundador(async (_requisicao, { ambiente }) => {
  const agora = Date.now()
  try {
    // O e-mail inteiro, com o HTML do modelo (título e marca): o teste mostra o que o cliente recebe.
    const { idNoProvedor } = await provedorDeEmailDoAmbiente(ambiente).enviar({
      ...montarEmailDeTeste(agora),
      para: CONTATO_DE_PRIVACIDADE,
    })
    return Response.json({ ok: true, para: CONTATO_DE_PRIVACIDADE, idNoProvedor })
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro)
    console.error('e-mail de teste não saiu', { evento: 'email_teste_falhou', erro: mensagem })
    const status = erro instanceof ErroDoEmail && erro.codigo === 'sem_configuracao' ? 503 : 502
    return Response.json({ erro: mensagem.slice(0, 300) }, { status })
  }
})
