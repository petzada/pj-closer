'use client'

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { CheckIcon, ClockIcon, CopyIcon } from 'lucide-react'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EsqueletoDeBloco, EstadoDeErro } from '@/components/base/estados'
import { Sanfona } from '@/components/base/pecas'
import { LINK_DO_SUPORTE } from '@/components/base/suporte'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { SituacaoDoNumero } from '@/app/api/numero/_lib/situacao'
import type { RespostaDoQr } from '@/app/api/numero/_lib/tratadores'
import { cn } from '@/lib/utils'
import { ErroDoPedido, mensagemDoErro, pedir } from './pedir'

/** De quanto em quanto tempo a tela pergunta se o número já conectou. */
/** As rotas do número do vendedor atual (o do cookie, conferido no servidor). */
export const ROTA_DO_NUMERO = '/api/numero'

const INTERVALO_DO_ESTADO_MS = 4_000
/** O QR code do WhatsApp vence em cerca de 20 segundos: a tela busca o novo sozinha. */
const INTERVALO_DO_QR_MS = 20_000
/** Depois disso a tela para de buscar e espera um toque (aba esquecida aberta não fica pedindo). */
const TEMPO_MAXIMO_MS = 5 * 60_000
/**
 * Sem renovar o QR por mais que isso, o WhatsApp já cancelou a leitura (medido em 18/11/2026: a
 * sessão do WhatsMiau fecha cerca de 2 min 40 s depois de aberta sem leitura). Acontece quando a
 * pessoa sai da aba para abrir o WhatsApp: a aba escondida não renova o código.
 */
const VALIDADE_DO_QR_MS = 2 * 60_000

type Fase = 'preparando' | 'qr' | 'erro' | 'venceu' | 'sem_conexao'

/**
 * Dois jeitos de conectar. `qr`: a câmera do celular do número lê o código desta tela (a pessoa
 * está no computador ou em outro aparelho). `codigo`: a pessoa está só com o celular do número, que
 * não tem como ler a própria tela; ela informa o número e digita no WhatsApp o código de 8
 * caracteres ("Conectar com número de telefone").
 */
type Modo = 'qr' | 'codigo'

/** Celular na mão: é o caso em que o QR code não serve, então a tela abre no código. */
const TELA_DE_CELULAR = '(pointer: coarse) and (max-width: 767px)'

const FALHAS_DO_CODIGO = {
  numero_invalido: 'O WhatsApp não aceitou este número. Confira o DDD e os nove dígitos.',
  indisponivel:
    'Não deu para gerar o código agora. Tente de novo em instantes ou conecte pelo QR code, em outro aparelho.',
} as const

/** A rota marcou `contato`: o provedor não criou a conexão; a saída é falar com o suporte. */
function pedeContato(falha: unknown): boolean {
  return falha instanceof ErroDoPedido && falha.corpo.contato === true
}

/** `ABCD1234` ou `ABCD-1234` vira `ABCD-1234`, como o WhatsApp mostra o campo. */
function formatarCodigo(codigo: string): string {
  const limpo = codigo.replace(/[^0-9a-z]/gi, '').toUpperCase()
  return limpo.length === 8 ? `${limpo.slice(0, 4)}-${limpo.slice(4)}` : limpo
}

const COMO_LER = [
  <>
    No celular do <strong>número que você vai conectar</strong>, abra o WhatsApp (ou o WhatsApp
    Business) e toque em <strong>Mais opções</strong> (os três pontinhos) no Android, ou em{' '}
    <strong>Configurações</strong> no iPhone.
  </>,
  <>
    Toque em <strong>Dispositivos conectados</strong> e depois em{' '}
    <strong>Conectar dispositivo</strong>.
  </>,
  <>Aponte a câmera para o QR code desta tela. Pronto: a tela avança sozinha.</>,
]

const COMO_DIGITAR = [
  <>
    Abra o WhatsApp (ou o WhatsApp Business) e toque em <strong>Mais opções</strong> (os três
    pontinhos) no Android, ou em <strong>Configurações</strong> no iPhone. Depois, em{' '}
    <strong>Dispositivos conectados</strong>.
  </>,
  <>
    Toque em <strong>Conectar dispositivo</strong> e, na tela da câmera, em{' '}
    <strong>Conectar com número de telefone</strong>.
  </>,
  <>Digite o código e volte para cá. Esta tela avança sozinha.</>,
]

