'use client'

// O último passo de importar planilha e o resultado: nome da campanha, vendedor, quando começar,
// abordagem e, na primeira importação da conta, o aceite. Começo e abordagem são as mesmas peças de
// criar campanha em Buscar. Se o envio falhar, nada do que a pessoa escolheu se perde.
import { useId, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { CheckIcon, ChevronDownIcon, TriangleAlertIcon } from 'lucide-react'
import type { InicioDaCampanha } from '@shared/contratos/campanha'
import type { LinhaDaPlanilha, ResumoDaImportacao } from '@shared/contratos/planilha'
import type { CorpoDaImportacao, SituacaoDaImportacao } from '@/app/api/importacao/tratadores'
import {
  comecoDepoisDeCriar,
  type VendedorParaEscolher,
} from '@/app/(app)/buscar/janela-de-campanha'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/buscar/pedir'
import {
  abordagemDoRascunho,
  EscolhaDaAbordagem,
  problemaDoRascunho,
  type RascunhoDaAbordagem,
} from '@/app/(app)/campanhas/escolha-da-abordagem'
import { EscolhaDoInicio } from '@/app/(app)/campanhas/escolha-do-inicio'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, NumeroDeDestaque } from '@/components/base/blocos'
import { EstadoVazio } from '@/components/base/estados'
import { SituacaoDoNumero } from '@/components/base/indicador-do-numero'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { deForaNoResultado, type Conferencia, type LinhaDeFora } from './colunas'
import { CartaoDeFora, RecadoDaFila } from './passos'

const VAGAS_DE_FOCO = 2
const milhar = (numero: number) => numero.toLocaleString('pt-BR')

/** O que a pessoa escolhe no último passo. Fica na tela de importar, para sobreviver ao "voltar". */
export interface EscolhasDaCampanha {
  nome: string
  vendedorId: string
  inicio: InicioDaCampanha
  rascunho: RascunhoDaAbordagem
  aceite: boolean
}

/** O que a importação devolveu, pronto para a tela de resultado. */
export interface ImportacaoFeita {
  resumo: ResumoDaImportacao
  nomeDaCampanha: string
  /** "Próxima mensagem por volta das 14:32", o motivo da espera ou que ficou pausada. */
  comeco: string | null
  deFora: LinhaDeFora[]
}

function rotuloDeImportar(inicio: InicioDaCampanha): string {
  return inicio === 'pausada' ? 'Importar e deixar pausada' : 'Importar e pôr para rodar'
}

