'use client'

// A lista das empresas de uma busca do Google, dentro da folha (mockup em
// `docs/telas/melhorias-feedback/busca/`): as prontas primeiro, depois o grupo "Não parecem do
// ramo", desmarcado e com o motivo. Cada empresa mostra o selo do site, a nota e as avaliações, e
// deixa acertar o nome que vai na conversa e excluir a empresa da conta.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { StarIcon, UsersRoundIcon } from 'lucide-react'
import { conferirNomeEditado, LIMITE_DO_NOME_NA_CONVERSA } from '@shared/agente/nome-da-empresa'
import type { ClassificacaoDeSite } from '@shared/contratos/busca'
import type { BuscaNaTela, EmpresaDaBusca, NomeEditado } from '@/app/api/busca/tipos'
import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Confirmacao } from '@/components/base/confirmacao'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mensagemDoErro, pedir } from './pedir'
import {
  alternar,
  alternarConjunto,
  idsProntos,
  marcacao,
  nomeNaLista,
  notaEAvaliacoes,
  separadasPelaTriagem,
} from './selecao'

/** O selo do site (tema 2, item 4). "Tem site" em contorno: é a que menos interessa a quem vende site. */
const SELO_DO_SITE: Record<
  ClassificacaoDeSite,
  { texto: string; variante: 'neutro' | 'contorno' }
> = {
  sem_site: { texto: 'Sem site', variante: 'neutro' },
  so_rede_social: { texto: 'Só rede social', variante: 'neutro' },
  com_site: { texto: 'Tem site', variante: 'contorno' },
}

/** O cartão da empresa virado em formulário: um campo com o nome que vai na conversa. */
function EditarNome({
  empresa,
  aoSalvar,
  aoFechar,
}: {
  empresa: EmpresaDaBusca
  aoSalvar: (nome: string) => void
  aoFechar: () => void
}) {
  const id = useId()
  const [valor, setValor] = useState(nomeNaLista(empresa))
  const [erro, setErro] = useState<string | null>(null)
  const [falha, setFalha] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  async function salvar(evento: FormEvent) {
    evento.preventDefault()
    if (salvando) return
    // A mesma conferência do servidor, para o erro aparecer no campo sem ida e volta.
    const conferido = conferirNomeEditado(valor)
    if (conferido.erro !== undefined) {
      setErro(conferido.erro)
      return
    }
    setErro(null)
    setFalha(null)
    setSalvando(true)
    try {
      const salvo = await pedir<NomeEditado>(`/api/busca/empresas/${empresa.id}/nome`, {
        metodo: 'PATCH',
        corpo: { nome: conferido.nome },
      })
      aoSalvar(salvo.nomeNaConversa)
    } catch (motivo) {
      setFalha(mensagemDoErro(motivo))
      setSalvando(false)
    }
  }

  return (
    <li>
      <form
        noValidate
        onSubmit={(evento) => void salvar(evento)}
        className={cardVariants({ espaco: 'compacto', marcado: true, className: 'grid gap-2' })}
      >
        <Label htmlFor={id}>Nome na conversa</Label>
        <Input
          id={id}
          value={valor}
          maxLength={LIMITE_DO_NOME_NA_CONVERSA}
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          disabled={salvando}
          aria-invalid={erro ? true : undefined}
          aria-describedby={`${id}-ajuda${erro ? ` ${id}-erro` : ''}`}
          onChange={(evento) => {
            setValor(evento.target.value)
            setErro(null)
          }}
        />
        {erro ? (
          <p id={`${id}-erro`} role="alert" className="text-perigo text-sm">
            {erro}
          </p>
        ) : null}
        <p id={`${id}-ajuda`} className="text-muted-foreground wrap-anywhere">
          É assim que o PJ Closer chama a empresa na mensagem. No Google: {empresa.nome}
        </p>
        {falha ? <AvisoFixo tom="perigo">{falha}</AvisoFixo> : null}
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" disabled={salvando} onClick={aoFechar}>
            Agora não
          </Button>
          <Button type="submit" carregando={salvando && 'Salvando…'}>
            Salvar nome
          </Button>
        </div>
      </form>
    </li>
  )
}

