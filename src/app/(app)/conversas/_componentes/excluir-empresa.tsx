'use client'

// "Excluir empresa" (melhorias do feedback, tema 1): a mesma confirmação na conversa, no cartão do
// funil e na fila da campanha. Excluir oculta a empresa para sempre nesta conta: sai da fila, a
// conversa é encerrada e ela não volta nas buscas (`POST /api/empresas/excluir`).
import { avisar } from '@/components/base/aviso'
import { Confirmacao } from '@/components/base/confirmacao'

import { enviar, mensagemDoErro } from './cliente'

/** Quem excluir: a conversa (empresa já abordada) ou a empresa que ainda espera na fila. */
export type AlvoDaExclusao = { conversaId: string } | { leadId: string }

const URL_DE_EXCLUIR = '/api/empresas/excluir'

/** O que acontece, dito antes de confirmar. Na fila ainda não há conversa para encerrar. */
export const O_QUE_ACONTECE_AO_EXCLUIR = {
  conversa:
    'A conversa é encerrada e o PJ Closer não responde mais esta empresa. Ela some das suas listas e não aparece mais nas suas buscas. O histórico fica guardado: se ela escrever de novo, a conversa aparece para você.',
  fila: 'Ela sai da fila sem receber mensagem, some das suas listas e não aparece mais nas suas buscas.',
} as const

/**
 * Confirmação de "Excluir empresa". `aoConcluir` só é chamado depois que o servidor confirmou; em
 * caso de falha a janela fecha, sai um aviso com a frase do servidor e nada muda na tela.
 */
export function JanelaDeExcluirEmpresa({
  alvo,
  empresa,
  aberta,
  aoMudar,
  aoConcluir,
}: {
  alvo: AlvoDaExclusao
  empresa: string
  aberta: boolean
  aoMudar: (aberta: boolean) => void
  aoConcluir: () => void
}) {
  return (
    <Confirmacao
      aberta={aberta}
      aoMudar={aoMudar}
      titulo={<span className="wrap-anywhere">Excluir {empresa}?</span>}
      descricao={O_QUE_ACONTECE_AO_EXCLUIR['conversaId' in alvo ? 'conversa' : 'fila']}
      textoConfirmar="Sim, excluir"
      textoTrabalhando="Excluindo…"
      perigosa
      aoConfirmar={async () => {
        try {
          await enviar(URL_DE_EXCLUIR, alvo)
          avisar.sucesso(
            `${empresa} foi excluída.`,
            'Ela não aparece mais nas suas listas nem nas suas buscas.',
          )
          aoConcluir()
        } catch (falha) {
          avisar.erro('Não deu para excluir a empresa.', mensagemDoErro(falha))
        }
      }}
    />
  )
}
