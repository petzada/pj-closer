'use client'

import { useId, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { BuildingIcon } from 'lucide-react'
import { conferirNomeEditado, LIMITE_DO_NOME_NA_CONVERSA } from '@shared/agente/nome-da-empresa'
import type {
  EstadoDoEnvio,
  OrigemDaCampanha,
  PreviaDaMensagemNaFila,
} from '@shared/contratos/campanha'
import type { EstagioDoFunil } from '@shared/contratos/funil'
import type { EmpresaDaCampanha, NomeEditado } from '@/app/api/busca/tipos'
import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EstadoVazio } from '@/components/base/estados'
import { Ficha, Fichas } from '@/components/base/pecas'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mensagemDoErro, pedir } from '../../buscar/pedir'
import { JanelaDeExcluirEmpresa } from '../../conversas/_componentes/excluir-empresa'
import { estadoDaEmpresa } from '../situacao'
import { MensagemDaEmpresa } from './mensagem-da-empresa'

type Estagio = EstagioDoFunil | 'fora'

const ESTAGIO_DO_ENVIO: Record<EstadoDoEnvio, Estagio> = {
  pendente: 'na_fila',
  enviando: 'na_fila',
  enviado: 'abordado',
  falhou: 'fora',
  cancelado: 'fora',
}

const ESTAGIOS: { id: Estagio; nome: string }[] = [
  { id: 'na_fila', nome: 'Na fila' },
  { id: 'abordado', nome: 'Abordadas' },
  { id: 'respondeu', nome: 'Responderam' },
  { id: 'interessado', nome: 'Interessadas' },
  { id: 'fechado', nome: 'Fechadas' },
  { id: 'perdido', nome: 'Perdidas' },
  { id: 'fora', nome: 'Fora da fila' },
]

const SELO: Record<EstadoDoEnvio, 'sucesso' | 'neutro' | 'perigo'> = {
  pendente: 'neutro',
  enviando: 'neutro',
  enviado: 'sucesso',
  falhou: 'perigo',
  cancelado: 'neutro',
}

const SITUACAO_DA_CONVERSA = {
  respondeu: 'Respondeu',
  interessado: 'Interessada',
  fechado: 'Fechada',
  perdido: 'Perdida',
}

function estagioDa(empresa: EmpresaDaCampanha): Estagio {
  return empresa.estado === 'enviado'
    ? (empresa.estagio ?? 'abordado')
    : ESTAGIO_DO_ENVIO[empresa.estado]
}

/** "04/12", no horário de Brasília (o mesmo no servidor e no navegador). */
function dia(instante: number): string {
  return new Date(instante).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Sao_Paulo',
  })
}

/** O nome que vai na conversa; sem ele (não deveria faltar), o nome da busca. */
function nomeDa(empresa: EmpresaDaCampanha): string {
  return empresa.nomeNaConversa?.trim() || empresa.nome
}

/**
 * O cartão da empresa virado em formulário, igual ao da lista da busca: um campo com o nome que
 * vai na conversa (tema 9, item 2). Só para quem ainda espera a primeira mensagem.
 */
