'use client'

// Contratar mais um vendedor (prancha 03; decisões, seção 16). Preço fixo por mês (R$ 29,90 desde 11/12/2026, seção 21), cobrado à parte
// da assinatura, no dia da compra. Três caminhos: o cartão salvo da assinatura (um toque), outro
// cartão (o formulário seguro do `/assinar`) e o Pix Automático (só com a chave em `cartao_e_pix`;
// cada vendedor tem a própria autorização no app do banco, que vale 24 horas).
//
// Quem não pode contratar (teto, assinatura fora do dia, cancelada, só com o teste) vê o motivo e a
// saída, sem botão de pagar.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CheckIcon } from 'lucide-react'

import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { DadosDoCartao, DadosDoPix, PixAberto } from '@/app/assinar/assinar'
import { buscarEnderecoPeloCep } from '@/app/assinar/cep'
import type { DadosDoPagador, PixParaAutorizar } from '@/app/assinar/pagamento'
import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, BlocoEscuro } from '@/components/base/blocos'
import { TITULO_EM_PERGUNTA, TelaCentral, TopoComVolta } from '@/components/base/tela-central'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { reaisDoVendedor } from '@/lib/vendedores'
import type { MotivoDaCompraRecusada } from '@shared/assinatura/adicional'

const INTERVALO_DA_CONSULTA_MS = 5_000
const VOLTAR_PARA = '/inicio'

type Meio = 'salvo' | 'outro' | 'pix'

interface SituacaoDaCompra {
  adicionalId: string
  vendedorId: string
  estado: string
  pago: boolean
  expirada: boolean
}

type Etapa =
  | { tipo: 'oferta'; recado?: { titulo: string; texto: string } }
  | { tipo: 'cartao' }
  | { tipo: 'pix_dados' }
  | { tipo: 'pix_aberto'; adicionalId: string; pix: PixParaAutorizar }
  /** O banco (ou o cartão) ainda não respondeu: a tela espera e confere sozinha. */
  | { tipo: 'esperando'; adicionalId: string; meio: 'cartao' | 'pix' }
  | { tipo: 'limite'; texto: string }
  | { tipo: 'expirada' }
  | { tipo: 'contratado'; vendedorId: string }

export interface PropsDeContratar {
  /** Por que a conta não contrata agora (`null`: pode). */
  bloqueio: MotivoDaCompraRecusada | null
  vagasLivres: number
  /** Os nomes dos vendedores que a conta já tem (o recado do teto). */
  vendedores: string[]
  temCartaoSalvo: boolean
  /** Os 4 últimos dígitos do cartão da assinatura, quando já conhecidos. */
  finalDoCartaoSalvo?: string | null
  /** `null`: o formulário de outro cartão não está disponível. */
  chavePublicaDoCartao: string | null
  pixLiberado: boolean
  pagador: { nome: string; email: string }
  /** O dia do mês da cobrança (o de hoje): "todo dia 6". */
  diaDaCobranca: string
  /** Um Pix desta conta esperando a autorização do banco. */
  pixEsperando: { adicionalId: string; validoAte: number | null } | null
  /**
   * O preço mensal que vai ser cobrado (`precoDaProximaCompra`): o de hoje, ou o gravado da compra
   * aberta que já foi cobrada.
   */
  precoCentavos: number
}

