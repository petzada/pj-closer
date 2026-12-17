'use client'

// A /assinar da fase A (`design/telas/assinar.html`): plano e extras (quadro 01), pagamento no Pix
// Automático (02) ou no cartão (03), espera do Pix (04), pago (05), recusado ou Pix vencido (07) e
// confirmando (08). O vazio da assinatura em dia (06) é do servidor (`./em-dia.tsx`).
//
// Tudo passa pelas rotas do checkout (`./porta.ts`); o valor, o CNPJ e a razão social saem do
// servidor. O cartão é digitado no quadro da AbacatePay (`CartaoSeguro`): o número nunca passa por
// aqui. O Pix copia e cola vale 30 minutos (decisão do fundador); vencido, "Gerar de novo".
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import Link from 'next/link'
import { CheckIcon, MinusIcon, PlusIcon } from 'lucide-react'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Logo } from '@/components/base/logo'
import { TITULO_EM_PERGUNTA, TelaCentral } from '@/components/base/tela-central'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { somarUmMes } from '@shared/assinatura/plano'
import { PLANOS_DA_FASE_A, type MeioDoCheckout } from '@shared/contratos/checkout'
import { AceiteAoPagar } from '../aceite'
import { CartaoSeguro, mensagemDoErroDoCartao, type ControleDoCartao } from '../cartao-seguro'
import { buscarEnderecoPeloCep, type EnderecoDoCep } from '../cep'
import {
  INTERVALO_DA_CONSULTA_MS,
  TETO_DE_EXTRAS_POR_PEDIDO,
  capacidadeDoPlano,
  capacidadeEmTexto,
  cnpjFormatado,
  dataCurta,
  depoisDoCartao,
  diaDaCobranca,
  planoEmTexto,
  precoDoPlano,
  reais,
  resumoDoPedido,
  type EscolhaDoPlano,
  type PedidoMarcado,
  type Recado,
} from './fluxo'
import { portaDasRotas, type EnderecoDaEmpresa, type PortaDoCheckout } from './porta'
import { TABELA_DOS_PLANOS } from '@shared/assinatura/planos-da-fase-a'

export interface EmpresaQuePaga {
  razaoSocial: string | null
  /** Só dígitos. */
  cnpj: string | null
  /** O WhatsApp pessoal da conta, só dígitos. `null`: a tela pede o celular no cartão. */
  celular: string | null
}

type Fase =
  | { tipo: 'plano' }
  | { tipo: 'pagamento' }
  | { tipo: 'pix'; copiaECola: string; expiraEm: number; valorCentavos: number }
  | { tipo: 'confirmando' }
  | { tipo: 'pago'; em: number }

const ENDERECO_VAZIO: EnderecoDaEmpresa = {
  cep: '',
  rua: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  uf: '',
}