function EditarNome({
  empresa,
  aoSalvar,
  aoFechar,
}: {
  empresa: EmpresaDaCampanha
  aoSalvar: (nome: string) => void
  aoFechar: () => void
}) {
  const id = useId()
  const [valor, setValor] = useState(nomeDa(empresa))
  const [erro, setErro] = useState<string | null>(null)
  const [falha, setFalha] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  async function salvar(evento: FormEvent) {
    evento.preventDefault()
    if (salvando) return
    // A mesma conferência do servidor, para o erro aparecer no campo sem ida e volta.
    const conferido = conferirNomeEditado(valor)
    if (conferido.erro !== undefined) {
      setErro(conferido.erro)
      return
    }
    setErro(null)
    setFalha(null)
    setSalvando(true)
    try {
      const salvo = await pedir<NomeEditado>(
        `/api/busca/empresas/${encodeURIComponent(empresa.leadId)}/nome`,
        { metodo: 'PATCH', corpo: { nome: conferido.nome } },
      )
      aoSalvar(salvo.nomeNaConversa)
    } catch (motivo) {
      setFalha(mensagemDoErro(motivo))
      setSalvando(false)
    }
  }

  return (
    <li>
      <form
        noValidate
        onSubmit={(evento) => void salvar(evento)}
        className={cardVariants({ espaco: 'compacto', marcado: true, className: 'grid gap-2' })}
      >
        <Label htmlFor={id}>Nome na conversa</Label>
        <Input
          id={id}
          value={valor}
          maxLength={LIMITE_DO_NOME_NA_CONVERSA}
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          disabled={salvando}
          aria-invalid={erro ? true : undefined}
          aria-describedby={`${id}-ajuda${erro ? ` ${id}-erro` : ''}`}
          onChange={(evento) => {
            setValor(evento.target.value)
            setErro(null)
          }}
        />
        {erro ? (
          <p id={`${id}-erro`} role="alert" className="text-perigo text-sm">
            {erro}
          </p>
        ) : null}
        <p id={`${id}-ajuda`} className="text-muted-foreground wrap-anywhere">
          É assim que o PJ Closer chama a empresa na mensagem. Na busca: {empresa.nome}
        </p>
        {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" disabled={salvando} onClick={aoFechar}>
            Agora não
          </Button>
          <Button type="submit" carregando={salvando && 'Salvando…'}>
            Salvar nome
          </Button>
        </div>
      </form>
    </li>
  )
}

/**
 * Empresas de uma campanha, separadas por fichas de estágio, com o nome que vai na conversa. "Na
 * fila" mostra a ordem de envio; quem ainda está nela pode ter a mensagem vista e editada (tema 9,
 * item 4), o nome acertado (tema 9) e ser excluído (tema 1: a empresa sai da fila e não volta nas
 * buscas).
 */
export function EmpresasDaCampanha({
  campanhaId,
  vendedorId,
  origem,
  arquivada,
  iniciais,
  limite,
}: {
  campanhaId: string
  /** Vendedor da campanha (o perfil que escreve a mensagem). */
  vendedorId: string
  /** De onde vieram as empresas: a lista importada vazia não sugere buscar. */
  origem: OrigemDaCampanha
  arquivada: boolean
  iniciais: EmpresaDaCampanha[]
  limite: number
}) {
  const router = useRouter()
  const [retiradas, setRetiradas] = useState<string[]>([])
  /** Nomes salvos nesta visita: valem na hora, sem esperar a página recarregar. */
  const [nomesSalvos, setNomesSalvos] = useState<Record<string, string>>({})
  const empresas = iniciais
    .filter((empresa) => !retiradas.includes(empresa.leadId))
    .map((empresa) => {
      const salvo = nomesSalvos[empresa.leadId]
      return salvo ? { ...empresa, nomeNaConversa: salvo } : empresa
    })
  /** A empresa com o nome em edição (uma por vez). */
  const [editando, setEditando] = useState<string | null>(null)
  /** A empresa com a mensagem aberta (uma por vez, e nunca junto com o nome em edição). */
  const [vendoMensagem, setVendoMensagem] = useState<string | null>(null)
  /**
   * Mensagens vistas ou salvas nesta visita: reabrir não gasta outra prévia.
   */
  const [mensagens, setMensagens] = useState<Record<string, PreviaDaMensagemNaFila>>({})
  /**
   * Selo "Mensagem sua": a leitura da fila diz quem já tem texto salvo (`mensagemEditada`); o que o
   * usuário salvou ou apagou nesta visita vale por cima, sem esperar a página recarregar.
   */
  const [editadasAgora, setEditadasAgora] = useState<Record<string, boolean>>({})
  const marcarEditada = (leadId: string, editada: boolean) =>
    setEditadasAgora((atuais) => ({ ...atuais, [leadId]: editada }))
  const temMensagemSua = (empresa: EmpresaDaCampanha) =>
    editadasAgora[empresa.leadId] ?? mensagens[empresa.leadId]?.editado ?? empresa.mensagemEditada
  /** Empresas que a rota disse que já saíram da espera: perdem os botões até a lista atualizar. */
  const [jaSairam, setJaSairam] = useState<string[]>([])
  const guardarMensagem = (leadId: string, previa: PreviaDaMensagemNaFila | null) =>
    setMensagens((atuais) => {
      const resto = Object.fromEntries(Object.entries(atuais).filter(([id]) => id !== leadId))
      return previa ? { ...resto, [leadId]: previa } : resto
    })
  /** A empresa que o usuário pediu para excluir: abre a confirmação. */
  const [excluindo, setExcluindo] = useState<EmpresaDaCampanha | null>(null)
  const [escolhido, setEscolhido] = useState<Estagio>('na_fila')

  if (empresas.length === 0) {
    return (
      <section id="empresas" className="mt-4">
        {origem === 'planilha' ? (
          <EstadoVazio
            icone={BuildingIcon}
            titulo="Esta lista não tem empresas"
            descricao="As empresas desta planilha saíram da fila. Para abordar outras, importe uma planilha nova."
            acao={
              <Link href="/campanhas/importar" className={buttonVariants()}>
                Importar planilha
              </Link>
            }
          />
        ) : (
          <EstadoVazio
            icone={BuildingIcon}
            titulo="Esta campanha não tem empresas"
            descricao="Busque empresas e adicione a esta campanha para ela voltar a rodar."
            acao={
              <Link href="/buscar" className={buttonVariants()}>
                Buscar empresas
              </Link>
            }
          />
        )}
      </section>
    )
  }

  const quantas = (estagio: Estagio) =>
    empresas.filter((empresa) => estagioDa(empresa) === estagio).length
  const comEmpresas = ESTAGIOS.filter((estagio) => quantas(estagio.id) > 0)
  // O estágio escolhido pode esvaziar (a última da fila saiu): vale o primeiro que tem empresas.
  const estagio = comEmpresas.some((e) => e.id === escolhido) ? escolhido : comEmpresas[0]!.id
  const doEstagio = empresas.filter((empresa) => estagioDa(empresa) === estagio)

  return (
    <section id="empresas" className="mt-4 grid scroll-mt-20 gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2>Empresas</h2>
        <p className="text-muted-foreground">
          {empresas.length >= limite ? `As primeiras ${limite}` : empresas.length}
        </p>
      </div>
      <Fichas role="group" aria-label="Estágio das empresas">
        {comEmpresas.map(({ id, nome }) => (
          <Ficha key={id} escolhida={id === estagio} onClick={() => setEscolhido(id)}>
            {nome} {quantas(id)}
          </Ficha>
        ))}
      </Fichas>
      {estagio === 'na_fila' ? (
        <p className="text-muted-foreground">Saem nesta ordem, uma por vez.</p>
      ) : null}
      <ul className="grid gap-2">
        {doEstagio.map((empresa, indice) => {
          const detalhe = [empresa.categoria, empresa.cidade].filter(Boolean).join(' · ')
          const naFila = empresa.estado === 'pendente'
          const nome = nomeDa(empresa)
          if (naFila && !arquivada && vendoMensagem === empresa.leadId) {
            return (
              <MensagemDaEmpresa
                key={empresa.leadId}
                campanhaId={campanhaId}
                vendedorId={vendedorId}
                empresa={empresa}
                nome={nome}
                posicao={indice + 1}
                inicial={mensagens[empresa.leadId] ?? null}
                aoFechar={() => setVendoMensagem(null)}
                aoVer={(previa) => guardarMensagem(empresa.leadId, previa)}
                aoSalvar={(previa) => {
                  guardarMensagem(empresa.leadId, previa)
                  marcarEditada(empresa.leadId, true)
                  setVendoMensagem(null)
                  avisar.sucesso('Mensagem salva', `É ela que sai para ${nome}.`)
                }}
                aoVoltarAoAutomatico={() => {
                  guardarMensagem(empresa.leadId, null)
                  marcarEditada(empresa.leadId, false)
                  setVendoMensagem(null)
                  avisar.sucesso(
                    'Voltou ao automático',
                    'O PJ Closer escreve a mensagem na vez dela.',
                  )
                }}
                aoSair={() => {
                  guardarMensagem(empresa.leadId, null)
                  setJaSairam((atuais) => [...atuais, empresa.leadId])
                  router.refresh()
                }}
              />
            )
          }
          if (naFila && !arquivada && editando === empresa.leadId) {
            return (
              <EditarNome
                key={empresa.leadId}
                empresa={empresa}
                aoFechar={() => setEditando(null)}
                aoSalvar={(salvo) => {
                  setNomesSalvos((atuais) => ({ ...atuais, [empresa.leadId]: salvo }))
                  // A prévia já vista foi escrita com o nome antigo: a próxima sai com o novo.
                  if (!temMensagemSua(empresa)) guardarMensagem(empresa.leadId, null)
                  setEditando(null)
                  avisar.sucesso('Nome salvo', 'É assim que o PJ Closer vai chamar a empresa.')
                  router.refresh()
                }}
              />
            )
          }
          const situacao =
            estagio === 'respondeu' ||
            estagio === 'interessado' ||
            estagio === 'fechado' ||
            estagio === 'perdido'
              ? SITUACAO_DA_CONVERSA[estagio]
              : empresa.estado === 'enviado' && empresa.enviadoEm
                ? `Abordada em ${dia(empresa.enviadoEm)}`
                : estadoDaEmpresa(empresa)
          return (
            <li
              key={empresa.leadId}
              className={cardVariants({
                espaco: 'compacto',
                className: 'flex items-start gap-3',
              })}
            >
              {estagio === 'na_fila' ? (
                <span
                  aria-hidden="true"
                  className="text-muted-foreground w-7 shrink-0 text-center font-extrabold tabular-nums"
                >
                  {indice + 1}º
                </span>
              ) : null}
              <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="grid min-w-0 gap-0.5">
                  {empresa.conversaId ? (
                    <Link
                      className="inline-flex min-h-11 w-fit items-center font-semibold wrap-anywhere underline underline-offset-4"
                      href={`/conversas?conversa=${encodeURIComponent(empresa.conversaId)}`}
                    >
                      {nome}
                    </Link>
                  ) : (
                    <p className="leading-snug font-semibold wrap-anywhere">{nome}</p>
                  )}
                  {detalhe ? <p className="text-muted-foreground">{detalhe}</p> : null}
                  {naFila && temMensagemSua(empresa) ? (
                    <Badge variant="neutro" className="mt-1 w-fit">
                      Mensagem sua
                    </Badge>
                  ) : null}
                  {naFila ? null : (
                    <Badge
                      variant={SELO[empresa.estado]}
                      className="mt-1 h-auto min-h-7 py-0.5 whitespace-normal"
                    >
                      {situacao}
                    </Badge>
                  )}
                </div>
                {naFila && !arquivada && !jaSairam.includes(empresa.leadId) ? (
                  // No celular os botões não ocupam a largura toda: rolando a lista, um toque sem
                  // querer abria a confirmação.
                  <div className="flex shrink-0 flex-wrap gap-2 self-start sm:self-auto">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Ver a mensagem para ${nome}`}
                      onClick={() => {
                        setEditando(null)
                        setVendoMensagem(empresa.leadId)
                      }}
                    >
                      Ver mensagem
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Editar o nome de ${nome}`}
                      onClick={() => {
                        setVendoMensagem(null)
                        setEditando(empresa.leadId)
                      }}
                    >
                      Editar nome
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Excluir ${nome}`}
                      onClick={() => setExcluindo(empresa)}
                    >
                      Excluir empresa
                    </Button>
                  </div>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
      {excluindo ? (
        <JanelaDeExcluirEmpresa
          alvo={{ leadId: excluindo.leadId }}
          empresa={nomeDa(excluindo)}
          aberta
          aoMudar={(aberta) => (aberta ? undefined : setExcluindo(null))}
          aoConcluir={() => {
            setRetiradas((atuais) => [...atuais, excluindo.leadId])
            router.refresh()
          }}
        />
      ) : null}
    </section>
  )
}