export function TelaDeContratar(props: PropsDeContratar) {
  const { bloqueio, pixEsperando } = props
  const [etapa, setEtapa] = useState<Etapa>(
    pixEsperando
      ? { tipo: 'esperando', adicionalId: pixEsperando.adicionalId, meio: 'pix' }
      : { tipo: 'oferta' },
  )
  const [conferindo, setConferindo] = useState(false)

  /** Confere a compra no servidor e anda a tela se o pagamento entrou ou a compra acabou. */
  const conferir = useCallback(async (adicionalId: string, aPedido = false) => {
    if (aPedido) setConferindo(true)
    try {
      const s = await pedir<SituacaoDaCompra>(`/api/adicionais/${adicionalId}`)
      if (s.pago) setEtapa({ tipo: 'contratado', vendedorId: s.vendedorId })
      else if (s.expirada) setEtapa({ tipo: 'expirada' })
      else if (s.estado !== 'pendente') {
        setEtapa({
          tipo: 'oferta',
          recado: {
            titulo: 'O pagamento não passou',
            texto: 'Nada foi cobrado. Tente de novo ou escolha outra forma de pagar.',
          },
        })
      } else if (aPedido) {
        avisar.info('Ainda não confirmado.', 'Assim que o pagamento entrar, esta tela avisa.')
      }
    } catch (falha) {
      // A consulta automática falha em silêncio (tenta de novo sozinha); a pedida avisa.
      if (aPedido) avisar.erro(mensagemDoErro(falha))
    } finally {
      if (aPedido) setConferindo(false)
    }
  }, [])

  const esperando =
    etapa.tipo === 'pix_aberto' || etapa.tipo === 'esperando' ? etapa.adicionalId : null
  useEffect(() => {
    if (!esperando) return
    const relogio = setInterval(() => void conferir(esperando), INTERVALO_DA_CONSULTA_MS)
    return () => clearInterval(relogio)
  }, [esperando, conferir])

  /** O que fazer com a resposta da cobrança no cartão. Devolve os erros de campo (nenhum aqui). */
  async function pagarNoCartao(
    cartao: 'salvo' | { token: string; cpf: string; celular: string },
  ): Promise<Record<string, string>> {
    try {
      const r = await pedir<{ resultado: 'pago' | 'processando'; adicionalId: string }>(
        '/api/adicionais/cartao',
        'POST',
        { cartao, consentimento: true },
      )
      if (r.resultado === 'pago') {
        const s = await pedir<SituacaoDaCompra>(`/api/adicionais/${r.adicionalId}`)
        setEtapa({ tipo: 'contratado', vendedorId: s.vendedorId })
      } else {
        setEtapa({ tipo: 'esperando', adicionalId: r.adicionalId, meio: 'cartao' })
      }
    } catch (falha) {
      const resultado = falha instanceof ErroDoPedido ? falha.corpo.resultado : undefined
      const texto = mensagemDoErro(falha)
      if (resultado === 'limite') {
        setEtapa({ tipo: 'limite', texto })
      } else if (resultado === 'recusado') {
        setEtapa({
          tipo: 'oferta',
          recado: { titulo: 'O cartão foi recusado', texto: `${texto} Nada foi cobrado.` },
        })
      } else if (resultado === 'sem_cartao_salvo' || resultado === 'sem_vaga') {
        setEtapa({ tipo: 'oferta', recado: { titulo: 'Não deu para contratar', texto } })
      } else if (cartao !== 'salvo' && resultado === 'invalido') {
        // Fica no formulário: o CPF ou o celular precisam de conserto.
        avisar.erro('Confira os dados.', texto)
      } else {
        setEtapa({ tipo: 'oferta', recado: { titulo: 'Não deu para contratar agora', texto } })
      }
    }
    return {}
  }

  async function abrirPix(dados: DadosDoPagador): Promise<Record<string, string>> {
    try {
      const r = await pedir<
        | {
            situacao: 'aguardando_autorizacao'
            adicionalId: string
            copiaECola: string
            linkDePagamento: string | null
            valorCentavos: number
            validoAte: number
          }
        | { situacao: 'confirmando'; adicionalId: string }
      >('/api/adicionais/pix', 'POST', dados)
      if (r.situacao === 'confirmando') {
        setEtapa({ tipo: 'esperando', adicionalId: r.adicionalId, meio: 'pix' })
      } else {
        setEtapa({
          tipo: 'pix_aberto',
          adicionalId: r.adicionalId,
          pix: {
            tipo: 'aguardando',
            copiaECola: r.copiaECola,
            linkDoQrCode: r.linkDePagamento,
            valorCentavos: r.valorCentavos,
            validoAte: r.validoAte,
          },
        })
      }
    } catch (falha) {
      if (falha instanceof ErroDoPedido && Object.keys(falha.campos).length > 0) {
        return falha.campos
      }
      avisar.erro('Não deu para gerar o Pix.', mensagemDoErro(falha))
    }
    return {}
  }

  if (etapa.tipo === 'contratado') {
    return <Contratado vendedorId={etapa.vendedorId} precoCentavos={props.precoCentavos} />
  }
  if (bloqueio) return <Bloqueio motivo={bloqueio} vendedores={props.vendedores} />

  const paraAOferta = () => setEtapa({ tipo: 'oferta' })

  switch (etapa.tipo) {
    case 'cartao':
      return (
        <DadosDoCartao
          valorCentavos={props.precoCentavos}
          chavePublica={props.chavePublicaDoCartao!}
          pagador={props.pagador}
          aoVoltar={paraAOferta}
          aoEnviar={pagarNoCartao}
          rotuloDoEnvio={`Contratar: ${reaisDoVendedor(props.precoCentavos)} por mês`}
          rotuloEnviando="Contratando…"
        />
      )
    case 'pix_dados':
      return (
        <DadosDoPix
          precoCentavos={props.precoCentavos}
          aoVoltar={paraAOferta}
          buscarEndereco={buscarEnderecoPeloCep}
          aoEnviar={abrirPix}
        />
      )
    case 'pix_aberto':
      return (
        <PixAberto
          pix={etapa.pix}
          conferindo={conferindo}
          aoConferir={() => void conferir(etapa.adicionalId, true)}
          aoTrocarDeMeio={paraAOferta}
        />
      )
    case 'esperando':
      return (
        <Recado
          titulo={
            etapa.meio === 'pix'
              ? 'Esperando a autorização do banco…'
              : 'Esperando a resposta do cartão…'
          }
          texto={
            etapa.meio === 'pix'
              ? 'Costuma levar menos de um minuto. Pode sair desta tela: o vendedor aparece em "Seus vendedores" assim que o banco confirmar.'
              : 'A empresa de pagamentos ainda não respondeu. Pode sair desta tela: o vendedor aparece em "Seus vendedores" assim que o pagamento entrar. Não pague de novo.'
          }
          pe={
            <>
              <Button
                className="w-full"
                carregando={conferindo && 'Conferindo…'}
                onClick={() => void conferir(etapa.adicionalId, true)}
              >
                Conferir agora
              </Button>
              {etapa.meio === 'pix' ? (
                <Button variant="secondary" className="w-full" onClick={paraAOferta}>
                  Gerar o código do Pix de novo
                </Button>
              ) : null}
            </>
          }
        />
      )
    case 'limite':
      return (
        <Recado
          titulo="Muitas tentativas por hoje"
          texto={`${etapa.texto} Nada foi cobrado.`}
          pe={
            <Link href="/ajuda#suporte" className={buttonVariants({ className: 'w-full' })}>
              Falar com o suporte
            </Link>
          }
        />
      )
    case 'expirada':
      return (
        <Recado
          titulo="A autorização expirou"
          texto="Passaram 24 horas sem a aprovação no banco e o código antigo não vale mais. Nada foi cobrado."
          pe={
            <Button className="w-full" onClick={paraAOferta}>
              Contratar de novo
            </Button>
          }
        />
      )
    case 'oferta':
      return (
        <Oferta
          {...props}
          recado={etapa.recado}
          aoPagarNoSalvo={() => pagarNoCartao('salvo')}
          aoEscolher={(meio) => setEtapa({ tipo: meio === 'pix' ? 'pix_dados' : 'cartao' })}
        />
      )
  }
}