export function TelaDaFaseA({
  marcado,
  empresa,
  email,
  chavePublicaDoCartao,
  destinoDepois,
  porta = portaDasRotas,
  buscarEndereco = buscarEnderecoPeloCep,
  agora = Date.now,
}: {
  marcado: PedidoMarcado
  empresa: EmpresaQuePaga
  email: string
  /** `null` sem a chave pública da AbacatePay: o cartão fica indisponível. */
  chavePublicaDoCartao: string | null
  destinoDepois: string
  porta?: PortaDoCheckout
  buscarEndereco?: (cep: string) => Promise<EnderecoDoCep | null>
  agora?: () => number
}) {
  const [escolha, setEscolha] = useState<EscolhaDoPlano>(marcado.escolha)
  const [fase, setFase] = useState<Fase>({ tipo: 'plano' })
  const [meio, setMeio] = useState<MeioDoCheckout>('pix')
  const [recado, setRecado] = useState<Recado | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [endereco, setEndereco] = useState<EnderecoDaEmpresa>(ENDERECO_VAZIO)
  const [celular, setCelular] = useState('')
  const controleDoCartao = useRef<ControleDoCartao | null>(null)

  const { linhas, totalCentavos } = resumoDoPedido(escolha)
  const total = reais(totalCentavos)

  const irParaPagamento = useCallback((novoMeio: MeioDoCheckout, novoRecado: Recado | null) => {
    setMeio(novoMeio)
    setRecado(novoRecado)
    setFase({ tipo: 'pagamento' })
  }, [])

  // Esperando o Pix ou a resposta do cartão: consulta a situação; o Pix vence em 30 minutos.
  const esperando = fase.tipo === 'pix' || fase.tipo === 'confirmando'
  const expiraEm = fase.tipo === 'pix' ? fase.expiraEm : null
  const naFase = fase.tipo
  useEffect(() => {
    if (!esperando) return
    let ativo = true
    const conferir = async () => {
      if (expiraEm !== null && agora() >= expiraEm) {
        irParaPagamento('pix', { tipo: 'pix_vencido' })
        return
      }
      const resposta = await porta.situacao()
      if (!ativo || !resposta.ok) return
      if (resposta.dados.situacao === 'paga') setFase({ tipo: 'pago', em: agora() })
      else if (resposta.dados.situacao === 'recusada' && naFase === 'confirmando') {
        irParaPagamento('cartao', { tipo: 'cartao_recusado' })
      }
    }
    const relogio = setInterval(() => void conferir(), INTERVALO_DA_CONSULTA_MS)
    return () => {
      ativo = false
      clearInterval(relogio)
    }
  }, [esperando, expiraEm, naFase, porta, agora, irParaPagamento])

  async function gerarPix() {
    setEnviando(true)
    setRecado(null)
    try {
      const resposta = await porta.iniciar(escolha, 'pix', {
        ...endereco,
        complemento: endereco.complemento?.trim() || undefined,
      })
      if (!resposta.ok) {
        setRecado({ tipo: 'mensagem', texto: resposta.mensagem })
        return
      }
      const inicio = resposta.dados
      if (inicio.tipo === 'ja_paga') setFase({ tipo: 'pago', em: agora() })
      else if (inicio.tipo === 'pix') {
        setFase({
          tipo: 'pix',
          copiaECola: inicio.copiaECola,
          expiraEm: inicio.expiraEm,
          valorCentavos: inicio.valorCentavos,
        })
      }
    } finally {
      setEnviando(false)
    }
  }

  async function pagarNoCartao() {
    const controle = controleDoCartao.current
    const falta = controle?.falta()
    if (!controle) {
      setRecado({ tipo: 'mensagem', texto: 'O formulário do cartão ainda está carregando.' })
      return
    }
    if (falta) {
      setRecado({ tipo: 'mensagem', texto: falta.mensagem })
      return
    }
    const celularDoPagador = (empresa.celular ?? celular).replace(/\D/g, '')
    if (!empresa.celular && celularDoPagador.length < 10) {
      setRecado({ tipo: 'mensagem', texto: 'Informe um celular com DDD.' })
      return
    }
    setEnviando(true)
    setRecado(null)
    try {
      const inicio = await porta.iniciar(escolha, 'cartao', null)
      if (!inicio.ok) {
        setRecado({ tipo: 'mensagem', texto: inicio.mensagem })
        if (inicio.status === 409) setFase({ tipo: 'confirmando' })
        return
      }
      if (inicio.dados.tipo === 'ja_paga') {
        setFase({ tipo: 'pago', em: agora() })
        return
      }
      if (inicio.dados.tipo !== 'cartao') return
      let token: string
      try {
        token = await controle.tokenizar({
          name: empresa.razaoSocial ?? '',
          email,
          taxId: empresa.cnpj ?? '',
          cellphone: celularDoPagador,
        })
      } catch (falha) {
        setRecado({ tipo: 'mensagem', texto: mensagemDoErroDoCartao(falha) })
        return
      }
      setFase({ tipo: 'confirmando' })
      const resposta = await porta.pagarNoCartao({
        pagamentoId: inicio.dados.pagamentoId,
        token,
        celular: empresa.celular ? null : celularDoPagador,
      })
      if (!resposta.ok) {
        irParaPagamento('cartao', { tipo: 'mensagem', texto: resposta.mensagem })
        return
      }
      const depois = depoisDoCartao(resposta.dados.resultado)
      if (depois.ir === 'pago') setFase({ tipo: 'pago', em: agora() })
      else if (depois.ir === 'pagamento') irParaPagamento('cartao', depois.recado)
    } finally {
      setEnviando(false)
    }
  }

  const topo = (
    <div className="flex w-full items-center justify-between gap-3">
      <span className="inline-flex h-11 items-center">
        <Logo className="text-xl" />
      </span>
      {empresa.razaoSocial ? (
        <span className="text-muted-foreground truncate text-sm">{empresa.razaoSocial}</span>
      ) : null}
    </div>
  )

  if (fase.tipo === 'pago') {
    return (
      <TelaCentral
        topo={topo}
        className="justify-start gap-5"
        pe={
          <Link href={destinoDepois} className={buttonVariants({ className: 'w-full' })}>
            Ir para o painel
          </Link>
        }
      >
        <div className="grid gap-2">
          <div>
            <Badge variant="sucesso">pago</Badge>
          </div>
          <h1 className={TITULO_EM_PERGUNTA}>Pagamento confirmado</h1>
          <p className="text-muted-foreground">
            Seu plano está ativo e seus agentes já podem abordar.
          </p>
        </div>
        <dl className="bg-card grid gap-3 rounded-xl border p-4">
          <Dado rotulo="plano">{planoEmTexto(escolha)}</Dado>
          <Dado rotulo="valor">{total} por mês</Dado>
          <Dado rotulo="próxima cobrança">{dataCurta(somarUmMes(fase.em))}</Dado>
          <Dado rotulo="nota fiscal">{email}</Dado>
        </dl>
      </TelaCentral>
    )
  }

  if (fase.tipo === 'confirmando') {
    return (
      <TelaCentral
        topo={topo}
        semLink
        className="justify-start gap-5"
        pe={
          <Button className="w-full" aria-disabled="true" disabled>
            Pagando
          </Button>
        }
      >
        <div className="grid gap-1.5">
          <h1 className={TITULO_EM_PERGUNTA}>Confirmando o pagamento</h1>
          <p className="text-muted-foreground" role="status">
            Não feche esta tela. Leva alguns segundos.
          </p>
        </div>
        <div className="grid gap-2" aria-hidden="true">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-[70%]" />
        </div>
      </TelaCentral>
    )
  }

  if (fase.tipo === 'pix') {
    return (
      <AguardandoPix
        topo={topo}
        copiaECola={fase.copiaECola}
        valor={reais(fase.valorCentavos)}
        aoPagarComCartao={() => irParaPagamento('cartao', null)}
      />
    )
  }

  if (fase.tipo === 'pagamento') {
    const notaFiscal =
      empresa.cnpj && empresa.razaoSocial
        ? `Nota fiscal no CNPJ ${cnpjFormatado(empresa.cnpj)}, da ${empresa.razaoSocial}.`
        : null
    const recusado = recado?.tipo === 'cartao_recusado'
    const vencido = recado?.tipo === 'pix_vencido'
    return (
      <TelaCentral
        topo={topo}
        semLink
        className="justify-start gap-5"
        pe={
          <>
            {meio === 'pix' ? (
              <>
                <AceiteAoPagar inicio="Ao gerar o Pix, você aceita" />
                <Button className="w-full" disabled={enviando} onClick={() => void gerarPix()}>
                  {vencido ? 'Gerar de novo' : `Gerar Pix de ${total}`}
                </Button>
              </>
            ) : (
              <>
                <AceiteAoPagar />
                <Button
                  className="w-full"
                  disabled={enviando || !chavePublicaDoCartao}
                  onClick={() => void pagarNoCartao()}
                >
                  {enviando ? 'Pagando' : recusado ? 'Tentar de novo' : `Pagar ${total}`}
                </Button>
              </>
            )}
            {recusado || vencido ? null : (
              <Button
                variant="ghost"
                className="w-full"
                disabled={enviando}
                onClick={() => {
                  setRecado(null)
                  setFase({ tipo: 'plano' })
                }}
              >
                Voltar ao plano
              </Button>
            )}
          </>
        }
      >
        <h1 className={TITULO_EM_PERGUNTA}>Pagamento</h1>
        {recusado ? (
          <AvisoFixo
            tom="perigo"
            acao={
              <Button variant="branco" size="sm" onClick={() => irParaPagamento('pix', null)}>
                Pagar com Pix Automático
              </Button>
            }
          >
            <strong>O cartão foi recusado.</strong> Nada foi cobrado. Confira os dados, use outro
            cartão ou pague com Pix Automático.
          </AvisoFixo>
        ) : vencido ? (
          <AvisoFixo tom="perigo">
            <strong>O Pix venceu.</strong> Nada foi cobrado. Gere outro.
          </AvisoFixo>
        ) : recado?.tipo === 'mensagem' ? (
          <AvisoFixo tom="perigo">{recado.texto}</AvisoFixo>
        ) : null}
        <ul className="bg-pedra grid gap-2 rounded-xl p-4">
          {linhas.map((linha) => (
            <li key={linha.texto} className="flex items-baseline justify-between gap-3">
              <span>{linha.texto}</span>
              <span className="font-semibold">{linha.valor}</span>
            </li>
          ))}
          <li className="flex items-baseline justify-between gap-3 border-t pt-2">
            <span className="font-semibold">Total por mês</span>
            <span className="text-xl font-extrabold">{total}</span>
          </li>
        </ul>
        <div role="radiogroup" aria-label="Forma de pagamento" className="flex flex-wrap gap-2">
          {(
            [
              ['pix', 'Pix Automático'],
              ['cartao', 'Cartão'],
            ] as const
          ).map(([valor, rotulo]) => (
            <label
              key={valor}
              className={cn(
                'has-focus-visible:ring-ring inline-flex h-11 cursor-pointer items-center rounded-full px-4 font-semibold has-focus-visible:ring-2',
                meio === valor ? 'bg-petroleo text-white' : 'bg-pedra text-foreground',
              )}
            >
              <input
                type="radio"
                name="meio"
                value={valor}
                className="sr-only"
                checked={meio === valor}
                onChange={() => {
                  setMeio(valor)
                  setRecado(null)
                }}
              />
              {rotulo}
            </label>
          ))}
        </div>
        {meio === 'pix' ? (
          <>
            <ul className="grid gap-2">
              {[
                'Você autoriza uma vez, no app do seu banco.',
                `As próximas mensalidades saem sozinhas, todo dia ${diaDaCobranca(agora())}.`,
                'Avisamos antes de cada renovação.',
              ].map((texto) => (
                <li key={texto} className="flex gap-2">
                  <CheckIcon aria-hidden="true" className="text-sucesso mt-0.5 size-5 shrink-0" />
                  <span>{texto}</span>
                </li>
              ))}
            </ul>
            <EnderecoDoPix
              endereco={endereco}
              aoMudar={setEndereco}
              buscarEndereco={buscarEndereco}
            />
          </>
        ) : (
          <>
            {chavePublicaDoCartao ? (
              <CartaoSeguro
                chavePublica={chavePublicaDoCartao}
                valorCentavos={totalCentavos}
                controleRef={controleDoCartao}
              />
            ) : (
              <AvisoFixo tom="atencao">
                O pagamento no cartão ainda não está disponível. Pague com o Pix Automático.
              </AvisoFixo>
            )}
            {empresa.celular ? null : (
              <Campo
                id="celular"
                rotulo="Celular com DDD"
                valor={celular}
                aoMudar={setCelular}
                inputMode="tel"
                autoComplete="tel-national"
              />
            )}
            <p className="text-muted-foreground">
              Cobrado todo mês no mesmo cartão. Avisamos antes de cada renovação.
            </p>
          </>
        )}
        {notaFiscal ? <p className="text-muted-foreground">{notaFiscal}</p> : null}
      </TelaCentral>
    )
  }

  // Quadro 01: escolha do plano.
  return (
    <TelaCentral
      topo={topo}
      className="justify-start gap-5"
      pe={
        <Button className="w-full" onClick={() => irParaPagamento(meio, null)}>
          Continuar para o pagamento
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className={TITULO_EM_PERGUNTA}>Escolha o plano</h1>
        <Badge variant="contorno">sem fidelidade</Badge>
      </div>
      <div role="radiogroup" aria-label="Plano" className="grid gap-2">
        {PLANOS_DA_FASE_A.map((plano) => (
          <label
            key={plano}
            className={cn(
              'bg-card has-focus-visible:ring-ring flex cursor-pointer items-center gap-3 rounded-xl border-[1.5px] p-4 has-focus-visible:ring-2',
              escolha.plano === plano ? 'border-primary' : 'border-border',
            )}
          >
            <input
              type="radio"
              name="plano"
              value={plano}
              className="accent-primary size-5 shrink-0"
              checked={escolha.plano === plano}
              onChange={() => setEscolha((atual) => ({ ...atual, plano }))}
            />
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{TABELA_DOS_PLANOS[plano].nome}</span>
              {marcado.ultimoPlano === plano ? (
                <Badge variant="contorno" className="ml-2">
                  seu último plano
                </Badge>
              ) : null}
              <span className="text-muted-foreground block">{capacidadeDoPlano(plano)}</span>
            </span>
            <span className="text-lg font-bold">{precoDoPlano(plano)}</span>
          </label>
        ))}
      </div>
      <section className="bg-card grid gap-3 rounded-xl border p-4" aria-labelledby="mais">
        <h2 id="mais" className="text-lg">
          Precisa de mais?
        </h2>
        <Contador
          rotulo="Agente adicional"
          apoio="R$ 197 por mês cada"
          valor={escolha.agentesAdicionais}
          aoMudar={(agentesAdicionais) => setEscolha((atual) => ({ ...atual, agentesAdicionais }))}
        />
        <Contador
          rotulo="+500 empresas abordadas"
          apoio="R$ 97 por mês cada"
          valor={escolha.pacotesDeEmpresasExtras}
          aoMudar={(pacotesDeEmpresasExtras) =>
            setEscolha((atual) => ({ ...atual, pacotesDeEmpresasExtras }))
          }
        />
      </section>
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="font-semibold">Total por mês</p>
          <p className="text-muted-foreground">{capacidadeEmTexto(escolha)}</p>
        </div>
        <p className="text-2xl font-extrabold" data-testid="total">
          {total}
        </p>
      </div>
    </TelaCentral>
  )
}

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-muted-foreground text-sm">{rotulo}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  )
}

