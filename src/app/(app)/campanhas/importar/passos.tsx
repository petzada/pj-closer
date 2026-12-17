'use client'

// Os três primeiros passos de importar planilha: escolher o arquivo, dizer qual coluna é o quê e
// conferir o que entra e o que fica de fora (mockup em docs/telas/melhorias-feedback/importar-planilha).
import { useId, useRef, useState, type DragEvent } from 'react'
import Link from 'next/link'
import { ChevronDownIcon, FileSpreadsheetIcon, TriangleAlertIcon, UploadIcon } from 'lucide-react'
import {
  COLUNAS_DA_IMPORTACAO,
  COLUNAS_OBRIGATORIAS_DA_IMPORTACAO,
  EXTENSOES_DA_PLANILHA,
  type ColunaDaImportacao,
} from '@shared/contratos/planilha'
import { formatarTelefone } from '@shared/places/telefone'
import type { SituacaoDaImportacao } from '@/app/api/importacao/tratadores'
import { plural } from '@/app/(app)/buscar/selecao'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, NumeroDeDestaque } from '@/components/base/blocos'
import { EstadoVazio } from '@/components/base/estados'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import {
  contarPorMotivo,
  empresasNaPlanilha,
  exemplosDaColuna,
  nomesDasColunas,
  TEXTO_DO_MOTIVO,
  type Conferencia,
  type LinhaDeFora,
  type MapaDeColunas,
} from './colunas'
import { ErroDeLeitura, lerArquivo, type MotivoDaLeitura, type PlanilhaLida } from './leitura'

const milhar = (numero: number) => numero.toLocaleString('pt-BR')

/** Rota de contratar mais um vendedor (a saída da fila de importadas cheia). */
const ROTA_DE_CONTRATAR = '/vendedores/contratar'

// ---------------------------------------------------------------------------------------------
// Passo 1: o arquivo
// ---------------------------------------------------------------------------------------------

type Recusa = { motivo: MotivoDaLeitura } | { motivo: 'muitas'; empresas: number }

function textoDaRecusa(recusa: Recusa, maximo: number): { titulo: string; texto: string } {
  switch (recusa.motivo) {
    case 'tipo':
      return {
        titulo: 'Este arquivo não é uma planilha .csv ou .xlsx',
        texto:
          'No Excel ou no Google Planilhas, salve a lista como .xlsx ou .csv e escolha de novo.',
      }
    case 'grande_demais':
      return {
        titulo: 'Este arquivo é grande demais',
        texto: `O limite é de 5 MB. Deixe na planilha só a lista de empresas (até ${maximo} por planilha) e escolha de novo.`,
      }
    case 'vazia':
      return {
        titulo: 'Esta planilha está vazia',
        texto: 'Ela precisa de pelo menos uma linha com o nome e o telefone de uma empresa.',
      }
    case 'muitas':
      return {
        titulo: `Esta planilha tem ${milhar(recusa.empresas)} empresas`,
        texto: `O limite é de ${maximo} por planilha. Divida em planilhas menores e importe uma de cada vez.`,
      }
    default:
      return {
        titulo: 'Não conseguimos ler este arquivo',
        texto:
          'Abra a planilha, salve de novo como .xlsx ou .csv e tente outra vez. Planilha com senha não abre aqui.',
      }
  }
}

/**
 * O recado da fila de importadas cheia (ou quase), com as saídas. O limite é por conta: outro
 * vendedor não aumenta o limite, só faz a fila andar mais rápido.
 */