/** Tela de recado: o que aconteceu e a saída, com o voltar em cima. */
function Recado({ titulo, texto, pe }: { titulo: string; texto: ReactNode; pe?: ReactNode }) {
  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      topo={<TopoComVolta titulo="Contratar mais um vendedor" href={VOLTAR_PARA} />}
      pe={pe}
    >
      <h1 className={TITULO_EM_PERGUNTA}>{titulo}</h1>
      <p className="text-muted-foreground" role="status">
        {texto}
      </p>
    </TelaCentral>
  )
}

function Bloqueio({
  motivo,
  vendedores,
}: {
  motivo: MotivoDaCompraRecusada
  vendedores: string[]
}) {
  switch (motivo) {
    case 'teto':
      // Sem botão: a saída é a seta de voltar.
      return (
        <Recado
          titulo="Você tem os 3 vendedores que cabem em uma conta"
          texto={
            <>
              {vendedores.join(', ')}. Para contratar outro, remova um deles na Conta: ele funciona
              até o fim do período pago e a vaga abre em seguida.
            </>
          }
        />
      )
    case 'assinatura_fora_do_dia':
      return (
        <Recado
          titulo="Primeiro, a assinatura"
          texto="Para contratar outro vendedor, a assinatura precisa estar em dia."
          pe={
            <Link href="/assinar" className={buttonVariants({ className: 'w-full' })}>
              Pagar a assinatura
            </Link>
          }
        />
      )
    case 'fundador':
      return (
        <Recado
          titulo="A conta do fundador não compra vendedor"
          texto="Ela não tem assinatura paga, e a renovação do vendedor não sairia. Libere a vaga pelo painel administrativo."
          pe={
            <Link href="/admin" className={buttonVariants({ className: 'w-full' })}>
              Abrir o painel
            </Link>
          }
        />
      )
    case 'cancelamento_pedido':
      return (
        <Recado
          titulo="Sua assinatura está cancelada"
          texto="O vendedor adicional pararia junto com ela. Desfaça o cancelamento da assinatura para contratar."
          pe={
            <Link href="/conta#assinatura" className={buttonVariants({ className: 'w-full' })}>
              Ver a assinatura
            </Link>
          }
        />
      )
    default:
      return (
        <Recado
          titulo="Disponível depois do primeiro pagamento"
          texto="O vendedor adicional é para quem assina o PJ Closer. Assine agora e contrate em seguida."
          pe={
            <Link href="/assinar" className={buttonVariants({ className: 'w-full' })}>
              Assinar agora
            </Link>
          }
        />
      )
  }
}

