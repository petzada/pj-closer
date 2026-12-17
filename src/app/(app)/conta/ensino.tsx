'use client'

// A folha "O que seu vendedor sabe" (temas 3 e 5 das melhorias do feedback): "Como eu falo",
// garantia, condições, material para enviar e perguntas frequentes, fora do cadastro obrigatório.
// Lê e grava por `/api/conta/ensino` (do vendedor da tela, conferido no servidor contra a conta).
// Os quatro itens do medidor que já moram em "Sua oferta" aparecem no topo, com o caminho.
import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CircleCheckIcon, CircleIcon, PlusIcon } from 'lucide-react'
import { useFieldArray, useWatch } from 'react-hook-form'
import useSWR, { useSWRConfig } from 'swr'
import { z } from 'zod'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EsqueletoDeBloco, EstadoDeErro } from '@/components/base/estados'
import {
  BotaoDeEnviar,
  CampoDeTexto,
  CampoDeTextoLongo,
  Formulario,
  useFormulario,
} from '@/components/base/formulario'
import { BarraDeProgresso } from '@/components/base/pecas'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import {
  LIMITE_DA_GARANTIA,
  LIMITE_DA_PERGUNTA_FREQUENTE,
  LIMITE_DA_RESPOSTA_FREQUENTE,
  LIMITE_DAS_CONDICOES,
  LIMITE_DO_COMO_EU_FALO,
  LIMITE_DO_MATERIAL_PARA_ENVIAR,
  MAXIMO_DE_PERGUNTAS_FREQUENTES,
} from '@shared/contratos/agente'
import type { MedidorDoVendedor } from '@shared/agente/ensino'
import type { EnsinoNaTela } from '@/app/api/conta/_lib/ensino'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import {
  caminhoDaOferta,
  corpoDoEnsino,
  ehCampoDoEnsino,
  errosNoFormulario,
  NOMES_DOS_ITENS,
  problemasNoFormulario,
  type CampoDoEnsino,
  type ValoresDoEnsino,
} from './ensino-regras'
import { AcoesDaFolha } from './folha'

/** A rota do ensino do vendedor da tela. É também a chave do que já foi carregado. */
export function rotaDoEnsino(vendedorId: string): string {
  return `/api/conta/ensino?vendedor=${encodeURIComponent(vendedorId)}`
}

const esquema = z
  .object({
    comoEuFalo: z.string(),
    garantia: z.string(),
    condicoes: z.string(),
    materialParaEnviar: z.string(),
    perguntasFrequentes: z.array(z.object({ pergunta: z.string(), resposta: z.string() })),
  })
  .superRefine((valores, contexto) => {
    // A mesma conferência da rota, com o erro em cada campo.
    for (const [campo, mensagem] of Object.entries(problemasNoFormulario(valores))) {
      contexto.addIssue({
        code: 'custom',
        path: campo.split('.').map((parte) => (/^\d+$/.test(parte) ? Number(parte) : parte)),
        message: mensagem,
      })
    }
  })

/** A linha embaixo do campo: a dica à esquerda e "106 de 500" à direita (vermelho ao passar). */
function AjudaComContador({
  nome,
  limite,
  children,
}: {
  nome: string
  limite: number
  children?: ReactNode
}) {
  const valor = useWatch({ name: nome }) as string | undefined
  const usados = (valor ?? '').trim().length
  return (
    <span className="flex items-start justify-between gap-3">
      <span className="min-w-0">{children}</span>
      <span
        data-slot="contador"
        className={cn(
          'shrink-0 text-sm whitespace-nowrap',
          usados > limite && 'text-destructive font-bold',
        )}
      >
        {usados} de {limite}
      </span>
    </span>
  )
}

/** Os quatro itens do medidor que se preenchem em "Sua oferta", na página do vendedor. */
function ItensDaOferta({
  medidor,
  vendedorId,
}: {
  medidor: MedidorDoVendedor
  vendedorId: string
}) {
  const itens = medidor.itens.filter((item) => !ehCampoDoEnsino(item.id))
  return (
    <div className={cardVariants({ variante: 'plano', className: 'grid gap-2.5' })}>
      <p className="font-bold">Na página do vendedor, em “Sua oferta”</p>
      <ul className="grid gap-1.5">
        {itens.map((item) => (
          <li key={item.id} className="flex items-start gap-2.5">
            {item.preenchido ? (
              <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            ) : (
              <CircleIcon
                aria-hidden="true"
                className="text-muted-foreground mt-0.5 size-5 shrink-0"
              />
            )}
            <span className={item.preenchido ? undefined : 'text-muted-foreground'}>
              {NOMES_DOS_ITENS[item.id]}
              {item.preenchido ? <span className="sr-only"> (preenchido)</span> : ' · falta'}
            </span>
          </li>
        ))}
      </ul>
      <Link
        href={caminhoDaOferta(vendedorId)}
        className={buttonVariants({
          variant: 'outline',
          size: 'sm',
          className: 'justify-self-start',
        })}
      >
        Abrir Sua oferta
      </Link>
    </div>
  )
}

