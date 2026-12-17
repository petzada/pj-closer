'use client'

import { useId, useRef, useState, type FormEvent } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { ESTILO_PADRAO } from '@shared/agente/estilos'
import type { ResultadoDeAdicionar } from '@/app/api/busca/tipos'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import {
  INICIO_PADRAO_DA_CAMPANHA,
  type InicioDaCampanha,
  type ProximoEnvio,
} from '@shared/contratos/campanha'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import { EscolhaDoInicio, rotuloDeCriar } from '@/app/(app)/campanhas/escolha-do-inicio'
import { ChaveDaBuscaAutomatica } from '@/app/(app)/campanhas/busca-automatica'
import { comecoDaCampanha } from '@/app/(app)/campanhas/proximo-envio'
import {
  abordagemDoRascunho,
  EscolhaDaAbordagem,
  problemaDoRascunho,
  rascunhoInicial,
  type RascunhoDaAbordagem,
} from '@/app/(app)/campanhas/escolha-da-abordagem'
import type { EstadoDoNumero } from '@/components/base/indicador-do-numero'
import { FolhaPorVendedor } from './folha-por-vendedor'
import { mensagemDoErro, pedir } from './pedir'
import { plural } from './selecao'

export interface CampanhaParaEscolher {
  id: string
  nome: string
  /** De qual vendedor é a campanha. Só vem na conta com mais de um vendedor (seção 16). */
  vendedorId?: string
  /** Onde a campanha está ("Em foco · 12 esperando a vez"). Só com mais de um vendedor. */
  apoio?: string
}

/** Vendedor que pode abordar as empresas, na folha de escolha (conta com mais de um). */
export interface VendedorParaEscolher {
  id: string
  nome: string
  /** O número dele, como na pílula. Desconectado ou pausado pode receber: a campanha espera. */
  numero: EstadoDoNumero | null
  /** Campanhas em foco agora (até 2 por vendedor). */
  emFoco: number
  /** Trilha da oferta dele, para o exemplo de cada estilo. */
  trilha: TrilhaDeOferta | null
}

/**
 * O envio que a folha concluiu. `comeco`: ao criar a campanha, a frase da previsão da primeira
 * mensagem, do motivo da espera ou de que ela ficou pausada, para a confirmação mostrar.
 */
export type EnvioConcluido = ResultadoDeAdicionar & { comeco?: string | null }

/**
 * A frase do começo da campanha recém-criada. Começando agora, pede a previsão à rota da campanha;
 * se o pedido falhar, a confirmação sai sem ela (a campanha já foi criada).
 */
export async function comecoDepoisDeCriar(
  campanhaId: string,
  inicio: InicioDaCampanha,
): Promise<string | null> {
  if (inicio === 'pausada') return comecoDaCampanha('pausada', null, Date.now())
  try {
    const { proximoEnvio } = await pedir<{ proximoEnvio: ProximoEnvio }>(
      `/api/campanhas/${campanhaId}`,
    )
    return comecoDaCampanha('agora', proximoEnvio, Date.now())
  } catch {
    return null
  }
}

export interface PropsDaJanelaDeCampanha {
  aberta: boolean
  aoMudar: (aberta: boolean) => void
  leadIds: string[]
  nomeInicial: string
  /** `null` quando as empresas não vêm de uma busca só (WhatsApp cadastrado pelo usuário). */
  nicho: string | null
  cidade: string | null
  campanhas: CampanhaParaEscolher[]
  /** `vendedorId`: o vendedor escolhido na folha (só na conta com mais de um). */
  aoConcluir: (resultado: EnvioConcluido, criouCampanha: boolean, vendedorId?: string) => void
  /** Trilha da conta, para o exemplo de cada estilo (sem trilha: sites). */
  trilha?: TrilhaDeOferta | null
  /**
   * Os vendedores em vigor, quando a conta tem mais de um: a folha pergunta primeiro qual aborda e
   * depois em qual campanha dele. Vazio (ou um só): a folha de sempre, sem a pergunta.
   */
  vendedores?: VendedorParaEscolher[]
  /**
   * Empresas novas (Receita): a campanha não tem busca automática (#675), então a folha não
   * mostra a opção. O servidor também a deixa desligada pela origem das empresas.
   */
  semBuscaAutomatica?: boolean
}