function Contador({
  rotulo,
  apoio,
  valor,
  aoMudar,
}: {
  rotulo: string
  apoio: string
  valor: number
  aoMudar: (valor: number) => void
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{rotulo}</p>
        <p className="text-muted-foreground">{apoio}</p>
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Tirar um: ${rotulo}`}
          disabled={valor <= 0}
          onClick={() => aoMudar(valor - 1)}
        >
          <MinusIcon aria-hidden="true" />
        </Button>
        <span className="w-6 text-center text-lg font-bold" aria-live="polite">
          {valor}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Pôr mais um: ${rotulo}`}
          disabled={valor >= TETO_DE_EXTRAS_POR_PEDIDO}
          onClick={() => aoMudar(valor + 1)}
        >
          <PlusIcon aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}

function Campo({
  id,
  rotulo,
  valor,
  aoMudar,
  className,
  ...resto
}: {
  id: string
  rotulo: string
  valor: string
  aoMudar: (valor: string) => void
  className?: string
} & Pick<React.ComponentProps<'input'>, 'inputMode' | 'autoComplete' | 'maxLength'>) {
  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} value={valor} onChange={(e) => aoMudar(e.target.value)} {...resto} />
    </div>
  )
}

/**
 * O endereço da empresa, que a Woovi exige no Pix Automático (a Receita não guarda endereço). O CEP
 * preenche o resto quando acha; a pessoa confere e põe o número.
 */