const PAR_VAZIO = { pergunta: '', resposta: '' }

function FormularioDoEnsino({
  dados,
  vendedorId,
  foco,
  aoFechar,
  aoSalvar,
}: {
  dados: EnsinoNaTela
  vendedorId: string
  foco: CampoDoEnsino | null
  aoFechar: () => void
  aoSalvar: (ensino: EnsinoNaTela) => void
}) {
  const formulario = useFormulario(esquema, {
    comoEuFalo: dados.comoEuFalo ?? '',
    garantia: dados.garantia ?? '',
    condicoes: dados.condicoes ?? '',
    materialParaEnviar: dados.materialParaEnviar ?? '',
    // Veio pelo atalho das perguntas e ainda não há nenhuma: a primeira já abre pronta.
    perguntasFrequentes:
      dados.perguntasFrequentes.length === 0 && foco === 'perguntasFrequentes'
        ? [PAR_VAZIO]
        : dados.perguntasFrequentes,
  } satisfies ValoresDoEnsino)
  const perguntas = useFieldArray({ control: formulario.control, name: 'perguntasFrequentes' })
  const [falha, setFalha] = useState<string | null>(null)
  const [haErros, setHaErros] = useState(false)
  const cheia = perguntas.fields.length >= MAXIMO_DE_PERGUNTAS_FREQUENTES

  // O atalho do medidor abre a folha já no campo que falta.
  const { setFocus } = formulario
  useEffect(() => {
    if (!foco) return
    // Depois de a folha terminar de subir (ela põe o foco em si mesma ao abrir).
    const espera = window.setTimeout(
      () => setFocus(foco === 'perguntasFrequentes' ? 'perguntasFrequentes.0.pergunta' : foco),
      150,
    )
    return () => window.clearTimeout(espera)
  }, [foco, setFocus])

  async function salvar(valores: ValoresDoEnsino) {
    setFalha(null)
    setHaErros(false)
    const { corpo, posicoes } = corpoDoEnsino(valores)
    try {
      const salvo = await pedir<EnsinoNaTela>(rotaDoEnsino(vendedorId), 'PUT', corpo)
      aoSalvar(salvo)
      avisar.sucesso('Salvo.', 'Seu vendedor já usa o que você ensinou.')
    } catch (erro) {
      const { campos, geral } = errosNoFormulario(
        erro instanceof ErroDoPedido ? erro.campos : {},
        posicoes,
      )
      const comErro = Object.entries(campos)
      for (const [campo, mensagem] of comErro) {
        formulario.setError(campo as keyof ValoresDoEnsino, { message: mensagem })
      }
      if (comErro.length > 0) {
        setHaErros(true)
        formulario.setFocus(comErro[0][0] as keyof ValoresDoEnsino)
      } else {
        setFalha(geral ?? `${mensagemDoErro(erro)} O que você escreveu continua aqui.`)
      }
    }
  }

  return (
    <Formulario formulario={formulario} aoEnviar={salvar} aoInvalido={() => setHaErros(true)}>
      <CampoDeTextoLongo
        nome="comoEuFalo"
        rotulo="Como eu falo"
        placeholder="Ex.: falo de um jeito simples, sem formalidade. Chamo todo mundo de você."
        ajuda={
          <AjudaComContador nome="comoEuFalo" limite={LIMITE_DO_COMO_EU_FALO}>
            Gírias, o que nunca dizer, como tratar a empresa.
          </AjudaComContador>
        }
      />
      <CampoDeTextoLongo
        nome="garantia"
        rotulo="Garantia"
        placeholder="Ex.: 30 dias para pedir ajustes sem custo."
        rows={3}
        ajuda={
          <AjudaComContador nome="garantia" limite={LIMITE_DA_GARANTIA}>
            A garantia do seu serviço. O vendedor não promete vendas nem resultado.
          </AjudaComContador>
        }
      />
      <CampoDeTextoLongo
        nome="condicoes"
        rotulo="Condições"
        placeholder="Ex.: entrego em 10 dias úteis. Metade na entrada e metade na entrega."
        rows={3}
        ajuda={
          <AjudaComContador nome="condicoes" limite={LIMITE_DAS_CONDICOES}>
            Prazo, forma de pagamento, o que está incluso.
          </AjudaComContador>
        }
      />
      <CampoDeTextoLongo
        nome="materialParaEnviar"
        rotulo="Material para enviar"
        placeholder="Ex.: minha proposta com exemplos: https://…"
        rows={3}
        ajuda={
          <AjudaComContador nome="materialParaEnviar" limite={LIMITE_DO_MATERIAL_PARA_ENVIAR}>
            Texto ou link que o vendedor manda quando a empresa pede para ver. Link só vale aqui.
          </AjudaComContador>
        }
      />

      <fieldset className="grid min-w-0 gap-3 border-t pt-5">
        <legend className="sr-only">Perguntas frequentes</legend>
        <div>
          <h3 className="text-lg font-bold">Perguntas frequentes</h3>
          <p className="text-muted-foreground">
            O vendedor responde com as suas palavras. {perguntas.fields.length} de{' '}
            {MAXIMO_DE_PERGUNTAS_FREQUENTES}.
          </p>
        </div>
        {perguntas.fields.length === 0 ? (
          <p className={cardVariants({ variante: 'plano' })}>
            Nenhuma pergunta ainda. Escreva as que as empresas mais fazem, ou ensine pelas perguntas
            da lista “Não soube responder”.
          </p>
        ) : null}
        {perguntas.fields.map((par, posicao) => (
          <div
            key={par.id}
            role="group"
            aria-label={`Pergunta ${posicao + 1}`}
            className={cardVariants({ espaco: 'compacto', className: 'grid min-w-0 gap-3' })}
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-muted-foreground font-semibold">Pergunta {posicao + 1}</p>
              <Button
                type="button"
                variant="link-perigo"
                aria-label={`Apagar a pergunta ${posicao + 1}`}
                onClick={() => perguntas.remove(posicao)}
              >
                Apagar
              </Button>
            </div>
            <CampoDeTexto
              nome={`perguntasFrequentes.${posicao}.pergunta`}
              rotulo="O que a empresa pergunta"
              placeholder="Ex.: vocês parcelam?"
              ajuda={
                <AjudaComContador
                  nome={`perguntasFrequentes.${posicao}.pergunta`}
                  limite={LIMITE_DA_PERGUNTA_FREQUENTE}
                />
              }
            />
            <CampoDeTextoLongo
              nome={`perguntasFrequentes.${posicao}.resposta`}
              rotulo="O que o vendedor responde"
              rows={3}
              ajuda={
                <AjudaComContador
                  nome={`perguntasFrequentes.${posicao}.resposta`}
                  limite={LIMITE_DA_RESPOSTA_FREQUENTE}
                />
              }
            />
          </div>
        ))}
        {cheia ? (
          <p className="text-muted-foreground">
            Você chegou a {MAXIMO_DE_PERGUNTAS_FREQUENTES} perguntas. Para escrever outra, apague
            uma.
          </p>
        ) : (
          <Button
            type="button"
            variant="secondary"
            onClick={() => perguntas.append(PAR_VAZIO, { shouldFocus: true })}
          >
            <PlusIcon aria-hidden="true" />
            Adicionar pergunta
          </Button>
        )}
      </fieldset>

      {haErros && Object.keys(formulario.formState.errors).length > 0 ? (
        <AvisoFixo tom="perigo">Há campos para corrigir acima. Nada foi salvo ainda.</AvisoFixo>
      ) : null}
      {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}

      <AcoesDaFolha aoFechar={aoFechar}>
        <BotaoDeEnviar enviando="Salvando…">Salvar o que ele sabe</BotaoDeEnviar>
      </AcoesDaFolha>
    </Formulario>
  )
}

