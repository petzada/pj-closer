// Envio pela caixa de entrada: o usuário escreve no PJ Closer e a mensagem sai pelo número do bot.
// Fica aqui (e não na tela) para que a ordem "grava pendente, envia, confirma" seja a mesma de
// todo envio: é ela que faz o eco do provedor ser reconhecido e não calar o bot por engano.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../contratos/conta'
import { destinoDoContato, type ProvedorWhatsApp } from '../../../contratos/whatsapp'
import { repositorioDeConexoes } from '../conexoes/conexoes'
import { repositorioDeConversas, vendedorDaConversa, type Mensagem } from './conversas'
import { podeResponderPelaPlataforma } from '../../../vendedores/vigencia'

export class ErroDoEnvioDoUsuario extends Error {
  constructor(
    public readonly codigo:
      'conversa_inexistente' | 'sem_conexao' | 'sem_destino' | 'vendedor_parado' | 'provedor',
    mensagem: string,
  ) {
    super(mensagem)
    this.name = 'ErroDoEnvioDoUsuario'
  }
}

/**
 * O usuário envia uma mensagem pela caixa de entrada. Assume a conversa (o bot se cala) e devolve
 * a mensagem como ficou (`enviada`). Se o provedor recusar, a mensagem fica `falhou` e o erro sobe.
 */
export async function enviarMensagemDoUsuario(
  d1: D1Database,
  provedor: ProvedorWhatsApp,
  contaId: IdConta,
  entrada: { conversaId: string; texto: string },
  agora: number,
): Promise<Mensagem> {
  const conversa = await repositorioDeConversas(d1, contaId).obter(entrada.conversaId)
  if (!conversa) throw new ErroDoEnvioDoUsuario('conversa_inexistente', 'Conversa não encontrada.')
  if (!conversa.telefone && !conversa.jid)
    throw new ErroDoEnvioDoUsuario('sem_destino', 'A conversa não tem para onde enviar.')
  // A mensagem sai pelo número do vendedor da conversa (seção 16): é por ele que o eco volta e casa
  // com a conversa, e é com ele que a empresa vinha falando.
  const vendedorId = vendedorDaConversa(conversa)
  if (!(await podeResponderPelaPlataforma(d1, contaId, vendedorId, agora)))
    throw new ErroDoEnvioDoUsuario(
      'vendedor_parado',
      'O vendedor desta conversa não está em vigor: a conversa é só para leitura.',
    )
  const repo = repositorioDeConversas(d1, contaId, vendedorId)
  const conexao = await repositorioDeConexoes(d1, contaId, vendedorId).obterAtiva()
  if (!conexao || conexao.estado !== 'conectada')
    throw new ErroDoEnvioDoUsuario('sem_conexao', 'O número não está conectado.')

  const { mensagem } = await repo.prepararEnvio(
    conversa.id,
    { autor: 'usuario_plataforma', texto: entrada.texto },
    agora,
  )
  await repo.assumir(conversa.id, agora)
  try {
    const aceito = await provedor.enviarTexto(conexao.instancia, {
      para: destinoDoContato({ telefone: conversa.telefone, jid: conversa.jid ?? '' }),
      texto: mensagem.texto ?? entrada.texto,
    })
    const confirmada = await repo.confirmarEnvio(mensagem.id, aceito.idProvedor, agora)
    return confirmada ?? mensagem
  } catch (erro) {
    const texto = erro instanceof Error ? erro.message : String(erro)
    await repo.registrarFalhaDoEnvio(mensagem.id, texto)
    throw new ErroDoEnvioDoUsuario('provedor', texto)
  }
}
