'use client'

// A criação do vendedor adicional (prancha 04), no desenho do onboarding: uma pergunta por tela,
// botão fixo no rodapé e progresso em ouro. As rotas são as de `/api/vendedores/<id>` (o id é
// conferido contra a conta no servidor a cada pedido).
//
// O nome, o perfil, o estilo, o horário e o aceite são gravados cada um na sua etapa; a trilha e as
// três respostas ficam na tela (e num rascunho no navegador) até o perfil ser conferido, porque a
// rota grava respostas e texto juntos. Quem sai no meio volta na etapa em que parou.
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { SparklesIcon } from 'lucide-react'
import { z } from 'zod'

import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { ConexaoPorQr } from '@/app/(app)/numero/conexao-por-qr'
import {
  CamposDoContato,
  esquemaDoContato,
  valoresDoContato,
} from '@/app/(onboarding)/comecar/passos/contato'
import { exemploDoEstilo } from '@/app/(onboarding)/comecar/passos/estilos'
import { esquemaDoTextoDoPerfil } from '@/app/(onboarding)/comecar/passos/perfil'
import {
  Apoio,
  CampoDaPergunta,
  Pergunta,
  RecadoDeFalha,
  TelaDoOnboarding,
} from '@/app/(onboarding)/comecar/tela'
import { naVozDoPjCloser } from '@/app/(onboarding)/comecar/telas/oferta'
import { formatarTelefone } from '@/app/api/numero/_lib/textos'
import type { SituacaoDoNumero } from '@/app/api/numero/_lib/situacao'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro } from '@/components/base/blocos'
import { BotaoDeEnviar, CampoDeMarcar, useFormulario } from '@/components/base/formulario'
import { Balao, Ficha } from '@/components/base/pecas'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Form } from '@/components/ui/form'
import { Skeleton } from '@/components/ui/skeleton'
import { ACEITE_DA_RESPONSABILIDADE, MARQUE_A_RESPONSABILIDADE } from '@/content/legal/versoes'
import { cn } from '@/lib/utils'
import {
  AVISO_DE_VENDA_PARA_EMPRESAS,
  IDS_DAS_PERGUNTAS,
  perguntasDaTrilha,
  TRILHAS_NA_ENTREVISTA,
  validarRespostas,
  type IdDaPergunta,
  type RespostasDaEntrevista,
} from '@shared/agente/entrevista'
import {
  ESTILO_PADRAO,
  ESTILOS_DE_ABORDAGEM,
  IDS_DOS_ESTILOS,
  type IdDoEstilo,
} from '@shared/agente/estilos'
import type { JanelaDeEnvio } from '@shared/contratos/conta'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'

/** O mesmo limite da rota (`TAMANHO_DO_NOME`). */
const TAMANHO_DO_NOME = 30

const PERGUNTAS = ['apresentacao', 'oferta', 'preco'] as const
type PerguntaDaCriacao = (typeof PERGUNTAS)[number]

const ETAPAS = [
  'nome',
  'trilha',
  ...PERGUNTAS,
  'perfil',
  'estilo',
  'horario',
  'aceite',
  'conectar',
] as const
type Etapa = (typeof ETAPAS)[number] | 'conectado'

/** Nove etapas na barra: as três perguntas contam como uma ("o que ele vende, em detalhe"). */
const PROGRESSO: Record<Etapa, number> = {
  nome: 8,
  trilha: 18,
  apresentacao: 26,
  oferta: 34,
  preco: 42,
  perfil: 54,
  estilo: 66,
  horario: 76,
  aceite: 86,
  conectar: 94,
  conectado: 100,
}

export interface VendedorEmCriacao {
  id: string
  /** Vazio enquanto a pessoa não deu um nome. */
  nome: string
  trilha: TrilhaDeOferta | null
  respostas: RespostasDaEntrevista
  /** O perfil de venda já conferido (vazio: ainda não). */
  texto: string
  estilo: IdDoEstilo | null
  janela: JanelaDeEnvio
  horarioConfirmado: boolean
  ofertaAceita: boolean
  /** Já passou de `criando` a `ativo`: só falta o número. */
  ativo: boolean
  nomeDoPrincipal: string
}

