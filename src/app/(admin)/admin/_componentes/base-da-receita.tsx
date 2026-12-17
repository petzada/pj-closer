// Cartão "Base da Receita" de /admin/motor (R6.6, mockup 10): mês em uso, última carga, total de
// empresas, telefones de contador removidos, as últimas cargas e a última falha. Embaixo, a chave
// que liga as empresas novas para os clientes (R7.9). Sem estado: recebe tudo pronto.
import { CheckIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import type { CargaNoPainel, BaseDaReceitaNoPainel } from '@shared/db/repos/admin/base-da-receita'
import { ChaveDaReceita } from './acoes'
import { numero, type Tom } from './formatos'
import { Nada, Tabela } from './tabela'

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

const diaEHora = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

/** `14/11 03:12`, no horário de Brasília (o mês da base já diz o ano). */
export function quandoCurto(instante: number | null | undefined): string {
  return instante == null ? '—' : diaEHora.format(instante).replace(',', '')
}

/** `2026-11` vira `nov/2026`. */
export function mesCurto(mes: string): string {
  const [ano, numeroDoMes] = mes.split('-').map(Number) as [number, number]
  return `${MESES[numeroDoMes - 1] ?? mes}/${ano}`
}

/** Selo do resultado de uma carga. Falha e recusa trazem o motivo gravado. */
export function resultadoDaCarga(carga: CargaNoPainel): { rotulo: string; tom: Tom } {
  switch (carga.resultado) {
    case 'ok':
      return { rotulo: 'Carregada', tom: 'sucesso' }
    case 'em_andamento':
      return { rotulo: 'Em andamento', tom: 'neutro' }
    case 'recusada':
      return { rotulo: carga.falha ? `Recusada: ${carga.falha}` : 'Recusada', tom: 'atencao' }
    case 'falhou':
      return { rotulo: carga.falha ? `Falhou: ${carga.falha}` : 'Falhou', tom: 'atencao' }
  }
}

/** Situação da base no cabeçalho do cartão, pela carga mais recente. */
function situacao(base: BaseDaReceitaNoPainel): { rotulo: string; tom: Tom } {
  const { ultima, emUso } = base
  if (!ultima) return { rotulo: 'Sem carga', tom: 'contorno' }
  if (ultima.resultado === 'em_andamento') return { rotulo: 'Carregando', tom: 'neutro' }
  if (ultima.resultado === 'ok') return { rotulo: 'Em dia', tom: 'sucesso' }
  return emUso
    ? { rotulo: 'Última carga falhou', tom: 'atencao' }
    : { rotulo: 'Nenhuma carga deu certo', tom: 'perigo' }
}

function Numero({ valor, rotulo }: { valor: string; rotulo: string }) {
  return (
    <div className="border-border bg-background min-w-0 rounded-xl border p-3.5 break-words">
      <b className="font-heading block text-xl leading-tight tabular-nums sm:text-2xl">{valor}</b>
      <span className="text-muted-foreground text-sm">{rotulo}</span>
    </div>
  )
}

const quantidade = (valor: number | null | undefined) => (valor == null ? '—' : numero(valor))

export function CartaoDaBaseDaReceita({
  base,
  ligada,
}: {
  base: BaseDaReceitaNoPainel
  /** A chave `receita_ligada`: as empresas novas aparecem para os clientes. */
  ligada: boolean
}) {
  const { emUso, ultimaFalha } = base
  const selo = situacao(base)
  return (
    <section
      aria-labelledby="base-da-receita"
      className="bg-card ring-foreground/10 mb-8 flex min-w-0 flex-col gap-5 rounded-xl p-4 ring-1 sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="base-da-receita" className="text-lg">
          Base da Receita (empresas recém-abertas)
        </h2>
        <Badge variant={selo.tom}>
          {selo.tom === 'sucesso' ? <CheckIcon aria-hidden /> : null}
          {selo.rotulo}
        </Badge>
      </div>

      {base.cargas.length === 0 ? (
        <Nada>
          Nenhuma carga da Receita ainda. A primeira entra na próxima checagem de madrugada.
        </Nada>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
            <Numero valor={emUso ? mesCurto(emUso.mes) : '—'} rotulo="Mês da base em uso" />
            <Numero valor={quandoCurto(emUso?.fimEm ?? emUso?.inicioEm)} rotulo="Última carga" />
            <Numero
              valor={quantidade(emUso?.totalDeEmpresas)}
              rotulo="Empresas (12 meses, ativas, com telefone)"
            />
            <Numero
              valor={quantidade(emUso?.telefonesDeContadorRemovidos)}
              rotulo="Telefones de contador removidos"
            />
          </div>

          <div>
            <p className="mb-2 font-semibold">Últimas cargas</p>
            <Tabela
              rotulo="Últimas cargas da base da Receita"
              primeiraFixa
              linhas={base.cargas}
              chave={(carga) => String(carga.id)}
              colunas={[
                { titulo: 'Mês da base', celula: (carga) => mesCurto(carga.mes) },
                { titulo: 'Quando', celula: (carga) => quandoCurto(carga.fimEm ?? carga.inicioEm) },
                {
                  titulo: 'Resultado',
                  celula: (carga) => {
                    const { rotulo, tom } = resultadoDaCarga(carga)
                    return (
                      <Badge variant={tom} className="whitespace-normal">
                        {rotulo}
                      </Badge>
                    )
                  },
                },
                {
                  titulo: 'Empresas',
                  aDireita: true,
                  celula: (carga) =>
                    carga.resultado === 'ok' ? quantidade(carga.totalDeEmpresas) : '—',
                },
              ]}
            />
          </div>

          {ultimaFalha ? (
            <p className="text-sm">
              <span className="font-semibold">Última falha</span> ({mesCurto(ultimaFalha.mes)},{' '}
              {quandoCurto(ultimaFalha.fimEm ?? ultimaFalha.inicioEm)}):{' '}
              {ultimaFalha.falha ?? 'sem motivo gravado'}
            </p>
          ) : null}
        </>
      )}

      <p className="text-muted-foreground text-[0.95rem]">
        A checagem roda todo dia de madrugada. Se a carga falhar ou vier com menos da metade das
        empresas do mês anterior, a base anterior continua valendo e o Telegram avisa.
      </p>

      <div className="border-border flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <p>
          <span className="font-semibold">Empresas novas para os clientes:</span>{' '}
          <Badge variant={ligada ? 'sucesso' : 'contorno'}>
            {ligada ? 'Ligadas' : 'Desligadas'}
          </Badge>
        </p>
        <ChaveDaReceita ligada={ligada} />
      </div>
    </section>
  )
}
