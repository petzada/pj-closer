'use client'

// O resultado de uma busca de empresas recém-abertas, no mesmo desenho do resultado do Google
// (DESIGN.md, enquete 10): o número de empresas prontas para abordar em bloco de ouro, o que ficou
// de fora, a lista numa folha para tirar algumas e "Abordar as N" fixo embaixo. Serve à busca que
// acabou de rodar e ao "Ver empresas" de uma busca anterior. "Buscar as próximas 60" continua
// aqui, com o que gasta escrito ao lado.
import { useState } from 'react'
import { ResumoDasEscolhas, nomeDaCidade } from '@/components/base/busca-em-etapas'
import { avisar } from '@/components/base/aviso'
import { BlocoDeOuro, NumeroDeDestaque } from '@/components/base/blocos'
import { EstadoVazio } from '@/components/base/estados'
import { RodapeDaAcao } from '@/components/base/pecas'
import { CabecalhoComVoltar } from '@/app/(app)/buscar/cabecalho-com-voltar'
import { FolhaDeTirar } from '@/app/(app)/buscar/folha-de-tirar'
import {
  JanelaDeCampanha,
  type EnvioConcluido,
  type CampanhaParaEscolher,
  type VendedorParaEscolher,
} from '@/app/(app)/buscar/janela-de-campanha'
import { rotuloDeAbordar } from '@/app/(app)/buscar/selecao'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import type {
  CotaDaReceita,
  EmpresaDaReceita,
  FiltrosDaReceita,
  Municipio,
} from '@shared/contratos/receita'
import type { Instante } from '@shared/contratos/tempo'
import { cardVariants } from '@/components/ui/card'
import { janelaMaior } from './estado'
import {
  abertaHa,
  cotaEsgotada,
  explicacaoDoResultado,
  NOME_DA_JANELA,
  NOME_DO_PORTE_NA_TELA,
  notaDaCota,
  plural,
  resumoDoEnvio,
  resumoDoRamo,
  resumoDoRecorte,
  tituloDaBusca,
  trechoDaJanela,
} from './textos'

/** Um resultado pronto para a tela, de uma busca nova ou de uma anterior. */
export interface ResultadoNaTela {
  buscaId: string
  nicho: string
  filtros: FiltrosDaReceita
  cidade: Municipio
  empresas: EmpresaDaReceita[]
  /** Só na busca que acabou de rodar: o que foi lido e descartado. */
  nova: { lidas: number; descartadas: number; contouNaCota: boolean } | null
}

/** As que entram marcadas: todas, menos as que a conta já tinha buscado antes. */
export function selecaoInicial(empresas: EmpresaDaReceita[]): Set<string> {
  return new Set(empresas.filter((e) => !e.jaEraLead).map((e) => e.leadId))
}

const MEI_NO_NOME = / \(MEI\)$/

function NomeDaEmpresa({ nome }: { nome: string }) {
  if (!MEI_NO_NOME.test(nome)) return <>{nome}</>
  return (
    <>
      {nome.replace(MEI_NO_NOME, '')}{' '}
      <span className="text-muted-foreground font-semibold">(MEI)</span>
    </>
  )
}

function Empresa({
  empresa,
  cidade,
  marcada,
  usada,
  comVendedor,
  agora,
  aoAlternar,
}: {
  empresa: EmpresaDaReceita
  cidade: Municipio
  marcada: boolean
  usada: boolean
  /** Nome do vendedor dono da empresa (conta com mais de um): não dá para escolher. */
  comVendedor: string | null
  agora: Instante
  aoAlternar: () => void
}) {
  const detalhe = [empresa.categoria, empresa.bairro, cidade.nome].filter(Boolean).join(' · ')
  const miolo = (
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="leading-snug font-semibold wrap-anywhere">
        <NomeDaEmpresa nome={empresa.nome} />
      </span>
      <span className="text-muted-foreground">{detalhe}</span>
      <span className="mt-1 flex flex-wrap items-center gap-2">
        <Badge variant="neutro">{abertaHa(empresa.abertaEm, agora)}</Badge>
        <Badge variant="contorno">{NOME_DO_PORTE_NA_TELA[empresa.porte]}</Badge>
        {comVendedor ? null : usada ? (
          <Badge variant="contorno">Já está em campanha</Badge>
        ) : empresa.jaEraLead ? (
          <Badge variant="neutro">Você já buscou esta empresa</Badge>
        ) : empresa.whatsapp === 'confirmado' ? null : (
          <Badge variant="atencao">WhatsApp não confirmado</Badge>
        )}
      </span>
      {comVendedor ? (
        <span className="mt-1 wrap-anywhere">Com o vendedor {comVendedor}</span>
      ) : null}
      {empresa.whatsapp === 'nao_confirmado' && !usada && !comVendedor ? (
        <span className="text-muted-foreground">
          A conferência falhou agora. O PJ Closer confere de novo antes de mandar a primeira
          mensagem.
        </span>
      ) : null}
    </span>
  )

  // Quem já foi para campanha ou está com outro vendedor fica na lista, em pedra e sem caixa.
  if (usada || comVendedor) {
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
    <li>
      <label
        className={cardVariants({
          variante: 'selecionavel',
          espaco: 'compacto',
          marcado: marcada,
          className: 'flex items-start gap-3',
        })}
      >
        <Checkbox checked={marcada} onCheckedChange={aoAlternar} className="mt-0.5" />
        {miolo}
      </label>
    </li>
  )
}