/**
 * A folha de pôr para rodar. Com mais de um vendedor em vigor, a de dois passos
 * (`FolhaPorVendedor`); com um, a de sempre.
 */
export function JanelaDeCampanha(props: PropsDaJanelaDeCampanha) {
  return props.vendedores && props.vendedores.length > 1 ? (
    <FolhaPorVendedor {...props} vendedores={props.vendedores} />
  ) : (
    <FolhaDeUmVendedor {...props} />
  )
}

type Modo = 'nova' | 'existente'

/**
 * Folha "Pôr para rodar?" (DESIGN.md, estados de Buscar): o último passo antes de abordar. Pede só
 * o nome da campanha, já sugerido, e quando começar (agora ou pausada). A abordagem (estilo do PJ Closer ou primeira mensagem escrita
 * pelo usuário, em `EscolhaDaAbordagem`) fica recolhida, com o estilo padrão; pôr numa campanha
 * que já existe é um link embaixo. Monte-a só quando for abrir, para o nome sugerido acompanhar a
 * busca atual. Nenhum campo ganha o foco sozinho: o foco inicial é o título.
 */
function FolhaDeUmVendedor({
  aberta,
  aoMudar,
  leadIds,
  nomeInicial,
  nicho,
  cidade,
  campanhas,
  aoConcluir,
  trilha = null,
  semBuscaAutomatica = false,
}: PropsDaJanelaDeCampanha) {
  const idDoNome = useId()
  const idDaCampanha = useId()
  const titulo = useRef<HTMLHeadingElement>(null)
  const [modo, setModo] = useState<Modo>('nova')
  const [nome, setNome] = useState(nomeInicial)
  const [rascunho, setRascunho] = useState<RascunhoDaAbordagem>(() =>
    rascunhoInicial(ESTILO_PADRAO),
  )
  const [inicio, setInicio] = useState<InicioDaCampanha>(INICIO_PADRAO_DA_CAMPANHA)
  const [reabastecer, setReabastecer] = useState(true)
  const comBuscaAutomatica = Boolean(nicho && cidade) && !semBuscaAutomatica
  const [campanhaId, setCampanhaId] = useState(campanhas[0]?.id ?? '')
  const [falha, setFalha] = useState<string | null>(null)
  const [trabalhando, setTrabalhando] = useState(false)

  const nomeVazio = modo === 'nova' && nome.trim().length === 0

  async function enviar(evento: FormEvent) {
    evento.preventDefault()
    if (trabalhando) return
    if (nomeVazio) {
      setFalha('Dê um nome à campanha.')
      return
    }
    const problema = modo === 'nova' ? problemaDoRascunho(rascunho) : null
    if (problema) {
      setFalha(problema)
      return
    }
    setFalha(null)
    setTrabalhando(true)
    try {
      const resultado =
        modo === 'nova'
          ? await pedir<ResultadoDeAdicionar>('/api/campanhas', {
              metodo: 'POST',
              corpo: {
                nome,
                ...abordagemDoRascunho(rascunho),
                nicho,
                cidade,
                leadIds,
                inicio,
                reabastecer: comBuscaAutomatica && reabastecer,
              },
            })
          : await pedir<ResultadoDeAdicionar>(`/api/campanhas/${campanhaId}/leads`, {
              metodo: 'POST',
              corpo: { leadIds },
            })
      const comeco =
        modo === 'nova' ? await comecoDepoisDeCriar(resultado.campanhaId, inicio) : null
      aoConcluir({ ...resultado, comeco }, modo === 'nova')
      aoMudar(false)
    } catch (erro) {
      setFalha(mensagemDoErro(erro))
    } finally {
      setTrabalhando(false)
    }
  }

  function trocarModo(novo: Modo) {
    setFalha(null)
    setModo(novo)
  }

  return (
    <Sheet open={aberta} onOpenChange={(abrir) => (trabalhando ? undefined : aoMudar(abrir))}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        initialFocus={titulo}
        className="px-4.5 pb-4"
      >
        <form onSubmit={enviar} noValidate className="mt-2 grid gap-4">
          <div className="grid gap-1.5">
            <SheetTitle ref={titulo} tabIndex={-1} className="outline-none">
              Pôr para rodar?
            </SheetTitle>
            <SheetDescription>
              O PJ Closer vai abordar {plural(leadIds.length, 'empresa', 'empresas')}, uma por vez,
              pelo seu número, no ritmo do dia. Nada é enviado de uma vez só, e você pode pausar
              quando quiser.
            </SheetDescription>
          </div>

          {modo === 'nova' ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor={idDoNome}>Nome da campanha</Label>
                <Input
                  id={idDoNome}
                  value={nome}
                  maxLength={80}
                  autoComplete="off"
                  enterKeyHint="done"
                  aria-invalid={nomeVazio && falha ? true : undefined}
                  onChange={(evento) => setNome(evento.target.value)}
                />
                <p className="text-muted-foreground leading-snug">
                  Só você vê este nome. Serve para achar a campanha depois.
                </p>
              </div>
              {comBuscaAutomatica ? (
                <ChaveDaBuscaAutomatica
                  ligada={reabastecer}
                  aoMudar={setReabastecer}
                  nicho={nicho ?? ''}
                  cidade={cidade ?? ''}
                  na="criacao"
                  desligada={trabalhando}
                />
              ) : null}
              <EscolhaDoInicio valor={inicio} aoMudar={setInicio} desligada={trabalhando} />
              <details className="group/abordagem border-t">
                <summary className="focus-visible:ring-ring flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-lg font-semibold outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1">Mudar o estilo de abordagem</span>
                  <ChevronDownIcon
                    aria-hidden="true"
                    className="text-muted-foreground size-5 shrink-0 transition-transform group-open/abordagem:rotate-180 motion-reduce:transition-none"
                  />
                </summary>
                <div className="pt-1 pb-2">
                  <EscolhaDaAbordagem
                    rascunho={rascunho}
                    aoMudar={setRascunho}
                    trilha={trilha}
                    exemplo={
                      nicho || cidade
                        ? {
                            empresa: 'Empresa Modelo',
                            nicho: nicho?.toLocaleLowerCase('pt-BR') ?? null,
                            cidade,
                          }
                        : undefined
                    }
                  />
                </div>
              </details>
            </>
          ) : (
            <div className="grid gap-2">
              <Label htmlFor={idDaCampanha}>Campanha</Label>
              <Select
                id={idDaCampanha}
                value={campanhaId}
                onChange={(evento) => setCampanhaId(evento.target.value)}
              >
                {campanhas.map((campanha) => (
                  <option key={campanha.id} value={campanha.id}>
                    {campanha.nome}
                  </option>
                ))}
              </Select>
              <p className="text-muted-foreground leading-snug">
                As empresas entram no fim da fila desta campanha e seguem a abordagem dela.
              </p>
            </div>
          )}

          {/* Erro de salvar: em recado acima do botão. */}
          {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}

          <div className="grid gap-2">
            <Button
              type="submit"
              carregando={
                trabalhando && (modo === 'nova' ? rotuloDeCriar(inicio, true) : 'Pondo para rodar…')
              }
            >
              {modo === 'nova' ? rotuloDeCriar(inicio, false) : 'Pôr nesta campanha'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={trabalhando}
              onClick={() => aoMudar(false)}
            >
              Agora não
            </Button>
            {campanhas.length > 0 ? (
              <Button
                type="button"
                variant="link"
                disabled={trabalhando}
                onClick={() => trocarModo(modo === 'nova' ? 'existente' : 'nova')}
              >
                {modo === 'nova' ? 'Pôr numa campanha que já existe' : 'Criar uma campanha nova'}
              </Button>
            ) : null}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
