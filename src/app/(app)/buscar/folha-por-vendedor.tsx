'use client'

// A folha de pôr para rodar na conta com mais de um vendedor (seção 16; prancha 08 de
// docs/telas/vendedores): primeiro qual vendedor aborda, depois em qual campanha dele (o foco e a
// fila são de cada vendedor). O vendedor escolhido vai no pedido e o servidor confere que é da
// conta e está em vigor.
import { useId, useRef, useState, type FormEvent } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { ESTILO_PADRAO } from '@shared/agente/estilos'
import { INICIO_PADRAO_DA_CAMPANHA, type InicioDaCampanha } from '@shared/contratos/campanha'
import type { ResultadoDeAdicionar } from '@/app/api/busca/tipos'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { SituacaoDoNumero } from '@/components/base/indicador-do-numero'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import {
  abordagemDoRascunho,
  EscolhaDaAbordagem,
  problemaDoRascunho,
  rascunhoInicial,
  type RascunhoDaAbordagem,
} from '@/app/(app)/campanhas/escolha-da-abordagem'
import { EscolhaDoInicio, rotuloDeCriar } from '@/app/(app)/campanhas/escolha-do-inicio'
import { ChaveDaBuscaAutomatica } from '@/app/(app)/campanhas/busca-automatica'
import {
  comecoDepoisDeCriar,
  type PropsDaJanelaDeCampanha,
  type VendedorParaEscolher,
} from './janela-de-campanha'
import { mensagemDoErro, pedir } from './pedir'

const VAGAS_DE_FOCO = 2
/** Valor do rádio "Campanha nova" (id de campanha nunca é vazio). */
const NOVA = ''

const RADIO = 'accent-petroleo mt-0.5 size-5 shrink-0'

/** "estas 24", "esta empresa": o alvo da pergunta do primeiro passo. */
function estas(quantas: number): string {
  return quantas === 1 ? 'esta empresa' : `estas ${quantas}`
}