function EnderecoDoPix({
  endereco,
  aoMudar,
  buscarEndereco,
}: {
  endereco: EnderecoDaEmpresa
  aoMudar: Dispatch<SetStateAction<EnderecoDaEmpresa>>
  buscarEndereco: (cep: string) => Promise<EnderecoDoCep | null>
}) {
  const cep = endereco.cep.replace(/\D/g, '')
  const buscado = useRef('')
  useEffect(() => {
    if (cep.length !== 8 || cep === buscado.current) return
    buscado.current = cep
    let ativo = true
    buscarEndereco(cep)
      .catch(() => null)
      .then((achado) => {
        if (!ativo || !achado) return
        aoMudar((atual) => ({
          ...atual,
          rua: achado.rua || atual.rua,
          bairro: achado.bairro || atual.bairro,
          cidade: achado.cidade,
          uf: achado.uf,
        }))
      })
    return () => {
      ativo = false
    }
  }, [cep, buscarEndereco, aoMudar])

  const mudar = (campo: keyof EnderecoDaEmpresa) => (valor: string) =>
    aoMudar({ ...endereco, [campo]: valor })
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 font-semibold">Endereço da empresa</legend>
      <div className="grid grid-cols-2 gap-3">
        <Campo
          id="cep"
          rotulo="CEP"
          valor={endereco.cep}
          aoMudar={mudar('cep')}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={9}
        />
        <Campo id="numero" rotulo="Número" valor={endereco.numero} aoMudar={mudar('numero')} />
      </div>
      <Campo id="rua" rotulo="Rua" valor={endereco.rua} aoMudar={mudar('rua')} />
      <Campo
        id="complemento"
        rotulo="Complemento (opcional)"
        valor={endereco.complemento ?? ''}
        aoMudar={mudar('complemento')}
      />
      <Campo id="bairro" rotulo="Bairro" valor={endereco.bairro} aoMudar={mudar('bairro')} />
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <Campo id="cidade" rotulo="Cidade" valor={endereco.cidade} aoMudar={mudar('cidade')} />
        <Campo id="uf" rotulo="Estado" valor={endereco.uf} aoMudar={mudar('uf')} maxLength={2} />
      </div>
    </fieldset>
  )
}