/** O miolo da folha: carrega o ensino do vendedor e mostra o formulário. */
export function EnsinoDoVendedor({
  vendedorId,
  foco,
  aoFechar,
  aoSalvar,
}: {
  vendedorId: string
  /** O campo que abre em foco (atalho do medidor). */
  foco: CampoDoEnsino | null
  aoFechar: () => void
  aoSalvar: (ensino: EnsinoNaTela) => void
}) {
  const rota = rotaDoEnsino(vendedorId)
  const { mutate: guardar } = useSWRConfig()
  // Sem buscar de novo ao voltar para a aba: o que a pessoa está escrevendo não pode ser trocado.
  const { data, error, mutate } = useSWR(rota, (caminho: string) => pedir<EnsinoNaTela>(caminho), {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  })

  if (!data) {
    return error ? (
      <>
        <EstadoDeErro aoTentarDeNovo={() => void mutate()} />
        <Button variant="secondary" onClick={aoFechar}>
          Fechar
        </Button>
      </>
    ) : (
      <div role="status" aria-label="Carregando" className="grid gap-4">
        <EsqueletoDeBloco className="h-2.5 rounded-full" />
        <EsqueletoDeBloco className="h-40" />
        <EsqueletoDeBloco className="h-5 w-40 rounded-md" />
        <EsqueletoDeBloco className="h-24 rounded-lg" />
        <EsqueletoDeBloco className="h-5 w-40 rounded-md" />
        <EsqueletoDeBloco className="h-24 rounded-lg" />
      </div>
    )
  }

  return (
    <>
      <div className="flex items-center gap-3">
        <BarraDeProgresso
          className="flex-1"
          valor={data.medidor.preenchidos}
          maximo={data.medidor.total}
          rotulo="Itens que o seu vendedor já sabe"
        />
        <p className="shrink-0 font-extrabold">
          {data.medidor.preenchidos} de {data.medidor.total}
        </p>
      </div>
      <ItensDaOferta medidor={data.medidor} vendedorId={vendedorId} />
      <FormularioDoEnsino
        dados={data}
        vendedorId={vendedorId}
        foco={foco}
        aoFechar={aoFechar}
        aoSalvar={(salvo) => {
          void guardar(rota, salvo, { revalidate: false })
          aoSalvar(salvo)
        }}
      />
    </>
  )
}