export function RecadoDaFila({
  situacao,
  prontas,
  recusada = false,
  aoTrocarArquivo,
}: {
  situacao: Pick<SituacaoDaImportacao, 'cabem' | 'esperando' | 'maximoEsperando'>
  /** Quantas a planilha quer pôr (na conferência). Sem ela, o recado é o do primeiro passo. */
  prontas?: number
  /**
   * O servidor recusou a importação por passar do limite. Sem isso, na conferência o recado só
   * avisa: o servidor ainda tira as que já estão na conta antes de contar.
   */
  recusada?: boolean
  aoTrocarArquivo?: () => void
}) {
  const { cabem, esperando, maximoEsperando } = situacao
  const trocar = aoTrocarArquivo ? (
    <Button variant="branco" onClick={aoTrocarArquivo}>
      Escolher outro arquivo
    </Button>
  ) : null
  if (cabem === 0) {
    return (
      <AvisoFixo
        tom="atencao"
        titulo="Sua fila de importadas está cheia"
        acao={
          <>
            <Link
              href="/campanhas?origem=planilha"
              className={buttonVariants({ variant: 'branco' })}
            >
              Ver campanhas
            </Link>
            <Link href={ROTA_DE_CONTRATAR} className={buttonVariants({ variant: 'branco' })}>
              Contratar outro vendedor
            </Link>
          </>
        }
      >
        Você já tem {milhar(esperando)} empresas importadas esperando a primeira mensagem, e o
        limite da conta é {milhar(maximoEsperando)}. Espere a fila andar: com outro vendedor, ela
        anda mais rápido.
      </AvisoFixo>
    )
  }
  if (prontas === undefined) {
    return (
      <AvisoFixo
        tom="info"
        titulo={`${cabem === 1 ? 'Cabe' : 'Cabem'} mais ${plural(cabem, 'empresa', 'empresas')} agora`}
      >
        Você já tem {milhar(esperando)} importadas esperando a primeira mensagem, e o limite da
        conta é {milhar(maximoEsperando)}.
      </AvisoFixo>
    )
  }
  if (!recusada) {
    return (
      <AvisoFixo tom="atencao" titulo="Talvez não caibam todas" acao={trocar}>
        Agora {cabem === 1 ? 'cabe' : 'cabem'} mais {plural(cabem, 'importada', 'importadas')} na
        fila (o limite da conta é {milhar(maximoEsperando)}). Na hora de importar, o PJ Closer tira
        as que você já tem na conta; se ainda passar do limite, a planilha não entra e você escolhe
        uma menor.
      </AvisoFixo>
    )
  }
  return (
    <AvisoFixo
      tom="atencao"
      titulo={`Só ${cabem === 1 ? 'cabe' : 'cabem'} ${milhar(cabem)} agora`}
      acao={trocar}
    >
      Você já tem {milhar(esperando)} empresas importadas esperando a primeira mensagem, e o limite
      da conta é {milhar(maximoEsperando)}. Importe uma planilha menor ou espere a fila andar.
    </AvisoFixo>
  )
}

export function PassoDoArquivo({
  situacao,
  aoLer,
}: {
  situacao: SituacaoDaImportacao
  /**
   * Recebe a planilha lida e devolve quantas empresas ela tem. Com zero ou acima do limite, a tela
   * fica neste passo e explica; senão, quem chamou já seguiu para as colunas.
   */
  aoLer: (planilha: PlanilhaLida) => number
}) {
  const campo = useRef<HTMLInputElement>(null)
  const [lendo, setLendo] = useState(false)
  const [recusa, setRecusa] = useState<Recusa | null>(null)
  const [sobre, setSobre] = useState(false)
  const maximo = situacao.maximoPorPlanilha

  async function ler(arquivo: File | undefined) {
    if (!arquivo || lendo) return
    setLendo(true)
    setRecusa(null)
    try {
      const empresas = aoLer(await lerArquivo(arquivo))
      if (empresas === 0) setRecusa({ motivo: 'vazia' })
      else if (empresas > maximo) setRecusa({ motivo: 'muitas', empresas })
    } catch (erro) {
      setRecusa({ motivo: erro instanceof ErroDeLeitura ? erro.motivo : 'ilegivel' })
    } finally {
      setLendo(false)
      // O mesmo arquivo, corrigido e salvo de novo, precisa disparar a escolha outra vez.
      if (campo.current) campo.current.value = ''
    }
  }

  function aoSoltar(evento: DragEvent) {
    evento.preventDefault()
    setSobre(false)
    void ler(evento.dataTransfer.files[0])
  }

  const dita = recusa ? textoDaRecusa(recusa, maximo) : null

  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground -mt-2 leading-snug">
        Traga a sua lista de empresas. Ela vira uma campanha, e o PJ Closer puxa conversa com cada
        uma, no ritmo do dia.
      </p>

      {situacao.cabem === 0 ? (
        <RecadoDaFila situacao={situacao} />
      ) : (
        <>
          <div
            onDragOver={(evento) => {
              evento.preventDefault()
              setSobre(true)
            }}
            onDragLeave={() => setSobre(false)}
            onDrop={aoSoltar}
            className={cardVariants({
              className: `border-input flex flex-col items-center gap-3 border-[1.5px] border-dashed py-6 text-center ${sobre ? 'bg-pedra' : ''}`,
            })}
          >
            <span
              aria-hidden="true"
              className="bg-pedra grid size-12 place-items-center rounded-full"
            >
              <UploadIcon className="size-5.5" />
            </span>
            <input
              ref={campo}
              type="file"
              accept={[...EXTENSOES_DA_PLANILHA, 'text/csv'].join(',')}
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(evento) => void ler(evento.target.files?.[0])}
            />
            <Button
              className="w-full"
              carregando={lendo && 'Lendo a planilha…'}
              onClick={() => campo.current?.click()}
            >
              Escolher arquivo
            </Button>
            <p className="text-muted-foreground leading-snug">
              Arquivo .csv ou .xlsx, com até {maximo} empresas.
            </p>
          </div>

          {dita ? (
            <AvisoFixo tom="perigo" titulo={dita.titulo}>
              {dita.texto}
            </AvisoFixo>
          ) : situacao.cabem < maximo ? (
            <RecadoDaFila situacao={situacao} />
          ) : null}
        </>
      )}

      <section className="grid gap-2">
        <h2>O que a planilha precisa ter</h2>
        <ul className="grid list-disc gap-1.5 pl-5 leading-snug">
          <li>Uma empresa por linha, com o título de cada coluna na primeira linha.</li>
          <li>Nome da empresa e telefone com DDD.</li>
          <li>Se tiver: cidade, tipo de empresa e uma observação sobre cada uma.</li>
        </ul>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Passo 2: as colunas
