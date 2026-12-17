'use client'

// Pagar um vendedor adicional que não está em dia (prancha 07; decisões, seção 16). Dois casos:
// - `reativar`: o vencido. Pago até o dia 7 depois do vencimento, ele volta igual (oferta,
//   campanhas e conversas), com a cobrança mensal a partir de hoje. Cartão (o do vendedor, o da
//   assinatura ou outro) ou, com a chave em `cartao_e_pix`, uma autorização nova do Pix Automático.
// - `tentar_de_novo`: a cobrança recusada no cartão. Cobra agora, no cartão do vendedor ou em outro
//   (que passa a ser o dele); a nova tentativa automática não cobra junto.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'

import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { DadosDoCartao, DadosDoPix, PixAberto } from '@/app/assinar/assinar'
import { buscarEnderecoPeloCep } from '@/app/assinar/cep'
import type { DadosDoPagador, PixParaAutorizar } from '@/app/assinar/pagamento'
import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro } from '@/components/base/blocos'
import { TITULO_EM_PERGUNTA, TelaCentral, TopoComVolta } from '@/components/base/tela-central'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { diaCurto, reaisDoVendedor } from '@/lib/vendedores'
import type { MotivoDaCompraRecusada } from '@shared/assinatura/adicional'

const INTERVALO_DA_CONSULTA_MS = 5_000

type Meio = 'salvo' | 'outro' | 'pix'

interface Situacao {
  estado: string
}

type Etapa =
  | { tipo: 'escolha'; recado?: { titulo: string; texto: string } }
  | { tipo: 'cartao' }
  | { tipo: 'pix_dados' }
  | { tipo: 'pix_aberto'; pix: PixParaAutorizar }
  | { tipo: 'esperando'; meio: 'cartao' | 'pix' }
  | { tipo: 'limite'; texto: string }
  | { tipo: 'pago' }

export interface PropsDePagar {
  vendedor: { id: string; nome: string }
  adicionalId: string
  /** O preço travado deste vendedor (`adicionais.preco_centavos`): R$ 37 ou R$ 29,90. */
  precoCentavos: number
  caso: 'reativar' | 'tentar_de_novo'
  /** Por que a conta não paga agora (`null`: pode). */
  bloqueio: MotivoDaCompraRecusada | null
  leituraAte: number | null
  reativarAte: number | null
  novaTentativaEm: number | null
  /** O cartão que já paga o vendedor (ou, sem ele, o da assinatura). `null`: nenhum salvo. */
  cartaoSalvo: { de: 'vendedor' | 'assinatura'; final: string | null } | null
  chavePublicaDoCartao: string | null
  pixLiberado: boolean
  pagador: { nome: string; email: string }
}

