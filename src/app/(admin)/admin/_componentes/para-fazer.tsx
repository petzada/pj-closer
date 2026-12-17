// Tela "Para fazer" do painel do fundador (`design/telas/admin-novo.html`, quadros 01 a 10): a
// fila única do que pede ação, do mais antigo para o mais novo; embaixo, "Para acompanhar"
// recolhido e os quatro números do negócio (pagantes, MRR em destaque, churn do mês e números
// conectados). Recebe os dados prontos do `page.tsx`.
import type { ReactNode } from 'react'
import Link from 'next/link'
import { CheckIcon, ChevronRightIcon } from 'lucide-react'

import { NOME_DO_MOTIVO_SEM_ENVIO } from '@shared/assinatura/ativacao'
import type { OrigemDaDevolucaoDePix } from '@shared/contratos/devolucao'
import type { ParaAcompanhar, VisaoGeral } from '@shared/db/repos/admin/admin'
import type { FilaParaFazer, ItemDaFila } from '@shared/db/repos/admin/fila'
import { cn } from '@/lib/utils'
import { Atualizador } from './atualizador'
import { dia, haQuanto, numero, PAUSA, porcentagem, PROVEDOR, reais } from './formatos'
import { LinhaDaFila, type AcaoDaLinha, type LinhaDaFilaNaTela } from './linha-da-fila'
import { Cabeca, Selo, Sinal, Vazio } from './pecas'

/** A fila se relê sozinha a cada minuto. */
export const ATUALIZAR_A_FILA_MS = 60_000
/** Churn do mês acima disto fica em atenção (escolha do fundador, 10/12). */
export const LIMITE_DO_CHURN = 0.08

const WOOVI = 'https://app.woovi.com'

const ORIGEM: Record<OrigemDaDevolucaoDePix, string> = {
  desconto_de_permanencia: 'Desconto de permanência (30%)',
}

const hora = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
})

/** "dd/mm" no fuso de Brasília. */
function diaCurto(instante: number | null): string {
  return dia(instante).slice(0, 5)
}

function abrirConta(contaId: string | null): AcaoDaLinha[] {
  return contaId
    ? [
        {
          tipo: 'link',
          rotulo: 'Abrir conta',
          href: `/admin/contas/${encodeURIComponent(contaId)}`,
        },
      ]
    : []
}