function Contratado({ vendedorId, precoCentavos }: { vendedorId: string; precoCentavos: number }) {
  const PRECO_DO_VENDEDOR = reaisDoVendedor(precoCentavos)
  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      pe={
        <Link
          href={`/vendedores/${vendedorId}/criar`}
          className={buttonVariants({ className: 'w-full' })}
        >
          Criar o vendedor
        </Link>
      }
    >
      <BlocoDeOuro className="grid gap-2 py-7" role="status">
        <h1 className={TITULO_EM_PERGUNTA}>Vendedor contratado</h1>
        <p>Agora é dar um nome a ele, contar o que ele vende e conectar o número.</p>
      </BlocoDeOuro>
      <p className="text-muted-foreground">
        {PRECO_DO_VENDEDOR} pagos hoje. A próxima cobrança é daqui a um mês, separada da assinatura.
      </p>
    </TelaCentral>
  )
}

function OpcaoDeMeio({
  valor,
  nome,
  descricao,
  escolhido,
  aoEscolher,
}: {
  valor: Meio
  nome: string
  descricao: string
  escolhido: Meio
  aoEscolher: (meio: Meio) => void
}) {
  return (
    <label
      className={cardVariants({
        variante: 'selecionavel',
        espaco: 'nenhum',
        className: 'flex min-h-15 items-center gap-3 px-4 py-2.5',
      })}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{nome}</span>
        <span className="text-muted-foreground block">{descricao}</span>
      </span>
      <input
        type="radio"
        name="meio"
        value={valor}
        checked={escolhido === valor}
        onChange={() => aoEscolher(valor)}
        className="accent-petroleo size-5.5 shrink-0 outline-none"
      />
    </label>
  )
}

