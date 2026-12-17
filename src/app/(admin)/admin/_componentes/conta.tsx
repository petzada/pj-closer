// Tela de uma conta no painel do fundador (`design/telas/admin-novo.html`, quadros 14 a 18): o
// resumo curto no topo (nome, e-mail, quatro dados) com o botão "Ações", e o resto em abas:
// Cobrança, Vendedores, Campanhas, Origem e Histórico. No celular, só o resumo e "Ações".
import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronLeftIcon, MegaphoneIcon, MapPinIcon, UsersIcon } from 'lucide-react'

import { buttonVariants } from '@/components/ui/button'
import type { AcaoNoHistorico } from '@shared/db/repos/admin/acoes'
import type { DetalheDaConta, VendedorNoPainel } from '@shared/db/repos/admin/admin'
import { cn } from '@/lib/utils'
import type { AlvoDoReembolso } from './acoes'
import { quandoCurto, sinalDoNumero, SelosDaConta } from './contas'
import {
  ASSINATURA,
  CAMPANHA,
  dia,
  MEIO,
  numero,
  PAGAMENTO,
  PAUSA,
  plano,
  quando,
  reais,
  telefone,
  valorDoPagamento,
  type Tom,
} from './formatos'
import { ListaDoHistorico } from './historico'
import { MenuDeAcoes, type AcoesDaConta } from './menu-de-acoes'
import { Guias, Selo, Sinal, Vazio, type TomDoSelo } from './pecas'

export const ABAS_DA_CONTA = ['cobranca', 'vendedores', 'campanhas', 'origem', 'historico'] as const
export type AbaDaConta = (typeof ABAS_DA_CONTA)[number]

const ROTULO_DA_ABA: Record<AbaDaConta, string> = {
  cobranca: 'Cobrança',
  vendedores: 'Vendedores',
  campanhas: 'Campanhas',
  origem: 'Origem',
  historico: 'Histórico',
}

function tomDoSelo(tom: Tom): TomDoSelo {
  return tom === 'contorno' ? 'neutro' : tom
}

function diaCurto(instante: number | null): string {
  return dia(instante).slice(0, 5)
}

/** "R$ 37,00 pagos em 06/11/2026, no Cartão". */
function pagoComo(valorCentavos: number, pagoEm: number | null, meio: string): string {
  return `${reais(valorCentavos)} pagos${pagoEm ? ` em ${dia(pagoEm)}` : ''}, no ${MEIO[meio] ?? meio}`
}

/** O que o menu "Ações" oferece agora, com as mesmas condições da ficha de antes. */
export function acoesDaConta(detalhe: DetalheDaConta, agora: number): AcoesDaConta {
  const { conta, cobranca, vagas } = detalhe
  const doFundador = conta.papel === 'fundador'
  const vendedores = detalhe.vendedores.filter(
    (v) => v.papel === 'principal' || v.adicional?.ocupaVaga || v.apagadoEm === null,
  )
  const ultimoPago = cobranca.pagamentos.find((pagamento) => pagamento.estado === 'pago')
  const alvos: AlvoDoReembolso[] = [
    ...(ultimoPago
      ? [
          {
            adicionalId: null,
            titulo: 'Assinatura',
            descricao: pagoComo(ultimoPago.valorCentavos, ultimoPago.pagoEm, ultimoPago.meio),
            valor: reais(ultimoPago.valorCentavos),
            parcelas: ultimoPago.parcelas,
          },
        ]
      : []),
    ...vendedores.flatMap((v) => {
      const vaga = v.adicional
      if (!vaga) return []
      const pago = vaga.ultimoPagamento
      return [
        {
          adicionalId: vaga.id,
          titulo: `Vendedor "${v.nome}"`,
          descricao: pago
            ? pagoComo(pago.valorCentavos, pago.pagoEm, pago.meio)
            : vaga.origem === 'liberada'
              ? 'Vaga liberada: não tem pagamento para devolver'
              : 'Sem pagamento para devolver',
          valor: pago ? reais(pago.valorCentavos) : null,
        },
      ]
    }),
  ]
  const isenta = conta.assinatura === 'isenta'
  return {
    contaId: conta.contaId,
    nome: conta.nome,
    pausa: conta.pausa,
    trial:
      !doFundador && !isenta && !['ativa', 'em_tentativa'].includes(conta.assinatura)
        ? { trialAte: cobranca.trialAte, agora }
        : null,
    isencao:
      !doFundador &&
      (isenta ||
        !(
          cobranca.iniciadaEm &&
          ['ativa', 'em_tentativa', 'vencida_leitura'].includes(conta.assinatura)
        ))
        ? { isenta, pedidoQueVolta: cobranca.pedidoQueVoltaSemAIsencao }
        : null,
    teste: doFundador ? null : conta.teste,
    podeLiberarVaga: vagas.teto - vagas.ocupadas > 0,
    vagasLiberadas: vendedores.flatMap((v) =>
      v.adicional?.origem === 'liberada' && v.adicional.ocupaVaga
        ? [{ adicionalId: v.adicional.id, nome: v.nome }]
        : [],
    ),
    alvosDoReembolso: doFundador ? [] : alvos,
  }
}

