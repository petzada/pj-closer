'use client'

// O topo da campanha aberta: voltar, as ações do "⋯" e o bloco com o andamento. Em foco, o bloco é
// escuro, com o progresso em ouro e "Pausar campanha". Parada (pausada, esperando vaga, arquivada),
// perde o escuro e o ouro: nada está acontecendo. Terminada, diz o que houve e o próximo passo.
// Com fila, diz a próxima mensagem: a hora estimada ou o motivo da espera, com a saída (tema 6 das
// melhorias do feedback). A previsão se atualiza sozinha a cada minuto.
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArchiveIcon, ArrowLeftIcon, CheckIcon, EllipsisIcon, PauseIcon } from 'lucide-react'
import useSWR from 'swr'
import type { OrigemDaCampanha, ProximoEnvio } from '@shared/contratos/campanha'
import type { AndamentoNaTela } from '@/app/api/busca/tipos'
import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoEscuro } from '@/components/base/blocos'
import { Confirmacao } from '@/components/base/confirmacao'
import { DadoDesatualizado, useUltimaAtualizacao } from '@/components/base/dado-desatualizado'
import { EstadoVazio } from '@/components/base/estados'
import { Fio, LinhaDeLista } from '@/components/base/linha-de-lista'
import { BarraDeProgresso } from '@/components/base/pecas'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { mensagemDoErro, pedir } from '../../buscar/pedir'
import { plural } from '../../buscar/selecao'
import { DESTINO_DA_SAIDA, textoDoProximoEnvio } from '../proximo-envio'
import { LinhaDoProximoEnvio } from '../proximo-envio-na-tela'
import { empresasDaCampanhaNoTotal, type Situacao } from '../situacao'

export type SituacaoNaTela = Situacao | 'arquivada'

