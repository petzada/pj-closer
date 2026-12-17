'use client'

// O cartão de uma empresa da fila aberto em "Ver mensagem" (melhorias do feedback, tema 9, item 4):
// mostra, sob demanda, a mensagem que o PJ Closer mandaria e deixa o usuário escrever e salvar a
// dele, ou voltar ao automático. Abre no lugar do cartão, como o "Editar nome".
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import {
  DESCRICAO_DAS_VARIAVEIS,
  saudacaoDaHora,
  VARIAVEIS_DA_MENSAGEM,
  type VariavelDaMensagem,
} from '@shared/agente/modelo-de-mensagem'
import {
  LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA,
  type PreviaDaMensagemNaFila,
} from '@shared/contratos/campanha'
import type { EmpresaDaCampanha } from '@/app/api/busca/tipos'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Balao } from '@/components/base/pecas'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { caminhoDaOferta } from '../../conta/ensino-regras'
import { BALAO_DA_MENSAGEM, MensagemMarcada } from './abordagem-da-campanha'
import {
  avisoDasPrevias,
  diaEHora,
  pedirMensagem,
  problemaDoTexto,
  type DesfechoDaMensagem,
} from './mensagem-na-fila'

type Fase =
  | { em: 'carregando' }
  | { em: 'vendo'; previa: PreviaDaMensagemNaFila }
  /** `previa`: para onde o "Agora não" volta; `null`, o cartão fecha. */
  | { em: 'editando'; previa: PreviaDaMensagemNaFila | null }
  | { em: 'confirmando'; previa: PreviaDaMensagemNaFila }
  | { em: 'teto' | 'perfil' | 'falha' | 'saiu'; erro: string }

const BOTOES = 'grid grid-cols-2 gap-2'
/** Link com cara de terciário e 44 px de toque. */
const ELO =
  'inline-flex min-h-11 w-fit cursor-pointer items-center font-semibold underline underline-offset-4 disabled:opacity-50'