/** Os três passos numerados, com o número numa bolinha de pedra. */
function Passos({ titulo, passos }: { titulo: string; passos: React.ReactNode[] }) {
  return (
    <div>
      <h2>{titulo}</h2>
      <ol className="mt-3 grid gap-2.5">
        {passos.map((passo, i) => (
          <li key={i} className="flex gap-3">
            <span
              aria-hidden="true"
              className="bg-pedra flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold"
            >
              {i + 1}
            </span>
            <span>{passo}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** O código de digitar, grande: uma letra por casa, como o WhatsApp mostra o campo. */
function CodigoGrande({ codigo, vencido = false }: { codigo: string; vencido?: boolean }) {
  return (
    <p className="flex justify-center gap-1.5">
      <span className="sr-only">
        {vencido ? 'Código vencido' : `Código: ${codigo.split('').join(' ')}`}
      </span>
      {codigo.split('').map((letra, i) =>
        letra === '-' ? (
          <span key={i} aria-hidden="true" className="grid h-12 w-2 place-items-center font-bold">
            -
          </span>
        ) : (
          <span
            key={i}
            aria-hidden="true"
            className={cn(
              'bg-pedra grid h-12 max-w-10 min-w-0 flex-1 place-items-center rounded-xl text-2xl font-extrabold',
              vencido && 'text-muted-foreground/50',
            )}
          >
            {letra}
          </span>
        ),
      )}
    </p>
  )
}

/**
 * O que costuma impedir a conexão depois da leitura (o WhatsApp recusa no celular, sem aviso aqui).
 * Fica recolhido: só abre quem precisa.
 */
function DicasDaLeitura({ modo }: { modo: Modo }) {
  return (
    <Sanfona
      pergunta={modo === 'qr' ? 'Leu o código e não conectou?' : 'Digitou o código e não conectou?'}
    >
      <ul className="grid gap-2">
        <li className="flex gap-2">
          <span aria-hidden="true">•</span>
          <span>
            O WhatsApp aceita no máximo <strong>4 aparelhos conectados</strong>. Se o celular disser
            que não dá para conectar, entre em <strong>Dispositivos conectados</strong>, toque num
            aparelho que você não usa mais e em <strong>Desconectar</strong>. Depois tente de novo.
          </span>
        </li>
        <li className="flex gap-2">
          <span aria-hidden="true">•</span>
          <span>
            {modo === 'qr' ? 'Leia' : 'Digite'} o código <strong>em até 2 minutos</strong>. Passou
            disso, o WhatsApp cancela e é preciso gerar outro.
          </span>
        </li>
      </ul>
    </Sanfona>
  )
}

/**
 * Conexão guiada do número: prepara a conexão, mostra o QR code (renovado sozinho) ou o código de
 * digitar, ensina o caminho no WhatsApp e chama `aoConectar` quando o WhatsApp confirma. Serve ao
 * onboarding e à tela Número. `trocar` larga o número atual antes de começar (troca de número).
 * Qualquer número serve, inclusive o WhatsApp pessoal (número único, 17/11/2026).
 */
export function ConexaoPorQr({
  trocar = false,
  aoConectar,
  base = ROTA_DO_NUMERO,
}: {
  trocar?: boolean
  /** As rotas do número: as do vendedor atual ou as de um vendedor (`/api/vendedores/<id>/numero`). */
  base?: string
  aoConectar: (situacao: SituacaoDoNumero) => void
}) {
  const [fase, setFase] = useState<Fase>('preparando')
  // Com o celular na mão, a tela abre no código de digitar: o QR não serve a quem está no próprio
  // aparelho do número. (O primeiro desenho é o "Preparando", igual nos dois jeitos.)
  const [modo, setModo] = useState<Modo>(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(TELA_DE_CELULAR).matches
      ? 'codigo'
      : 'qr',
  )
  const [imagem, setImagem] = useState<string | null>(null)
  const [codigo, setCodigo] = useState<string | null>(null)
  const [numero, setNumero] = useState('')
  const [erroDoCodigo, setErroDoCodigo] = useState<string | null>(null)
  const [gerando, setGerando] = useState(false)
  const [copiado, setCopiado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [semResposta, setSemResposta] = useState(false)
  const idDoNumero = useId()
  const iniciou = useRef(false)
  const terminou = useRef(false)
  const jaTrocou = useRef(false)
  /** Quando chegou o último QR code (ou código de digitar): diz se o da tela ainda vale. */
  const qrEm = useRef(0)
  /** O jeito escolhido e o número do código, lidos pelos pedidos em andamento. */
  const escolha = useRef<{ modo: Modo; numero: string | null }>({ modo: 'qr', numero: null })
  const saidas = useRef({ aoConectar })

  useEffect(() => {
    saidas.current = { aoConectar }
  }, [aoConectar])

  /** Encerra a conexão guiada se a situação já é final. Devolve `true` se encerrou. */
  const concluir = useCallback((situacao: SituacaoDoNumero): boolean => {
    if (situacao.estado !== 'conectado') return false
    if (terminou.current) return true
    terminou.current = true
    saidas.current.aoConectar(situacao)
    return true
  }, [])

  const buscarQr = useCallback(async () => {
    const { modo: jeito, numero: paraCodigo } = escolha.current
    // No código, sem número ainda não há o que pedir (e pedir o QR começaria o outro jeito).
    if (jeito === 'codigo' && !paraCodigo) return
    const qr = await pedir<RespostaDoQr>(
      jeito === 'codigo' && paraCodigo
        ? `${base}/qr?numero=${encodeURIComponent(paraCodigo)}`
        : `${base}/qr`,
    )
    // A pessoa trocou de jeito (ou de número) enquanto o pedido estava no ar: a resposta é velha.
    if (escolha.current.modo !== jeito || escolha.current.numero !== paraCodigo) return
    if (qr.estado !== 'aguardando_qr') {
      // Conectou: a situação traz o número.
      concluir(await pedir<SituacaoDoNumero>(base))
      return
    }
    if (jeito === 'codigo') {
      // O código pode levar alguns segundos: enquanto o provedor responde sem ele, a tela espera
      // (o tique do estado pede de novo). Pedir de novo com o mesmo número devolve o mesmo código.
      if (qr.codigo) {
        if (qrEm.current === 0) qrEm.current = Date.now()
        setGerando(false)
        setCodigo(formatarCodigo(qr.codigo))
        setErroDoCodigo(null)
      } else if (qr.falhaDoCodigo) {
        // Número recusado: para de pedir até a pessoa mandar de novo.
        escolha.current = { modo: 'codigo', numero: null }
        setGerando(false)
        setErroDoCodigo(FALHAS_DO_CODIGO[qr.falhaDoCodigo])
      }
      return
    }
    if (qr.imagem) {
      qrEm.current = Date.now()
      setImagem(qr.imagem)
    }
  }, [base, concluir])

  const preparar = useCallback(async () => {
    try {
      // A troca larga o número atual uma vez só: "gerar de novo" depois dela não pode desfazer a
      // conexão que acabou de abrir.
      const situacao = await pedir<SituacaoDoNumero>(`${base}/conexao`, 'POST', {
        trocar: trocar && !jaTrocou.current,
      })
      jaTrocou.current = true
      if (concluir(situacao)) return
      await buscarQr()
      if (terminou.current) return
      setFase('qr')
    } catch (falha) {
      setErro(mensagemDoErro(falha))
      setFase(pedeContato(falha) ? 'sem_conexao' : 'erro')
    }
  }, [base, buscarQr, concluir, trocar])

  useEffect(() => {
    if (iniciou.current) return
    iniciou.current = true
    escolha.current = { modo, numero: null }
    void preparar()
  }, [preparar, modo])

  useEffect(() => {
    if (fase !== 'qr') return
    const inicio = Date.now()
    // Uma trava por pedido: com uma só, a consulta do estado (4 s) sempre saía primeiro no mesmo
    // tique da renovação do QR (20 s, múltiplo de 4) e o QR nunca era renovado. A pessoa lia um
    // código vencido e a conexão não abria.
    const ocupados = { estado: false, qr: false }

    const tentar = async (qual: keyof typeof ocupados, acao: () => Promise<void>) => {
      if (ocupados[qual] || document.hidden || terminou.current) return
      ocupados[qual] = true
      try {
        await acao()
        setSemResposta(false)
      } catch (falha) {
        if (pedeContato(falha)) {
          setErro(mensagemDoErro(falha))
          setFase('sem_conexao')
          return
        }
        setSemResposta(true)
      } finally {
        ocupados[qual] = false
      }
    }

    /** Devolve se o servidor respondeu (com pedido pendurado ou falha de rede, não respondeu). */
    const consultarEstado = async (): Promise<boolean> => {
      let respondeu = false
      await tentar('estado', async () => {
        concluir(await pedir<SituacaoDoNumero>(base))
        respondeu = true
      })
      return respondeu
    }

    /** O código da tela venceu (aba escondida, computador suspenso): a pessoa pede outro. */
    const venceu = () => qrEm.current > 0 && Date.now() - qrEm.current > VALIDADE_DO_QR_MS

    const doEstado = setInterval(() => {
      // Com a aba escondida nada é decidido: quem conecta pelo código sai daqui para o WhatsApp, e
      // ao voltar a tela primeiro pergunta se conectou (`aoVoltar`), só depois diz que venceu.
      if (document.hidden) return
      if (Date.now() - inicio > TEMPO_MAXIMO_MS || venceu()) {
        if (escolha.current.modo === 'codigo' && qrEm.current === 0) {
          // No código, sem código gerado não há o que vencer: a tela fica (ou volta) no formulário.
          if (escolha.current.numero) {
            escolha.current = { modo: 'codigo', numero: null }
            setGerando(false)
            setErroDoCodigo(FALHAS_DO_CODIGO.indisponivel)
          }
        } else {
          setFase('venceu')
          return
        }
      }
      void consultarEstado()
      // Ainda sem QR (ou sem o código pedido) na tela, porque o provedor mandou esperar: pede de
      // novo no ritmo do estado, sem esperar os 20 s da renovação. No código, sem número não há
      // pedido (`buscarQr` não faz nada).
      if (qrEm.current === 0) void tentar('qr', buscarQr)
    }, INTERVALO_DO_ESTADO_MS)
    const doQr = setInterval(() => void tentar('qr', buscarQr), INTERVALO_DO_QR_MS)

    // Voltou para a aba (por exemplo, depois de abrir o WhatsApp): o código da tela pode ter
    // vencido enquanto ela estava escondida. Confere na hora em vez de esperar o próximo tique.
    const aoVoltar = async () => {
      if (document.hidden || terminou.current) return
      // Primeiro o estado: quem digitou o código no WhatsApp volta para cá já conectado.
      const respondeu = await consultarEstado()
      if (terminou.current) return
      // Sem resposta (rede voltando, pedido anterior pendurado) não dá para dizer que venceu: a
      // pessoa pode ter acabado de conectar. O próximo tique confere de novo.
      if (!respondeu) return
      if (venceu()) {
        setFase('venceu')
        return
      }
      // Com um pedido do QR já em andamento, o código novo chega por ele: não apaga o da tela.
      if (
        escolha.current.modo === 'qr' &&
        Date.now() - qrEm.current >= INTERVALO_DO_QR_MS &&
        !ocupados.qr
      ) {
        setImagem(null)
        void tentar('qr', buscarQr)
      }
    }
    const ouvinte = () => void aoVoltar()
    document.addEventListener('visibilitychange', ouvinte)

    return () => {
      clearInterval(doEstado)
      clearInterval(doQr)
      document.removeEventListener('visibilitychange', ouvinte)
    }
  }, [base, fase, buscarQr, concluir])

  // Com o código vencido na tela, a conexão ainda pode ter aberto (a confirmação do WhatsApp chega
  // depois): a tela segue perguntando, em vez de ficar presa no aviso.
  useEffect(() => {
    if (fase !== 'venceu') return
    const conferir = () => {
      if (document.hidden || terminou.current) return
      pedir<SituacaoDoNumero>(base)
        .then(concluir)
        .catch(() => {})
    }
    conferir()
    const intervalo = setInterval(conferir, INTERVALO_DO_ESTADO_MS)
    document.addEventListener('visibilitychange', conferir)
    return () => {
      clearInterval(intervalo)
      document.removeEventListener('visibilitychange', conferir)
    }
  }, [base, fase, concluir])

  function recomecar() {
    qrEm.current = 0
    setImagem(null)
    setCodigo(null)
    setErro(null)
    setErroDoCodigo(null)
    setGerando(escolha.current.modo === 'codigo' && !!escolha.current.numero)
    setFase('preparando')
    void preparar()
  }

  function trocarDeModo(novo: Modo) {
    if (novo === modo) return
    escolha.current = { modo: novo, numero: null }
    qrEm.current = 0
    setModo(novo)
    setImagem(null)
    setCodigo(null)
    setErroDoCodigo(null)
    setGerando(false)
    if (fase === 'venceu') setFase('qr')
    if (novo === 'qr') void buscarQr().catch(() => setSemResposta(true))
  }

  async function gerarCodigo(evento: FormEvent) {
    evento.preventDefault()
    const digitos = numero.replace(/\D/g, '')
    if (digitos.length < 10) {
      setErroDoCodigo('Digite o número com DDD.')
      return
    }
    escolha.current = { modo: 'codigo', numero: digitos }
    setErroDoCodigo(null)
    setGerando(true)
    try {
      await buscarQr()
    } catch (falha) {
      escolha.current = { modo: 'codigo', numero: null }
      if (pedeContato(falha)) {
        setErro(mensagemDoErro(falha))
        setFase('sem_conexao')
      } else {
        setErroDoCodigo(mensagemDoErro(falha))
      }
      setGerando(false)
    }
  }

  function usarOutroNumero() {
    escolha.current = { modo: 'codigo', numero: null }
    qrEm.current = 0
    setCodigo(null)
    setErroDoCodigo(null)
    setGerando(false)
  }

  async function copiarCodigo() {
    if (!codigo) return
    try {
      await navigator.clipboard.writeText(codigo.replace('-', ''))
      setCopiado(true)
      setTimeout(() => setCopiado(false), 3000)
    } catch {
      // Sem acesso à área de transferência (navegador embutido): o código está na tela para digitar.
    }
  }

  if (fase === 'preparando') {
    // Esqueleto no tamanho do seletor, do código e dos passos que vão chegar.
    return (
      <div role="status" className="grid gap-4">
        <span className="sr-only">Preparando a conexão…</span>
        <EsqueletoDeBloco className="h-13 rounded-full sm:max-w-md" />
        <EsqueletoDeBloco className="h-44 rounded-2xl sm:max-w-md" />
        <EsqueletoDeBloco className="h-40" />
      </div>
    )
  }

  if (fase === 'sem_conexao') {
    return (
      <EstadoDeErro
        titulo="Não foi possível conectar o seu número"
        descricao={erro ?? undefined}
        acao={
          <a href={LINK_DO_SUPORTE} className={buttonVariants({ variant: 'branco' })}>
            Falar com o suporte
          </a>
        }
      />
    )
  }

  if (fase === 'erro') {
    return (
      <EstadoDeErro
        titulo="Não conseguimos preparar a conexão"
        descricao={erro ?? undefined}
        aoTentarDeNovo={recomecar}
      />
    )
  }

  const vencido = fase === 'venceu'

  // O seletor de duas posições; o miolo de cada jeito vem logo abaixo, fora dele.
  const escolhaDoModo = (
    <Tabs value={modo} onValueChange={(valor) => trocarDeModo(valor as Modo)}>
      {/* Sem grade: no celular de 360 px cada posição fica com a largura do seu nome. */}
      <TabsList aria-label="Como conectar">
        <TabsTrigger value="codigo" className="px-2 sm:px-4">
          Digitar um código
        </TabsTrigger>
        <TabsTrigger value="qr" className="px-2 sm:px-4">
          Ler o QR code
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )

  if (modo === 'codigo') {
    return (
      <div className="grid gap-4">
        {escolhaDoModo}
        {vencido ? (
          <div className="grid gap-4 sm:max-w-md">
            {codigo ? <CodigoGrande codigo={codigo} vencido /> : null}
            <AvisoFixo
              tom="atencao"
              icone={ClockIcon}
              titulo="Este código venceu"
              acao={
                <Button variant="branco" onClick={recomecar}>
                  Gerar outro código
                </Button>
              }
            >
              O WhatsApp não confirmou a tempo. Gere outro e digite de novo.
            </AvisoFixo>
          </div>
        ) : codigo ? (
          <div className="grid gap-3 sm:max-w-md">
            <CodigoGrande codigo={codigo} />
            <Button variant="secondary" className="w-full" onClick={() => void copiarCodigo()}>
              {copiado ? (
                <>
                  <CheckIcon aria-hidden="true" /> Copiado
                </>
              ) : (
                <>
                  <CopyIcon aria-hidden="true" /> Copiar código
                </>
              )}
            </Button>
          </div>
        ) : (
          <form onSubmit={gerarCodigo} noValidate className="grid gap-4 sm:max-w-md">
            <div className="grid gap-1.5">
              <Label htmlFor={idDoNumero}>Número do WhatsApp que você vai conectar</Label>
              <Input
                id={idDoNumero}
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                enterKeyHint="go"
                placeholder="(11) 91234-5678"
                value={numero}
                onChange={(evento) => setNumero(evento.target.value)}
                aria-invalid={erroDoCodigo ? true : undefined}
                aria-describedby={
                  erroDoCodigo ? `${idDoNumero}-erro ${idDoNumero}-ajuda` : `${idDoNumero}-ajuda`
                }
              />
              {erroDoCodigo ? (
                <p id={`${idDoNumero}-erro`} role="alert" className="text-destructive font-medium">
                  {erroDoCodigo}
                </p>
              ) : null}
              <p id={`${idDoNumero}-ajuda`} className="text-muted-foreground">
                O WhatsApp gera um código para este número. Você digita o código no próprio
                WhatsApp, sem precisar de outro aparelho.
              </p>
            </div>
            <Button type="submit" className="w-full" carregando={gerando && 'Gerando…'}>
              Gerar código
            </Button>
          </form>
        )}
        <Passos titulo="Como digitar o código" passos={COMO_DIGITAR} />
        {codigo && !vencido ? (
          <>
            <p role="status" className="text-muted-foreground sm:max-w-md sm:text-center">
              {semResposta
                ? 'Sem resposta agora. Tentando de novo…'
                : 'Esperando o WhatsApp confirmar…'}
            </p>
            <div>
              <Button variant="link" onClick={usarOutroNumero}>
                Usar outro número
              </Button>
            </div>
          </>
        ) : null}
        <DicasDaLeitura modo="codigo" />
      </div>
    )
  }

  return (
    <div className="grid gap-4">
      {escolhaDoModo}
      {/* No celular, antes do QR: quem abriu o PJ Closer no aparelho do próprio número não consegue ler. */}
      <AvisoFixo
        tom="atencao"
        className="sm:hidden"
        acao={
          <Button variant="branco" onClick={() => trocarDeModo('codigo')}>
            Digitar um código
          </Button>
        }
      >
        Não dá para ler o código no mesmo celular que mostra esta página. Para conectar por aqui,
        digite um código.
      </AvisoFixo>
      <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start sm:gap-6">
        <div className="mx-auto grid w-full max-w-72 gap-3 sm:mx-0">
          <div
            className={cardVariants({
              espaco: 'nenhum',
              className:
                'relative flex aspect-square w-full items-center justify-center overflow-hidden p-3',
            })}
          >
            {vencido ? (
              imagem ? (
                // eslint-disable-next-line @next/next/no-img-element -- imagem embutida (data:), sem arquivo para otimizar
                <img
                  src={imagem}
                  alt=""
                  aria-hidden="true"
                  className="size-full object-contain opacity-20 blur-[5px]"
                />
              ) : (
                <ClockIcon aria-hidden="true" className="text-muted-foreground size-10" />
              )
            ) : imagem ? (
              // eslint-disable-next-line @next/next/no-img-element -- imagem embutida (data:), sem arquivo para otimizar
              <img
                src={imagem}
                alt="QR code para conectar o WhatsApp"
                className="size-full object-contain"
              />
            ) : (
              <div role="status" className="size-full">
                <span className="sr-only">Gerando o QR code…</span>
                <EsqueletoDeBloco className="size-full rounded-lg" />
              </div>
            )}
          </div>
          {vencido ? (
            <AvisoFixo
              tom="atencao"
              icone={ClockIcon}
              titulo="Este QR code venceu"
              acao={
                <Button variant="branco" onClick={recomecar}>
                  Gerar outro QR code
                </Button>
              }
            >
              O WhatsApp não confirmou a leitura a tempo. Gere o código quando estiver com o celular
              do número na mão.
            </AvisoFixo>
          ) : (
            <p role="status" className="text-muted-foreground text-center">
              {semResposta
                ? 'Sem resposta agora. Tentando de novo…'
                : 'O código se renova sozinho. Não precisa recarregar a página.'}
            </p>
          )}
        </div>

        <div className="grid gap-4">
          <Passos titulo="Como ler o QR code" passos={COMO_LER} />
          <DicasDaLeitura modo="qr" />
        </div>
      </div>
    </div>
  )
}
