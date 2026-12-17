'use client'

// Tela "Testar meu vendedor" (melhorias do feedback, tema 3, item 4; mockup em
// `docs/telas/melhorias-feedback/teste-do-vendedor/`). Duas etapas:
// - preparo: campanha e empresa de exemplo (opcionais) e o botão que pede a abertura;
// - conversa: o usuário escreve como a empresa e vê o que o vendedor faria. No celular toma a tela
//   inteira, como a conversa aberta (`data-slot="conversa-em-tela-cheia"`).
// Nada é enviado por WhatsApp nem gravado: a conversa mora só no estado daqui, e cada pedido manda o
// histórico inteiro. O número de mensagens que restam hoje é sempre o que o servidor devolveu.
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { ArrowLeftIcon } from 'lucide-react'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { FaixaDeAviso } from '@/components/base/faixa-de-aviso'
import { CabecalhoDePagina } from '@/components/base/pagina'
import { Balao, CampoDeMensagem, Marco } from '@/components/base/pecas'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'
import type { AberturaDoTeste, SituacaoDoTeste } from '@/app/api/teste-do-vendedor/_lib/tratadores'
import { MOTIVO_PARA_O_USUARIO } from '@shared/aviso-de-interessado/aviso-de-interessado'
import {
  LIMITE_DA_MENSAGEM_DO_TESTE,
  ROTULO_DA_PASSAGEM_NO_TESTE,
  type PedidoDoTeste,
  type RespostaDoTeste,
} from '@shared/contratos/teste-do-vendedor'
import { caminhoDaOferta } from '../../../conta/ensino-regras'
import { buscar, enviar, ErroDaTela, mensagemDoErro } from '../../../conversas/_componentes/cliente'
import {
  contagemDaMensagem,
  EMPRESA_EM_BRANCO,
  empresaDoPedido,
  historicoDoPedido,
  itensDaResposta,
  type CamposDaEmpresa,
  type ItemDoTeste,
} from './regras'

/** O mesmo limite do servidor para cada campo da empresa de exemplo. */
const LIMITE_DA_EMPRESA = 80

const TETO_ATINGIDO = (teto: number) =>
  `Você já mandou as ${teto} mensagens de teste de hoje. Amanhã tem mais.`

export interface CampanhaDoTeste {
  id: string
  nome: string
}

export interface PropsDoTeste {
  vendedor: { id: string; nome: string }
  /** As campanhas deste vendedor (sem as arquivadas). Vazio: o campo nem aparece. */
  campanhas: CampanhaDoTeste[]
  perfilPronto: boolean
  /** A assinatura não está ativa: a tela abre, mas o teste não começa. */
  semAssinatura: boolean
  restantesHoje: number
  tetoPorDia: number
}