/** Ninguém com WhatsApp (ou nada novo) no lugar do número. Sem ouro: não há o que olhar. */
function ResultadoVazio({
  resultado,
  cota,
  aoAmpliar,
  aoMudarCidade,
  aoBuscarProximas,
  buscando,
}: {
  resultado: ResultadoNaTela
  cota: CotaDaReceita
  aoAmpliar: (() => void) | null
  aoMudarCidade: () => void
  aoBuscarProximas: () => void
  buscando: boolean
}) {
  const { nova, filtros } = resultado
  const lugar = `${tituloDaBusca(resultado.nicho, resultado.cidade)}, até ${NOME_DA_JANELA[filtros.janelaDias]}`
  const naoContou = cota.ilimitada ? '' : ` Esta busca não contou nas suas ${cota.limite} do mês.`

  let titulo: string
  let texto: string
  if (!nova) {
    titulo = 'Nenhuma empresa livre nesta busca'
    texto =
      'Todas as empresas desta busca já entraram em campanha. Busque as próximas 60 ou faça uma busca nova.'
  } else if (nova.lidas === 0) {
    titulo = 'Nenhuma empresa recém-aberta para mostrar'
    texto = `${lugar}: você já viu todas as empresas desta busca, ou elas já estão em conversa pelo PJ Closer.${naoContou}`
  } else {
    titulo =
      nova.lidas === 1
        ? 'A empresa encontrada não tem WhatsApp'
        : `Nenhuma das ${nova.lidas} empresas tem WhatsApp`
    texto = `${lugar}: ${nova.lidas === 1 ? 'ela não tem' : 'nenhuma delas tem'} WhatsApp em nenhum número.${naoContou}`
  }

  const ampliar = nova && aoAmpliar
  return (
    <EstadoVazio
      ilustracao
      titulo={titulo}
      descricao={texto}
      acao={
        <>
          {!nova ? (
            <Button
              type="button"
              disabled={cotaEsgotada(cota)}
              carregando={buscando && 'Buscando…'}
              onClick={aoBuscarProximas}
            >
              Buscar as próximas 60
            </Button>
          ) : null}
          {ampliar ? (
            <Button type="button" onClick={aoAmpliar}>
              Ampliar para {NOME_DA_JANELA[janelaMaior(filtros.janelaDias)!]}
            </Button>
          ) : null}
          {/* Uma ação principal só: sem "ampliar" nem "próximas", é mudar a cidade. */}
          <Button
            type="button"
            variant={nova && !ampliar ? 'default' : 'secondary'}
            onClick={aoMudarCidade}
          >
            Mudar a cidade
          </Button>
        </>
      }
    />
  )
}

