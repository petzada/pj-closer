// Tela Números do painel do fundador (`design/telas/admin-novo.html`, quadros 25 a 30), só no
// computador: abas Receita, Funil (um só), Custo e E-mails. O período fica
// preso ao título; hoje só o funil tem período (os outros números são do mês, em Brasília).
import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChartColumnIcon } from 'lucide-react'

import { buttonVariants } from '@/components/ui/button'
import { OFERTAS_DE_RECUPERACAO } from '@shared/assinatura/recuperacao'
import type { RubricaDoCusto } from '@shared/custo/precos'
import type { VisaoGeral } from '@shared/db/repos/admin/admin'
import {
  NOME_DO_PERIODO_DO_FUNIL_UNICO,
  PERIODOS_DO_FUNIL_UNICO,
  type FunilUnico,
  type PeriodoDoFunilUnico,
} from '@shared/db/repos/admin/funil'
import type { ComparacaoDosGrupos } from '@shared/db/repos/admin/grupos'
import type { ResumoDaNovidade } from '@shared/db/repos/novidade-da-receita/novidade-da-receita'
import type { ResumoDaRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { cn } from '@/lib/utils'
import { numero, porcentagem, reais } from './formatos'
import { LIMITE_DO_CHURN } from './para-fazer'
import { Cabeca, Guias, Pilulas, Selo, SoNoComputador, Vazio } from './pecas'

export type AbaDeNumeros = 'receita' | 'funil' | 'custo' | 'emails'

const ABAS: { aba: AbaDeNumeros; rotulo: string; href: string }[] = [
  { aba: 'receita', rotulo: 'Receita', href: '/admin/numeros' },
  { aba: 'funil', rotulo: 'Funil', href: '/admin/numeros/funil' },
  { aba: 'custo', rotulo: 'Custo', href: '/admin/numeros/custo' },
  { aba: 'emails', rotulo: 'E-mails', href: '/admin/numeros/emails' },
]

const RUBRICA: Record<RubricaDoCusto, string> = {
  conexao: 'WhatsMiau',
  ia_haiku: 'IA (Haiku)',
  ia_deepseek_flash: 'IA (DeepSeek)',
  ia_deepseek_flash_pico: 'IA (DeepSeek no pico)',
  maps_text_search: 'Google Maps',
  transcricao: 'Transcrição de áudio',
}

const NOMES_DOS_MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]