// ---------------------------------------------------------------------------------------------

/** Como a tela chama cada campo ("tipo de empresa", nunca "ramo": DESIGN.md, vocabulário). */
const CAMPO: Record<
  ColunaDaImportacao,
  { rotulo: string; comArtigo: string; falta: string; ajuda?: string }
> = {
  nome: {
    rotulo: 'Nome da empresa',
    comArtigo: 'o nome da empresa',
    falta: 'Escolha a coluna do nome da empresa.',
  },
  telefone: { rotulo: 'Telefone', comArtigo: 'o telefone', falta: 'Escolha a coluna do telefone.' },
  cidade: { rotulo: 'Cidade', comArtigo: 'a cidade', falta: '' },
  ramo: {
    rotulo: 'Tipo de empresa',
    comArtigo: 'o tipo de empresa',
    falta: '',
    ajuda: 'Barbearia, clínica, pet shop… Entra na primeira mensagem.',
  },
  observacao: {
    rotulo: 'Observação',
    comArtigo: 'a observação',
    falta: '',
    ajuda: 'Vira anotação da conversa, que o PJ Closer lê antes de responder.',
  },
}

const obrigatoria = (campo: ColunaDaImportacao) =>
  COLUNAS_OBRIGATORIAS_DA_IMPORTACAO.includes(campo)

/** O problema de cada campo: obrigatório sem coluna, ou a mesma coluna de um campo anterior. */
function problemasDoMapa(mapa: MapaDeColunas): Partial<Record<ColunaDaImportacao, string>> {
  const problemas: Partial<Record<ColunaDaImportacao, string>> = {}
  const dona = new Map<number, ColunaDaImportacao>()
  for (const campo of COLUNAS_DA_IMPORTACAO) {
    const coluna = mapa[campo]
    if (coluna === null) {
      if (obrigatoria(campo)) problemas[campo] = CAMPO[campo].falta
      continue
    }
    const outra = dona.get(coluna)
    if (outra) {
      problemas[campo] = `Esta coluna já é ${CAMPO[outra].comArtigo}.`
    } else dona.set(coluna, campo)
  }
  return problemas
}

/** O cartão do arquivo escolhido: o nome e quantas empresas ele tem. */
function ArquivoEscolhido({ nome, empresas }: { nome: string; empresas: number }) {
  return (
    <div className={cardVariants({ espaco: 'compacto', className: 'flex items-center gap-3' })}>
      <span
        aria-hidden="true"
        className="bg-pedra grid size-10 shrink-0 place-items-center rounded-full"
      >
        <FileSpreadsheetIcon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{nome}</span>
        <span className="text-muted-foreground block">
          {plural(empresas, 'empresa', 'empresas')}
        </span>
      </span>
    </div>
  )
}