export function PassoDaCampanha({
  vendedores,
  situacao,
  linhas,
  conferencia,
  escolhas,
  aoMudar,
  aoFaltarOAceite,
  aoEncherAFila,
  aoTrocarArquivo,
  aoImportar,
}: {
  vendedores: VendedorParaEscolher[]
  situacao: SituacaoDaImportacao
  /** As linhas que vão ao servidor (todas as que têm nome). */
  linhas: LinhaDaPlanilha[]
  conferencia: Conferencia
  escolhas: EscolhasDaCampanha
  aoMudar: (escolhas: EscolhasDaCampanha) => void
  /** O servidor disse que a conta ainda não aceitou: a caixa volta a aparecer. */
  aoFaltarOAceite: () => void
  /** O servidor disse que a fila encheu: quem chamou busca quantas cabem agora. */
  aoEncherAFila: () => Promise<void>
  aoTrocarArquivo: () => void
  aoImportar: (feita: ImportacaoFeita) => void
}) {
  const idDoNome = useId()
  const idDoAceite = useId()
  const [trabalhando, setTrabalhando] = useState(false)
  const [falha, setFalha] = useState<string | null>(null)
  const [filaCheia, setFilaCheia] = useState(false)
  const [tentou, setTentou] = useState(false)

  const vendedor = vendedores.find((v) => v.id === escolhas.vendedorId) ?? vendedores[0]
  const nomeVazio = escolhas.nome.trim().length === 0
  const faltaAceite = !situacao.aceitou && !escolhas.aceite
  const primeira = conferencia.prontas[0]

  async function enviar(evento: FormEvent) {
    evento.preventDefault()
    if (trabalhando || !vendedor) return
    setTentou(true)
    setFilaCheia(false)
    const problema = nomeVazio ? 'Dê um nome à campanha.' : problemaDoRascunho(escolhas.rascunho)
    if (problema || faltaAceite) {
      // O aceite que falta é dito no próprio campo.
      setFalha(problema)
      return
    }
    setFalha(null)
    setTrabalhando(true)
    try {
      const corpo: CorpoDaImportacao = {
        vendedorId: vendedor.id,
        nomeDaCampanha: escolhas.nome.trim(),
        ...abordagemDoRascunho(escolhas.rascunho),
        inicio: escolhas.inicio,
        linhas,
        ...(situacao.aceitou ? {} : { aceite: true }),
      }
      const resumo = await pedir<ResumoDaImportacao>('/api/importacao', { metodo: 'POST', corpo })
      aoImportar({
        resumo,
        nomeDaCampanha: corpo.nomeDaCampanha,
        comeco: resumo.campanhaId
          ? await comecoDepoisDeCriar(resumo.campanhaId, escolhas.inicio)
          : null,
        deFora: deForaNoResultado(resumo, conferencia, linhas),
      })
    } catch (erro) {
      const codigo = erro instanceof ErroDoPedido ? erro.codigo : undefined
      if (codigo === 'falta_o_aceite') {
        aoMudar({ ...escolhas, aceite: false })
        aoFaltarOAceite()
      } else if (codigo === 'fila_de_importadas_cheia') {
        await aoEncherAFila()
        setFilaCheia(true)
      } else if (erro instanceof ErroDoPedido && erro.status > 0 && erro.status < 500) {
        setFalha(erro.message)
      } else {
        // Sem conexão ou falha do nosso lado: a planilha lida e as escolhas continuam na tela.
        setFalha(
          `${mensagemDoErro(erro)} A planilha continua aqui, não precisa escolher o arquivo outra vez.`,
        )
      }
    } finally {
      setTrabalhando(false)
    }
  }

  if (!vendedor) return null

  return (
    <form onSubmit={enviar} noValidate className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor={idDoNome}>Nome da campanha</Label>
        <Input
          id={idDoNome}
          value={escolhas.nome}
          maxLength={80}
          autoComplete="off"
          enterKeyHint="done"
          aria-invalid={nomeVazio && tentou ? true : undefined}
          onChange={(evento) => aoMudar({ ...escolhas, nome: evento.target.value })}
        />
        <p className="text-muted-foreground leading-snug">
          Só você vê este nome. Serve para achar a campanha depois.
        </p>
      </div>

      {vendedores.length > 1 ? (
        <fieldset className="grid gap-2" disabled={trabalhando}>
          <legend className="mb-2 font-semibold">Qual vendedor aborda?</legend>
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
                name="vendedor-da-importacao"
                className="accent-petroleo mt-0.5 size-5 shrink-0"
                checked={vendedor.id === opcao.id}
                onChange={() => aoMudar({ ...escolhas, vendedorId: opcao.id })}
              />
            </label>
          ))}
          <p className="text-muted-foreground leading-snug">
            Depois da primeira mensagem, a empresa fica com esse vendedor para sempre.
          </p>
        </fieldset>
      ) : null}

      <EscolhaDoInicio
        valor={escolhas.inicio}
        aoMudar={(inicio) => aoMudar({ ...escolhas, inicio })}
        desligada={trabalhando}
      />
      {/* O foco é de cada vendedor: o recado diz onde a campanha nova entra. */}
      {escolhas.inicio === 'agora' && vendedor.emFoco >= VAGAS_DE_FOCO ? (
        <p className="text-muted-foreground leading-snug wrap-anywhere">
          {vendedores.length > 1 ? vendedor.nome : 'Você'} já tem {VAGAS_DE_FOCO} campanhas em foco.
          A nova fica em “Esperando vaga” e começa sozinha quando abrir uma vaga.
        </p>
      ) : null}

      <details className="group/abordagem border-t border-b">
        <summary className="focus-visible:ring-ring flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-lg font-semibold outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">Mudar o estilo de abordagem</span>
          <ChevronDownIcon
            aria-hidden="true"
            className="text-muted-foreground size-5 shrink-0 transition-transform group-open/abordagem:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="pt-1 pb-3">
          <EscolhaDaAbordagem
            rascunho={escolhas.rascunho}
            aoMudar={(rascunho) => aoMudar({ ...escolhas, rascunho })}
            trilha={vendedor.trilha}
            exemplo={
              primeira
                ? {
                    empresa: primeira.nome,
                    nicho: primeira.ramo?.toLocaleLowerCase('pt-BR') ?? null,
                    cidade: primeira.cidade,
                  }
                : undefined
            }
          />
        </div>
      </details>

      {/* Só na primeira importação da conta (tema 7, item 8): o aceite junto do botão. */}
      {situacao.aceitou ? null : (
        <div className="grid gap-1.5">
          <label htmlFor={idDoAceite} className="flex min-h-11 cursor-pointer items-start gap-3">
            <Checkbox
              id={idDoAceite}
              className="mt-0.5"
              checked={escolhas.aceite}
              disabled={trabalhando}
              aria-invalid={faltaAceite && tentou ? true : undefined}
              aria-describedby={faltaAceite && tentou ? `${idDoAceite}-erro` : undefined}
              onCheckedChange={(marcada) => aoMudar({ ...escolhas, aceite: marcada === true })}
            />
            <span className="leading-snug">{situacao.textoDoAceite}</span>
          </label>
          {faltaAceite && tentou ? (
            <p
              id={`${idDoAceite}-erro`}
              role="alert"
              className="text-destructive pl-9 leading-snug font-medium"
            >
              Marque para importar a lista.
            </p>
          ) : null}
        </div>
      )}

      {filaCheia ? (
        <RecadoDaFila
          situacao={situacao}
          prontas={conferencia.prontas.length}
          recusada
          aoTrocarArquivo={aoTrocarArquivo}
        />
      ) : null}
      {/* Erro de salvar: em recado acima do botão. */}
      {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}

      <Button type="submit" carregando={trabalhando && 'Importando…'}>
        {rotuloDeImportar(escolhas.inicio)}
      </Button>
    </form>
  )
}