/** `2026-12` vira "Dezembro de 2026". */
function nomeDoMes(mes: string): string {
  const [ano, m] = mes.split('-')
  const nome = NOMES_DOS_MESES[Number(m) - 1] ?? mes
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${ano}`
}

/** "R$ 18.412" (sem os centavos quando são zero). */
function reaisCurtos(centavos: number | null): string {
  return reais(centavos).replace(/,00$/, '')
}

export function TelaDeNumeros({
  aba,
  periodo,
  mes,
  children,
}: {
  aba: AbaDeNumeros
  /** Só no funil: o período escolhido. */
  periodo?: PeriodoDoFunilUnico
  /** Nas outras abas: o mês dos números (`AAAA-MM`). */
  mes?: string
  children: ReactNode
}) {
  return (
    <SoNoComputador>
      <Cabeca
        titulo="Números"
        direita={
          periodo ? (
            <Pilulas
              rotulo="Período"
              itens={PERIODOS_DO_FUNIL_UNICO.map((p) => ({
                href: `/admin/numeros/funil?periodo=${p}`,
                rotulo: NOME_DO_PERIODO_DO_FUNIL_UNICO[p],
                ativo: p === periodo,
              }))}
            />
          ) : mes ? (
            <Selo className="h-10 px-4 text-base">{nomeDoMes(mes)}</Selo>
          ) : null
        }
      />
      <Guias
        rotulo="Partes dos números"
        itens={ABAS.map((a) => ({ href: a.href, rotulo: a.rotulo, ativo: a.aba === aba }))}
      />
      <div className="mt-1.5">{children}</div>
    </SoNoComputador>
  )
}

function Figura({ rotulo, valor, apoio }: { rotulo: string; valor: ReactNode; apoio: ReactNode }) {
  return (
    <div className="border-l px-[18px]">
      <p className="text-muted-foreground text-sm">{rotulo}</p>
      <b className="mt-0.5 block text-[1.625rem] leading-tight font-extrabold whitespace-nowrap">
        {valor}
      </b>
      <div className="text-muted-foreground">{apoio}</div>
    </div>
  )
}

export function AbaReceita({ geral }: { geral: VisaoGeral }) {
  const { pagantes, churn } = geral
  const churnAlto = churn.taxa !== null && churn.taxa > LIMITE_DO_CHURN
  return (
    <div className="grid grid-cols-[340px_minmax(0,1fr)] items-start gap-5">
      <section className="bg-petroleo rounded-[26px] p-[26px] text-white">
        <p className="text-petroleo-apoio text-sm">MRR</p>
        <p className="mt-2 text-[3.25rem] leading-none font-extrabold tracking-[-0.02em] whitespace-nowrap">
          {reaisCurtos(pagantes.mrrCentavos)}
        </p>
        <p className="text-petroleo-apoio mt-3">
          Assinaturas que vão renovar (o anual por 12) e os vendedores a mais pagos
        </p>
      </section>
      <div className="grid grid-cols-3 gap-y-[26px]">
        <Figura
          rotulo="Pagantes"
          valor={numero(pagantes.quantidade)}
          apoio="contas com assinatura em dia"
        />
        <Figura
          rotulo="Receita do mês"
          valor={reaisCurtos(geral.receitaDoMesCentavos)}
          apoio="com os adicionais"
        />
        <Figura
          rotulo="Churn do mês"
          valor={<span className={cn(churnAlto && 'text-atencao')}>{porcentagem(churn.taxa)}</span>}
          apoio={
            churnAlto ? (
              <Selo tom="atencao">Acima de 8%</Selo>
            ) : (
              `${numero(churn.saidas)} de ${numero(churn.base)}`
            )
          }
        />
        <Figura
          rotulo="Receita perdida"
          valor={reaisCurtos(churn.perdidoCentavos)}
          apoio={churn.saidas === 1 ? '1 saiu' : `${numero(churn.saidas)} saíram`}
        />
        <Figura
          rotulo="Adicionais pagos"
          valor={numero(pagantes.adicionais.quantidade)}
          apoio={`${reais(pagantes.adicionais.mrrCentavos)} por mês`}
        />
        <Figura
          rotulo="Adicionais cancelados"
          valor={numero(churn.adicionaisCancelados)}
          apoio="no mês, à parte do churn"
        />
      </div>
    </div>
  )
}

export function AbaFunil({ funil }: { funil: FunilUnico }) {
  const [primeiro] = funil.passos
  const base = primeiro?.contas ?? 0
  if (base === 0) {
    const outro: PeriodoDoFunilUnico = funil.periodo === '30' ? 'tudo' : '30'
    return (
      <Vazio
        icone={ChartColumnIcon}
        titulo="Sem cadastros neste período"
        className="mt-10"
        acao={
          <Link
            href={`/admin/numeros/funil?periodo=${outro}`}
            className={buttonVariants({ variant: 'secondary', className: 'h-11' })}
          >
            Ver {NOME_DO_PERIODO_DO_FUNIL_UNICO[outro].toLowerCase()}
          </Link>
        }
      >
        Nenhuma conta foi criada em {NOME_DO_PERIODO_DO_FUNIL_UNICO[funil.periodo].toLowerCase()}.
      </Vazio>
    )
  }
  return (
    <>
      <ol aria-label="Funil do cadastro à primeira resposta" className="flex flex-col">
        {funil.passos.map((passo, i) => {
          const maior = passo.passo === funil.maiorQueda
          return (
            <li key={passo.passo}>
              {i > 0 && passo.queda !== null ? (
                <div className="grid h-[34px] grid-cols-[230px_minmax(0,1fr)_70px] items-center gap-[18px]">
                  <span className="col-start-2 justify-self-start">
                    <Selo tom={maior ? 'atencao' : 'neutro'}>
                      {maior ? 'Maior queda · ' : ''}
                      {Math.round(passo.queda * 100)}% a menos
                    </Selo>
                  </span>
                </div>
              ) : null}
              <div className="grid h-12 grid-cols-[230px_minmax(0,1fr)_70px] items-center gap-[18px]">
                <span className="font-semibold">{passo.nome}</span>
                <div className="h-9">
                  <div
                    className={cn('h-9 rounded-[10px]', maior ? 'bg-atencao' : 'bg-petroleo')}
                    style={{ width: `${(passo.contas / base) * 100}%` }}
                  />
                </div>
                <b className="text-right text-xl font-extrabold">{numero(passo.contas)}</b>
              </div>
            </li>
          )
        })}
      </ol>
      {funil.deCada100 !== null ? (
        <p className="text-muted-foreground mt-5">
          De cada 100 cadastros, {numero(funil.deCada100)} chegam à primeira resposta.
        </p>
      ) : null}
    </>
  )
}

export function AbaCusto({
  comparacao,
  receitaDoMesCentavos,
  cambio,
}: {
  comparacao: ComparacaoDosGrupos
  receitaDoMesCentavos: number
  /** O formulário do câmbio, embaixo. */
  cambio: ReactNode
}) {
  const { custoDoMes, assinantes } = comparacao
  const rubricas = (Object.keys(RUBRICA) as RubricaDoCusto[])
    .map((rubrica) => ({ rubrica, centavos: custoDoMes.porRubrica[rubrica] ?? 0 }))
    .filter((r) => r.centavos > 0)
    .sort((a, b) => b.centavos - a.centavos)
  const maior = rubricas[0]?.centavos ?? 0
  const linhas: [string, ReactNode][] = [
    ['Pagantes', numero(assinantes.pagantes)],
    ['Cancelaram', numero(assinantes.cancelamentos)],
    ['Renovaram no 2º mês', porcentagem(assinantes.renovacao.taxa)],
    ['Custo por conta', reais(assinantes.mes.custoMedioCentavos)],
  ]
  return (
    <div className="flex flex-col gap-[22px]">
      <div className="grid grid-cols-[300px_minmax(0,1fr)] gap-11">
        <div className="flex flex-col gap-[22px]">
          <div>
            <p className="text-muted-foreground text-sm">Custo do mês</p>
            <p className="text-[2.75rem] leading-tight font-extrabold">
              {reais(custoDoMes.totalCentavos)}
            </p>
            <p className="text-muted-foreground">
              {receitaDoMesCentavos > 0
                ? `${porcentagem(custoDoMes.totalCentavos / receitaDoMesCentavos)} da receita do mês`
                : 'Sem receita no mês'}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground text-sm">De quem não pagou</p>
            <p className="text-[1.875rem] leading-tight font-extrabold">
              {reais(custoDoMes.deQuemNaoPagouCentavos)}
            </p>
            <p className="text-muted-foreground">contas sem período pago no mês</p>
          </div>
        </div>
        <div>
          <h2 className="text-lg font-bold">Por rubrica</h2>
          {rubricas.length === 0 ? (
            <p className="text-muted-foreground mt-2">Nenhum custo medido neste mês.</p>
          ) : (
            <ul className="mt-2">
              {rubricas.map((r) => (
                <li
                  key={r.rubrica}
                  className="grid grid-cols-[170px_minmax(0,1fr)_120px] items-center gap-4 py-[9px]"
                >
                  <span>{RUBRICA[r.rubrica]}</span>
                  <div>
                    <div
                      className="bg-petroleo h-3 rounded-full"
                      style={{ width: `${maior > 0 ? (r.centavos / maior) * 100 : 0}%` }}
                    />
                  </div>
                  <b className="text-right font-bold">{reais(r.centavos)}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div>
        <h2 className="text-lg font-bold">Assinantes</h2>
        <div role="table" aria-label="Assinantes" className="mt-1.5">
          {linhas.map(([rotulo, valor]) => (
            <div
              key={rotulo}
              role="row"
              className="grid grid-cols-[minmax(0,1fr)_150px] items-center gap-4 border-b py-[11px]"
            >
              <span role="cell">{rotulo}</span>
              <b role="cell" className="font-bold">
                {valor}
              </b>
            </div>
          ))}
        </div>
        {comparacao.cortado ? (
          <p className="text-atencao mt-2">
            Alguma consulta bateu no teto de linhas: os números podem estar incompletos.
          </p>
        ) : null}
      </div>
      <div className="max-w-xl">{cambio}</div>
    </div>
  )
}

function Par({ rotulo, valor, topo = false }: { rotulo: string; valor: string; topo?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between border-b py-[11px]', topo && 'mt-2.5')}>
      <span>{rotulo}</span>
      <b className={cn('font-extrabold', topo ? 'text-[2.5rem] leading-tight' : 'text-[1.375rem]')}>
        {valor}
      </b>
    </div>
  )
}

export function AbaEmails({
  recuperacao,
  novidade,
}: {
  recuperacao: ResumoDaRecuperacao
  novidade: ResumoDaNovidade
}) {
  const secao = 'border-l px-7 first:border-l-0 first:pl-0'
  return (
    <div className="grid grid-cols-2">
      <section className={secao}>
        <h2 className="text-lg font-bold">Recuperação</h2>
        <p className="text-muted-foreground">
          Oferta única de {OFERTAS_DE_RECUPERACAO[0].percentual}%{' '}
          {recuperacao.ligada ? '' : '(desligada)'}
        </p>
        <Par topo rotulo="Conversão" valor={porcentagem(recuperacao.conversao)} />
        <Par rotulo="Enviados" valor={numero(recuperacao.emailsEnviados)} />
        <Par rotulo="Pagaram" valor={numero(recuperacao.pagas)} />
        <Par rotulo="Seguem assinando" valor={numero(recuperacao.ativas)} />
      </section>
      <section className={secao}>
        <h2 className="text-lg font-bold">Novidade da Receita</h2>
        <p className="text-muted-foreground">
          {novidade.ligada ? 'Ligada' : 'Desligada'} · {numero(novidade.naFila)} na fila
        </p>
        <Par
          topo
          rotulo="Taxa de abertura"
          valor={novidade.enviados > 0 ? porcentagem(novidade.abertos / novidade.enviados) : '—'}
        />
        <Par rotulo="Enviados" valor={numero(novidade.enviados)} />
        <Par rotulo="Abertos" valor={numero(novidade.abertos)} />
        <Par rotulo="Clicados" valor={numero(novidade.clicados)} />
      </section>
    </div>
  )
}