export function PassoDasColunas({
  planilha,
  mapa,
  aoMudarMapa,
  semTitulos,
  aoMudarTitulos,
  maximo,
  aoContinuar,
}: {
  planilha: PlanilhaLida
  mapa: MapaDeColunas
  aoMudarMapa: (mapa: MapaDeColunas) => void
  semTitulos: boolean
  aoMudarTitulos: (semTitulos: boolean) => void
  maximo: number
  aoContinuar: () => void
}) {
  const id = useId()
  const [tentou, setTentou] = useState(false)
  const nomes = nomesDasColunas(planilha, semTitulos)
  const empresas = empresasNaPlanilha(planilha, semTitulos)
  const problemas = problemasDoMapa(mapa)
  const demais = empresas > maximo

  function continuar() {
    setTentou(true)
    if (Object.keys(problemas).length === 0 && !demais && empresas > 0) aoContinuar()
  }

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(evento) => {
        evento.preventDefault()
        continuar()
      }}
    >
      <ArquivoEscolhido nome={planilha.nomeDoArquivo} empresas={empresas} />
      <p className="text-muted-foreground leading-snug">
        O PJ Closer sugeriu pelas colunas da planilha. Confira e mude o que estiver errado.
      </p>

      {COLUNAS_DA_IMPORTACAO.map((campo) => {
        const coluna = mapa[campo]
        // A coluna repetida aparece na hora; a que falta, só depois de tentar continuar.
        const problema = coluna !== null || tentou ? problemas[campo] : undefined
        const exemplos = coluna === null ? [] : exemplosDaColuna(planilha, coluna, semTitulos)
        const idDoCampo = `${id}-${campo}`
        return (
          <div key={campo} className="grid gap-2">
            <Label htmlFor={idDoCampo}>
              {CAMPO[campo].rotulo}
              {obrigatoria(campo) ? null : (
                <span className="text-muted-foreground font-normal"> (se tiver)</span>
              )}
            </Label>
            <Select
              id={idDoCampo}
              value={coluna === null ? '' : String(coluna)}
              aria-invalid={problema ? true : undefined}
              aria-describedby={`${idDoCampo}-apoio`}
              onChange={(evento) =>
                aoMudarMapa({
                  ...mapa,
                  [campo]: evento.target.value === '' ? null : Number(evento.target.value),
                })
              }
            >
              <option value="">{obrigatoria(campo) ? 'Escolha a coluna' : 'Não tem'}</option>
              {nomes.map((nome, indice) => (
                <option key={indice} value={indice}>
                  {nome}
                </option>
              ))}
            </Select>
            <p
              id={`${idDoCampo}-apoio`}
              role={problema ? 'alert' : undefined}
              className={
                problema
                  ? 'text-destructive leading-snug font-medium'
                  : 'text-muted-foreground leading-snug wrap-anywhere empty:hidden'
              }
            >
              {problema ??
                (exemplos.length > 0
                  ? `Ex.: ${exemplos.join(' · ')}`
                  : (CAMPO[campo].ajuda ?? null))}
            </p>
          </div>
        )
      })}

      <label className="flex min-h-11 cursor-pointer items-start gap-3">
        <Checkbox
          className="mt-0.5"
          checked={semTitulos}
          onCheckedChange={(marcada) => aoMudarTitulos(marcada === true)}
        />
        <span className="leading-snug">
          A primeira linha já é uma empresa (a planilha não tem títulos)
        </span>
      </label>

      {demais ? (
        <AvisoFixo tom="perigo" titulo={`Assim a planilha fica com ${milhar(empresas)} empresas`}>
          O limite é de {maximo} por planilha. Divida em planilhas menores e importe uma de cada
          vez.
        </AvisoFixo>
      ) : null}

      <Button type="submit">Continuar</Button>
    </form>
  )
}

// ---------------------------------------------------------------------------------------------
// Passo 3: a conferência
// ---------------------------------------------------------------------------------------------

/** Quantas linhas de fora a lista mostra: é para corrigir na planilha, não para ler 400 linhas. */
const LINHAS_A_MOSTRAR = 30

function descricaoDaLinha({ motivo, detalhe }: LinhaDeFora): string {
  const texto = TEXTO_DO_MOTIVO[motivo].uma
  const frase = texto.charAt(0).toLocaleUpperCase('pt-BR') + texto.slice(1)
  if (motivo === 'telefone_invalido') return `Telefone inválido: ${detalhe ?? 'sem telefone'}`
  return detalhe ? `${frase}: ${detalhe}` : frase
}