export function ResultadoDaImportacao({
  feita,
  aoRecomecar,
}: {
  feita: ImportacaoFeita
  aoRecomecar: () => void
}) {
  const { resumo, nomeDaCampanha, comeco, deFora } = feita
  const titulo =
    deFora.length === 1 ? '1 ficou de fora' : `${milhar(deFora.length)} ficaram de fora`

  if (!resumo.campanhaId && resumo.campanhaJaImportada) {
    // Reenvio da mesma planilha (a primeira vez entrou, mas a resposta se perdeu no caminho).
    return (
      <div className="grid gap-4">
        <EstadoVazio
          icone={CheckIcon}
          titulo="Esta planilha já entrou"
          descricao="As empresas dela já estão numa campanha criada agora há pouco. Nada foi importado de novo."
          acao={
            <Link href={`/campanhas/${resumo.campanhaJaImportada}`} className={buttonVariants()}>
              Ver a campanha
            </Link>
          }
        />
        <Button variant="secondary" onClick={aoRecomecar}>
          Importar outra planilha
        </Button>
      </div>
    )
  }

  if (!resumo.campanhaId) {
    return (
      <div className="grid gap-4">
        <EstadoVazio
          icone={TriangleAlertIcon}
          titulo="Nenhuma campanha foi criada"
          descricao="Nenhuma empresa desta planilha pôde entrar. Veja o porquê abaixo."
        />
        <CartaoDeFora deFora={deFora} titulo={titulo} />
        <Button onClick={aoRecomecar}>Escolher outro arquivo</Button>
        <Link href="/campanhas" className={buttonVariants({ variant: 'secondary' })}>
          Ver campanhas
        </Link>
      </div>
    )
  }

  return (
    <div className="grid gap-4">
      <BlocoDeOuro className="flex flex-col gap-3.5">
        <div>
          <NumeroDeDestaque>{milhar(resumo.entraram)}</NumeroDeDestaque>
          <p className="mt-2 text-xl font-extrabold wrap-anywhere">
            {resumo.entraram === 1 ? 'empresa entrou' : 'empresas entraram'} em “{nomeDaCampanha}”
          </p>
          {comeco ? <p className="mt-1">{comeco}</p> : null}
        </div>
        <Link href={`/campanhas/${resumo.campanhaId}`} className={buttonVariants()}>
          Ver a campanha
        </Link>
      </BlocoDeOuro>
      <CartaoDeFora deFora={deFora} titulo={titulo} />
      <Button variant="secondary" onClick={aoRecomecar}>
        Importar outra planilha
      </Button>
    </div>
  )
}