function Dado({ rotulo, valor, apoio }: { rotulo: string; valor: ReactNode; apoio: ReactNode }) {
  return (
    <div className="min-w-0 py-0.5 lg:px-[22px] lg:first:pl-0 lg:[&+&]:border-l">
      <p className="text-muted-foreground text-sm">{rotulo}</p>
      <b className="mt-0.5 block truncate text-lg font-bold">{valor}</b>
      <p className="text-muted-foreground truncate">{apoio}</p>
    </div>
  )
}

function Resumo({ detalhe, agora }: { detalhe: DetalheDaConta; agora: number }) {
  const { conta, cobranca, saude, numero: conexao } = detalhe
  const sinal = sinalDoNumero(conta)
  const pagos = cobranca.pagamentos.filter((p) => p.estado === 'pago' || p.estado === 'reembolsado')
  const assinatura =
    cobranca.situacao === 'ativa' && cobranca.periodoAte
      ? `Em dia até ${diaCurto(cobranca.periodoAte)}`
      : ASSINATURA[cobranca.situacao].rotulo
  const ultima = quandoCurto(conta.ultimaAtividadeEm, agora)
  return (
    <>
      <Link
        href="/admin/contas"
        className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 font-semibold"
      >
        <ChevronLeftIcon aria-hidden className="size-[18px]" />
        Contas
      </Link>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="flex min-w-0 items-center gap-2 text-[1.625rem] leading-tight font-bold tracking-[-0.01em]">
            <span className="truncate">{conta.nome}</span>
          </h1>
          <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 break-all">
            {conta.email}
            <SelosDaConta conta={conta} />
          </p>
        </div>
        <MenuDeAcoes acoes={acoesDaConta(detalhe, agora)} />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-0">
        <Dado
          rotulo="Assinatura"
          valor={assinatura}
          apoio={
            [
              cobranca.plano ? plano(cobranca.plano) : null,
              cobranca.meio ? (MEIO[cobranca.meio] ?? cobranca.meio) : null,
            ]
              .filter(Boolean)
              .join(' · ') || '—'
          }
        />
        <Dado
          rotulo="Número"
          valor={<Sinal cor={sinal.cor}>{sinal.rotulo}</Sinal>}
          apoio={
            saude.pausa
              ? `${PAUSA[saude.pausa.motivo]}${saude.pausa.fimPrevisto ? ` até ${diaCurto(saude.pausa.fimPrevisto)}` : ''}`
              : telefone(conexao?.numero ?? null)
          }
        />
        <Dado
          rotulo="Última atividade"
          valor={ultima.charAt(0).toUpperCase() + ultima.slice(1)}
          apoio={`${numero(saude.semana.abordagens)} envios em 7 dias`}
        />
        <Dado
          rotulo="Cliente desde"
          valor={dia(conta.criadoEm)}
          apoio={pagos.length === 1 ? '1 pagamento' : `${numero(pagos.length)} pagamentos`}
        />
      </div>
    </>
  )
}

const LINHA = 'grid items-center gap-4 border-b py-[13px]'

