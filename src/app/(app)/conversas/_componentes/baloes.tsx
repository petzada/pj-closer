import { Fragment, type ReactNode } from 'react'
import { ImageIcon, MicIcon } from 'lucide-react'

import { Balao, Marco } from '@/components/base/pecas'

import { diaDaMensagem, horaDaMensagem, rotuloDoDia } from '../formato'
import type { MensagemDaTela } from '../tipos'

/** O que vai dentro do balão: texto, áudio com a transcrição ou imagem com a legenda. */
function Conteudo({ mensagem }: { mensagem: MensagemDaTela }) {
  if (mensagem.tipo === 'audio')
    return (
      <>
        <span className="flex items-center gap-1.5 text-sm font-bold">
          <MicIcon aria-hidden="true" className="size-4" />
          Áudio
        </span>
        {mensagem.transcricao ?? (
          <span className="italic opacity-80">Ainda sem transcrição. Ouça no seu WhatsApp.</span>
        )}
      </>
    )
  if (mensagem.tipo === 'imagem')
    return (
      <>
        <span className="flex items-center gap-1.5 text-sm font-bold">
          <ImageIcon aria-hidden="true" className="size-4" />
          Imagem
        </span>
        {mensagem.texto ? <span className="block">{mensagem.texto}</span> : null}
        <span className="block italic opacity-80">Veja a imagem no seu WhatsApp.</span>
      </>
    )
  return <>{mensagem.texto || '[mensagem]'}</>
}

function Mensagem({
  mensagem,
  aoTentarDeNovo,
}: {
  mensagem: MensagemDaTela
  /** Reenvia o texto de uma mensagem do usuário que falhou. Sem ela, a falha fica só marcada. */
  aoTentarDeNovo?: (texto: string) => void
}) {
  if (mensagem.autor === 'sistema')
    return (
      <div
        role="listitem"
        className="bg-pedra my-1.5 max-w-[90%] self-center rounded-xl px-3.5 py-2 text-center"
      >
        <span className="block text-sm font-bold">
          Aviso automático para a empresa · {horaDaMensagem(mensagem.horario)}
        </span>
        {mensagem.texto}
      </div>
    )

  const falhou = mensagem.estado === 'falhou'
  const de = mensagem.autor === 'lead' ? 'empresa' : mensagem.autor === 'bot' ? 'pj-closer' : 'voce'
  const podeReenviar =
    falhou &&
    !!aoTentarDeNovo &&
    mensagem.autor === 'usuario_plataforma' &&
    mensagem.tipo === 'texto' &&
    !!mensagem.texto
  return (
    <>
      <Balao
        role="listitem"
        de={de}
        falhou={falhou}
        rodape={
          falhou
            ? 'Não foi enviada'
            : mensagem.estado === 'pendente'
              ? 'Enviando…'
              : horaDaMensagem(mensagem.horario)
        }
      >
        {mensagem.autor === 'bot' ? (
          <span className="mb-0.5 block text-sm font-bold">PJ Closer</span>
        ) : mensagem.autor === 'usuario_aparelho' ? (
          <span className="mb-0.5 block text-sm font-bold">Você, pelo WhatsApp</span>
        ) : (
          <span className="sr-only">{mensagem.autor === 'lead' ? 'Empresa: ' : 'Você: '}</span>
        )}
        <Conteudo mensagem={mensagem} />
      </Balao>
      {podeReenviar ? (
        // A saída fica na própria mensagem que falhou, logo abaixo dela.
        <button
          type="button"
          onClick={() => aoTentarDeNovo(mensagem.texto ?? '')}
          className="text-perigo focus-visible:ring-ring -mt-2 inline-flex min-h-11 cursor-pointer items-center self-end rounded-md px-1 font-bold underline underline-offset-4 outline-none focus-visible:ring-2"
        >
          Tentar de novo
        </button>
      ) : null}
    </>
  )
}

/**
 * As mensagens da conversa em balões, separadas por dia. À esquerda, a empresa (branco com
 * contorno); à direita, o PJ Closer (pedra) e você (petróleo); no centro, os avisos automáticos e os
 * marcos. `marco` entra antes da mensagem de índice `antesDe` (ou no fim): é o ponto em que a
 * conversa passou a ser do usuário.
 */
export function Baloes({
  mensagens,
  agora,
  marco,
  aoTentarDeNovo,
}: {
  mensagens: MensagemDaTela[]
  agora: number
  marco?: { antesDe: number; conteudo: ReactNode } | null
  aoTentarDeNovo?: (texto: string) => void
}) {
  return (
    <div role="list" className="flex flex-col gap-2">
      {mensagens.map((mensagem, indice) => {
        const anterior = mensagens[indice - 1]
        const novoDia =
          !anterior || diaDaMensagem(anterior.horario) !== diaDaMensagem(mensagem.horario)
        return (
          <Fragment key={mensagem.id}>
            {marco?.antesDe === indice ? marco.conteudo : null}
            {novoDia ? (
              <Marco aria-hidden="true">{rotuloDoDia(mensagem.horario, agora)}</Marco>
            ) : null}
            {mensagem.chegouPeloVendedor ? (
              // A empresa escreveu no número de outro vendedor (seção 16): a marca vem antes do
              // balão, e a resposta sai pelo número do vendedor desta conversa.
              <Marco>Chegou pelo número de {mensagem.chegouPeloVendedor}</Marco>
            ) : null}
            <Mensagem mensagem={mensagem} aoTentarDeNovo={aoTentarDeNovo} />
          </Fragment>
        )
      })}
      {marco && marco.antesDe >= mensagens.length ? marco.conteudo : null}
    </div>
  )
}