function Empresa({
  empresa,
  marcada,
  aoAlternar,
  aoEditar,
  aoExcluir,
}: {
  empresa: EmpresaDaBusca
  marcada: boolean
  aoAlternar: () => void
  aoEditar: () => void
  aoExcluir: () => void
}) {
  const nome = nomeNaLista(empresa)
  const detalhe = [empresa.categoria, empresa.cidade].filter(Boolean).join(' · ')
  const selo = SELO_DO_SITE[empresa.grupo]
  const separada = empresa.triagem === 'fora_do_ramo'
  const miolo = (
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="leading-snug font-semibold wrap-anywhere">{nome}</span>
      {detalhe ? <span className="text-muted-foreground wrap-anywhere">{detalhe}</span> : null}
      <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <Badge variant={selo.variante}>{selo.texto}</Badge>
        <span className="text-muted-foreground inline-flex items-center gap-1 text-sm">
          <StarIcon aria-hidden="true" className="size-3.5" />
          {notaEAvaliacoes(empresa)}
        </span>
        {empresa.comVendedor ? null : empresa.usada ? (
          <Badge variant="contorno">Já está em campanha</Badge>
        ) : empresa.whatsappConfirmado ? null : (
          <Badge variant="atencao">WhatsApp não confirmado</Badge>
        )}
      </span>
      {/* O motivo da separação, inteiro: é ele que deixa a pessoa decidir se marca de volta. */}
      {separada && empresa.motivoDaTriagem ? (
        <span className="mt-1.5 wrap-anywhere">
          <span className="font-semibold">Por quê:</span> {empresa.motivoDaTriagem}
        </span>
      ) : null}
      {/* O nome do vendedor vem inteiro, em quantas linhas precisar. */}
      {empresa.comVendedor ? (
        <span className="mt-1 flex items-start gap-1.5 wrap-anywhere">
          <UsersRoundIcon aria-hidden="true" className="mt-1 size-4 shrink-0" />
          Com o vendedor {empresa.comVendedor.nome}
        </span>
      ) : null}
    </span>
  )

  // Quem já está em campanha ou com outro vendedor fica na lista, em pedra e sem caixa: não dá
  // para escolher de novo (o nome e a exclusão dela ficam na campanha).
  if (empresa.usada || empresa.comVendedor) {
    return (
      <li
        className={cardVariants({
          variante: 'plano',
          espaco: 'compacto',
          className: 'text-muted-foreground flex items-start gap-3',
        })}
      >
        {miolo}
      </li>
    )
  }
  return (
    <li
      className={cardVariants({
        variante: 'selecionavel',
        espaco: 'nenhum',
        marcado: marcada,
        className: 'active:bg-card cursor-auto px-3.5 pt-3.5 pb-0.5',
      })}
    >
      <label className="flex cursor-pointer items-start gap-3">
        <Checkbox checked={marcada} onCheckedChange={aoAlternar} className="mt-0.5" />
        {miolo}
      </label>
      {/* Alinhadas com o texto, depois da caixa de marcar. */}
      <div className="flex gap-5 pl-9">
        <Button variant="link" aria-label={`Editar o nome de ${nome}`} onClick={aoEditar}>
          Editar nome
        </Button>
        <Button variant="link-perigo" aria-label={`Excluir ${nome}`} onClick={aoExcluir}>
          Excluir
        </Button>
      </div>
    </li>
  )
}

/**
 * As empresas da busca, para a folha da lista: cada uma com a sua caixa de marcar. As prontas
 * seguem a ordem do servidor; as que o PJ Closer separou vêm depois, no grupo "Não parecem do ramo".
 */