/** O cartão de quem fica (ou ficou) de fora: por motivo e, se a pessoa abrir, linha a linha. */
export function CartaoDeFora({
  deFora,
  titulo,
  rodape,
}: {
  deFora: LinhaDeFora[]
  /** "23 ficam de fora" (antes de importar) ou "23 ficaram de fora" (depois). */
  titulo: string
  rodape?: string
}) {
  if (deFora.length === 0) return null
  const resto = deFora.length - LINHAS_A_MOSTRAR
  return (
    <section className={cardVariants({ className: 'grid gap-1' })}>
      <h2 className="text-base font-bold">{titulo}</h2>
      <ul className="divide-y">
        {contarPorMotivo(deFora).map(({ motivo, quantas, texto }) => (
          <li key={motivo} className="flex items-baseline gap-2.5 py-2">
            <b className="min-w-8 font-extrabold tabular-nums">{milhar(quantas)}</b>
            <span className="leading-snug">{texto}</span>
          </li>
        ))}
      </ul>
      <details className="group/linhas border-t">
        <summary className="focus-visible:ring-ring flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-lg font-semibold outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            {deFora.length === 1 ? 'Ver a linha' : `Ver as ${milhar(deFora.length)} linhas`}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className="text-muted-foreground size-5 shrink-0 transition-transform group-open/linhas:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <ul className="divide-y">
          {deFora.slice(0, LINHAS_A_MOSTRAR).map((item) => (
            <li key={`${item.linha}-${item.motivo}`} className="py-2 leading-snug">
              <span className="block font-semibold wrap-anywhere">
                Linha {item.linha}
                {item.nome ? ` · ${item.nome}` : ''}
              </span>
              <span className="text-muted-foreground block wrap-anywhere">
                {descricaoDaLinha(item)}
              </span>
            </li>
          ))}
        </ul>
        {resto > 0 || rodape ? (
          <p className="text-muted-foreground border-t pt-2 leading-snug">
            {resto > 0 ? `e mais ${milhar(resto)}. ` : ''}
            {rodape}
          </p>
        ) : null}
      </details>
    </section>
  )
}

export function PassoDaConferencia({
  conferencia,
  empresas,
  situacao,
  aoContinuar,
  aoMudarColunas,
  aoTrocarArquivo,
}: {
  conferencia: Conferencia
  /** Quantas empresas a planilha tem, para o vazio dizer quantas ficaram de fora. */
  empresas: number
  situacao: SituacaoDaImportacao
  aoContinuar: () => void
  aoMudarColunas: () => void
  aoTrocarArquivo: () => void
}) {
  const prontas = conferencia.prontas.length

  if (prontas === 0) {
    return (
      <EstadoVazio
        icone={TriangleAlertIcon}
        titulo="Nenhuma empresa com telefone válido"
        descricao={`${empresas === 1 ? 'A única linha ficou' : `As ${milhar(empresas)} linhas ficaram`} de fora. Veja se a coluna do telefone é a certa e se os números têm DDD.`}
        acao={
          <>
            <Button onClick={aoMudarColunas}>Mudar as colunas</Button>
            <Button variant="secondary" onClick={aoTrocarArquivo}>
              Escolher outro arquivo
            </Button>
          </>
        }
      />
    )
  }

  // Passar do que cabe não trava: o servidor ainda tira as que já estão na conta antes de contar.
  const cabe = prontas <= situacao.cabem
  return (
    <div className="grid gap-4">
      <BlocoDeOuro>
        <NumeroDeDestaque>{milhar(prontas)}</NumeroDeDestaque>
        <p className="mt-2 text-xl font-extrabold">
          {prontas === 1 ? 'empresa pronta para importar' : 'empresas prontas para importar'}
        </p>
      </BlocoDeOuro>

      {cabe ? null : (
        <RecadoDaFila situacao={situacao} prontas={prontas} aoTrocarArquivo={aoTrocarArquivo} />
      )}

      <CartaoDeFora
        deFora={conferencia.deFora}
        titulo={
          conferencia.deFora.length === 1
            ? '1 fica de fora'
            : `${milhar(conferencia.deFora.length)} ficam de fora`
        }
        rodape="Corrija na planilha se quiser que entrem."
      />

      <section className="grid gap-2">
        <h2>{prontas === 1 ? 'Como ela entra' : 'As primeiras da lista'}</h2>
        <ul className="grid gap-2">
          {conferencia.prontas.slice(0, 3).map((empresa) => (
            <li key={empresa.linha} className={cardVariants({ espaco: 'compacto' })}>
              <span className="block font-semibold wrap-anywhere">{empresa.nome}</span>
              <span className="text-muted-foreground block wrap-anywhere">
                {[
                  formatarTelefone(empresa.telefone),
                  [empresa.ramo, empresa.cidade].filter(Boolean).join(' em '),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {empresa.observacao ? (
                <span className="text-muted-foreground line-clamp-2 wrap-anywhere">
                  {empresa.observacao}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <p className="text-muted-foreground leading-snug">
        Na hora de importar, o PJ Closer ainda tira as que você já tem na conta. O WhatsApp de cada
        uma é conferido só no envio.
      </p>

      <Button onClick={aoContinuar}>
        {prontas === 1 ? 'Continuar com ela' : `Continuar com as ${milhar(prontas)}`}
      </Button>
    </div>
  )
}
