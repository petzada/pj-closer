// Faixa de aviso da assinatura para a área logada. Componente de servidor, sem props: lê a conta
// da sessão e a assinatura (as mesmas leituras do layout e da guarda, guardadas por pedido) e não
// desenha nada quando a assinatura está em dia.
//
// Quem mostra é o layout da área logada (`src/app/(app)/layout.tsx`), logo acima de `{children}`:
// assim ela aparece em todas as telas. A assinatura é assunto do gestor (RF2): o responsável abre as
// telas dele sem a faixa, e a faixa não o barra.
import {
  assinaturaNaTela,
  faixaDaAssinatura,
  type FaixaDeAviso,
} from '@/app/api/assinatura/_lib/visao'
import { assinaturaDaSessao, exigirContaPronta, type Sessao } from '@/lib/sessao'
import { Faixa } from './faixa'

/** A faixa da conta logada, ou `null` se não há o que avisar. */
async function faixaDaSessao(sessao: Sessao): Promise<FaixaDeAviso | null> {
  // A conta do fundador é isenta: nunca há o que avisar. O responsável não cuida da assinatura.
  if (sessao.conta.papel === 'fundador' || sessao.papel !== 'gestor') return null
  try {
    return faixaDaAssinatura(assinaturaNaTela(await assinaturaDaSessao(sessao), Date.now()))
  } catch (erro) {
    // Um aviso que não carrega não pode derrubar a tela inteira.
    console.error('Falha ao montar a faixa da assinatura', erro)
    return null
  }
}

export async function FaixaDaAssinatura({ className }: { className?: string }) {
  const faixa = await faixaDaSessao(
    await exigirContaPronta({ assinatura: 'qualquer', papeis: ['gestor', 'responsavel'] }),
  )
  return faixa ? <Faixa faixa={faixa} className={className} /> : null
}