export function TelaDePagar(props: PropsDePagar) {
  const { adicionalId, vendedor } = props
  const preco = reaisDoVendedor(props.precoCentavos)
  const [etapa, setEtapa] = useState<Etapa>({ tipo: 'escolha' })
  const [conferindo, setConferindo] = useState(false)
  const voltar = `/vendedores/${vendedor.id}`

  /** Pago é o adicional de volta a `ativo` (a cobrança recusada já é "em vigor"). */
  const conferir = useCallback(
    async (aPedido = false) => {
      if (aPedido) setConferindo(true)
      try {
        const s = await pedir<Situacao>(`/api/adicionais/${adicionalId}`)
        if (s.estado === 'ativo') setEtapa({ tipo: 'pago' })
        else if (aPedido) {
          avisar.info('Ainda não confirmado.', 'Assim que o pagamento entrar, esta tela avisa.')
        }
      } catch (falha) {
        if (aPedido) avisar.erro(mensagemDoErro(falha))
      } finally {
        if (aPedido) setConferindo(false)
      }
    },
    [adicionalId],
  )

  const esperando = etapa.tipo === 'pix_aberto' || etapa.tipo === 'esperando'
  useEffect(() => {
    if (!esperando) return
    const relogio = setInterval(() => void conferir(), INTERVALO_DA_CONSULTA_MS)
    return () => clearInterval(relogio)
  }, [esperando, conferir])

  async function pagarNoCartao(
    cartao: 'salvo' | { token: string; cpf: string; celular: string },
  ): Promise<Record<string, string>> {
    try {
      const r = await pedir<{ resultado: 'pago' | 'processando' }>(
        `/api/adicionais/${adicionalId}/cartao`,
        'POST',
        { cartao, consentimento: true },
      )
      setEtapa(r.resultado === 'pago' ? { tipo: 'pago' } : { tipo: 'esperando', meio: 'cartao' })
    } catch (falha) {
      const resultado = falha instanceof ErroDoPedido ? falha.corpo.resultado : undefined
      const texto = mensagemDoErro(falha)
      if (resultado === 'limite') setEtapa({ tipo: 'limite', texto })
      else if (resultado === 'recusado') {
        setEtapa({
          tipo: 'escolha',
          recado: { titulo: 'O cartão foi recusado', texto: `${texto} Nada foi cobrado.` },
        })
      } else if (cartao !== 'salvo' && resultado === 'invalido') {
        avisar.erro('Confira os dados.', texto)
      } else {
        setEtapa({ tipo: 'escolha', recado: { titulo: 'Não deu para pagar agora', texto } })
      }
    }
    return {}
  }

  async function abrirPix(dados: DadosDoPagador): Promise<Record<string, string>> {
    try {
      const r = await pedir<
        | {
            situacao: 'aguardando_autorizacao'
            copiaECola: string
            linkDePagamento: string | null
            valorCentavos: number
            validoAte: number
          }
        | { situacao: 'confirmando' }
      >(`/api/adicionais/${adicionalId}/pix`, 'POST', dados)
      if (r.situacao === 'confirmando') setEtapa({ tipo: 'esperando', meio: 'pix' })
      else {
        setEtapa({
          tipo: 'pix_aberto',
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

  if (etapa.tipo === 'pago') return <Pago {...props} />
  if (props.bloqueio) {
    return (
      <Recado
        voltar={voltar}
        titulo="Primeiro, a assinatura"
        texto={
          props.bloqueio === 'cancelamento_pedido'
            ? 'A sua assinatura está cancelada. Desfaça o cancelamento para continuar com este vendedor.'
            : 'Para pagar este vendedor, a assinatura precisa estar em dia.'
        }
        pe={
          <Link href="/conta#assinatura" className={buttonVariants({ className: 'w-full' })}>
            Ver a assinatura
          </Link>
        }
      />
    )
  }

  const paraAEscolha = () => setEtapa({ tipo: 'escolha' })
  switch (etapa.tipo) {
    case 'cartao':
      return (
        <DadosDoCartao
          valorCentavos={props.precoCentavos}
          chavePublica={props.chavePublicaDoCartao!}
          pagador={props.pagador}
          aoVoltar={paraAEscolha}
          aoEnviar={pagarNoCartao}
          rotuloDoEnvio={`Pagar ${preco}`}
          rotuloEnviando="Pagando…"
        />
      )
    case 'pix_dados':
      return (
        <DadosDoPix
          precoCentavos={props.precoCentavos}
          aoVoltar={paraAEscolha}
          buscarEndereco={buscarEnderecoPeloCep}
          aoEnviar={abrirPix}
        />
      )
    case 'pix_aberto':
      return (
        <PixAberto
          pix={etapa.pix}
          conferindo={conferindo}
          aoConferir={() => void conferir(true)}
          aoTrocarDeMeio={paraAEscolha}
        />
      )
    case 'esperando':
      return (
        <Recado
          voltar={voltar}
          titulo={
            etapa.meio === 'pix'
              ? 'Esperando a autorização do banco…'
              : 'Esperando a resposta do cartão…'
          }
          texto={`Pode sair desta tela: ${vendedor.nome} volta assim que o pagamento entrar. Não pague de novo.`}
          pe={
            <Button
              className="w-full"
              carregando={conferindo && 'Conferindo…'}
              onClick={() => void conferir(true)}
            >
              Conferir agora
            </Button>
          }
        />
      )
    case 'limite':
      return (
        <Recado
          voltar={voltar}
          titulo="Muitas tentativas por hoje"
          texto={`${etapa.texto} Nada foi cobrado.`}
          pe={
            <Link href="/ajuda#suporte" className={buttonVariants({ className: 'w-full' })}>
              Falar com o suporte
            </Link>
          }
        />
      )
    case 'escolha':
      return (
        <Escolha
          {...props}
          voltar={voltar}
          recado={etapa.recado}
          aoPagarNoSalvo={() => pagarNoCartao('salvo')}
          aoEscolher={(meio) => setEtapa({ tipo: meio === 'pix' ? 'pix_dados' : 'cartao' })}
        />
      )
  }
}

function Recado({
  voltar,
  titulo,
  texto,
  pe,
}: {
  voltar: string
  titulo: string
  texto: ReactNode
  pe?: ReactNode
}) {
  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      topo={<TopoComVolta titulo="Pagar o vendedor" href={voltar} />}
      pe={pe}
    >
      <h1 className={TITULO_EM_PERGUNTA}>{titulo}</h1>
      <p className="text-muted-foreground" role="status">
        {texto}
      </p>
    </TelaCentral>
  )
}

function Pago({ vendedor, caso, precoCentavos }: PropsDePagar) {
  const preco = reaisDoVendedor(precoCentavos)
  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      pe={
        <Link
          href={`/vendedores/${vendedor.id}`}
          className={buttonVariants({ className: 'w-full' })}
        >
          Ver o vendedor
        </Link>
      }
    >
      <BlocoDeOuro className="grid gap-2 py-7" role="status">
        <h1 className={TITULO_EM_PERGUNTA}>Pagamento confirmado</h1>
        <p>
          {caso === 'reativar'
            ? `${vendedor.nome} voltou, com a oferta, as campanhas e as conversas dele.`
            : `${vendedor.nome} está em dia.`}
        </p>
      </BlocoDeOuro>
      <p className="text-muted-foreground">
        {caso === 'reativar'
          ? `${preco} pagos hoje. A próxima cobrança é daqui a um mês, separada da assinatura.`
          : `${preco} pagos hoje. A nova tentativa automática não cobra de novo.`}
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

function Escolha({
  vendedor,
  caso,
  leituraAte,
  reativarAte,
  novaTentativaEm,
  cartaoSalvo,
  chavePublicaDoCartao,
  pixLiberado,
  precoCentavos,
  voltar,
  recado,
  aoPagarNoSalvo,
  aoEscolher,
}: PropsDePagar & {
  voltar: string
  recado?: { titulo: string; texto: string }
  aoPagarNoSalvo: () => Promise<unknown>
  aoEscolher: (meio: 'outro' | 'pix') => void
}) {
  const preco = reaisDoVendedor(precoCentavos)
  const meios: Meio[] = [
    ...(cartaoSalvo ? (['salvo'] as const) : []),
    ...(chavePublicaDoCartao ? (['outro'] as const) : []),
    ...(pixLiberado ? (['pix'] as const) : []),
  ]
  const [meio, setMeio] = useState<Meio>(meios[0] ?? 'outro')
  const [pagando, setPagando] = useState(false)

  async function continuar() {
    if (meio !== 'salvo') return aoEscolher(meio)
    setPagando(true)
    try {
      await aoPagarNoSalvo()
    } finally {
      setPagando(false)
    }
  }

  const nomeDoSalvo = cartaoSalvo?.final
    ? `Cartão final ${cartaoSalvo.final}`
    : cartaoSalvo?.de === 'vendedor'
      ? 'Cartão deste vendedor'
      : 'Cartão da assinatura'
  const titulo =
    caso === 'reativar' ? `${vendedor.nome} está vencido` : 'A cobrança no cartão foi recusada'
  const explicacao =
    caso === 'reativar'
      ? [
          `Pague ${preco} para ele voltar com a oferta, as campanhas e as conversas dele.`,
          leituraAte
            ? `Até ${diaCurto(leituraAte)} você ainda lê e responde as conversas dele.`
            : '',
          reativarAte
            ? `Depois de ${diaCurto(reativarAte)}, ele é apagado e só dá para contratar outro.`
            : '',
          'A cobrança mensal passa a ser no dia de hoje.',
        ]
          .filter(Boolean)
          .join(' ')
      : `Ele segue enviando${novaTentativaEm ? ` até a nova tentativa, em ${diaCurto(novaTentativaEm)}` : ''}. Pague agora para não depender dela.`
  const semMeio = meios.length === 0

  return (
    <TelaCentral
      semLink
      className="justify-start gap-4"
      topo={<TopoComVolta titulo="Pagar o vendedor" href={voltar} />}
      pe={
        semMeio ? (
          <Link href="/ajuda#suporte" className={buttonVariants({ className: 'w-full' })}>
            Falar com o suporte
          </Link>
        ) : (
          <>
            <Button className="w-full" carregando={pagando && 'Pagando…'} onClick={continuar}>
              {meio === 'salvo' ? `Pagar ${preco}` : 'Continuar'}
            </Button>
            {meio === 'salvo' ? (
              <p className="text-muted-foreground text-center text-sm">
                Ao pagar, você autoriza a cobrança de {preco} todo mês neste cartão, até remover o
                vendedor.
              </p>
            ) : null}
          </>
        )
      }
    >
      <h1 className={TITULO_EM_PERGUNTA}>{titulo}</h1>
      <p className="text-muted-foreground">{explicacao}</p>

      {recado ? (
        <AvisoFixo tom="perigo" titulo={recado.titulo}>
          {recado.texto}
        </AvisoFixo>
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
              nome={nomeDoSalvo}
              descricao={
                cartaoSalvo?.de === 'vendedor'
                  ? 'O cartão que já paga este vendedor.'
                  : 'O mesmo cartão de crédito que paga a sua assinatura.'
              }
              escolhido={meio}
              aoEscolher={setMeio}
            />
          ) : null}
          {meios.includes('outro') ? (
            <OpcaoDeMeio
              valor="outro"
              nome={cartaoSalvo ? 'Outro cartão de crédito' : 'Cartão de crédito'}
              descricao="Passa a ser o cartão deste vendedor. O da assinatura não muda."
              escolhido={meio}
              aoEscolher={setMeio}
            />
          ) : null}
          {meios.includes('pix') ? (
            <OpcaoDeMeio
              valor="pix"
              nome="Pix Automático"
              descricao="Você autoriza de novo no app do banco, só para este vendedor."
              escolhido={meio}
              aoEscolher={setMeio}
            />
          ) : null}
        </fieldset>
      )}
    </TelaCentral>
  )
}