/** Os números da campanha, o número em cima e o rótulo embaixo. `claro`: fora do bloco escuro. */
function Numeros({ andamento, claro }: { andamento: AndamentoNaTela; claro: boolean }) {
  const itens = [
    { valor: andamento.naFila, rotulo: 'na fila' },
    { valor: andamento.abordados, rotulo: andamento.abordados === 1 ? 'abordada' : 'abordadas' },
    {
      valor: andamento.responderam,
      rotulo: andamento.responderam === 1 ? 'respondeu' : 'responderam',
    },
    {
      valor: andamento.interessadas,
      rotulo: andamento.interessadas === 1 ? 'interessada' : 'interessadas',
    },
    { valor: andamento.fechadas, rotulo: andamento.fechadas === 1 ? 'fechada' : 'fechadas' },
    { valor: andamento.perdidas, rotulo: andamento.perdidas === 1 ? 'perdida' : 'perdidas' },
  ]
  return (
    <dl className="grid grid-cols-3 gap-x-1.5 gap-y-3">
      {itens.map((item) => (
        <div key={item.rotulo} className="flex min-w-0 flex-col-reverse">
          <dt className={cn('text-sm', claro ? 'text-muted-foreground' : 'text-petroleo-apoio')}>
            {item.rotulo}
          </dt>
          <dd className="text-[1.625rem] leading-tight font-extrabold tracking-tight tabular-nums">
            {item.valor}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function ResumoDaCampanha({
  campanhaId,
  nome,
  situacao,
  andamento,
  totalDeEmpresas,
  origem,
  proximoEnvio: proximoEnvioInicial,
  agora: agoraInicial,
}: {
  campanhaId: string
  nome: string
  /** De onde vieram as empresas: a de planilha volta para a aba das planilhas. */
  origem: OrigemDaCampanha
  situacao: SituacaoNaTela
  andamento: AndamentoNaTela
  /** Empresas na lista de baixo (com as que saíram da fila). */
  totalDeEmpresas: number
  /** A próxima mensagem, como o servidor estimou ao montar a tela. */
  proximoEnvio: ProximoEnvio | null
  /** A hora dessa estimativa. */
  agora: number
}) {
  const router = useRouter()
  const planilha = origem === 'planilha'
  // Só a campanha com fila tem próxima mensagem: arquivada e terminada não pedem nada.
  const comPrevisao = situacao === 'em_foco' || situacao === 'na_fila' || situacao === 'pausada'
  const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao(true)
  const [agora, setAgora] = useState(agoraInicial)
  const { data: previsao, error: semPrevisaoNova } = useSWR<{ proximoEnvio: ProximoEnvio }>(
    // A hora do servidor entra na chave: cada montagem (e cada `router.refresh()` depois de pausar
    // ou retomar) parte da previsão nova, e não de uma guardada de outra visita.
    comPrevisao ? [`/api/campanhas/${campanhaId}`, agoraInicial] : null,
    ([url]: [string, number]) => pedir(url),
    {
      fallbackData: proximoEnvioInicial ? { proximoEnvio: proximoEnvioInicial } : undefined,
      revalidateOnMount: proximoEnvioInicial === null,
      refreshInterval: 60_000,
      onSuccess: () => {
        marcarAtualizacao()
        setAgora(Date.now())
      },
    },
  )
  const espera = comPrevisao
    ? textoDoProximoEnvio(previsao?.proximoEnvio, Math.max(agora, agoraInicial))
    : null
  // Em foco, problema sem hora e com saída (número desconectado, envios pausados) sobe para um
  // recado no topo, com o botão; o resto fica na linha do relógio, dentro do bloco.
  const destino = espera?.saida ? DESTINO_DA_SAIDA[espera.saida] : undefined
  const problema = situacao === 'em_foco' && espera && !espera.temHora && destino ? espera : null
  const [trabalhando, setTrabalhando] = useState<'pausar' | 'retomar' | null>(null)
  const [maisAberto, setMaisAberto] = useState(false)
  const [arquivando, setArquivando] = useState(false)
  const total = empresasDaCampanhaNoTotal(andamento)
  const emFoco = situacao === 'em_foco'

  function pedirMudanca(acao: 'pausar' | 'retomar' | 'arquivar') {
    return pedir(`/api/campanhas/${campanhaId}`, { metodo: 'PATCH', corpo: { acao } })
  }

  async function mudar(acao: 'pausar' | 'retomar') {
    setTrabalhando(acao)
    try {
      await pedirMudanca(acao)
      avisar.sucesso(acao === 'pausar' ? 'Campanha pausada.' : 'Campanha retomada.')
      router.refresh()
    } catch (erro) {
      avisar.erro('Não deu certo.', mensagemDoErro(erro))
    } finally {
      setTrabalhando(null)
    }
  }

  const titulo = <h1 className="text-xl leading-tight font-extrabold wrap-anywhere">{nome}</h1>
  const progresso = (
    <div>
      <BarraDeProgresso
        sobre={emFoco ? 'escuro' : 'claro'}
        valor={andamento.abordados}
        maximo={total}
        rotulo="Empresas abordadas"
        // Parada perde o ouro: o trilho escurece um tom e o preenchimento fica neutro.
        className={emFoco ? undefined : 'bg-border [&>div]:bg-muted-foreground'}
      />
      <p className={cn('mt-1.5', emFoco ? 'text-petroleo-apoio' : 'text-muted-foreground')}>
        {andamento.abordados} de {plural(total, 'empresa abordada', 'empresas abordadas')}
      </p>
    </div>
  )

  return (
    <div className="grid gap-3">
      <div className="-mt-2 flex items-center">
        <Link
          href={planilha ? '/campanhas?origem=planilha' : '/campanhas'}
          className="text-muted-foreground hover:text-foreground active:text-foreground focus-visible:ring-ring -ml-1 inline-flex h-11 items-center gap-1.5 rounded-md px-1 font-medium outline-none focus-visible:ring-2"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
          Campanhas
        </Link>
        {situacao === 'arquivada' ? null : (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Mais ações da campanha"
            aria-haspopup="dialog"
            className="-mr-2 ml-auto size-11"
            onClick={() => setMaisAberto(true)}
          >
            <EllipsisIcon aria-hidden="true" />
          </Button>
        )}
      </div>

      <DadoDesatualizado
        falhou={comPrevisao && !!semPrevisaoNova}
        temDado={!!previsao}
        ultimaEm={ultimaEm}
      />

      {problema && destino ? (
        <AvisoFixo
          tom="atencao"
          titulo={problema.linha}
          acao={
            <Link href={destino.href} className={buttonVariants({ variant: 'branco' })}>
              {destino.rotulo}
            </Link>
          }
        >
          {problema.detalhe}
        </AvisoFixo>
      ) : null}

      {situacao === 'pausada' ? (
        <AvisoFixo
          tom="atencao"
          icone={PauseIcon}
          titulo="Esta campanha está pausada"
          acao={
            <Button
              variant="branco"
              carregando={trabalhando === 'retomar' && 'Retomando…'}
              onClick={() => void mudar('retomar')}
            >
              Retomar campanha
            </Button>
          }
        >
          {andamento.naFila === 1
            ? 'A empresa da fila não é abordada até você retomar.'
            : `As ${andamento.naFila} empresas da fila não são abordadas até você retomar.`}{' '}
          As conversas já iniciadas continuam.
        </AvisoFixo>
      ) : null}

      {emFoco ? (
        <BlocoEscuro className="gap-3.5 p-4.5">
          {titulo}
          {progresso}
          {espera && !problema ? <LinhaDoProximoEnvio espera={espera} sobre="escuro" /> : null}
          <Numeros andamento={andamento} claro={false} />
          <Button
            variant="translucido"
            carregando={trabalhando === 'pausar' && 'Pausando…'}
            onClick={() => void mudar('pausar')}
          >
            Pausar campanha
          </Button>
        </BlocoEscuro>
      ) : situacao === 'terminou' ? (
        <>
          <div className="bg-pedra grid gap-3.5 rounded-2xl p-4.5">
            {titulo}
            <Numeros andamento={andamento} claro />
          </div>
          {totalDeEmpresas > 0 ? (
            <EstadoVazio
              icone={CheckIcon}
              className="py-6"
              titulo="Todas as empresas foram abordadas"
              descricao="A campanha terminou e liberou a vaga. As conversas continuam em Conversas."
              acao={
                <>
                  {planilha ? (
                    <Link href="/campanhas/importar" className={buttonVariants()}>
                      Importar outra planilha
                    </Link>
                  ) : (
                    <Link href="/buscar" className={buttonVariants()}>
                      Buscar mais empresas
                    </Link>
                  )}
                  <a href="#empresas" className={buttonVariants({ variant: 'secondary' })}>
                    {totalDeEmpresas === 1 ? 'Ver a empresa' : `Ver as ${totalDeEmpresas} empresas`}
                  </a>
                </>
              }
            />
          ) : null}
        </>
      ) : (
        <div className="bg-pedra flex flex-col gap-3.5 rounded-2xl p-4.5">
          {situacao === 'na_fila' ? <Badge variant="contorno">Esperando vaga</Badge> : null}
          {situacao === 'arquivada' ? <Badge variant="contorno">Arquivada</Badge> : null}
          {titulo}
          {progresso}
          <Numeros andamento={andamento} claro />
          {situacao === 'na_fila' ? (
            <p className="text-muted-foreground">
              {espera?.detalhe ??
                'Ela entra em foco sozinha quando uma vaga abrir. Para pôr em foco agora, volte para Campanhas.'}
            </p>
          ) : null}
        </div>
      )}

      <Sheet open={maisAberto} onOpenChange={setMaisAberto}>
        <SheetContent side="bottom" showCloseButton={false} className="gap-3 px-1.5 pb-4">
          <SheetTitle className="px-3 wrap-anywhere">{nome}</SheetTitle>
          <div>
            {situacao === 'na_fila' ? (
              <>
                <LinhaDeLista
                  icone={PauseIcon}
                  titulo="Pausar campanha"
                  disabled={trabalhando !== null}
                  onClick={() => {
                    setMaisAberto(false)
                    void mudar('pausar')
                  }}
                />
                <Fio afastado />
              </>
            ) : null}
            <LinhaDeLista
              icone={ArchiveIcon}
              titulo="Arquivar campanha"
              perigo
              onClick={() => {
                setMaisAberto(false)
                setArquivando(true)
              }}
            />
          </div>
        </SheetContent>
      </Sheet>

      <Confirmacao
        aberta={arquivando}
        aoMudar={setArquivando}
        titulo="Arquivar esta campanha?"
        descricao={
          andamento.naFila > 0
            ? `Ela sai da lista e ${
                andamento.naFila === 1
                  ? 'a empresa da fila não é mais abordada'
                  : `as ${andamento.naFila} empresas da fila não são mais abordadas`
              }. As conversas já iniciadas continuam. Não dá para desfazer.`
            : 'Ela sai da lista. As conversas já iniciadas continuam. Não dá para desfazer.'
        }
        textoConfirmar="Sim, arquivar"
        textoCancelar="Agora não"
        textoTrabalhando="Arquivando…"
        perigosa
        aoConfirmar={async () => {
          await pedirMudanca('arquivar')
          avisar.sucesso('Campanha arquivada.')
          router.push('/campanhas')
          router.refresh()
        }}
      />
    </div>
  )
}