/** A linha da tela para um item da fila. */
export function linhaDaTela(
  item: ItemDaFila,
  agora: number,
  enderecoDoWhatsmiau: string | null,
): LinhaDaFilaNaTela {
  const comum = { chave: item.chave, nome: item.conta ?? '', tempo: haQuanto(item.desde, agora) }
  switch (item.tipo) {
    case 'devolucao_de_pix': {
      const d = item.devolucao
      const valor = d.valorCentavos === null ? null : reais(d.valorCentavos)
      const jaDevolvi: AcaoDaLinha = {
        tipo: 'executar',
        rotulo: 'Já devolvi',
        verbo: 'Registrando…',
        execucao: { tipo: 'rota', caminho: '/api/admin/devolucoes-de-pix', corpo: { id: d.id } },
      }
      return {
        ...comum,
        nome: d.nome || d.email || '(conta)',
        selo: { rotulo: 'Devolução de Pix', tom: 'ouro' },
        contexto: `${ORIGEM[d.origem]}${valor ? ` · ${valor}` : ''}${d.pagoEm ? ` · Pix de ${diaCurto(d.pagoEm)}` : ''}`,
        acoes: [{ tipo: 'link', rotulo: 'Abrir na Woovi', href: WOOVI, externo: true }, jaDevolvi],
      }
    }
    case 'devolver_a_mao': {
      const r = item.reembolso
      return {
        ...comum,
        nome: r.conta ?? `Pagamento sem conta (${PROVEDOR[r.provedor]})`,
        selo: { rotulo: 'Devolver à mão', tom: 'ouro' },
        contexto: `${r.valorCentavos === null ? '' : `${reais(r.valorCentavos)} · `}${r.motivo} · ${r.idDaCobranca ?? r.idDoAviso}`,
        acoes: [
          ...abrirConta(r.contaId),
          {
            tipo: 'executar',
            rotulo: 'Já devolvi',
            verbo: 'Registrando…',
            execucao: { tipo: 'marca', linha: { tipo: 'devolver_a_mao', avisoId: r.id } },
          },
        ],
      }
    }
    case 'pix_nao_confirmado': {
      const p = item.pix
      return {
        ...comum,
        selo: { rotulo: 'Pix não confirmado', tom: 'ouro' },
        contexto: `Pix Automático de ${reais(p.precoCentavos)} criado em ${diaCurto(p.reservadaEm)} às ${hora.format(p.reservadaEm)}, sem confirmação da Woovi${p.vencida ? ' (reserva vencida)' : ''} · ${p.idDaRecorrencia}`,
        acoes: [
          { tipo: 'link', rotulo: 'Abrir na Woovi', href: WOOVI, externo: true },
          {
            tipo: 'executar',
            rotulo: 'Já conferi',
            verbo: 'Registrando…',
            execucao: {
              tipo: 'marca',
              linha: { tipo: 'pix_nao_confirmado', assinaturaId: p.assinaturaId },
            },
          },
        ],
      }
    }
    case 'pagante_sem_envio': {
      const p = item.pagante
      return {
        ...comum,
        selo: { rotulo: 'Pagante sem envio', tom: 'atencao' },
        contexto: `Paga desde ${diaCurto(p.primeiroPagoEm)}; ${NOME_DO_MOTIVO_SEM_ENVIO[p.motivo]}`,
        acoes: abrirConta(p.contaId),
      }
    }
    case 'aviso_do_provedor': {
      const a = item.avisos
      const avisos = a.quantidade === 1 ? '1 aviso' : `${numero(a.quantidade)} avisos`
      return {
        ...comum,
        nome: `${PROVEDOR[a.provedor]}${a.tipo ? ` · ${a.tipo}` : ''}`,
        selo: { rotulo: 'Aviso do provedor', tom: 'atencao' },
        contexto: `${avisos} ${a.problema === 'falhou' ? 'com falha' : 'parados'} desde ${diaCurto(a.desde)} às ${hora.format(a.desde)}`,
        acoes: [
          {
            tipo: 'executar',
            rotulo: 'Marcar como revisado',
            verbo: 'Marcando…',
            execucao: { tipo: 'rota', caminho: '/api/admin/avisos/revisados', corpo: {} },
          },
        ],
      }
    }
    case 'folga_do_whatsmiau': {
      const f = item.folga
      return {
        ...comum,
        nome: f.livres === 1 ? '1 conexão livre' : `${numero(f.livres)} conexões livres`,
        selo: { rotulo: 'Folga do WhatsMiau', tom: 'atencao' },
        contexto: `${numero(f.emUso)} de ${numero(f.contratadas)} em uso. Com menos de 5, quem assinar pode ficar sem conectar`,
        acoes: enderecoDoWhatsmiau
          ? [
              {
                tipo: 'link',
                rotulo: 'Abrir o WhatsMiau',
                href: enderecoDoWhatsmiau,
                externo: true,
              },
            ]
          : [],
      }
    }
    case 'suporte': {
      const s = item.suporte
      return {
        ...comum,
        tempo: null,
        nome:
          s.esperando === 1
            ? '1 conversa espera você'
            : `${numero(s.esperando)} conversas esperam você`,
        selo: { rotulo: 'Suporte', tom: 'escuro' },
        contexto: `A mais antiga ${haQuanto(s.maisAntigaDesde, agora)}`,
        acoes: [{ tipo: 'link', rotulo: 'Abrir', href: '/admin/suporte' }],
      }
    }
  }
}

function contagem(total: number, um: string, varios: string): string {
  return `${numero(total)} ${total === 1 ? um : varios}`
}