interface Rascunho {
  trilha?: TrilhaDeOferta
  respostas?: Partial<Record<PerguntaDaCriacao, string>>
}

const chaveDoRascunho = (id: string) => `pj-closer:criar-vendedor:${id}`

function lerRascunho(id: string): Rascunho {
  try {
    return JSON.parse(window.localStorage.getItem(chaveDoRascunho(id)) ?? '{}') as Rascunho
  } catch {
    return {}
  }
}

function guardarRascunho(id: string, rascunho: Rascunho | null) {
  try {
    if (rascunho) window.localStorage.setItem(chaveDoRascunho(id), JSON.stringify(rascunho))
    else window.localStorage.removeItem(chaveDoRascunho(id))
  } catch {
    // Sem armazenamento (aba anônima): a criação segue, só não retoma as respostas.
  }
}

/** A primeira pergunta sem resposta válida, ou `null` se as três estão respondidas. */
function perguntaQueFalta(respostas: RespostasDaEntrevista): PerguntaDaCriacao | null {
  const comProblema = new Set(validarRespostas(respostas).map((p) => p.pergunta))
  return PERGUNTAS.find((id) => comProblema.has(id)) ?? null
}

/** Onde a criação recomeça, pelo que já está gravado (e pelo rascunho das respostas). */
function etapaQueFalta(
  v: VendedorEmCriacao,
  trilha: TrilhaDeOferta | null,
  respostas: RespostasDaEntrevista,
): Etapa {
  if (v.ativo) return 'conectar'
  if (!v.nome) return 'nome'
  // Com as três respondidas, volta na última: o "Continuar" dela escreve o perfil.
  if (!v.texto) return trilha === null ? 'trilha' : (perguntaQueFalta(respostas) ?? 'preco')
  if (v.estilo === null) return 'estilo'
  if (!v.horarioConfirmado) return 'horario'
  return 'aceite'
}

const esquema = z.object({
  nome: z.string(),
  apresentacao: z.string(),
  oferta: z.string(),
  preco: z.string(),
  texto: z.string(),
  responsabilidade: z.boolean(),
})

function respostasCompletas(respostas: RespostasDaEntrevista): Record<IdDaPergunta, string> {
  const completas = {} as Record<IdDaPergunta, string>
  for (const id of IDS_DAS_PERGUNTAS) completas[id] = (respostas[id] ?? '').trim()
  return completas
}

/** As três respostas num texto só, para saber se mudaram desde que o perfil foi escrito. */
function assinatura(respostas: RespostasDaEntrevista): string {
  return PERGUNTAS.map((id) => (respostas[id] ?? '').trim()).join('\u0000')
}

/** A etiqueta em cima da pergunta: de qual vendedor é o cadastro. */
function Etiqueta({ nome }: { nome: string }) {
  return (
    <Badge variant="neutro" className="max-w-full self-start">
      <span className="truncate">{nome || 'Novo vendedor'}</span>
    </Badge>
  )
}