/** Quadro 04: o QR e o copia e cola, enquanto a tela confere o pagamento sozinha. */
function AguardandoPix({
  topo,
  copiaECola,
  valor,
  aoPagarComCartao,
}: {
  topo: React.ReactNode
  copiaECola: string
  valor: string
  aoPagarComCartao: () => void
}) {
  const [qr, setQr] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)
  useEffect(() => {
    let ativo = true
    import('qrcode')
      .then((biblioteca) => biblioteca.toDataURL(copiaECola, { margin: 1, width: 240 }))
      .then((url) => ativo && setQr(url))
      .catch(() => {
        // Sem QR: o copia e cola continua na tela.
      })
    return () => {
      ativo = false
    }
  }, [copiaECola])

  async function copiar() {
    try {
      await navigator.clipboard.writeText(copiaECola)
      setCopiado(true)
      setTimeout(() => setCopiado(false), 2_000)
    } catch {
      // Sem permissão de copiar: o campo continua selecionável.
    }
  }

  return (
    <TelaCentral
      topo={topo}
      semLink
      className="justify-start gap-5"
      pe={
        <>
          <Button className="w-full" onClick={() => void copiar()}>
            {copiado ? 'Código copiado' : 'Copiar código'}
          </Button>
          <Button variant="ghost" className="w-full" onClick={aoPagarComCartao}>
            Pagar com cartão
          </Button>
        </>
      }
    >
      <div className="grid gap-2">
        <div>
          <Badge variant="atencao">aguardando pagamento</Badge>
        </div>
        <h1 className={TITULO_EM_PERGUNTA}>Pague no app do banco</h1>
      </div>
      <div className="flex items-center gap-4">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element -- QR gerado no navegador (data URL)
          <img src={qr} alt="Código QR do Pix" className="size-32 shrink-0 rounded-lg border" />
        ) : (
          <Skeleton className="size-32 shrink-0" />
        )}
        <div className="grid gap-1">
          <p className="text-2xl font-extrabold">{valor}</p>
          <p className="text-muted-foreground">
            Aponte a câmera do app do banco ou copie o código.
          </p>
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="pix">Pix copia e cola</Label>
        <Input id="pix" readOnly value={copiaECola} onFocus={(e) => e.currentTarget.select()} />
      </div>
      <p className="text-muted-foreground" role="status">
        Ao pagar, você autoriza as próximas mensalidades. Esta tela muda sozinha quando o pagamento
        cair.
      </p>
    </TelaCentral>
  )
}
