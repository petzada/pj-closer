// Envio do aviso de fila acabando (#675): pelo WhatsApp pessoal da pessoa, a partir do número do
// próprio vendedor (como o aviso de proteção, `motor/src/saude/aviso-ao-usuario.ts`), e pelo e-mail
// da conta (tipo `ativacao_do_pagante`, `ativacao: 'fila_acabando'`, uma chave por vendedor e dia).
// A decisão de avisar e a trava de 2 dias ficam em `reabastecimento.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { textoDoAvisoDeFilaNoWhatsApp } from '../../../shared/aviso-de-fila'
import { ErroDoProvedor, type ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../../../shared/db/repos/contas/contas'
import { enfileirarSemFalhar } from '../../../shared/db/repos/emails/emails'
import { temOutroEmailDoVendedorRecente } from '../../../shared/db/repos/reabastecimento/reabastecimento'
import { ehOMesmoCelular } from '../../../shared/numero-pessoal'
import { diaEmBrasilia } from '../../../shared/regras/brasilia'
import { comNomeDoVendedor, nomeDoVendedorNoAviso } from '../../../shared/vendedores/nome'
import { paraEnvio } from '../../../shared/whatsapp/numero'
import type { AvisoDeFila } from './reabastecimento'

export interface DependenciasDoAvisoDeFila {
  d1: D1Database
  provedor(): Pick<ProvedorWhatsApp, 'enviarTexto'>
  siteUrl: string | null | undefined
}

/** Chave do e-mail: um por vendedor por dia (a trava de 2 dias já vem antes). */
export function chaveDoEmailDeFila(vendedorId: string, agora: number): string {
  return `fila:${vendedorId}:${diaEmBrasilia(agora)}`
}

/** Manda o aviso pelos dois canais. Nunca lança: o que falhar fica no log. */
export function avisarFilaAcabando(deps: DependenciasDoAvisoDeFila) {
  return async (aviso: AvisoDeFila): Promise<void> => {
    await peloWhatsApp(deps, aviso)
    // Com e-mail de vendedor parado ou resumo semanal recente, o aviso fica no WhatsApp e no Início.
    if (await temOutroEmailDoVendedorRecente(deps.d1, aviso.contaId, aviso.agora)) return
    await enfileirarSemFalhar(
      deps.d1,
      aviso.contaId,
      {
        tipo: 'ativacao_do_pagante',
        chave: chaveDoEmailDeFila(aviso.vendedorId, aviso.agora),
        dados: { ativacao: 'fila_acabando', vendedorId: aviso.vendedorId },
      },
      aviso.agora,
    )
  }
}

async function peloWhatsApp(deps: DependenciasDoAvisoDeFila, aviso: AvisoDeFila): Promise<void> {
  const { contaId, vendedorId } = aviso
  try {
    const conta = await repositorioDeContas(deps.d1, contaId).obter()
    const pessoal = conta?.whatsappPessoal?.trim()
    if (!pessoal) return
    const conexao = await repositorioDeConexoes(deps.d1, contaId, vendedorId).obterAtiva()
    // O bot nunca escreve para o próprio número.
    if (conexao?.estado !== 'conectada' || ehOMesmoCelular(conexao.numero, pessoal)) return
    await deps.provedor().enviarTexto(conexao.instancia, {
      para: { telefone: paraEnvio(pessoal) },
      texto: comNomeDoVendedor(
        textoDoAvisoDeFilaNoWhatsApp(aviso.dados, deps.siteUrl),
        await nomeDoVendedorNoAviso(deps.d1, contaId, vendedorId),
      ),
    })
  } catch (erro) {
    const restricao = erro instanceof ErroDoProvedor && erro.codigo === 'restricao_de_envio'
    console.error('reabastecimento: aviso de fila não saiu pelo WhatsApp', {
      evento: restricao ? 'fila_aviso_restricao' : 'fila_aviso_falhou',
      contaId,
      vendedorId,
      erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
    })
  }
}