export function FolhaPorVendedor({
  aberta,
  aoMudar,
  leadIds,
  nomeInicial,
  nicho,
  cidade,
  campanhas,
  aoConcluir,
  vendedores,
  semBuscaAutomatica = false,
}: PropsDaJanelaDeCampanha & { vendedores: VendedorParaEscolher[] }) {
  const idDoNome = useId()
  const titulo = useRef<HTMLHeadingElement>(null)
  const [passo, setPasso] = useState<1 | 2>(1)
  const [vendedorId, setVendedorId] = useState(vendedores[0]?.id ?? '')
  const [campanhaId, setCampanhaId] = useState(NOVA)
  const [nome, setNome] = useState(nomeInicial)
  const [rascunho, setRascunho] = useState<RascunhoDaAbordagem>(() =>
    rascunhoInicial(ESTILO_PADRAO),
  )
  const [inicio, setInicio] = useState<InicioDaCampanha>(INICIO_PADRAO_DA_CAMPANHA)
  const [reabastecer, setReabastecer] = useState(true)
  const comBuscaAutomatica = Boolean(nicho && cidade) && !semBuscaAutomatica
  const [falha, setFalha] = useState<string | null>(null)
  const [trabalhando, setTrabalhando] = useState(false)

  const vendedor = vendedores.find((v) => v.id === vendedorId) ?? vendedores[0]
  const doVendedor = campanhas.filter((campanha) => campanha.vendedorId === vendedor?.id)
  const nova = campanhaId === NOVA
  const nomeVazio = nova && nome.trim().length === 0

  function irPara(proximo: 1 | 2) {
    setFalha(null)
    // Trocou de vendedor: as campanhas são outras, e a escolha volta para "Campanha nova".
    if (proximo === 2) setCampanhaId(NOVA)
    setPasso(proximo)
    requestAnimationFrame(() => titulo.current?.focus())
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault()
    if (trabalhando || !vendedor) return
    if (passo === 1) {
      irPara(2)
      return
    }
    if (nomeVazio) {
      setFalha('Dê um nome à campanha.')
      return
    }
    const problema = nova ? problemaDoRascunho(rascunho) : null
    if (problema) {
      setFalha(problema)
      return
    }
    setFalha(null)
    setTrabalhando(true)
    try {
      const resultado = nova
        ? await pedir<ResultadoDeAdicionar>('/api/campanhas', {
            metodo: 'POST',
            corpo: {
              vendedorId: vendedor.id,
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
      const comeco = nova ? await comecoDepoisDeCriar(resultado.campanhaId, inicio) : null
      aoConcluir({ ...resultado, comeco }, nova, vendedor.id)
      aoMudar(false)
    } catch (erro) {
      setFalha(mensagemDoErro(erro))
    } finally {
      setTrabalhando(false)
    }
  }

  if (!vendedor) return null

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
            <p className="text-muted-foreground text-sm font-semibold tracking-wide wrap-anywhere uppercase">
              {passo === 1 ? 'Passo 1 de 2' : `Passo 2 de 2 · ${vendedor.nome}`}
            </p>
            <SheetTitle ref={titulo} tabIndex={-1} className="outline-none">
              {passo === 1 ? `Qual vendedor aborda ${estas(leadIds.length)}?` : 'Em qual campanha?'}
            </SheetTitle>
            <SheetDescription className="sr-only">
              {passo === 1
                ? 'Escolha o vendedor e continue para escolher a campanha dele.'
                : 'Junte a uma campanha deste vendedor ou crie uma nova.'}
            </SheetDescription>
          </div>

          {passo === 1 ? (
            <>
              <fieldset className="grid gap-2">
                <legend className="sr-only">Vendedor</legend>
                {vendedores.map((opcao) => (
                  <label
                    key={opcao.id}
                    className={cardVariants({
                      variante: 'selecionavel',
                      espaco: 'compacto',
                      className: 'flex items-start gap-3',
                    })}
                  >
                    <span
                      aria-hidden="true"
                      className="bg-pedra grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold"
                    >
                      {opcao.nome.trim().charAt(0).toLocaleUpperCase('pt-BR')}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 leading-snug font-semibold wrap-anywhere">
                        {opcao.nome}
                      </span>
                      <span className="text-muted-foreground flex flex-wrap items-center gap-x-1.5">
                        <SituacaoDoNumero estado={opcao.numero} />
                        {opcao.emFoco > 0 ? <span>· {opcao.emFoco} em foco</span> : null}
                      </span>
                    </span>
                    <input
                      type="radio"
                      name="vendedor"
                      className={RADIO}
                      checked={vendedor.id === opcao.id}
                      onChange={() => setVendedorId(opcao.id)}
                    />
                  </label>
                ))}
              </fieldset>
              <p className={cardVariants({ variante: 'plano', espaco: 'compacto' })}>
                Depois da primeira mensagem, a empresa fica com esse vendedor para sempre. Os outros
                não abordam mais.
              </p>
            </>
          ) : (
            <>
              <fieldset className="grid gap-2">
                <legend className="sr-only">Campanha</legend>
                {doVendedor.map((campanha) => (
                  <label
                    key={campanha.id}
                    className={cardVariants({
                      variante: 'selecionavel',
                      espaco: 'compacto',
                      className: 'flex items-start gap-3',
                    })}
                  >
                    <input
                      type="radio"
                      name="campanha"
                      className={RADIO}
                      checked={campanhaId === campanha.id}
                      onChange={() => setCampanhaId(campanha.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block leading-snug font-semibold wrap-anywhere">
                        {campanha.nome}
                      </span>
                      {campanha.apoio ? (
                        <span className="text-muted-foreground block">{campanha.apoio}</span>
                      ) : null}
                    </span>
                  </label>
                ))}
                <div
                  className={cardVariants({
                    variante: 'selecionavel',
                    espaco: 'compacto',
                    className: 'grid gap-3',
                  })}
                >
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="radio"
                      name="campanha"
                      className={RADIO}
                      checked={nova}
                      onChange={() => setCampanhaId(NOVA)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block leading-snug font-semibold">Campanha nova</span>
                      <span className="text-muted-foreground block">Com o nome abaixo</span>
                    </span>
                  </label>
                  {nova ? (
                    <>
                      <Input
                        id={idDoNome}
                        aria-label="Nome da campanha"
                        value={nome}
                        maxLength={80}
                        autoComplete="off"
                        enterKeyHint="done"
                        aria-invalid={nomeVazio && falha ? true : undefined}
                        onChange={(evento) => setNome(evento.target.value)}
                      />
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
                            trilha={vendedor.trilha}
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
                  ) : null}
                </div>
              </fieldset>
              {nova && comBuscaAutomatica ? (
                <ChaveDaBuscaAutomatica
                  ligada={reabastecer}
                  aoMudar={setReabastecer}
                  nicho={nicho ?? ''}
                  cidade={cidade ?? ''}
                  na="criacao"
                  desligada={trabalhando}
                />
              ) : null}
              {nova ? (
                <EscolhaDoInicio valor={inicio} aoMudar={setInicio} desligada={trabalhando} />
              ) : null}
              {/* O foco é de cada vendedor: o recado diz onde a campanha nova entra. */}
              {nova && vendedor.emFoco >= VAGAS_DE_FOCO ? (
                <p className="text-muted-foreground leading-snug wrap-anywhere">
                  {vendedor.nome} já tem {VAGAS_DE_FOCO} campanhas em foco. A nova fica em
                  “Esperando vaga” e começa sozinha quando abrir uma vaga.
                </p>
              ) : null}
            </>
          )}

          {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}

          <div className="grid gap-2">
            <Button
              type="submit"
              carregando={trabalhando && (nova ? rotuloDeCriar(inicio, true) : 'Pondo para rodar…')}
            >
              {passo === 1 ? 'Continuar' : nova ? rotuloDeCriar(inicio, false) : 'Pôr para rodar'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={trabalhando}
              onClick={() => (passo === 1 ? aoMudar(false) : irPara(1))}
            >
              {passo === 1 ? 'Agora não' : 'Trocar de vendedor'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
