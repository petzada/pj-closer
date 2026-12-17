'use client'

// A folha "Não soube responder" (tema 5, item 2 das melhorias do feedback): as perguntas que as
// empresas fizeram e o PJ Closer não soube responder. "Ensinar a resposta" abre a pergunta já
// preenchida e, ao salvar, ela vira pergunta frequente do vendedor; "Dispensar" só tira da lista.
import { useId, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { MessageCircleQuestionIcon } from 'lucide-react'
import useSWR, { useSWRConfig } from 'swr'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EsqueletoDeBloco, EstadoDeErro, EstadoVazio } from '@/components/base/estados'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { problemasDoEnsino } from '@shared/agente/ensino'
import {
  LIMITE_DA_PERGUNTA_FREQUENTE,
  LIMITE_DA_RESPOSTA_FREQUENTE,
} from '@shared/contratos/agente'
import type { MedidorDoVendedor } from '@shared/agente/ensino'
import type { CodigoDoConflitoDoEnsinar, PerguntaNaTela } from '@/app/api/conta/_lib/ensino'
import { diaEMes, horaDaMensagem, rotuloDoDia } from '@/app/(app)/conversas/formato'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { rotaDoEnsino } from './ensino'

interface Lista {
  perguntas: PerguntaNaTela[]
}

const BASE = '/api/conta/nao-soube-responder'
const doVendedor = (vendedorId: string) => `?vendedor=${encodeURIComponent(vendedorId)}`

/** "Hoje, 10:42", "Ontem" ou "03/12". */
function quando(horario: number, agora: number): string {
  const dia = rotuloDoDia(horario, agora)
  if (dia === 'Hoje') return `Hoje, ${horaDaMensagem(horario)}`
  return dia === 'Ontem' ? dia : diaEMes(horario)
}

function Contador({ texto, limite }: { texto: string; limite: number }) {
  const usados = texto.trim().length
  return (
    <span
      data-slot="contador"
      className={cn(
        'shrink-0 text-sm whitespace-nowrap',
        usados > limite && 'text-destructive font-bold',
      )}
    >
      {usados} de {limite}
    </span>
  )
}