export function TesteDoVendedor({
  vendedor,
  campanhas,
  perfilPronto: perfilProntoInicial,
  semAssinatura,
  restantesHoje,
  tetoPorDia,
}: PropsDoTeste) {
  const ids = useId()
  const [perfilPronto, setPerfilPronto] = useState(perfilProntoInicial)
  const [restantes, setRestantes] = useState(restantesHoje)
  const [campanhaId, setCampanhaId] = useState('')
  const [campos, setCampos] = useState<CamposDaEmpresa>(EMPRESA_EM_BRANCO)
  const [empresaAberta, setEmpresaAberta] = useState(false)
  const [abrindo, setAbrindo] = useState(false)
  const [erroDoPreparo, setErroDoPreparo] = useState<string | null>(null)
  // A conversa: `null` no preparo. A empresa é a que o servidor devolveu na abertura.
  const [conversa, setConversa] = useState<{
    empresa: AberturaDoTeste['empresa']
    itens: ItemDoTeste[]
  } | null>(null)
  const [texto, setTexto] = useState('')
  const [aguardando, setAguardando] = useState(false)
  const proximoId = useRef(1)
  const fimDaConversa = useRef<HTMLDivElement>(null)

  const itens = conversa?.itens
  useEffect(() => {
    fimDaConversa.current?.scrollIntoView?.({ block: 'end' })
  }, [itens, aguardando])

  const semMensagens = restantes <= 0
  const pedido = { vendedorId: vendedor.id, campanhaId: campanhaId || null }

  /**
   * Depois de uma falha, relê quantas restam (a mensagem que falhou volta para o teto do dia). Se a
   * leitura também falhar, fica o último número que o servidor deu.
   */
  function relerRestantes() {
    buscar<SituacaoDoTeste>(`/api/teste-do-vendedor?vendedor=${encodeURIComponent(vendedor.id)}`)
      .then((situacao) => setRestantes(situacao.restantesHoje))
      .catch(() => {})
  }

  /** O que cada recusa do servidor muda na tela, além da frase. */
  function tratarRecusa(erro: unknown) {
    const status = erro instanceof ErroDaTela ? erro.status : 0
    if (status === 429) setRestantes(0)
    else if (status === 409) setPerfilPronto(false)
    else relerRestantes()
    return status
  }

  async function comecar() {
    setAbrindo(true)
    setErroDoPreparo(null)
    try {
      const abertura = await enviar<AberturaDoTeste>('/api/teste-do-vendedor/abertura', {
        ...pedido,
        empresa: empresaDoPedido(campos),
      })
      setRestantes(abertura.restantesHoje)
      setTexto('')
      setConversa({
        empresa: abertura.empresa,
        itens: [
          {
            tipo: 'fala',
            id: proximoId.current++,
            autor: 'vendedor',
            texto: abertura.texto,
            estado: 'ok',
          },
        ],
      })
    } catch (erro) {
      // A abertura tem teto próprio (30 por dia), fora das mensagens: no 429 dela as mensagens não
      // acabaram, então a frase do servidor vai acima do botão e o número é relido.
      const status = erro instanceof ErroDaTela ? erro.status : 0
      if (status === 429) relerRestantes()
      else tratarRecusa(erro)
      // A campanha sumiu (arquivada em outra aba): volta para "sem campanha".
      if (status === 404) setCampanhaId('')
      // O perfil tem o recado próprio; o resto diz o que houve acima do botão.
      if (status !== 409) setErroDoPreparo(mensagemDoErro(erro))
    } finally {
      setAbrindo(false)
    }
  }

  /** Manda uma fala do usuário (nova, ou a que falhou e vai de novo no mesmo balão). */
  async function mandar(fala: string, idDaFalha?: number) {
    if (!conversa || aguardando || semMensagens) return
    const id = idDaFalha ?? proximoId.current++
    const anteriores = conversa.itens.filter((item) => item.id !== id)
    const nova: ItemDoTeste = { tipo: 'fala', id, autor: 'lead', texto: fala, estado: 'enviando' }
    const marcar = (estado: 'ok' | 'falhou', mais: ItemDoTeste[] = []) =>
      setConversa((atual) =>
        atual
          ? {
              ...atual,
              itens: [
                ...atual.itens.map((item) => (item.id === id ? { ...nova, estado } : item)),
                ...mais,
              ],
            }
          : atual,
      )
    setConversa({ ...conversa, itens: [...anteriores, nova] })
    setAguardando(true)
    try {
      const corpo: PedidoDoTeste & { empresa: AberturaDoTeste['empresa'] } = {
        ...pedido,
        empresa: conversa.empresa,
        historico: historicoDoPedido(anteriores),
        texto: fala,
      }
      const { resposta, restantesHoje: restam } = await enviar<RespostaDoTeste>(
        '/api/teste-do-vendedor',
        corpo,
      )
      const pecas = itensDaResposta(resposta, proximoId.current)
      proximoId.current += 2
      setRestantes(restam)
      marcar('ok', pecas)
    } catch (erro) {
      const status = tratarRecusa(erro)
      marcar('falhou')
      // O teto tem o recado no lugar do campo; o resto some sozinho, e a saída fica no balão.
      if (status !== 429) avisar.erro(mensagemDoErro(erro))
    } finally {
      setAguardando(false)
    }
  }

  function aoEnviar(evento?: FormEvent) {
    evento?.preventDefault()
    const fala = texto.trim()
    if (!fala || aguardando) return
    setTexto('')
    void mandar(fala)
  }

  function aoTeclar(evento: KeyboardEvent<HTMLTextAreaElement>) {
    // No computador, Enter envia e Shift+Enter quebra a linha. No celular, Enter quebra a linha.
    if (evento.key !== 'Enter' || evento.shiftKey || evento.nativeEvent.isComposing) return
    if (!window.matchMedia('(pointer: fine)').matches) return
    evento.preventDefault()
    aoEnviar()
  }

  const paginaDoVendedor = `/vendedores/${encodeURIComponent(vendedor.id)}`
  const contagem = contagemDaMensagem(texto)

  if (conversa) {
    return (
      <section
        aria-label="Conversa de teste"
        // No celular a conversa toma a tela inteira (a casca tira o cabeçalho e a barra de baixo);
        // em tela maior vira uma janela com contorno, com o campo embaixo.
        data-slot="conversa-em-tela-cheia"
        className="bg-background flex flex-col max-md:fixed max-md:inset-x-0 max-md:top-0 max-md:z-40 max-md:h-dvh max-md:pt-[env(safe-area-inset-top)] md:h-[calc(100dvh-12rem)] md:min-h-112 md:overflow-hidden md:rounded-xl md:border lg:h-[calc(100dvh-4.5rem)]"
      >
        <header className="flex items-center gap-1.5 border-b py-2 pr-3 pl-1.5 md:pl-3">
          <Link
            href={paginaDoVendedor}
            aria-label={`Sair do teste e voltar para ${vendedor.nome}`}
            className={buttonVariants({ variant: 'ghost', size: 'icon', className: 'shrink-0' })}
          >
            <ArrowLeftIcon aria-hidden="true" className="size-5" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg leading-tight">Teste com {vendedor.nome}</h1>
            <p className="text-muted-foreground truncate text-sm" aria-live="polite">
              Restam {restantes} de {tetoPorDia} hoje
            </p>
          </div>
          <Button
            variant="link"
            className="shrink-0 px-1"
            disabled={aguardando}
            onClick={() => setConversa(null)}
          >
            Recomeçar
          </Button>
        </header>
        <FaixaDeAviso titulo="É um ensaio.">Nada é enviado a ninguém.</FaixaDeAviso>

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-5">
          <div
            role="list"
            aria-label="Mensagens do teste"
            className="flex min-h-full flex-col justify-end gap-2"
          >
            <Marco role="listitem" className="max-w-full wrap-anywhere">
              Você é: {conversa.empresa.nome}, {conversa.empresa.nicho} em {conversa.empresa.cidade}
            </Marco>
            {conversa.itens.map((item) => (
              <Item
                key={item.id}
                item={item}
                vendedor={vendedor.nome}
                aoTentarDeNovo={
                  aguardando || semMensagens ? undefined : (fala) => void mandar(fala, item.id)
                }
              />
            ))}
            {aguardando ? (
              <div
                role="status"
                className="bg-pedra flex gap-1.5 self-start rounded-[1.25rem] rounded-bl-md px-4 py-4"
              >
                <span className="sr-only">{vendedor.nome} está escrevendo…</span>
                {[0, 1, 2].map((ponto) => (
                  <span
                    key={ponto}
                    aria-hidden="true"
                    style={{ animationDelay: `${ponto * 200}ms` }}
                    className="bg-muted-foreground size-2 animate-pulse rounded-full motion-reduce:animate-none"
                  />
                ))}
              </div>
            ) : null}
            <div ref={fimDaConversa} />
          </div>
        </div>

        <div className="border-t px-4.5 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:pb-3">
          {!perfilPronto ? (
            <RecadoDoPerfil vendedorId={vendedor.id} />
          ) : semMensagens ? (
            <AvisoFixo>{TETO_ATINGIDO(tetoPorDia)}</AvisoFixo>
          ) : (
            <form onSubmit={aoEnviar}>
              <CampoDeMensagem
                rotulo="Sua mensagem, como a empresa"
                rotuloDoEnviar="Enviar mensagem"
                value={texto}
                enviando={aguardando}
                maxLength={LIMITE_DA_MENSAGEM_DO_TESTE}
                onChange={(evento) => setTexto(evento.target.value)}
                onKeyDown={aoTeclar}
                placeholder="Responda como a empresa"
                enterKeyHint="enter"
                autoComplete="off"
              />
              {contagem ? (
                <p className="text-muted-foreground mt-1 pr-14 text-right text-sm">{contagem}</p>
              ) : null}
            </form>
          )}
        </div>
      </section>
    )
  }

  return (
    <>
      <CabecalhoDePagina
        titulo="Testar meu vendedor"
        descricao={
          <>
            Você escreve como se fosse uma empresa e vê como o PJ Closer responde, com a sua oferta
            e o seu jeito de falar.{' '}
            <strong className="text-foreground">É um ensaio: nada é enviado a ninguém.</strong>
          </>
        }
        voltar={{ href: paginaDoVendedor, rotulo: vendedor.nome }}
      />

      {semAssinatura ? (
        <AvisoFixo
          tom="atencao"
          titulo="Sua assinatura não está ativa"
          acao={
            <Link href={ROTA_DE_ASSINATURA} className={buttonVariants({ variant: 'branco' })}>
              Assinar
            </Link>
          }
        >
          Para testar o seu vendedor, a assinatura precisa estar em dia.
        </AvisoFixo>
      ) : !perfilPronto ? (
        <RecadoDoPerfil vendedorId={vendedor.id} />
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(evento) => {
            evento.preventDefault()
            void comecar()
          }}
        >
          {campanhas.length > 0 ? (
            <div className="grid gap-1.5">
              <Label htmlFor={`${ids}-campanha`}>Campanha</Label>
              <Select
                id={`${ids}-campanha`}
                value={campanhaId}
                disabled={abrindo}
                onChange={(evento) => setCampanhaId(evento.target.value)}
              >
                <option value="">Nenhuma (estilo do vendedor)</option>
                {campanhas.map((campanha) => (
                  <option key={campanha.id} value={campanha.id}>
                    {campanha.nome}
                  </option>
                ))}
              </Select>
              <p className="text-muted-foreground">
                Com uma campanha, valem o estilo e a primeira mensagem dela.
              </p>
            </div>
          ) : null}

          {empresaAberta ? (
            <fieldset className="grid gap-3" disabled={abrindo}>
              <legend className="mb-1 text-lg font-bold">Empresa de exemplo</legend>
              <p className="text-muted-foreground">
                Opcional. O que ficar em branco, o PJ Closer completa.
              </p>
              {(
                [
                  ['nome', 'Nome da empresa', 'Ex.: Barbearia do Zé'],
                  ['nicho', 'Tipo de empresa', 'Ex.: barbearia'],
                  ['cidade', 'Cidade', 'Ex.: Santo André'],
                ] as const
              ).map(([campo, rotulo, exemplo]) => (
                <div key={campo} className="grid gap-1.5">
                  <Label htmlFor={`${ids}-${campo}`}>{rotulo}</Label>
                  <Input
                    id={`${ids}-${campo}`}
                    value={campos[campo]}
                    maxLength={LIMITE_DA_EMPRESA}
                    placeholder={exemplo}
                    autoComplete="off"
                    onChange={(evento) => setCampos({ ...campos, [campo]: evento.target.value })}
                  />
                </div>
              ))}
            </fieldset>
          ) : (
            <Button
              type="button"
              variant="link"
              className="justify-self-start px-0"
              aria-expanded="false"
              onClick={() => setEmpresaAberta(true)}
            >
              Escolher a empresa de exemplo
            </Button>
          )}

          <div className="mt-2 grid gap-2">
            {semMensagens ? (
              <AvisoFixo>{TETO_ATINGIDO(tetoPorDia)}</AvisoFixo>
            ) : erroDoPreparo ? (
              <AvisoFixo tom="perigo">{erroDoPreparo}</AvisoFixo>
            ) : null}
            <Button
              type="submit"
              disabled={semMensagens}
              carregando={abrindo && 'Escrevendo a primeira mensagem…'}
            >
              {erroDoPreparo && !semMensagens ? 'Tentar de novo' : 'Começar a conversa'}
            </Button>
            <p className="text-muted-foreground text-center" aria-live="polite">
              Restam {restantes} de {tetoPorDia} mensagens de teste hoje.
            </p>
          </div>
        </form>
      )}
    </>
  )
}