function AbaCobranca({ detalhe }: { detalhe: DetalheDaConta }) {
  const linhas = [
    ...detalhe.cobranca.pagamentos.map((p) => ({
      id: p.id,
      criadoEm: p.criadoEm,
      oque: `Assinatura · ${p.ciclo === 'anual' ? 'anual' : 'mensal'}`,
      meio: MEIO[p.meio] ?? p.meio,
      valor: valorDoPagamento(p),
      estado: p.estado,
    })),
    ...detalhe.pagamentosDeAdicionais.map((p) => ({
      id: p.id,
      criadoEm: p.criadoEm,
      oque: `Vendedor adicional · ${p.vendedor.nome}${p.vendedor.apagado ? ' (apagado)' : ''}`,
      meio: MEIO[p.meio] ?? p.meio,
      valor: reais(p.valorCentavos),
      estado: p.estado,
    })),
  ].sort((a, b) => b.criadoEm - a.criadoEm)
  if (linhas.length === 0) {
    return (
      <Vazio icone={UsersIcon} titulo="Sem pagamentos">
        Esta conta nunca pagou.
      </Vazio>
    )
  }
  const colunas = 'grid-cols-[110px_minmax(0,1fr)_130px_120px_110px]'
  return (
    <div role="table" aria-label="Pagamentos da conta">
      <div
        role="row"
        className={cn(LINHA, colunas, 'text-muted-foreground pt-0 text-sm font-semibold')}
      >
        <span role="columnheader">Data</span>
        <span role="columnheader">O quê</span>
        <span role="columnheader">Meio</span>
        <span role="columnheader" className="text-right">
          Valor
        </span>
        <span role="columnheader" className="sr-only">
          Situação
        </span>
      </div>
      {linhas.map((l) => {
        const estado = PAGAMENTO[l.estado] ?? { rotulo: l.estado, tom: 'neutro' as const }
        return (
          <div key={l.id} role="row" className={cn(LINHA, colunas)}>
            <span role="cell">{quando(l.criadoEm).slice(0, 5)}</span>
            <span role="cell" className="truncate">
              {l.oque}
            </span>
            <span role="cell" className="text-muted-foreground">
              {l.meio}
            </span>
            <span role="cell" className="text-right font-bold whitespace-nowrap">
              {l.valor}
            </span>
            <span role="cell" className="text-right">
              <Selo tom={tomDoSelo(estado.tom)}>{estado.rotulo}</Selo>
            </span>
          </div>
        )
      })}
    </div>
  )
}

function situacaoDaVaga(v: VendedorNoPainel): string {
  const vaga = v.adicional
  if (!vaga) return 'Vem com a assinatura'
  if (vaga.origem === 'liberada') return `Liberada por você em ${diaCurto(vaga.criadoEm)}`
  if (vaga.estado === 'pendente') return 'Aguardando pagamento'
  if (vaga.estado === 'em_tentativa') return 'Cobrança recusada'
  if (vaga.estado === 'encerrado') return 'Encerrado'
  if (vaga.canceladoEm !== null) {
    return vaga.periodoAte ? `Cancelado; funciona até ${diaCurto(vaga.periodoAte)}` : 'Cancelado'
  }
  return `${reais(vaga.precoCentavos)} por mês${vaga.proximaCobrancaEm ? ` · próxima em ${diaCurto(vaga.proximaCobrancaEm)}` : ''}`
}