export function CriacaoDoVendedor({ inicial }: { inicial: VendedorEmCriacao }) {
  const roteador = useRouter()
  const idDaPergunta = useId()
  const base = `/api/vendedores/${inicial.id}`
  const [vendedor, setVendedor] = useState(inicial)
  const [trilha, setTrilha] = useState<TrilhaDeOferta | null>(inicial.trilha)
  const [etapa, setEtapa] = useState<Etapa>(() =>
    etapaQueFalta(inicial, inicial.trilha, inicial.respostas),
  )
  const [estilo, setEstilo] = useState<IdDoEstilo>(inicial.estilo ?? ESTILO_PADRAO)
  const [falha, setFalha] = useState<string | null>(null)
  const [trabalhando, setTrabalhando] = useState(false)
  const [redigindo, setRedigindo] = useState(false)
  const [falhaDaRedacao, setFalhaDaRedacao] = useState<{ texto: string; limite: boolean } | null>(
    null,
  )
  const [numeroConectado, setNumeroConectado] = useState<string | null>(null)

  const formulario = useFormulario(esquema, {
    nome: inicial.nome,
    apresentacao: inicial.respostas.apresentacao ?? '',
    oferta: inicial.respostas.oferta ?? '',
    preco: inicial.respostas.preco ?? '',
    texto: inicial.texto,
    responsabilidade: false,
  })

  const respostasDaTela = useCallback(
    (): RespostasDaEntrevista => ({
      ...inicial.respostas,
      apresentacao: formulario.getValues('apresentacao'),
      oferta: formulario.getValues('oferta'),
      preco: formulario.getValues('preco'),
    }),
    [formulario, inicial.respostas],
  )

  // O rascunho do navegador só é lido depois de montar (o servidor não o conhece): quem saiu no
  // meio das perguntas volta com elas preenchidas, na que falta.
  const leuORascunho = useRef(false)
  useEffect(() => {
    if (leuORascunho.current) return
    leuORascunho.current = true
    if (inicial.texto || inicial.ativo) return
    const rascunho = lerRascunho(inicial.id)
    const novaTrilha = inicial.trilha ?? rascunho.trilha ?? null
    for (const id of PERGUNTAS) {
      const valor = rascunho.respostas?.[id]
      if (valor && !formulario.getValues(id)) formulario.setValue(id, valor)
    }
    if (!rascunho.trilha && !rascunho.respostas) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leitura única do navegador
    setTrilha(novaTrilha)
    setEtapa(etapaQueFalta(inicial, novaTrilha, respostasDaTela()))
  }, [inicial, formulario, respostasDaTela])

  function irPara(nova: Etapa) {
    setFalha(null)
    setEtapa(nova)
    window.scrollTo({ top: 0 })
  }

  const voltar = () => irPara(ETAPAS[ETAPAS.indexOf(etapa as (typeof ETAPAS)[number]) - 1])
  const recado = falha ? (
    <RecadoDeFalha titulo="Não foi possível salvar.">{falha}</RecadoDeFalha>
  ) : null

  /** Roda um pedido da etapa com o botão travado; a falha vira o recado em cima do botão. */
  async function gravar(pedido: () => Promise<void>) {
    setFalha(null)
    setTrabalhando(true)
    try {
      await pedido()
    } catch (erro) {
      setFalha(mensagemDoErro(erro))
    } finally {
      setTrabalhando(false)
    }
  }

  // -------------------------------------------------------------------------------------------
  // Perfil de venda: o PJ Closer redige com as respostas; a pessoa confere e muda o que quiser.
  // -------------------------------------------------------------------------------------------

  const redigir = useCallback(async () => {
    setRedigindo(true)
    try {
      const { texto } = await pedir<{ texto: string }>(`${base}/oferta/redigir`, 'POST', {
        respostas: respostasCompletas(respostasDaTela()),
        ...(trilha ? { trilha } : {}),
      })
      formulario.setValue('texto', texto)
      formulario.clearErrors('texto')
      respostasDoTexto.current = assinatura(respostasDaTela())
      setFalhaDaRedacao(null)
    } catch (erro) {
      setFalhaDaRedacao({
        texto: mensagemDoErro(erro),
        limite: erro instanceof ErroDoPedido && erro.status === 429,
      })
    } finally {
      setRedigindo(false)
    }
  }, [base, formulario, respostasDaTela, trilha])

  /** As três respostas com que o texto da tela foi escrito (vazio: ainda sem texto). */
  const respostasDoTexto = useRef(inicial.texto ? assinatura(inicial.respostas) : '')

  function abrirOPerfil() {
    irPara('perfil')
    // Resposta mudada: o texto escrito com a anterior não serve mais.
    if (assinatura(respostasDaTela()) !== respostasDoTexto.current) formulario.setValue('texto', '')
    if (!formulario.getValues('texto').trim()) void redigir()
  }

  // -------------------------------------------------------------------------------------------
  // As telas
  // -------------------------------------------------------------------------------------------

  if (etapa === 'nome') {
    const nome = formulario.watch('nome')
    return (
      <Form {...formulario}>
        <TelaDoOnboarding
          semSair
          progresso={PROGRESSO.nome}
          aoVoltar={() => roteador.push('/inicio')}
          aoEnviar={(evento) => {
            evento.preventDefault()
            const limpo = formulario.getValues('nome').replace(/\s+/g, ' ').trim()
            if (!limpo) {
              formulario.setError('nome', { message: 'Dê um nome ao vendedor.' })
              return
            }
            if (limpo.length > TAMANHO_DO_NOME) {
              formulario.setError('nome', { message: `Use até ${TAMANHO_DO_NOME} letras.` })
              return
            }
            void gravar(async () => {
              try {
                const salvo = await pedir<{ nome: string }>(base, 'PATCH', { nome: limpo })
                setVendedor((v) => ({ ...v, nome: salvo.nome }))
                formulario.setValue('nome', salvo.nome)
                irPara(etapaQueFalta({ ...vendedor, nome: salvo.nome }, trilha, respostasDaTela()))
              } catch (erro) {
                const noCampo = erro instanceof ErroDoPedido ? erro.campos.nome : undefined
                if (noCampo) formulario.setError('nome', { message: noCampo })
                else throw erro
              }
            })
          }}
          recado={recado}
          acoes={
            <Button type="submit" carregando={trabalhando && 'Salvando…'}>
              Continuar
            </Button>
          }
        >
          <Etiqueta nome="" />
          <CampoDaPergunta
            nome="nome"
            pergunta="Que nome dar a este vendedor?"
            apoio="Só você vê. Serve para saber de quem é cada conversa e cada campanha."
            exemplo={
              <span className="flex justify-between gap-3">
                <span>Exemplos: “Tráfego pago”, “Sites para clínicas”, “Embalagens”.</span>
                <span
                  className={cn(
                    'shrink-0 tabular-nums',
                    nome.trim().length > TAMANHO_DO_NOME && 'text-destructive font-semibold',
                  )}
                >
                  {nome.trim().length}/{TAMANHO_DO_NOME}
                </span>
              </span>
            }
            autoFocus
            autoComplete="off"
            autoCapitalize="sentences"
            enterKeyHint="next"
          />
        </TelaDoOnboarding>
      </Form>
    )
  }

  if (etapa === 'trilha') {
    const escolhida = trilha ?? 'sites'
    return (
      <TelaDoOnboarding
        semSair
        progresso={PROGRESSO.trilha}
        aoVoltar={voltar}
        aoEnviar={(evento) => {
          evento.preventDefault()
          setTrilha(escolhida)
          guardarRascunho(vendedor.id, { ...lerRascunho(vendedor.id), trilha: escolhida })
          irPara('apresentacao')
        }}
        acoes={<Button type="submit">Continuar</Button>}
      >
        <Etiqueta nome={vendedor.nome} />
        <Pergunta id={idDaPergunta}>O que este vendedor vende?</Pergunta>
        <div role="radiogroup" aria-labelledby={idDaPergunta} className="grid gap-2">
          {TRILHAS_NA_ENTREVISTA.map((opcao) => {
            const marcada = escolhida === opcao.id
            return (
              <label
                key={opcao.id}
                className={cardVariants({
                  variante: 'selecionavel',
                  espaco: 'compacto',
                  className: 'flex min-h-15 items-center gap-3 px-4',
                })}
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{opcao.nome}</span>
                  <span className="text-muted-foreground block">{opcao.exemplos}</span>
                </span>
                <input
                  type="radio"
                  name="trilha"
                  value={opcao.id}
                  checked={marcada}
                  onChange={() => setTrilha(opcao.id)}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-5.5 shrink-0 rounded-full',
                    marcada ? 'border-petroleo border-[7px]' : 'border-input border-[1.5px]',
                  )}
                />
              </label>
            )
          })}
        </div>
        <Apoio>
          Pode ser o mesmo que outro vendedor seu já vende. {AVISO_DE_VENDA_PARA_EMPRESAS}
        </Apoio>
      </TelaDoOnboarding>
    )
  }

  if (etapa === 'apresentacao' || etapa === 'oferta' || etapa === 'preco') {
    const id = etapa
    const pergunta = perguntasDaTrilha(trilha ?? 'sites').find((p) => p.id === id)!
    return (
      <Form {...formulario}>
        <TelaDoOnboarding
          semSair
          progresso={PROGRESSO[id]}
          aoVoltar={voltar}
          aoEnviar={(evento) => {
            evento.preventDefault()
            const respostas = respostasDaTela()
            const problema = validarRespostas(respostas).find((p) => p.pergunta === id)
            if (problema) {
              formulario.setError(id, { message: problema.mensagem })
              return
            }
            formulario.clearErrors(id)
            guardarRascunho(vendedor.id, {
              trilha: trilha ?? undefined,
              respostas: {
                apresentacao: respostas.apresentacao,
                oferta: respostas.oferta,
                preco: respostas.preco,
              },
            })
            if (id === 'preco') abrirOPerfil()
            else irPara(PERGUNTAS[PERGUNTAS.indexOf(id) + 1])
          }}
          acoes={<Button type="submit">Continuar</Button>}
        >
          <Etiqueta nome={vendedor.nome} />
          <CampoDaPergunta
            // Uma tela por pergunta: o campo é outro a cada tela.
            key={id}
            nome={id}
            pergunta={naVozDoPjCloser(pergunta.pergunta)}
            apoio={naVozDoPjCloser(pergunta.ajuda)}
            exemplo={`Ex.: ${pergunta.exemplo}`}
            longo={id === 'oferta'}
            autoFocus
            autoComplete="off"
            enterKeyHint="next"
            autoCapitalize={id === 'apresentacao' ? 'words' : undefined}
          />
        </TelaDoOnboarding>
      </Form>
    )
  }

  if (etapa === 'perfil') {
    if (redigindo) {
      return (
        <TelaDoOnboarding
          semSair
          progresso={PROGRESSO.perfil - 4}
          acoes={<Button disabled>Continuar</Button>}
        >
          <Etiqueta nome={vendedor.nome} />
          <Pergunta>Escrevendo o perfil de venda</Pergunta>
          <div
            role="status"
            aria-label="Escrevendo o perfil com as suas respostas. Leva alguns segundos…"
            className={cardVariants({ className: 'grid gap-2.5' })}
          >
            <Skeleton className="h-3.5" />
            <Skeleton className="h-3.5" />
            <Skeleton className="h-3.5 w-10/12" />
            <Skeleton className="h-3.5 w-7/12" />
          </div>
          <Apoio>Com as suas respostas. Leva alguns segundos.</Apoio>
        </TelaDoOnboarding>
      )
    }

    const salvarOPerfil = () =>
      gravar(async () => {
        const conferido = esquemaDoTextoDoPerfil.safeParse(formulario.getValues('texto'))
        if (!conferido.success) {
          formulario.setError('texto', { message: conferido.error.issues[0].message })
          return
        }
        try {
          const salvo = await pedir<{ texto: string; respostas: RespostasDaEntrevista }>(
            `${base}/oferta`,
            'PUT',
            {
              respostas: respostasCompletas(respostasDaTela()),
              texto: conferido.data,
              ...(trilha ? { trilha } : {}),
            },
          )
          guardarRascunho(vendedor.id, null)
          formulario.setValue('texto', salvo.texto)
          setVendedor((v) => ({ ...v, texto: salvo.texto, trilha, respostas: salvo.respostas }))
          irPara('estilo')
        } catch (erro) {
          const campos = erro instanceof ErroDoPedido ? erro.campos : {}
          const daResposta = PERGUNTAS.find((id) => campos[`respostas.${id}`])
          if (campos.texto) formulario.setError('texto', { message: campos.texto })
          else if (daResposta) {
            // A resposta com problema fica na tela dela, onde o erro aparece no campo.
            formulario.setError(daResposta, { message: campos[`respostas.${daResposta}`] })
            irPara(daResposta)
          } else throw erro
        }
      })

    return (
      <Form {...formulario}>
        <TelaDoOnboarding
          semSair
          progresso={PROGRESSO.perfil}
          aoVoltar={voltar}
          aoEnviar={(evento) => {
            evento.preventDefault()
            void salvarOPerfil()
          }}
          recado={
            falha ? (
              <RecadoDeFalha titulo="Não foi possível salvar o perfil.">{falha}</RecadoDeFalha>
            ) : null
          }
          acoes={
            falhaDaRedacao ? (
              <>
                {falhaDaRedacao.limite ? null : (
                  <Button type="button" onClick={() => void redigir()}>
                    Tentar escrever de novo
                  </Button>
                )}
                <Button
                  type="submit"
                  variant={falhaDaRedacao.limite ? 'default' : 'secondary'}
                  carregando={trabalhando && 'Salvando…'}
                >
                  Continuar com o meu texto
                </Button>
                {falhaDaRedacao.limite ? (
                  <Link href="/inicio" className={buttonVariants({ variant: 'link' })}>
                    Voltar amanhã
                  </Link>
                ) : null}
              </>
            ) : (
              <Button type="submit" carregando={trabalhando && 'Salvando…'}>
                Continuar
              </Button>
            )
          }
        >
          <Etiqueta nome={vendedor.nome} />
          <CampoDaPergunta
            nome="texto"
            pergunta="Confira o perfil de venda"
            apoio="É daqui que o PJ Closer tira o que diz quando este vendedor conversa. Sem promessas de resultado e sem links."
            placeholder="Conte o que este vendedor vende, para quem e o que o cliente ganha"
            recado={
              falhaDaRedacao ? (
                <AvisoFixo
                  tom="atencao"
                  titulo={
                    falhaDaRedacao.limite
                      ? 'O limite de textos de hoje acabou'
                      : 'O texto não foi escrito'
                  }
                >
                  {falhaDaRedacao.limite
                    ? 'O PJ Closer escreve até 20 textos por dia na sua conta. Escreva o seu ou volte amanhã: o que você respondeu fica guardado.'
                    : falhaDaRedacao.texto}
                </AvisoFixo>
              ) : null
            }
            longo
            linhas={8}
          />
          {falhaDaRedacao ? null : (
            <Button
              type="button"
              variant="link"
              onClick={() => void redigir()}
              className="self-start"
            >
              <SparklesIcon aria-hidden="true" />
              Escrever de novo
            </Button>
          )}
        </TelaDoOnboarding>
      </Form>
    )
  }

  if (etapa === 'estilo') {
    const quem = formulario.getValues('apresentacao').trim() || 'você'
    return (
      <TelaDoOnboarding
        semSair
        progresso={PROGRESSO.estilo}
        aoVoltar={voltar}
        aoEnviar={(evento) => {
          evento.preventDefault()
          void gravar(async () => {
            await pedir(`${base}/estilos`, 'PUT', { estilos: [estilo] })
            setVendedor((v) => ({ ...v, estilo }))
            irPara('horario')
          })
        }}
        recado={recado}
        acoes={
          <Button type="submit" carregando={trabalhando && 'Salvando…'}>
            Usar este estilo
          </Button>
        }
      >
        <Etiqueta nome={vendedor.nome} />
        <Pergunta>Como ele puxa conversa?</Pergunta>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Estilos de abordagem">
          {IDS_DOS_ESTILOS.map((id) => (
            <Ficha key={id} escolhida={id === estilo} onClick={() => setEstilo(id)}>
              {ESTILOS_DE_ABORDAGEM[id].nome}
            </Ficha>
          ))}
        </div>
        <Apoio>{ESTILOS_DE_ABORDAGEM[estilo].descricao}</Apoio>
        <div className="flex flex-col gap-2">
          <h2 className="text-muted-foreground text-base font-normal">
            Primeira mensagem, como exemplo
          </h2>
          <div aria-live="polite" className="flex flex-col">
            <Balao de="pj-closer" className="max-w-[92%]">
              {exemploDoEstilo(estilo, quem, trilha)}
            </Balao>
          </div>
          <Apoio>Nada é enviado agora.</Apoio>
        </div>
      </TelaDoOnboarding>
    )
  }

  if (etapa === 'horario') {
    return (
      <Horario
        base={base}
        vendedor={vendedor}
        aoVoltar={voltar}
        aoSalvar={(janela) => {
          setVendedor((v) => ({ ...v, janela, horarioConfirmado: true }))
          irPara('aceite')
        }}
      />
    )
  }

  if (etapa === 'aceite') {
    const aceito = formulario.watch('responsabilidade')
    return (
      <Form {...formulario}>
        <TelaDoOnboarding
          semSair
          progresso={PROGRESSO.aceite}
          aoVoltar={voltar}
          aoEnviar={(evento) => {
            evento.preventDefault()
            if (!formulario.getValues('responsabilidade')) {
              formulario.setError('responsabilidade', { message: MARQUE_A_RESPONSABILIDADE })
              return
            }
            void gravar(async () => {
              await pedir(`${base}/oferta/aceite`, 'POST')
              await pedir(`${base}/ativar`, 'POST')
              // O vendedor novo passa a ser o atual: a casca já abre nele.
              await pedir('/api/vendedores/atual', 'POST', { vendedorId: vendedor.id }).catch(
                () => undefined,
              )
              setVendedor((v) => ({ ...v, ofertaAceita: true, ativo: true }))
              irPara('conectar')
            })
          }}
          recado={
            falha ? (
              <RecadoDeFalha titulo="Não foi possível criar o vendedor.">{falha}</RecadoDeFalha>
            ) : null
          }
          acoes={
            <>
              <CampoDeMarcar nome="responsabilidade" rotulo={ACEITE_DA_RESPONSABILIDADE} />
              <Button type="submit" disabled={!aceito} carregando={trabalhando && 'Criando…'}>
                Criar o vendedor
              </Button>
            </>
          }
        >
          <Etiqueta nome={vendedor.nome} />
          <Pergunta>A oferta deste vendedor é responsabilidade sua</Pergunta>
          <Apoio>
            O PJ Closer vai falar com empresas em seu nome, com o que você escreveu no perfil de
            venda. O que ele promete, é você quem cumpre.
          </Apoio>
          <div className={cardVariants({ espaco: 'compacto' })}>
            <p className="text-muted-foreground text-sm">Resumo do que ele vai dizer</p>
            <p className="mt-1 line-clamp-6 whitespace-pre-line">
              {formulario.getValues('texto') || vendedor.texto}
            </p>
          </div>
        </TelaDoOnboarding>
      </Form>
    )
  }

  if (etapa === 'conectado') {
    return (
      <TelaDoOnboarding
        semSair
        progresso={PROGRESSO.conectado}
        acoes={
          <>
            <Link href="/buscar" className={buttonVariants()}>
              Criar a primeira campanha
            </Link>
            <Link href="/inicio" className={buttonVariants({ variant: 'link' })}>
              Fazer isso depois
            </Link>
          </>
        }
      >
        <Etiqueta nome={vendedor.nome} />
        <BlocoDeOuro className="grid gap-2.5" role="status">
          <Pergunta className="text-[1.625rem]">Número conectado</Pergunta>
          <p>
            {numeroConectado
              ? `${formatarTelefone(numeroConectado)} agora é o WhatsApp deste vendedor.`
              : 'Este vendedor já tem WhatsApp.'}
          </p>
        </BlocoDeOuro>
        <Apoio>
          Ele começa em ritmo seguro, com até 30 envios por dia, e aumenta aos poucos. A primeira
          campanha nasce de uma busca: você escolhe o tipo de empresa e a cidade, e ele começa a
          puxar conversa.
        </Apoio>
      </TelaDoOnboarding>
    )
  }

  // Conectar o número: a mesma conexão guiada da tela Número, nas rotas deste vendedor.
  return (
    <TelaDoOnboarding
      semSair
      progresso={PROGRESSO.conectar}
      acoes={
        <Link href="/inicio" className={buttonVariants({ variant: 'link' })}>
          Conectar depois
        </Link>
      }
    >
      <Etiqueta nome={vendedor.nome} />
      <Pergunta>Conecte o WhatsApp deste vendedor</Pergunta>
      <Apoio>
        Um número só dele: use um que não esteja em outro vendedor da sua conta. Sem número, ele já
        existe, mas não puxa conversa.
      </Apoio>
      <ConexaoPorQr
        base={`${base}/numero`}
        aoConectar={(situacao: SituacaoDoNumero) => {
          setNumeroConectado(situacao.numero)
          irPara('conectado')
          // A pílula e a folha "Seus vendedores" vêm do servidor.
          roteador.refresh()
        }}
      />
    </TelaDoOnboarding>
  )
}