export function MensagemDaEmpresa({
  campanhaId,
  vendedorId,
  empresa,
  nome,
  posicao,
  inicial,
  aoVer,
  aoSalvar,
  aoVoltarAoAutomatico,
  aoSair,
  aoFechar,
}: {
  campanhaId: string
  /** Vendedor da campanha: é o perfil dele que falta revisar. */
  vendedorId: string
  empresa: EmpresaDaCampanha
  /** O nome que vai na conversa. */
  nome: string
  /** Lugar na fila (1 para a próxima). */
  posicao: number
  /** A mensagem já vista ou salva nesta visita: abre sem pedir (e sem gastar prévia) de novo. */
  inicial: PreviaDaMensagemNaFila | null
  aoVer: (previa: PreviaDaMensagemNaFila) => void
  aoSalvar: (previa: PreviaDaMensagemNaFila) => void
  aoVoltarAoAutomatico: () => void
  /** A empresa não espera mais a primeira mensagem: a lista precisa se atualizar. */
  aoSair: () => void
  aoFechar: () => void
}) {
  const id = useId()
  const alvo = { campanhaId, leadId: empresa.leadId }
  const [fase, setFase] = useState<Fase>(
    inicial ? { em: 'vendo', previa: inicial } : { em: 'carregando' },
  )
  const [texto, setTexto] = useState('')
  const [erroDoCampo, setErroDoCampo] = useState<string | null>(null)
  /** Falha ao salvar ou apagar: fica acima dos botões, com o texto intacto no campo. */
  const [falha, setFalha] = useState<string | null>(null)
  const [trabalhando, setTrabalhando] = useState(false)
  const [saudacao] = useState(() => saudacaoDaHora(Date.now()))
  const campo = useRef<HTMLTextAreaElement>(null)
  const cartao = useRef<HTMLElement>(null)
  const pediu = useRef(false)

  /** O fim comum de qualquer pedido que não deu certo. `true`: já tratou. */
  function tratarRecusa(desfecho: DesfechoDaMensagem): boolean {
    if (desfecho.tipo === 'saiu') {
      setFase({ em: 'saiu', erro: desfecho.erro })
      aoSair()
      return true
    }
    return false
  }

  async function carregar() {
    setFase({ em: 'carregando' })
    const desfecho = await pedirMensagem(alvo, 'POST')
    if (tratarRecusa(desfecho)) return
    if (desfecho.tipo === 'previa') {
      aoVer(desfecho.previa)
      setFase({ em: 'vendo', previa: desfecho.previa })
    } else if (desfecho.tipo === 'teto' || desfecho.tipo === 'perfil') {
      setFase({ em: desfecho.tipo, erro: desfecho.erro })
    } else if ('erro' in desfecho) {
      setFase({ em: 'falha', erro: desfecho.erro })
    }
  }

  useEffect(() => {
    cartao.current?.focus({ preventScroll: true })
    // Uma vez só por abertura (no desenvolvimento o efeito roda duas vezes e gastaria duas prévias).
    if (inicial || pediu.current) return
    pediu.current = true
    void carregar()
    // Só ao abrir: o pedido não se repete quando o pai redesenha.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function editar(previa: PreviaDaMensagemNaFila | null) {
    setTexto(previa?.texto ?? '')
    setErroDoCampo(null)
    setFalha(null)
    setFase({ em: 'editando', previa })
  }

  function inserir(variavel: VariavelDaMensagem) {
    const elemento = campo.current
    const marcador = `{${variavel}}`
    const inicio = elemento?.selectionStart ?? texto.length
    const fim = elemento?.selectionEnd ?? texto.length
    setTexto(`${texto.slice(0, inicio)}${marcador}${texto.slice(fim)}`)
    setErroDoCampo(null)
    requestAnimationFrame(() => {
      elemento?.focus()
      elemento?.setSelectionRange(inicio + marcador.length, inicio + marcador.length)
    })
  }

  async function salvar(evento: FormEvent) {
    evento.preventDefault()
    if (trabalhando) return
    const problema = problemaDoTexto(texto)
    if (problema) {
      setErroDoCampo(problema)
      campo.current?.focus()
      return
    }
    setErroDoCampo(null)
    setFalha(null)
    setTrabalhando(true)
    const desfecho = await pedirMensagem(alvo, 'PUT', texto.trim())
    setTrabalhando(false)
    if (tratarRecusa(desfecho)) return
    if (desfecho.tipo === 'previa') {
      aoSalvar(desfecho.previa)
    } else if (desfecho.tipo === 'campo') {
      setErroDoCampo(desfecho.erro)
      campo.current?.focus()
    } else if ('erro' in desfecho) {
      setFalha(desfecho.erro)
    }
  }

  async function voltarAoAutomatico() {
    if (trabalhando) return
    setFalha(null)
    setTrabalhando(true)
    const desfecho = await pedirMensagem(alvo, 'DELETE')
    setTrabalhando(false)
    if (tratarRecusa(desfecho)) return
    if (desfecho.tipo === 'automatica') aoVoltarAoAutomatico()
    else if ('erro' in desfecho) setFalha(desfecho.erro)
  }

  const detalhe = [`${posicao}º da fila`, empresa.categoria, empresa.cidade]
    .filter(Boolean)
    .join(' · ')
  const letras = texto.trim().length
  const passou = letras > LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA
  const fechar = (
    <Button type="button" variant="secondary" onClick={aoFechar}>
      Fechar
    </Button>
  )
  const escreverAMinha = (rotulo: string) => (
    <Button type="button" onClick={() => editar(null)}>
      {rotulo}
    </Button>
  )

  return (
    <li>
      <section
        ref={cartao}
        tabIndex={-1}
        aria-labelledby={`${id}-titulo`}
        aria-busy={fase.em === 'carregando' || trabalhando}
        className={cardVariants({
          espaco: 'compacto',
          marcado: true,
          className: 'grid min-w-0 gap-3 outline-none',
        })}
      >
        <div className="grid min-w-0 gap-0.5">
          <h3 id={`${id}-titulo`} className="text-base leading-snug font-semibold wrap-anywhere">
            Mensagem para {nome}
          </h3>
          <p className="text-muted-foreground">{detalhe}</p>
        </div>

        {fase.em === 'carregando' ? (
          <>
            <Skeleton className="h-32 rounded-[1.25rem] rounded-tl-md" />
            <p role="status" className="text-muted-foreground">
              O PJ Closer está escrevendo a mensagem…
            </p>
            {fechar}
          </>
        ) : null}

        {fase.em === 'vendo' || fase.em === 'confirmando' ? (
          <>
            <div className="flex flex-col">
              <Balao de="pj-closer" className={BALAO_DA_MENSAGEM}>
                {fase.previa.editado ? (
                  <MensagemMarcada
                    texto={fase.previa.texto}
                    valores={{
                      saudacao,
                      empresa: nome,
                      nicho: empresa.categoria?.toLocaleLowerCase('pt-BR'),
                      cidade: empresa.cidade,
                    }}
                  />
                ) : (
                  fase.previa.texto
                )}
              </Balao>
            </div>
            {fase.em === 'confirmando' ? (
              <>
                <AvisoFixo tom="info" titulo="Apagar o seu texto?">
                  O PJ Closer volta a escrever a mensagem desta empresa na vez dela.
                </AvisoFixo>
                {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}
                <div className={BOTOES}>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={trabalhando}
                    onClick={() => {
                      setFalha(null)
                      setFase({ em: 'vendo', previa: fase.previa })
                    }}
                  >
                    Manter meu texto
                  </Button>
                  <Button
                    type="button"
                    carregando={trabalhando && 'Apagando…'}
                    onClick={() => void voltarAoAutomatico()}
                  >
                    Sim, apagar
                  </Button>
                </div>
              </>
            ) : (
              <>
                {fase.previa.editado ? (
                  <p className="text-muted-foreground">
                    É esta que sai na vez dela, como você escreveu. Só as partes marcadas são
                    preenchidas na hora do envio.
                    {fase.previa.salvoEm ? ` Salva em ${diaEHora(fase.previa.salvoEm)}.` : null}
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    É um exemplo. Na vez desta empresa o PJ Closer escreve de novo, e o texto pode
                    sair um pouco diferente. Para sair exatamente como você quer, edite e salve.
                  </p>
                )}
                {avisoDasPrevias(fase.previa) ? (
                  <p className="text-muted-foreground">{avisoDasPrevias(fase.previa)}</p>
                ) : null}
                <div className={BOTOES}>
                  {fechar}
                  <Button type="button" onClick={() => editar(fase.previa)}>
                    Editar mensagem
                  </Button>
                </div>
                {fase.previa.editado ? (
                  <button
                    type="button"
                    className={ELO}
                    onClick={() => {
                      setFalha(null)
                      setFase({ em: 'confirmando', previa: fase.previa })
                    }}
                  >
                    Voltar ao automático
                  </button>
                ) : null}
              </>
            )}
          </>
        ) : null}

        {fase.em === 'editando' ? (
          <form
            noValidate
            onSubmit={(evento) => void salvar(evento)}
            className="grid min-w-0 gap-3"
          >
            <Textarea
              ref={campo}
              rows={7}
              value={texto}
              autoFocus
              autoCapitalize="sentences"
              enterKeyHint="enter"
              disabled={trabalhando}
              placeholder="{saudacao}! Aqui é a Ana. Posso mostrar uma ideia para a {empresa}?"
              aria-labelledby={`${id}-titulo`}
              aria-invalid={erroDoCampo || passou ? true : undefined}
              aria-describedby={`${id}-ajuda${erroDoCampo ? ` ${id}-erro` : ''}`}
              onChange={(evento) => {
                setTexto(evento.target.value)
                setErroDoCampo(null)
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">Inserir:</span>
              {VARIAVEIS_DA_MENSAGEM.map((variavel) => (
                <button
                  key={variavel}
                  type="button"
                  title={DESCRICAO_DAS_VARIAVEIS[variavel]}
                  disabled={trabalhando}
                  className="bg-muted hover:bg-border active:bg-border focus-visible:ring-ring min-h-11 cursor-pointer rounded-full px-3.5 font-mono text-sm focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
                  onClick={() => inserir(variavel)}
                >
                  {`{${variavel}}`}
                </button>
              ))}
              <span
                className={
                  passou
                    ? 'text-perigo ml-auto font-bold tabular-nums'
                    : 'text-muted-foreground ml-auto tabular-nums'
                }
              >
                <span className="sr-only">Caracteres: </span>
                {letras}/{LIMITE_DO_TEXTO_DO_USUARIO_NA_FILA}
              </span>
            </div>
            {erroDoCampo ? (
              <p id={`${id}-erro`} role="alert" className="text-perigo font-medium">
                {erroDoCampo}
              </p>
            ) : null}
            <p id={`${id}-ajuda`} className="text-muted-foreground">
              O que está entre chaves é preenchido na hora do envio:{' '}
              <span className="font-mono">{'{saudacao}'}</span> vira “Bom dia”, “Boa tarde” ou “Boa
              noite”, e <span className="font-mono">{'{empresa}'}</span>,{' '}
              <span className="font-mono">{'{nicho}'}</span> e{' '}
              <span className="font-mono">{'{cidade}'}</span> viram os dados desta empresa. Sem
              link.
            </p>
            {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}
            <div className={BOTOES}>
              <Button
                type="button"
                variant="secondary"
                disabled={trabalhando}
                onClick={() =>
                  fase.previa ? setFase({ em: 'vendo', previa: fase.previa }) : aoFechar()
                }
              >
                Agora não
              </Button>
              <Button type="submit" carregando={trabalhando && 'Salvando…'}>
                Salvar mensagem
              </Button>
            </div>
          </form>
        ) : null}

        {fase.em === 'teto' ? (
          <>
            <AvisoFixo tom="info">{fase.erro}</AvisoFixo>
            <p className="text-muted-foreground">
              Se quiser, escreva você a mensagem desta empresa: isso não gasta prévia.
            </p>
            <div className={BOTOES}>
              {fechar}
              {escreverAMinha('Escrever a minha')}
            </div>
          </>
        ) : null}

        {fase.em === 'perfil' ? (
          <>
            <AvisoFixo
              tom="atencao"
              acao={
                <Link
                  href={caminhoDaOferta(vendedorId)}
                  className={buttonVariants({ variant: 'branco' })}
                >
                  Abrir Sua oferta
                </Link>
              }
            >
              {fase.erro}
            </AvisoFixo>
            <div className={BOTOES}>
              {fechar}
              {escreverAMinha('Escrever a minha')}
            </div>
          </>
        ) : null}

        {fase.em === 'falha' ? (
          <>
            <AvisoFixo tom="perigo">{fase.erro}</AvisoFixo>
            <div className={BOTOES}>
              {fechar}
              <Button type="button" onClick={() => void carregar()}>
                Tentar de novo
              </Button>
            </div>
            <button type="button" className={ELO} onClick={() => editar(null)}>
              Escrever a minha mensagem
            </button>
          </>
        ) : null}

        {fase.em === 'saiu' ? (
          <>
            <AvisoFixo tom="info" titulo="Não dá mais para mudar esta mensagem">
              {fase.erro} Atualizamos a lista.
            </AvisoFixo>
            <Button type="button" variant="secondary" onClick={aoFechar}>
              Entendi
            </Button>
          </>
        ) : null}
      </section>
    </li>
  )
}