function AbaVendedores({ detalhe }: { detalhe: DetalheDaConta }) {
  const adicionais = detalhe.vendedores.filter(
    (v) => v.papel !== 'principal' && (v.adicional?.ocupaVaga || v.apagadoEm === null),
  )
  if (adicionais.length === 0) {
    return (
      <Vazio icone={UsersIcon} titulo="Sem vendedores adicionais">
        Esta conta usa só o vendedor da assinatura.
      </Vazio>
    )
  }
  const { vagas } = detalhe
  return (
    <>
      <p className="text-muted-foreground">
        {numero(1 + vagas.ocupadas)} de {numero(1 + vagas.teto)} vendedores em vigor
        {vagas.pagos > 0 ? ` · ${reais(vagas.mensalCentavos)} por mês nos pagos` : ''}
      </p>
      <ul className="border-t">
        {adicionais.map((v) => {
          const estado = v.numero?.estado ?? null
          return (
            <li
              key={v.id}
              className={cn(LINHA, 'grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.4fr)]')}
            >
              <div className="min-w-0">
                <p className="truncate font-bold">{v.nome}</p>
                <p className="text-muted-foreground truncate">
                  {telefone(v.numero?.numero ?? null)}
                </p>
              </div>
              <Sinal
                cor={estado === 'conectada' ? 'verde' : estado === 'banida' ? 'vermelho' : 'cinza'}
              >
                {estado === 'conectada'
                  ? 'Conectado'
                  : estado === 'banida'
                    ? 'Bloqueado'
                    : estado === 'desconectada'
                      ? 'Desconectado'
                      : 'Sem número'}
              </Sinal>
              <span className="text-muted-foreground truncate">{situacaoDaVaga(v)}</span>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function AbaCampanhas({ detalhe }: { detalhe: DetalheDaConta }) {
  const { campanhas, conversas } = detalhe
  if (campanhas.length === 0) {
    return (
      <Vazio icone={MegaphoneIcon} titulo="Sem campanhas">
        Esta conta ainda não criou campanha.
      </Vazio>
    )
  }
  return (
    <>
      <p className="text-muted-foreground">
        {numero(conversas.total)} conversas no total ({numero(conversas.externas)} que o PJ Closer
        não abordou). Só as contagens: o conteúdo não aparece aqui.
      </p>
      <ul className="border-t">
        {campanhas.map((c) => (
          <li
            key={c.id}
            className={cn(LINHA, 'grid-cols-[minmax(0,1.6fr)_auto_minmax(0,1.2fr)_90px]')}
          >
            <span className="truncate font-bold">{c.nome}</span>
            <Selo tom={tomDoSelo(CAMPANHA[c.estado].tom)}>{CAMPANHA[c.estado].rotulo}</Selo>
            <span className="text-muted-foreground truncate">
              {numero(c.andamento.abordados)} abordados · {numero(c.andamento.responderam)}{' '}
              responderam · {numero(c.andamento.naFila)} na fila
            </span>
            <span className="text-muted-foreground text-right">{diaCurto(c.criadoEm)}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

function AbaOrigem({ detalhe }: { detalhe: DetalheDaConta }) {
  const origem = detalhe.conta.origem
  if (!origem) {
    return (
      <Vazio icone={MapPinIcon} titulo="Sem origem gravada">
        A conta chegou sem marca de anúncio ou foi criada antes de a origem ser gravada.
      </Vazio>
    )
  }
  const pares: [string, string | null][] = [
    ['Fonte', origem.fonte],
    ['Meio', origem.meio],
    ['Campanha', origem.campanha],
    ['Conteúdo', origem.conteudo],
    ['Termo', origem.termo],
    ['Página de entrada', origem.paginaDeEntrada ?? null],
    ['Veio de', origem.referencia],
    ['Primeira visita', quando(origem.visitaEm)],
  ]
  return (
    <dl className="max-w-2xl border-t">
      {pares.map(([rotulo, valor]) => (
        <div key={rotulo} className="flex justify-between gap-4 border-b py-[11px]">
          <dt className="text-muted-foreground">{rotulo}</dt>
          <dd className="text-right font-semibold break-all">{valor ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

export function TelaDaConta({
  detalhe,
  acoes,
  aba,
  agora,
}: {
  detalhe: DetalheDaConta
  /** Ações do painel sobre esta conta, da mais recente para a mais antiga. */
  acoes: AcaoNoHistorico[]
  aba: AbaDaConta
  agora: number
}) {
  const href = `/admin/contas/${encodeURIComponent(detalhe.conta.contaId)}`
  return (
    <>
      <Resumo detalhe={detalhe} agora={agora} />
      {/* No celular, só o resumo e "Ações". */}
      <div className="flex flex-col gap-[22px] max-lg:hidden">
        <Guias
          rotulo="Partes da conta"
          itens={ABAS_DA_CONTA.map((a) => ({
            href: a === 'cobranca' ? href : `${href}?aba=${a}`,
            rotulo: ROTULO_DA_ABA[a],
            ativo: a === aba,
          }))}
        />
        {aba === 'cobranca' ? <AbaCobranca detalhe={detalhe} /> : null}
        {aba === 'vendedores' ? <AbaVendedores detalhe={detalhe} /> : null}
        {aba === 'campanhas' ? <AbaCampanhas detalhe={detalhe} /> : null}
        {aba === 'origem' ? <AbaOrigem detalhe={detalhe} /> : null}
        {aba === 'historico' ? (
          <ListaDoHistorico acoes={acoes} semAlvo vazio="Nenhuma ação do painel nesta conta." />
        ) : null}
      </div>
    </>
  )
}

/** Endereço de conta apagada ou errado (quadro 18). */
export function ContaInexistente() {
  return (
    <Vazio
      icone={UsersIcon}
      titulo="Esta conta não existe mais"
      className="mt-20"
      acao={
        <Link href="/admin/contas" className={buttonVariants()}>
          Voltar para Contas
        </Link>
      }
    >
      Ela pode ter sido apagada, ou o endereço está errado.
    </Vazio>
  )
}