/** Dias e horário: nasce igual ao do vendedor principal, e cada vendedor tem o seu. */
function Horario({
  base,
  vendedor,
  aoVoltar,
  aoSalvar,
}: {
  base: string
  vendedor: VendedorEmCriacao
  aoVoltar: () => void
  aoSalvar: (janela: JanelaDeEnvio) => void
}) {
  const formulario = useFormulario(esquemaDoContato, valoresDoContato(null, vendedor.janela))
  const [falha, setFalha] = useState<string | null>(null)

  async function salvar(valores: z.output<typeof esquemaDoContato>) {
    setFalha(null)
    try {
      const salvo = await pedir<{ janela: JanelaDeEnvio }>(`${base}/horario`, 'PUT', {
        janela: {
          dias: valores.dias,
          inicioMinutos: Number(valores.inicio),
          fimMinutos: Number(valores.fim),
        },
      })
      aoSalvar(salvo.janela)
    } catch (erro) {
      const daJanela = erro instanceof ErroDoPedido ? erro.campos.janela : undefined
      if (daJanela) formulario.setError('fim', { message: daJanela })
      else setFalha(mensagemDoErro(erro))
    }
  }

  return (
    <Form {...formulario}>
      <TelaDoOnboarding
        semSair
        progresso={PROGRESSO.horario}
        aoVoltar={aoVoltar}
        aoEnviar={formulario.handleSubmit(salvar)}
        recado={
          falha ? <RecadoDeFalha titulo="Não foi possível salvar.">{falha}</RecadoDeFalha> : null
        }
        acoes={<BotaoDeEnviar enviando="Salvando…">Continuar</BotaoDeEnviar>}
      >
        <Etiqueta nome={vendedor.nome} />
        <Pergunta>Quando ele pode puxar conversa?</Pergunta>
        <Apoio>
          Deixamos igual ao de {vendedor.nomeDoPrincipal}. Mude se quiser: cada vendedor tem o seu
          horário.
        </Apoio>
        <CamposDoContato comWhatsappPessoal={false} />
      </TelaDoOnboarding>
    </Form>
  )
}