/** "Para acompanhar": nasce fechado; aberto, três grupos em linhas com o caminho para a conta. */
export function BlocoParaAcompanhar({
  acompanhar,
  agora,
}: {
  acompanhar: ParaAcompanhar
  agora: number
}) {
  const { numeros, pausas, buscas } = acompanhar
  const resumo = [
    contagem(numeros.total, 'número caído', 'números caídos'),
    contagem(pausas.total, 'número em pausa de proteção', 'números em pausa de proteção'),
    contagem(buscas.total, 'busca com verificação ruim', 'buscas com verificação ruim'),
  ].join(' · ')
  const grupos: {
    titulo: string
    total: number
    linhas: { chave: string; nome: string; estado: ReactNode; contaId: string }[]
  }[] = [
    {
      titulo: 'Números banidos ou caídos',
      total: numeros.total,
      linhas: numeros.itens.map((n) => ({
        chave: `n:${n.contaId}`,
        nome: n.conta,
        contaId: n.contaId,
        estado:
          n.estado === 'banida' ? (
            <Sinal cor="vermelho">Bloqueado desde {diaCurto(n.desde)}</Sinal>
          ) : (
            <Sinal cor="cinza">Desconectado {haQuanto(n.desde, agora)}</Sinal>
          ),
      })),
    },
    {
      titulo: 'Números em pausa de proteção',
      total: pausas.total,
      linhas: pausas.itens.map((p) => ({
        chave: `p:${p.vendedorId}`,
        nome: p.vendedor ? `${p.conta} · ${p.vendedor}` : p.conta,
        contaId: p.contaId,
        estado: (
          <Sinal cor="ambar">
            {p.fimPrevisto ? `Pausado até ${diaCurto(p.fimPrevisto)}` : PAUSA[p.motivo]}
          </Sinal>
        ),
      })),
    },
    {
      titulo: 'Buscas com verificação ruim',
      total: buscas.total,
      linhas: buscas.itens.map((b) => ({
        chave: `b:${b.id}`,
        nome: `${b.nicho} em ${b.cidade} · ${b.conta}`,
        contaId: b.contaId,
        estado: (
          <span>
            {b.numerosVerificados > 0
              ? `${porcentagem(b.resultadosAproveitaveis / b.numerosVerificados)} com WhatsApp`
              : 'Nenhum número verificado'}
          </span>
        ),
      })),
    },
  ]
  return (
    <details className="group bg-pedra rounded-[20px] px-[18px] open:pb-3.5">
      <summary className="flex h-[60px] cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden
          className="size-[22px] shrink-0 transition-transform group-open:rotate-90"
        />
        <b className="font-bold">Para acompanhar</b>
        <Selo tom="branco">{numero(acompanhar.total)}</Selo>
        <span className="text-muted-foreground min-w-0 truncate group-open:hidden max-md:hidden">
          {resumo}
        </span>
      </summary>
      {grupos.map((grupo) => (
        <section key={grupo.titulo} className="border-t pt-3 pb-1.5">
          <h2 className="mb-1 text-base font-bold">
            {grupo.titulo} · {numero(grupo.total)}
          </h2>
          {grupo.linhas.length === 0 ? (
            <p className="text-muted-foreground py-1.5">Nenhum agora.</p>
          ) : (
            <ul>
              {grupo.linhas.map((linha) => (
                <li
                  key={linha.chave}
                  className="grid items-center gap-x-4 gap-y-0.5 py-[7px] md:grid-cols-[minmax(0,1fr)_220px_110px]"
                >
                  <span className="truncate">{linha.nome}</span>
                  <span className="text-muted-foreground md:text-foreground">{linha.estado}</span>
                  <Link
                    href={`/admin/contas/${encodeURIComponent(linha.contaId)}`}
                    className="font-semibold underline md:text-right"
                  >
                    Abrir conta
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {grupo.total > grupo.linhas.length ? (
            <p className="text-muted-foreground text-sm">
              Mostrando {numero(grupo.linhas.length)} de {numero(grupo.total)}.
            </p>
          ) : null}
        </section>
      ))}
    </details>
  )
}

/** Os quatro números do negócio: pagantes, MRR (no bloco escuro), churn do mês e conectados. */
export function NumerosDoNegocio({ geral }: { geral: VisaoGeral }) {
  const { pagantes, churn, contas } = geral
  const churnAlto = churn.taxa !== null && churn.taxa > LIMITE_DO_CHURN
  const caixa = 'max-md:rounded-[20px] max-md:border max-md:p-4'
  return (
    <section
      aria-label="Números do negócio"
      className="grid grid-cols-2 gap-3 md:grid-cols-[1fr_1.25fr_1fr_1fr] md:gap-0"
    >
      <div className={cn(caixa, 'md:py-[18px] md:pr-[22px]')}>
        <p className="text-muted-foreground text-sm">Pagantes</p>
        <b className="mt-1 block text-[1.75rem] leading-tight font-extrabold md:text-[2.125rem]">
          {numero(pagantes.quantidade)}
        </b>
        <p className="text-muted-foreground">
          {contagem(pagantes.adicionais.quantidade, 'vendedor a mais', 'vendedores a mais')}
        </p>
      </div>
      <div className="bg-petroleo rounded-[26px] p-4 text-white md:p-[22px]">
        <p className="text-petroleo-apoio text-sm">MRR</p>
        <b className="mt-1 block text-[1.75rem] leading-tight font-extrabold whitespace-nowrap md:text-[2.75rem]">
          {reais(pagantes.mrrCentavos).replace(/,00$/, '')}
        </b>
        <p className="text-petroleo-apoio">{reais(geral.receitaDoMesCentavos)} entraram no mês</p>
      </div>
      <div className={cn(caixa, 'md:px-[22px] md:py-[18px]')}>
        <p className="text-muted-foreground text-sm">Churn do mês</p>
        <b
          className={cn(
            'mt-1 block text-[1.75rem] leading-tight font-extrabold md:text-[2.125rem]',
            churnAlto && 'text-atencao',
          )}
        >
          {porcentagem(churn.taxa)}
        </b>
        <p className="text-muted-foreground">{contagem(churn.saidas, 'saiu', 'saíram')}</p>
      </div>
      <div className={cn(caixa, 'md:border-l md:px-[22px] md:py-[18px]')}>
        <p className="text-muted-foreground text-sm">Números conectados</p>
        <b className="mt-1 block text-[1.75rem] leading-tight font-extrabold md:text-[2.125rem]">
          {numero(contas.comNumeroConectado)}
        </b>
        <p className="text-muted-foreground">de {numero(pagantes.quantidade)} pagantes</p>
      </div>
    </section>
  )
}

function subtitulo(total: number): string {
  return total === 1 ? '1 item' : `${numero(total)} itens, do mais antigo para o mais novo`
}

export function TelaParaFazer({
  fila,
  acompanhar,
  geral,
  agora,
  enderecoDoWhatsmiau,
}: {
  fila: FilaParaFazer
  acompanhar: ParaAcompanhar
  geral: VisaoGeral
  agora: number
  /** Endereço do WhatsMiau, para o botão da folga (sem ele, a linha não tem botão). */
  enderecoDoWhatsmiau: string | null
}) {
  const vazia = fila.itens.length === 0
  return (
    <>
      <Atualizador intervalo={ATUALIZAR_A_FILA_MS} />
      <Cabeca
        titulo="Para fazer"
        apoio={
          vazia ? `Conferido às ${hora.format(fila.conferidoEm)}` : subtitulo(fila.itens.length)
        }
      />
      {vazia ? (
        <div className="border-y pt-2 pb-9">
          <Vazio icone={CheckIcon} ok titulo="Nada para fazer agora">
            Quando uma devolução, uma denúncia ou uma conversa pedir você, aparece aqui.
          </Vazio>
        </div>
      ) : (
        <ul aria-label="Fila do que fazer" className="-mt-2 flex flex-col">
          {fila.itens.map((item) => (
            <LinhaDaFila key={item.chave} linha={linhaDaTela(item, agora, enderecoDoWhatsmiau)} />
          ))}
        </ul>
      )}
      <div className="max-md:hidden">
        <BlocoParaAcompanhar acompanhar={acompanhar} agora={agora} />
      </div>
      <NumerosDoNegocio geral={geral} />
    </>
  )
}