/** O perfil de venda ainda não foi revisado: sem ele o vendedor não tem o que dizer. */
function RecadoDoPerfil({ vendedorId }: { vendedorId: string }) {
  return (
    <AvisoFixo
      tom="atencao"
      titulo="Falta terminar o perfil de venda"
      acao={
        <Link href={caminhoDaOferta(vendedorId)} className={buttonVariants({ variant: 'branco' })}>
          Terminar o perfil
        </Link>
      }
    >
      É dele que saem as respostas. Termine e revise o perfil para testar.
    </AvisoFixo>
  )
}

/** Explicação embaixo de um marco: o que aconteceria na conversa de verdade. */
function Nota({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div
      role="listitem"
      className="bg-pedra max-w-[92%] self-center rounded-xl px-3.5 py-2.5 wrap-anywhere"
    >
      <p className="font-bold">{titulo}</p>
      {children}
    </div>
  )
}

function Item({
  item,
  vendedor,
  aoTentarDeNovo,
}: {
  item: ItemDoTeste
  vendedor: string
  /** Manda de novo a fala que ficou sem resposta. Ausente enquanto não dá para mandar. */
  aoTentarDeNovo?: (fala: string) => void
}) {
  if (item.tipo === 'passagem')
    return (
      <>
        <Marco role="listitem" tom="ouro">
          {ROTULO_DA_PASSAGEM_NO_TESTE}
        </Marco>
        <Nota titulo={`Motivo: ${MOTIVO_PARA_O_USUARIO[item.motivo]}.`}>
          {item.resumo ? <p className="whitespace-pre-wrap">{item.resumo}</p> : null}
          <p className="text-muted-foreground mt-1">
            Na conversa de verdade, você receberia um aviso no seu WhatsApp e responderia daqui em
            diante.
          </p>
        </Nota>
      </>
    )
  if (item.tipo === 'encerramento')
    return (
      <>
        <Marco role="listitem">Aqui eu encerraria a conversa</Marco>
        <Nota titulo="A empresa não quis.">
          <p>O PJ Closer se despede e não escreve mais para ela.</p>
        </Nota>
      </>
    )
  if (item.tipo === 'espera')
    return (
      <>
        <Marco role="listitem">Aqui eu esperaria</Marco>
        <Nota titulo="Pareceu mensagem automática.">
          <p>O PJ Closer não responde e espera uma pessoa escrever.</p>
        </Nota>
      </>
    )

  if (item.autor === 'vendedor')
    return (
      // O que o PJ Closer escreveria em seu nome: pedra, como nas conversas; aqui fica à esquerda
      // porque quem escreve do lado direito é você.
      <Balao role="listitem" de="empresa" className="bg-pedra border-0">
        <span className="mb-0.5 block text-sm font-bold wrap-anywhere">{vendedor}</span>
        {item.texto}
      </Balao>
    )

  const falhou = item.estado === 'falhou'
  return (
    <>
      <Balao
        role="listitem"
        de="voce"
        falhou={falhou}
        rodape={falhou ? 'Não foi respondida' : undefined}
      >
        <span className="sr-only">Você, como a empresa: </span>
        {item.texto}
      </Balao>
      {falhou && aoTentarDeNovo ? (
        // A saída fica na própria mensagem que falhou, logo abaixo dela.
        <button
          type="button"
          onClick={() => aoTentarDeNovo(item.texto)}
          className="text-perigo focus-visible:ring-ring -mt-2 inline-flex min-h-11 cursor-pointer items-center self-end rounded-md px-1 font-bold underline underline-offset-4 outline-none focus-visible:ring-2"
        >
          Tentar de novo
        </button>
      ) : null}
    </>
  )
}
