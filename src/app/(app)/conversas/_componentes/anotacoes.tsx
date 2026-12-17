'use client'

import { useId, useRef, useState } from 'react'

import { avisar } from '@/components/base/aviso'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import { enviar, mensagemDoErro, urlDaConversa } from './cliente'

interface PropsDasAnotacoes {
  conversaId: string
  inicial: string
  limite: number
  /** Chamado com o texto como o servidor gravou. */
  aoSalvar: (anotacoes: string) => void
}

/**
 * O estado das anotações: o que está no campo, o que o servidor tem e o salvamento. `inicial` é o
 * que o servidor tem; enquanto o usuário edita, a atualização automática da conversa não mexe no
 * que ele está escrevendo.
 */
export function useAnotacoes({ conversaId, inicial, aoSalvar }: Omit<PropsDasAnotacoes, 'limite'>) {
  const [texto, setTexto] = useState(inicial)
  const [salvo, setSalvo] = useState(inicial)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  /** O salvamento em curso, para quem pedir outro no meio (sair do campo e fechar a folha). */
  const emAndamento = useRef<Promise<boolean> | null>(null)

  // O servidor mudou (outra aba, por exemplo): acompanha, a não ser que haja edição não salva.
  const [visto, setVisto] = useState(inicial)
  if (inicial !== visto) {
    setVisto(inicial)
    if (texto === salvo) setTexto(inicial)
    setSalvo(inicial)
  }

  const mudou = texto.trim() !== salvo.trim()

  /** Salva se houver mudança. Devolve `false` quando o servidor recusou (o erro fica no campo). */
  function salvar(): Promise<boolean> {
    if (emAndamento.current) return emAndamento.current
    if (!mudou) return Promise.resolve(true)
    const enviado = texto
    const gravar = async (): Promise<boolean> => {
      setSalvando(true)
      setErro(null)
      try {
        const { anotacoes } = await enviar<{ anotacoes: string }>(
          `${urlDaConversa(conversaId)}/anotacoes`,
          { texto: enviado },
        )
        setSalvo(anotacoes)
        // Se a pessoa continuou escrevendo enquanto salvava, o que ela escreveu fica.
        setTexto((atual) => (atual === enviado ? anotacoes : atual))
        aoSalvar(anotacoes)
        avisar.sucesso(anotacoes ? 'Anotações salvas.' : 'Anotações apagadas.')
        return true
      } catch (falha) {
        setErro(mensagemDoErro(falha))
        return false
      } finally {
        emAndamento.current = null
        setSalvando(false)
      }
    }
    emAndamento.current = gravar()
    return emAndamento.current
  }

  return { texto, setTexto, salvo, salvando, erro, mudou, salvar }
}

/** O campo de texto livre, a explicação, o contador e o botão de salvar. */
function Campos({
  idDoCampo,
  limite,
  estado,
}: {
  idDoCampo: string
  limite: number
  estado: ReturnType<typeof useAnotacoes>
}) {
  const { texto, setTexto, salvando, erro, mudou, salvar } = estado
  return (
    <>
      <Label htmlFor={idDoCampo} className="sr-only">
        Anotações sobre esta empresa
      </Label>
      <Textarea
        id={idDoCampo}
        rows={4}
        value={texto}
        maxLength={limite}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={() => void salvar()}
        placeholder="Ex.: combinei R$ 750 em duas vezes. Prefere falar de manhã."
        aria-invalid={erro ? true : undefined}
        aria-describedby={`${idDoCampo}-ajuda`}
        className="max-h-48 min-h-24"
      />
      <p
        id={`${idDoCampo}-ajuda`}
        role={erro ? 'alert' : undefined}
        className={cn('text-base', erro ? 'text-perigo' : 'text-muted-foreground')}
      >
        {erro ??
          'O PJ Closer lê estas anotações e respeita o que estiver escrito aqui ao responder esta empresa. Só você vê.'}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p
          className={cn(
            'text-sm tabular-nums',
            texto.length >= limite ? 'text-atencao font-semibold' : 'text-muted-foreground',
          )}
        >
          {texto.length.toLocaleString('pt-BR')} de {limite.toLocaleString('pt-BR')} caracteres
        </p>
        <Button
          type="button"
          variant="secondary"
          className="max-sm:w-full"
          disabled={!mudou}
          carregando={salvando && 'Salvando…'}
          onClick={() => void salvar()}
        >
          Salvar anotações
        </Button>
      </div>
    </>
  )
}

/**
 * O editor das anotações, dentro da folha "Anotações" da conversa. O estado (`useAnotacoes`) é de
 * quem abre a folha: assim o texto não some quando ela fecha, e quem fecha consegue salvar antes.
 * O PJ Closer lê e respeita o que estiver aqui.
 */
export function EditorDeAnotacoes({
  estado,
  limite,
}: {
  estado: ReturnType<typeof useAnotacoes>
  limite: number
}) {
  const idDoCampo = useId()
  return (
    <div className="grid gap-2">
      <Campos idDoCampo={idDoCampo} limite={limite} estado={estado} />
    </div>
  )
}
