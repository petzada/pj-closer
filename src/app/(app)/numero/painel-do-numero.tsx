'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ClockIcon, MessageCircleIcon, ShieldCheckIcon } from 'lucide-react'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, BlocoEscuro, NumeroDeDestaque } from '@/components/base/blocos'
import { Confirmacao } from '@/components/base/confirmacao'
import { Fio, LinhaDeLista } from '@/components/base/linha-de-lista'
import { CabecalhoDePagina } from '@/components/base/pagina'
import { BarraDeProgresso, Sanfona } from '@/components/base/pecas'
import { LINK_DO_SUPORTE, PAUSA_DA_ADMINISTRACAO } from '@/components/base/suporte'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import type { SituacaoDoNumero } from '@/app/api/numero/_lib/situacao'
import { descreverJanela, formatarTelefone, TEXTOS_DA_PAUSA } from '@/app/api/numero/_lib/textos'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'
import { cn } from '@/lib/utils'
import { ConexaoPorQr, ROTA_DO_NUMERO } from './conexao-por-qr'
import { mensagemDoErro, pedir } from './pedir'
import { RitmoDeEnvioDoNumero } from './ritmo-de-envio'

const LIMITES_POR_SAUDE = [30, 40]

export function PainelDoNumero({
  inicial,
  base = ROTA_DO_NUMERO,
  nomeDoVendedor,
}: {
  inicial: SituacaoDoNumero
  /** As rotas do número deste vendedor (`/api/vendedores/<id>/numero`). */
  base?: string
  /** O nome do vendedor dono do número, quando a conta tem mais de um. */
  nomeDoVendedor?: string
}) {
  const roteador = useRouter()
  const [situacao, setSituacao] = useState(inicial)
  /** Conexão guiada aberta: `trocar` quando o usuário decidiu largar o número atual. */
  const [conectando, setConectando] = useState<{ trocar: boolean } | null>(null)
  const [confirmarTroca, setConfirmarTroca] = useState(false)
  const [confirmarPausa, setConfirmarPausa] = useState(false)
  const [retomando, setRetomando] = useState(false)
  const tela = useRef<HTMLDivElement>(null)
  const abriuAntes = useRef(false)

  // Abrir ou fechar a conexão guiada troca a tela inteira: o foco vai para o título novo, para o
  // teclado não cair no começo da página e o leitor de tela anunciar onde a pessoa está.
  const conexaoAberta = conectando !== null
  useEffect(() => {
    if (abriuAntes.current === conexaoAberta) return
    abriuAntes.current = conexaoAberta
    const titulo = tela.current?.querySelector('h1')
    if (!titulo) return
    titulo.tabIndex = -1
    titulo.focus()
  }, [conexaoAberta])

  const { estado, envio } = situacao
  const pausa = envio.pausado ? TEXTOS_DA_PAUSA[envio.motivoDaPausa ?? 'usuario'] : null
  // Com o número fora do ar só fica o recado vermelho: ele já diz que os envios pararam.
  const mostrarPausa =
    pausa &&
    estado !== 'desconectado' &&
    estado !== 'banido' &&
    !(envio.motivoDaPausa === 'conexao_caiu' && estado !== 'conectado')
  // O limite de hoje fica abaixo do por saúde depois de uma pausa de proteção (recuperação), com o
  // ritmo escolhido pelo usuário ou quando a janela do dia não comporta todos os horários.
  const limiteReduzido = envio.limiteSemRitmo < envio.limitePorSaude
  const usadoHoje = Math.min(envio.iniciadasHoje, envio.limiteDeHoje)
  const semNumero = estado === 'sem_numero' || estado === 'aguardando_qr'
  const enviando = estado === 'conectado' && !envio.pausado
  // Na restrição do WhatsApp a volta é automática: pausar aqui a troca pela pausa do usuário.
  const podePausar =
    estado === 'conectado' && (!envio.pausado || envio.motivoDaPausa === 'restricao_do_whatsapp')

  function aoConectar(nova: SituacaoDoNumero) {
    setSituacao(nova)
    setConectando(null)
    avisar.sucesso('Número conectado.', 'O PJ Closer já pode enviar por ele.')
    // Atualiza a pílula do cabeçalho, que vem do servidor.
    roteador.refresh()
  }

  function fecharConexao() {
    const trocou = conectando?.trocar
    setConectando(null)
    // Só a troca muda o número (ela larga o atual antes de começar): nesse caso a tela volta
    // mostrando o que vale agora. Sem a troca, nada mudou e não há o que consultar.
    if (!trocou) return
    pedir<SituacaoDoNumero>(base)
      .then(setSituacao)
      .catch(() => avisar.erro('Não foi possível atualizar o número.', 'Recarregue a página.'))
    roteador.refresh()
  }

  async function mudarEnvios(acao: 'pausar' | 'retomar') {
    const nova = await pedir<SituacaoDoNumero>(`${base}/envios`, 'POST', { acao })
    setSituacao(nova)
    avisar.sucesso(acao === 'pausar' ? 'Envios pausados.' : 'Envios retomados.')
    roteador.refresh()
  }

  async function retomar() {
    setRetomando(true)
    try {
      await mudarEnvios('retomar')
    } catch (falha) {
      avisar.erro('Não foi possível retomar os envios.', mensagemDoErro(falha))
    } finally {
      setRetomando(false)
    }
  }

  const confirmacoes = (
    <>
      <Confirmacao
        aberta={confirmarPausa}
        aoMudar={setConfirmarPausa}
        titulo="Pausar os envios?"
        descricao="O PJ Closer para de puxar conversa com empresas novas até você retomar. Quem já está conversando continua sendo respondido."
        textoConfirmar="Sim, pausar"
        textoTrabalhando="Pausando…"
        aoConfirmar={() => mudarEnvios('pausar')}
      />
      <Confirmacao
        aberta={confirmarTroca}
        aoMudar={setConfirmarTroca}
        titulo="Trocar de número?"
        descricao="O número atual sai do PJ Closer e os envios ficam parados até você conectar o número novo. Empresas, conversas e campanhas continuam guardadas."
        textoConfirmar="Sim, trocar de número"
        perigosa
        aoConfirmar={() => setConectando({ trocar: true })}
      />
    </>
  )

  if (conectando) {
    return (
      <div ref={tela}>
        <CabecalhoDePagina
          titulo={
            nomeDoVendedor ? `Conecte o WhatsApp de ${nomeDoVendedor}` : 'Conecte seu WhatsApp'
          }
          descricao={
            nomeDoVendedor
              ? 'Tenha na mão o celular deste vendedor. Use um número que não esteja em outro vendedor da sua conta.'
              : 'Tenha na mão o celular do número que você vai conectar.'
          }
        />
        <ConexaoPorQr
          key={conectando.trocar ? 'trocar' : 'mesmo'}
          trocar={conectando.trocar}
          aoConectar={aoConectar}
          base={base}
        />
        <div className="mt-4">
          <Button variant="link" onClick={fecharConexao}>
            Agora não
          </Button>
        </div>
        {confirmacoes}
      </div>
    )
  }

  const telefone = situacao.numero
    ? formatarTelefone(situacao.numero)
    : estado === 'conectado'
      ? 'Número conectado'
      : 'Nenhum número conectado'

  const pausar = (
    <Button
      variant={enviando ? 'translucido' : 'outline'}
      className="w-full"
      onClick={() => setConfirmarPausa(true)}
    >
      Pausar os envios
    </Button>
  )

  return (
    <div ref={tela}>
      <CabecalhoDePagina
        titulo={nomeDoVendedor ? `Número de ${nomeDoVendedor}` : 'Seu número'}
        descricao={<span className="wrap-anywhere">{telefone}</span>}
      />

      <div className="grid gap-4">
        {!situacao.numero && estado === 'conectado' ? (
          // O provedor só informa o número no aviso de mudança da conexão, que pode chegar alguns
          // instantes depois de o WhatsApp confirmar a conexão.
          <p className="text-muted-foreground -mt-2">
            O número aparece aqui na próxima atualização da conexão.
          </p>
        ) : null}

        {estado === 'desconectado' ? (
          <AvisoFixo
            tom="perigo"
            ilustracao="preocupada"
            titulo="Seu número caiu"
            acao={
              <Button variant="branco" onClick={() => setConectando({ trocar: false })}>
                Conectar de novo
              </Button>
            }
          >
            Os envios estão parados. Suas empresas, conversas e campanhas continuam guardadas. Para
            voltar, conecte de novo o mesmo número. Se o número foi perdido ou bloqueado, pode
            conectar outro.
          </AvisoFixo>
        ) : null}
        {estado === 'banido' ? (
          <AvisoFixo
            tom="perigo"
            ilustracao="preocupada"
            titulo="O WhatsApp bloqueou este número"
            acao={
              <Button variant="branco" onClick={() => setConectando({ trocar: false })}>
                Conectar outro número
              </Button>
            }
          >
            Esse número não envia mais. Conecte outro número por aqui: suas empresas, conversas e
            campanhas continuam guardadas, e a troca não tem custo no PJ Closer.
          </AvisoFixo>
        ) : null}

        {mostrarPausa ? (
          <AvisoFixo
            tom="atencao"
            titulo={pausa.titulo}
            acao={
              pausa.usuarioPodeRetomar ? (
                <Button variant="branco" onClick={retomar} carregando={retomando && 'Retomando…'}>
                  Retomar os envios
                </Button>
              ) : envio.motivoDaPausa === 'administracao' ? (
                // Pausa da equipe do PJ Closer: o cliente não retoma; o caminho é o suporte.
                <a href={LINK_DO_SUPORTE} className={buttonVariants({ variant: 'branco' })}>
                  {PAUSA_DA_ADMINISTRACAO.rotuloDoLink}
                </a>
              ) : envio.motivoDaPausa === 'assinatura' ? (
                <Link href={ROTA_DE_ASSINATURA} className={buttonVariants({ variant: 'branco' })}>
                  Pagar a assinatura
                </Link>
              ) : undefined
            }
          >
            {pausa.explicacao}
            {pausa.usuarioPodeRetomar && pausa.riscoDeRetomar ? (
              <span className="mt-2 block">{pausa.riscoDeRetomar}</span>
            ) : null}
          </AvisoFixo>
        ) : null}

        {semNumero ? (
          <BlocoDeOuro className="flex flex-col gap-3">
            <h2 className="text-xl font-extrabold">Conecte seu WhatsApp</h2>
            <p>
              É por esse número que o PJ Closer aborda as empresas e responde por você, e é nele que
              você recebe os avisos. Pode ser o WhatsApp que você já usa ou um chip só para o PJ
              Closer.
            </p>
            <Button className="w-full" onClick={() => setConectando({ trocar: false })}>
              Conectar número
            </Button>
          </BlocoDeOuro>
        ) : null}

        {enviando ? (
          <BlocoEscuro className="gap-3.5">
            <EnviosDeHoje usados={usadoHoje} limite={envio.limiteDeHoje} sobreEscuro />
            <BarraDeProgresso
              sobre="escuro"
              valor={usadoHoje}
              maximo={envio.limiteDeHoje}
              rotulo="Envios de hoje"
            />
            {pausar}
          </BlocoEscuro>
        ) : estado === 'conectado' || estado === 'desconectado' ? (
          // Com os envios parados o bloco perde o escuro e o ouro: nada está rodando.
          <div
            data-slot="envios-parados"
            className="bg-pedra flex flex-col gap-3.5 rounded-2xl p-5"
          >
            <EnviosDeHoje usados={usadoHoje} limite={envio.limiteDeHoje} />
            {podePausar ? pausar : null}
          </div>
        ) : null}

        {estado === 'conectado' || estado === 'desconectado' ? (
          <div className={cardVariants({ espaco: 'nenhum', className: 'p-1.5' })}>
            <LinhaDeLista
              href="/conta"
              icone={ClockIcon}
              titulo={
                <>
                  Horário de envio
                  <span className="text-muted-foreground block font-normal first-letter:uppercase">
                    {descreverJanela(situacao.janela)}
                  </span>
                </>
              }
            />
            <Fio />
            <Sanfona
              className="px-3"
              open={envio.emRecuperacao || undefined}
              pergunta={
                <span className="flex items-center gap-3.5">
                  <span className="bg-pedra grid size-10 shrink-0 place-items-center rounded-full">
                    <ShieldCheckIcon aria-hidden="true" className="size-5" />
                  </span>
                  <span className="min-w-0">
                    Limite por saúde do número
                    <span className="text-muted-foreground block font-normal">
                      {limiteReduzido
                        ? `${envio.limiteSemRitmo} hoje, de ${envio.limitePorSaude} por dia`
                        : `${envio.limitePorSaude} por dia`}
                    </span>
                  </span>
                </span>
              }
            >
              <ol aria-label="Limites por saúde" className="grid grid-cols-2 gap-2">
                {LIMITES_POR_SAUDE.map((limite) => (
                  <li
                    key={limite}
                    aria-current={limite === envio.limitePorSaude ? 'step' : undefined}
                    className={cardVariants({
                      espaco: 'nenhum',
                      className: cn(
                        'text-foreground px-1 py-2 text-center',
                        limite === envio.limitePorSaude && 'bg-petroleo border-petroleo text-white',
                        limite < envio.limitePorSaude && 'bg-pedra border-pedra',
                      ),
                    })}
                  >
                    <span className="block text-xl font-extrabold tabular-nums">{limite}</span>
                    <span
                      className={cn(
                        'block text-sm',
                        limite === envio.limitePorSaude
                          ? 'text-petroleo-apoio'
                          : 'text-muted-foreground',
                      )}
                    >
                      por dia
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-3">
                {envio.emRecuperacao
                  ? 'O limite de hoje está menor porque os envios voltaram de uma pausa de proteção. Ele sobe aos poucos.'
                  : envio.limiteDeHoje < envio.limiteSemRitmo && envio.ritmo === 'automatico'
                    ? 'A janela de hoje comporta menos envios. Amplie o horário na Conta para usar mais do limite.'
                    : 'A cada 3 dias saudáveis seguidos, o limite sobe em 10. Depois de 3 dias sem saúde, ou se o número cair, ele desce 10, até o mínimo de 30.'}
              </p>
              <p className="mt-2">
                Conta toda mensagem que o PJ Closer inicia: o primeiro contato com uma empresa e a
                retomada de quem não respondeu. Responder quem já está conversando não conta.
              </p>
              <p className="mt-2">
                Fora do horário de envio o PJ Closer só responde quem já está conversando.
              </p>
            </Sanfona>
            <Fio />
            <RitmoDeEnvioDoNumero envio={envio} base={base} aoMudar={setSituacao} />
          </div>
        ) : null}

        {estado === 'banido' ? (
          <div className={cardVariants({ espaco: 'nenhum', className: 'p-1.5' })}>
            <LinhaDeLista
              href={LINK_DO_SUPORTE}
              icone={MessageCircleIcon}
              titulo={
                <>
                  A gente resolve com você
                  <span className="text-muted-foreground block font-normal">
                    Falar com o suporte pelo chat
                  </span>
                </>
              }
            />
          </div>
        ) : null}

        {estado === 'conectado' || estado === 'desconectado' ? (
          <div>
            <Button variant="link" onClick={() => setConfirmarTroca(true)}>
              {estado === 'conectado' ? 'Trocar de número' : 'Conectar outro número'}
            </Button>
          </div>
        ) : null}
      </div>

      {confirmacoes}
    </div>
  )
}

/** "6 de 40", em número de destaque, e do que é a conta. */
function EnviosDeHoje({
  usados,
  limite,
  sobreEscuro = false,
}: {
  usados: number
  limite: number
  sobreEscuro?: boolean
}) {
  return (
    <div>
      <NumeroDeDestaque>
        {usados}{' '}
        <span className="text-[1.375rem] leading-none font-semibold tracking-normal">
          de {limite}
        </span>
      </NumeroDeDestaque>
      <p className={cn('mt-2', sobreEscuro ? 'text-petroleo-apoio' : 'text-muted-foreground')}>
        envios hoje
      </p>
    </div>
  )
}