export function Resultado({
  resultado,
  cota,
  campanhas,
  trilha,
  vendedores = [],
  agora,
  buscando,
  aoBuscarProximas,
  aoAmpliar,
  aoMudarCidade,
  aoCriarCampanha,
}: {
  resultado: ResultadoNaTela
  cota: CotaDaReceita
  campanhas: CampanhaParaEscolher[]
  trilha: TrilhaDeOferta | null
  /** Os vendedores em vigor, quando a conta tem mais de um (seção 16). Vazio: tudo como sempre. */
  vendedores?: VendedorParaEscolher[]
  agora: Instante
  /** "Buscar as próximas 60" está rodando. */
  buscando: boolean
  aoBuscarProximas: () => void
  aoAmpliar: () => void
  aoMudarCidade: () => void
  aoCriarCampanha: (campanha: CampanhaParaEscolher) => void
}) {
  const { empresas, filtros, nova } = resultado
  const [selecao, setSelecao] = useState(() => selecaoInicial(empresas))
  const [usadas, setUsadas] = useState<ReadonlySet<string>>(new Set())
  const [paraCampanha, setParaCampanha] = useState<string[] | null>(null)
  const [listaAberta, setListaAberta] = useState(false)

  // Com mais de um vendedor, a empresa que já tem vendedor não pode ser escolhida para outro.
  const dono = (empresa: EmpresaDaReceita) =>
    vendedores.length > 1 ? (empresa.comVendedor?.nome ?? null) : null
  const livres = empresas.filter((e) => !usadas.has(e.leadId) && !dono(e)).map((e) => e.leadId)
  const escolhidas = livres.filter((id) => selecao.has(id))
  const todasMarcadas = livres.length > 0 && escolhidas.length === livres.length
  // Só as que vêm desmarcadas por já terem sido buscadas antes (as tiradas na folha não contam).
  const jaBuscadas = empresas.filter(
    (e) => e.jaEraLead && !usadas.has(e.leadId) && !dono(e) && !selecao.has(e.leadId),
  ).length
  const resumo = [
    resumoDoRamo(resultado.nicho, filtros.cnaes.length),
    nomeDaCidade(resultado.cidade),
    resumoDoRecorte(filtros.janelaDias, filtros.portes),
  ]

  function alternar(id: string) {
    setSelecao((atual) => {
      const nova = new Set(atual)
      if (!nova.delete(id)) nova.add(id)
      return nova
    })
  }

  function aoConcluir(feito: EnvioConcluido, criouCampanha: boolean, vendedorId?: string) {
    const enviadas = new Set(paraCampanha ?? [])
    setUsadas((atuais) => new Set([...atuais, ...enviadas]))
    setSelecao((atual) => new Set([...atual].filter((id) => !enviadas.has(id))))
    if (criouCampanha)
      aoCriarCampanha({ id: feito.campanhaId, nome: feito.nomeDaCampanha, vendedorId })
    avisar.sucesso(
      `Campanha "${feito.nomeDaCampanha}"`,
      // Campanha nova: a confirmação já diz quando sai a primeira mensagem (ou por que espera).
      [resumoDoEnvio(feito.adicionados, feito.ignorados), feito.comeco].filter(Boolean).join(' '),
    )
  }

  const maior = janelaMaior(filtros.janelaDias)
  const esgotada = cotaEsgotada(cota)
  const cabecalho = (
    <>
      <CabecalhoComVoltar
        titulo={tituloDaBusca(resultado.nicho, resultado.cidade)}
        rotulo="Voltar às buscas"
        href="/empresas-novas"
      />
      <ResumoDasEscolhas itens={resumo} className="mb-0" />
    </>
  )

  if (empresas.length === 0) {
    return (
      <>
        {cabecalho}
        <ResultadoVazio
          resultado={resultado}
          cota={cota}
          aoAmpliar={maior ? aoAmpliar : null}
          aoMudarCidade={aoMudarCidade}
          aoBuscarProximas={aoBuscarProximas}
          buscando={buscando}
        />
      </>
    )
  }

  return (
    // `data-tela-cheia`: a barra de baixo sai e o rodapé da ação fica no lugar dela.
    <div data-tela-cheia="" className="grid gap-4 pb-28">
      <div>{cabecalho}</div>

      {escolhidas.length > 0 ? (
        <BlocoDeOuro>
          <NumeroDeDestaque>{escolhidas.length}</NumeroDeDestaque>
          <p className="mt-2.5 text-xl font-extrabold">
            {escolhidas.length === 1
              ? 'empresa recém-aberta pronta para abordar'
              : 'empresas recém-abertas prontas para abordar'}
          </p>
          <p className="mt-1">
            Em {resultado.cidade.nome}, abertas {trechoDaJanela(filtros.janelaDias)}.
          </p>
        </BlocoDeOuro>
      ) : (
        // Sem ouro: não há número para olhar enquanto nenhuma estiver marcada.
        <div className={cardVariants({ variante: 'plano' })}>
          <p className="font-bold">
            {livres.length === 0 ? 'Todas já estão em campanha' : 'Nenhuma empresa marcada'}
          </p>
          <p className="text-muted-foreground mt-1">
            {livres.length === 0
              ? 'Busque as próximas 60 ou volte às buscas.'
              : 'Abra a lista e marque quem o PJ Closer deve abordar.'}
          </p>
        </div>
      )}

      <div className={cardVariants({ espaco: 'compacto' })}>
        <p className="font-bold">
          {plural(empresas.length, 'empresa com WhatsApp', 'empresas com WhatsApp')}
        </p>
        <p className="text-muted-foreground mt-0.5">
          {nova
            ? `${explicacaoDoResultado(nova.lidas, nova.descartadas, filtros.janelaDias)} Primeiro as que têm celular, depois as mais recentes.`
            : 'As empresas desta busca que ainda não entraram em campanha.'}
        </p>
        {jaBuscadas > 0 ? (
          <p className="text-muted-foreground mt-1">
            {plural(jaBuscadas, 'está desmarcada', 'estão desmarcadas')}: as que você já tinha
            buscado antes não vêm marcadas.
          </p>
        ) : null}
      </div>

      {livres.length > 0 ? (
        <Button variant="link" className="w-fit" onClick={() => setListaAberta(true)}>
          Ver a lista e tirar algumas
        </Button>
      ) : null}

      <section className={cardVariants({ variante: 'plano', className: 'grid gap-2' })}>
        <h2>Quer mais empresas desta busca?</h2>
        <p className="text-muted-foreground">
          A próxima traz as 60 seguintes, sem repetir nenhuma que você já viu.{' '}
          {cota.ilimitada
            ? 'Sua conta não tem limite de buscas.'
            : esgotada
              ? `Você já usou as ${cota.limite} buscas deste mês.`
              : notaDaCota(cota)}
        </p>
        <Button
          type="button"
          variant="outline"
          className="mt-1 w-full sm:w-fit"
          disabled={esgotada}
          carregando={buscando && 'Buscando…'}
          onClick={aoBuscarProximas}
        >
          Buscar as próximas 60
        </Button>
      </section>

      <FolhaDeTirar aberta={listaAberta} aoMudar={setListaAberta} marcadas={escolhidas.length}>
        <label className="mb-2 flex min-h-11 w-fit cursor-pointer items-center gap-3 font-semibold">
          <Checkbox
            checked={todasMarcadas}
            indeterminate={escolhidas.length > 0 && !todasMarcadas}
            disabled={livres.length === 0}
            onCheckedChange={() => setSelecao(todasMarcadas ? new Set() : new Set(livres))}
          />
          {escolhidas.length} de {livres.length} marcada{livres.length === 1 ? '' : 's'}
        </label>
        <ul aria-label="Empresas encontradas" className="grid gap-2">
          {empresas.map((empresa) => (
            <Empresa
              key={empresa.leadId}
              empresa={empresa}
              cidade={resultado.cidade}
              marcada={selecao.has(empresa.leadId) && !usadas.has(empresa.leadId)}
              usada={usadas.has(empresa.leadId)}
              comVendedor={dono(empresa)}
              agora={agora}
              aoAlternar={() => alternar(empresa.leadId)}
            />
          ))}
        </ul>
      </FolhaDeTirar>

      <RodapeDaAcao>
        <Button disabled={escolhidas.length === 0} onClick={() => setParaCampanha(escolhidas)}>
          {escolhidas.length === 0 ? 'Abordar' : rotuloDeAbordar(escolhidas.length)}
        </Button>
      </RodapeDaAcao>

      {paraCampanha ? (
        <JanelaDeCampanha
          aberta
          aoMudar={(aberta) => (aberta ? undefined : setParaCampanha(null))}
          leadIds={paraCampanha}
          nomeInicial={tituloDaBusca(resultado.nicho, resultado.cidade).replace(
            / \/ [A-Z]{2}$/,
            '',
          )}
          nicho={resultado.nicho}
          cidade={resultado.cidade.nome}
          semBuscaAutomatica
          campanhas={campanhas}
          aoConcluir={aoConcluir}
          trilha={trilha}
          vendedores={vendedores}
        />
      ) : null}
    </div>
  )
}