function Oferta({
  vagasLivres,
  temCartaoSalvo,
  finalDoCartaoSalvo = null,
  chavePublicaDoCartao,
  pixLiberado,
  diaDaCobranca,
  recado,
  aoPagarNoSalvo,
  aoEscolher,
  precoCentavos,
}: PropsDeContratar & {
  recado?: { titulo: string; texto: string }
  aoPagarNoSalvo: () => Promise<unknown>
  aoEscolher: (meio: 'outro' | 'pix') => void
}) {
  const PRECO_DO_VENDEDOR = reaisDoVendedor(precoCentavos)
  const meios: Meio[] = [
    ...(temCartaoSalvo ? (['salvo'] as const) : []),
    ...(chavePublicaDoCartao ? (['outro'] as const) : []),
    ...(pixLiberado ? (['pix'] as const) : []),
  ]
  const [meio, setMeio] = useState<Meio>(meios[0] ?? 'outro')
  const [pagando, setPagando] = useState(false)
  // O recado da recusa fica à vista ao voltar para a oferta.
  const alerta = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (recado) alerta.current?.scrollIntoView?.({ block: 'center' })
  }, [recado])

  async function continuar() {
    if (meio !== 'salvo') return aoEscolher(meio)
    setPagando(true)
    try {
      await aoPagarNoSalvo()
    } finally {
      setPagando(false)
    }
  }

  const semMeio = meios.length === 0
  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      topo={<TopoComVolta titulo="Contratar mais um vendedor" href={VOLTAR_PARA} />}
      pe={
        semMeio ? (
          <Link href="/ajuda#suporte" className={buttonVariants({ className: 'w-full' })}>
            Falar com o suporte
          </Link>
        ) : (
          <>
            <Button className="w-full" carregando={pagando && 'Pagando…'} onClick={continuar}>
              {meio === 'salvo' ? `Contratar por ${PRECO_DO_VENDEDOR} por mês` : 'Continuar'}
            </Button>
            {meio === 'salvo' ? (
              <p className="text-muted-foreground text-center text-sm">
                Ao contratar, você autoriza a cobrança de {PRECO_DO_VENDEDOR} todo mês no cartão da
                assinatura, até remover o vendedor.
              </p>
            ) : null}
          </>
        )
      }
    >
      <BlocoEscuro>
        <p className="text-petroleo-apoio font-semibold">Vendedor adicional</p>
        <h1 className="text-white">
          <span className="text-[2.5rem] leading-none font-extrabold tracking-[-0.03em]">
            {PRECO_DO_VENDEDOR}
          </span>{' '}
          <span className="text-petroleo-apoio text-base font-normal tracking-normal">por mês</span>
        </h1>
        <ul className="mt-1 grid gap-2">
          {[
            'WhatsApp, oferta, campanhas e horário só dele',
            '+30 buscas no Google e +100 na Receita por mês, para a conta toda',
            `Cobrança separada da assinatura, todo dia ${diaDaCobranca}`,
          ].map((linha) => (
            <li key={linha} className="flex items-start gap-2">
              <CheckIcon aria-hidden="true" className="text-ouro mt-0.5 size-5 shrink-0" />
              <span>{linha}</span>
            </li>
          ))}
        </ul>
      </BlocoEscuro>

      <Badge variant="neutro" className="self-start">
        {vagasLivres <= 1
          ? 'Última vaga: com este, são 3 vendedores'
          : 'Você pode ter mais 2 vendedores'}
      </Badge>

      {recado ? (
        <div ref={alerta}>
          <AvisoFixo tom="perigo" titulo={recado.titulo}>
            {recado.texto}
          </AvisoFixo>
        </div>
      ) : null}

      {semMeio ? (
        <AvisoFixo tom="atencao" titulo="Pagamento indisponível no momento">
          Não deu para carregar as formas de pagamento. Tente de novo mais tarde ou fale com o
          suporte.
        </AvisoFixo>
      ) : (
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-bold">Como pagar</legend>
          {meios.includes('salvo') ? (
            <OpcaoDeMeio
              valor="salvo"
              nome={
                finalDoCartaoSalvo ? `Cartão final ${finalDoCartaoSalvo}` : 'Cartão da assinatura'
              }
              descricao="O mesmo cartão de crédito que paga a sua assinatura."
              escolhido={meio}
              aoEscolher={setMeio}
            />
          ) : null}
          {meios.includes('outro') ? (
            <OpcaoDeMeio
              valor="outro"
              nome={temCartaoSalvo ? 'Outro cartão de crédito' : 'Cartão de crédito'}
              descricao="Você digita os dados do cartão na próxima tela."
              escolhido={meio}
              aoEscolher={setMeio}
            />
          ) : null}
          {meios.includes('pix') ? (
            <OpcaoDeMeio
              valor="pix"
              nome="Pix Automático"
              descricao="Você autoriza uma vez no app do banco, só para este vendedor."
              escolhido={meio}
              aoEscolher={setMeio}
            />
          ) : null}
        </fieldset>
      )}
    </TelaCentral>
  )
}