/** O formulário de ensinar uma resposta, dentro do cartão da pergunta. */
function EnsinarResposta({
  pergunta,
  vendedorId,
  aoDesistir,
  aoEnsinar,
  aoSumir,
  aoVerPerguntasFrequentes,
}: {
  pergunta: PerguntaNaTela
  vendedorId: string
  aoDesistir: () => void
  aoEnsinar: (medidor: MedidorDoVendedor) => void
  /** A pergunta já não está na lista (tratada em outra aba): a lista se atualiza. */
  aoSumir: () => void
  aoVerPerguntasFrequentes: () => void
}) {
  const id = useId()
  const [texto, setTexto] = useState(pergunta.pergunta)
  const [resposta, setResposta] = useState('')
  const [erros, setErros] = useState<{ pergunta?: string; resposta?: string }>({})
  const [falha, setFalha] = useState<string | null>(null)
  const [cheia, setCheia] = useState(false)
  const [salvando, setSalvando] = useState(false)

  async function salvar(evento: FormEvent) {
    evento.preventDefault()
    setFalha(null)
    setCheia(false)
    // A mesma conferência da rota, antes de enviar.
    const problemas = problemasDoEnsino({
      perguntasFrequentes: [{ pergunta: texto.trim(), resposta: resposta.trim() }],
    })
    const antes = {
      pergunta: problemas['perguntasFrequentes.0.pergunta'],
      resposta: problemas['perguntasFrequentes.0.resposta'],
    }
    setErros(antes)
    if (antes.pergunta || antes.resposta) {
      document.getElementById(antes.pergunta ? `${id}-pergunta` : `${id}-resposta`)?.focus()
      return
    }
    setSalvando(true)
    try {
      const salvo = await pedir<{ medidor: MedidorDoVendedor }>(
        `${BASE}/${encodeURIComponent(pergunta.id)}/ensinar${doVendedor(vendedorId)}`,
        'POST',
        { resposta: resposta.trim(), pergunta: texto.trim() },
      )
      aoEnsinar(salvo.medidor)
    } catch (erro) {
      const status = erro instanceof ErroDoPedido ? erro.status : 0
      const campos = erro instanceof ErroDoPedido ? erro.campos : {}
      if (campos.pergunta || campos.resposta) {
        setErros({ pergunta: campos.pergunta, resposta: campos.resposta })
      } else if (
        status === 409 &&
        erro instanceof ErroDoPedido &&
        erro.corpo.codigo === ('lista_cheia' satisfies CodigoDoConflitoDoEnsinar)
      ) {
        setCheia(true)
      } else if (status === 404 || status === 409) {
        avisar.atencao('Essa pergunta já saiu da lista.', mensagemDoErro(erro))
        aoSumir()
      } else {
        setFalha(mensagemDoErro(erro))
      }
    } finally {
      setSalvando(false)
    }
  }

  return (
    <form onSubmit={salvar} noValidate className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor={`${id}-pergunta`}>A pergunta</Label>
        <Textarea
          id={`${id}-pergunta`}
          rows={2}
          value={texto}
          onChange={(evento) => setTexto(evento.target.value)}
          aria-invalid={erros.pergunta ? true : undefined}
          aria-describedby={`${id}-pergunta-ajuda`}
          className="min-h-13"
        />
        <p
          id={`${id}-pergunta-ajuda`}
          className="text-muted-foreground flex items-start justify-between gap-3"
        >
          <span>Pode resumir com as suas palavras.</span>
          <Contador texto={texto} limite={LIMITE_DA_PERGUNTA_FREQUENTE} />
        </p>
        {erros.pergunta ? (
          <p role="alert" className="text-destructive font-semibold">
            {erros.pergunta}
          </p>
        ) : null}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-resposta`}>A resposta do vendedor</Label>
        <Textarea
          id={`${id}-resposta`}
          rows={3}
          autoFocus
          value={resposta}
          onChange={(evento) => setResposta(evento.target.value)}
          placeholder="Escreva como você responderia."
          aria-invalid={erros.resposta ? true : undefined}
          aria-describedby={`${id}-resposta-ajuda`}
        />
        <p id={`${id}-resposta-ajuda`} className="text-muted-foreground flex justify-end">
          <Contador texto={resposta} limite={LIMITE_DA_RESPOSTA_FREQUENTE} />
        </p>
        {erros.resposta ? (
          <p role="alert" className="text-destructive font-semibold">
            {erros.resposta}
          </p>
        ) : null}
      </div>
      {cheia ? (
        <AvisoFixo
          tom="atencao"
          titulo="Você já tem 10 perguntas frequentes"
          acao={
            <Button type="button" variant="branco" size="sm" onClick={aoVerPerguntasFrequentes}>
              Ver as perguntas frequentes
            </Button>
          }
        >
          Apague uma para ensinar esta.
        </AvisoFixo>
      ) : null}
      {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}
      <div className="grid gap-2 sm:flex">
        <Button type="submit" carregando={salvando && 'Salvando…'}>
          Salvar resposta
        </Button>
        <Button type="button" variant="secondary" disabled={salvando} onClick={aoDesistir}>
          Agora não
        </Button>
      </div>
    </form>
  )
}

export function NaoSoubeResponder({
  vendedorId,
  aoFechar,
  aoMudar,
  aoEnsinar,
  aoVerPerguntasFrequentes,
}: {
  vendedorId: string
  aoFechar: () => void
  /** Quantas perguntas continuam abertas (a linha da Conta mostra). */
  aoMudar: (abertas: number) => void
  /** Uma resposta foi ensinada: o medidor da Conta sobe. */
  aoEnsinar: (medidor: MedidorDoVendedor) => void
  aoVerPerguntasFrequentes: () => void
}) {
  const rota = `${BASE}${doVendedor(vendedorId)}`
  const { mutate: guardar } = useSWRConfig()
  const { data, error, mutate } = useSWR(rota, (caminho: string) => pedir<Lista>(caminho), {
    revalidateOnFocus: false,
    onSuccess: (lista) => aoMudar(lista.perguntas.length),
  })
  const [agora] = useState(() => Date.now())
  const [ensinando, setEnsinando] = useState<string | null>(null)
  const [dispensando, setDispensando] = useState<string | null>(null)

  /** Tira a pergunta da lista que está na tela, sem buscar de novo. */
  function tirar(id: string) {
    const restam = (data?.perguntas ?? []).filter((pergunta) => pergunta.id !== id)
    void mutate({ perguntas: restam }, { revalidate: false })
    aoMudar(restam.length)
  }

  async function dispensar(id: string) {
    setDispensando(id)
    try {
      await pedir(`${BASE}/${encodeURIComponent(id)}/dispensar${doVendedor(vendedorId)}`, 'POST')
      tirar(id)
    } catch (erro) {
      // Já saiu da lista (tratada em outra aba): some daqui também.
      if (erro instanceof ErroDoPedido && erro.status === 404) tirar(id)
      else avisar.erro('A pergunta não foi dispensada.', mensagemDoErro(erro))
    } finally {
      setDispensando(null)
    }
  }

  const fechar = (
    <Button variant="secondary" onClick={aoFechar}>
      Fechar
    </Button>
  )

  if (!data) {
    return error ? (
      <>
        <EstadoDeErro aoTentarDeNovo={() => void mutate()} />
        {fechar}
      </>
    ) : (
      <div role="status" aria-label="Carregando" className="grid gap-2">
        <EsqueletoDeBloco className="h-32" />
        <EsqueletoDeBloco className="h-32" />
      </div>
    )
  }

  if (data.perguntas.length === 0) {
    return (
      <>
        <EstadoVazio
          icone={MessageCircleQuestionIcon}
          titulo="Nenhuma pergunta por aqui"
          descricao="Quando uma empresa perguntar algo que o PJ Closer não sabe, ele passa a conversa para você e a pergunta aparece nesta lista."
          className="py-6"
        />
        {fechar}
      </>
    )
  }

  return (
    <>
      <ul className="grid gap-2">
        {data.perguntas.map((pergunta) => {
          const aberta = ensinando === pergunta.id
          return (
            <li
              key={pergunta.id}
              className={cardVariants({
                espaco: 'compacto',
                marcado: aberta,
                className: 'grid min-w-0 gap-2.5',
              })}
            >
              {aberta ? (
                <EnsinarResposta
                  pergunta={pergunta}
                  vendedorId={vendedorId}
                  aoDesistir={() => setEnsinando(null)}
                  aoSumir={() => {
                    setEnsinando(null)
                    void mutate()
                  }}
                  aoVerPerguntasFrequentes={aoVerPerguntasFrequentes}
                  aoEnsinar={(medidor) => {
                    setEnsinando(null)
                    tirar(pergunta.id)
                    // A folha do ensino carrega de novo na próxima vez: a pergunta nova está lá.
                    void guardar(rotaDoEnsino(vendedorId), undefined, { revalidate: false })
                    aoEnsinar(medidor)
                    avisar.sucesso(
                      'Resposta ensinada.',
                      'Ela entrou nas perguntas frequentes do seu vendedor.',
                    )
                  }}
                />
              ) : (
                <>
                  <p className="font-semibold wrap-anywhere">“{pergunta.pergunta}”</p>
                  <p className="text-muted-foreground">
                    {quando(pergunta.criadoEm, agora)}
                    {pergunta.conversaId ? (
                      <>
                        {' · '}
                        <Link
                          href={`/conversas?conversa=${encodeURIComponent(pergunta.conversaId)}`}
                          className="text-foreground focus-visible:ring-ring inline-flex min-h-11 items-center rounded-md font-semibold underline underline-offset-4 outline-none focus-visible:ring-2"
                        >
                          Ver a conversa
                        </Link>
                      </>
                    ) : null}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={dispensando === pergunta.id}
                      onClick={() => setEnsinando(pergunta.id)}
                    >
                      Ensinar a resposta
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      carregando={dispensando === pergunta.id && 'Dispensando…'}
                      onClick={() => void dispensar(pergunta.id)}
                    >
                      Dispensar
                    </Button>
                  </div>
                </>
              )}
            </li>
          )
        })}
      </ul>
      {fechar}
    </>
  )
}