export function ListaDaBusca({
  busca,
  selecao,
  aoMudarSelecao,
  aoEditarNome,
  aoExcluir,
  irParaSeparadas = false,
}: {
  busca: BuscaNaTela
  selecao: ReadonlySet<string>
  aoMudarSelecao: (nova: Set<string>) => void
  /** O nome na conversa já foi gravado: a tela troca o nome da empresa. */
  aoEditarNome: (id: string, nomeNaConversa: string) => void
  /** A empresa já foi excluída na conta: a tela tira da lista e da seleção. */
  aoExcluir: (id: string) => void
  /** A folha abriu por "Ver as separadas": a lista já rola até o grupo. */
  irParaSeparadas?: boolean
}) {
  const tituloDasSeparadas = useId()
  const grupoDasSeparadas = useRef<HTMLElement>(null)
  const [editando, setEditando] = useState<string | null>(null)
  const [paraExcluir, setParaExcluir] = useState<EmpresaDaBusca | null>(null)

  const separadas = separadasPelaTriagem(busca.empresas)
  const idsSeparadas = new Set(separadas.map((empresa) => empresa.id))
  const demais = busca.empresas.filter((empresa) => !idsSeparadas.has(empresa.id))
  const prontas = idsProntos(busca.empresas)
  const estado = marcacao(selecao, prontas)
  const marcadas = prontas.filter((id) => selecao.has(id)).length

  useEffect(() => {
    if (irParaSeparadas) grupoDasSeparadas.current?.scrollIntoView?.({ block: 'start' })
  }, [irParaSeparadas])

  async function excluir(empresa: EmpresaDaBusca) {
    try {
      await pedir('/api/empresas/excluir', { metodo: 'POST', corpo: { leadId: empresa.id } })
    } catch (motivo) {
      // A janela fecha e o aviso diz o que houve; a empresa continua na lista.
      avisar.erro('Não foi possível excluir a empresa.', mensagemDoErro(motivo))
      return
    }
    aoExcluir(empresa.id)
    avisar.sucesso('Empresa excluída', 'Ela não aparece mais nas suas buscas.')
  }

  function linha(empresa: EmpresaDaBusca) {
    return editando === empresa.id ? (
      <EditarNome
        key={empresa.id}
        empresa={empresa}
        aoFechar={() => setEditando(null)}
        aoSalvar={(nome) => {
          aoEditarNome(empresa.id, nome)
          setEditando(null)
        }}
      />
    ) : (
      <Empresa
        key={empresa.id}
        empresa={empresa}
        marcada={selecao.has(empresa.id)}
        aoAlternar={() => aoMudarSelecao(alternar(selecao, empresa.id))}
        aoEditar={() => setEditando(empresa.id)}
        aoExcluir={() => setParaExcluir(empresa)}
      />
    )
  }

  return (
    <>
      {/* Marcar ou desmarcar de uma vez vale para as prontas: as separadas se marcam uma a uma. */}
      {prontas.length > 0 ? (
        <label className="mb-2 flex min-h-11 w-fit cursor-pointer items-center gap-3 font-semibold">
          <Checkbox
            checked={estado === 'todas'}
            indeterminate={estado === 'algumas'}
            onCheckedChange={() => aoMudarSelecao(alternarConjunto(selecao, prontas))}
          />
          {marcadas} de {prontas.length} marcada{prontas.length === 1 ? '' : 's'}
        </label>
      ) : null}
      {demais.length > 0 ? (
        <ul aria-label="Empresas encontradas" className="grid gap-2">
          {demais.map(linha)}
        </ul>
      ) : null}

      {separadas.length > 0 ? (
        <section
          ref={grupoDasSeparadas}
          aria-labelledby={tituloDasSeparadas}
          className="mt-4 grid scroll-mt-2 gap-2"
        >
          <h3 id={tituloDasSeparadas} className="text-lg font-bold">
            Não parecem do ramo
          </h3>
          <p className="text-muted-foreground -mt-1 mb-1 wrap-anywhere">
            O PJ Closer deixou {separadas.length === 1 ? 'esta desmarcada' : 'estas desmarcadas'}.
            Se {separadas.length === 1 ? 'ela' : 'alguma'} for mesmo{' '}
            {busca.nicho.trim().toLocaleLowerCase('pt-BR')}, é só marcar.
          </p>
          <ul aria-labelledby={tituloDasSeparadas} className="grid gap-2">
            {separadas.map(linha)}
          </ul>
        </section>
      ) : null}

      <Confirmacao
        aberta={paraExcluir !== null}
        aoMudar={(aberta) => (aberta ? undefined : setParaExcluir(null))}
        titulo={paraExcluir ? `Excluir ${nomeNaLista(paraExcluir)}?` : 'Excluir esta empresa?'}
        descricao="Ela some das buscas desta conta para sempre e não volta, nem com outro número. O PJ Closer não vai abordar esta empresa."
        textoConfirmar="Sim, excluir"
        textoTrabalhando="Excluindo…"
        perigosa
        aoConfirmar={() => (paraExcluir ? excluir(paraExcluir) : undefined)}
      />
    </>
  )
}
