// As telas antigas do painel que seguem em uso dentro de Ajustes (lista de bloqueio, pedido de
// apagamento e as rotinas do motor), só com o que mostrar: recebem os dados prontos do repositório
// (`shared/db/repos/admin`). Quem busca os dados e confere o acesso é o `page.tsx` de cada rota.
import Link from 'next/link'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Secao } from '@/components/base/pagina'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { AcaoNoHistorico } from '@shared/db/repos/admin/acoes'
import { jaAtendido, type LevantamentoDoApagamento } from '@shared/db/repos/admin/apagamento'
import type { BloqueioNoPainel, Paginado, RotinaDoMotor } from '@shared/db/repos/admin/admin'
import { RemoverBloqueio } from './acoes'
import { ApagarEmpresa } from './apagar-empresa'
import { BLOQUEIO, MODULO, ROTINA, duracao, haQuanto, numero, quando, telefone } from './formatos'
import { cnpjFormatado, ListaDoHistorico, plural } from './historico'
import { CabecaDaSecao } from './pecas'
import { Nada, Paginacao, Tabela } from './tabela'
import { cn } from '@/lib/utils'

// O nome da conta é o caminho para o detalhe: no celular, alvo de toque de 44 px.
const linkDeConta =
  'text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center font-semibold underline-offset-2 hover:underline focus-visible:underline outline-none'

function Conta({
  id,
  nome,
  cartaoInteiro = false,
}: {
  id: string
  nome: string
  /** No cartão do celular, o toque em qualquer ponto do cartão abre a conta. */
  cartaoInteiro?: boolean
}) {
  return (
    <Link
      href={`/admin/contas/${encodeURIComponent(id)}`}
      className={cn(
        linkDeConta,
        cartaoInteiro && 'max-md:after:absolute max-md:after:inset-0 max-md:after:rounded-xl',
      )}
    >
      {nome}
    </Link>
  )
}

// ---------------------------------------------------------------------------------------------
// Lista de bloqueio
// ---------------------------------------------------------------------------------------------

export function TelaDeBloqueio({
  bloqueios,
  consulta,
  acoes,
}: {
  bloqueios: Paginado<BloqueioNoPainel>
  /** Resultado da consulta por telefone, quando houve uma. */
  consulta: { telefone: string; bloqueio: BloqueioNoPainel | null } | null
  /** Remoções feitas pelo painel, da mais recente para a mais antiga. */
  acoes: AcaoNoHistorico[]
}) {
  return (
    <>
      <CabecaDaSecao titulo="Bloqueio">
        {numero(bloqueios.total)} números que recusaram ou pediram para parar. Vale para todas as
        contas.
      </CabecaDaSecao>

      <form
        action="/admin/ajustes/bloqueio"
        method="get"
        className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end"
      >
        <div className="min-w-0 sm:flex-1">
          <Label htmlFor="telefone">Consultar um número</Label>
          <Input
            id="telefone"
            name="telefone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            enterKeyHint="search"
            required
            defaultValue={consulta?.telefone ?? ''}
            placeholder="Ex.: (11) 98765-4321"
            className="mt-1.5"
          />
        </div>
        <Button type="submit" className="max-sm:w-full">
          Consultar número
        </Button>
      </form>

      {consulta ? (
        <div className="mt-4 max-w-xl">
          {consulta.bloqueio ? (
            <AvisoFixo
              tom="perigo"
              titulo={`${telefone(consulta.bloqueio.telefone)} está bloqueado`}
              acao={<RemoverBloqueio telefone={consulta.bloqueio.telefone} />}
            >
              {BLOQUEIO[consulta.bloqueio.motivo]}, em {quando(consulta.bloqueio.criadoEm)}. Nenhuma
              conta aborda este número.
            </AvisoFixo>
          ) : (
            <AvisoFixo tom="sucesso" titulo="Este número não está na lista">
              Consultado como digitado: {consulta.telefone}.
            </AvisoFixo>
          )}
        </div>
      ) : null}

      <Secao titulo="Bloqueios recentes">
        {bloqueios.itens.length > 0 ? (
          <>
            <Tabela
              rotulo="Bloqueios recentes"
              cartoes
              chave={(b) => b.telefone}
              linhas={bloqueios.itens}
              colunas={[
                {
                  titulo: 'Número',
                  noCartao: 'principal',
                  celula: (b) => (
                    <span className="font-semibold whitespace-nowrap">{telefone(b.telefone)}</span>
                  ),
                },
                { titulo: 'Motivo', celula: (b) => BLOQUEIO[b.motivo] },
                { titulo: 'Bloqueado em', aDireita: true, celula: (b) => quando(b.criadoEm) },
                {
                  titulo: 'Ação',
                  noCartao: 'acao',
                  aDireita: true,
                  celula: (b) => <RemoverBloqueio telefone={b.telefone} />,
                },
              ]}
            />
            <Paginacao
              caminho="/admin/ajustes/bloqueio"
              pagina={bloqueios.pagina}
              paginas={bloqueios.paginas}
              total={bloqueios.total}
            />
          </>
        ) : (
          <Nada>Nenhum número bloqueado nesta página.</Nada>
        )}
      </Secao>

      <Secao titulo="Bloqueios removidos pelo painel">
        <ListaDoHistorico acoes={acoes} vazio="Nenhum bloqueio foi removido pelo painel." />
      </Secao>
    </>
  )
}

// ---------------------------------------------------------------------------------------------
// Pedido de apagamento de uma empresa
// ---------------------------------------------------------------------------------------------

export function TelaDoApagamento({
  consulta,
  acoes,
}: {
  /** O que foi buscado; `levantamento` é `null` quando o texto não é telefone nem CNPJ. */
  consulta: { digitado: string; levantamento: LevantamentoDoApagamento | null } | null
  /** Apagamentos feitos pelo painel, do mais recente para o mais antigo. */
  acoes: AcaoNoHistorico[]
}) {
  const levantamento = consulta?.levantamento ?? null
  return (
    <>
      <CabecaDaSecao titulo="Apagamento">
        Tira um telefone ou um CNPJ de todas as contas e impede que volte.
      </CabecaDaSecao>

      <form
        action="/admin/ajustes/apagamento"
        method="get"
        className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end"
      >
        <div className="min-w-0 sm:flex-1">
          <Label htmlFor="alvo">Telefone ou CNPJ da empresa</Label>
          <Input
            id="alvo"
            name="alvo"
            autoComplete="off"
            enterKeyHint="search"
            required
            defaultValue={consulta?.digitado ?? ''}
            placeholder="Ex.: 5511987654321 ou 12.345.678/0001-90"
            className="mt-1.5"
          />
        </div>
        <Button type="submit" className="max-sm:w-full">
          Buscar
        </Button>
      </form>

      {consulta && !levantamento ? (
        <div className="mt-4 max-w-xl">
          <AvisoFixo tom="atencao" titulo="Não é um telefone nem um CNPJ">
            Telefone do Brasil com DDD (5511987654321) ou CNPJ com 14 caracteres e os dígitos
            verificadores certos. CPF não serve: o pedido é da empresa.
          </AvisoFixo>
        </div>
      ) : null}

      {levantamento ? <ResultadoDoApagamento levantamento={levantamento} /> : null}

      <Secao titulo="Empresas apagadas pelo painel">
        <ListaDoHistorico acoes={acoes} vazio="Nenhuma empresa foi apagada pelo painel." />
      </Secao>
    </>
  )
}

function ResultadoDoApagamento({ levantamento }: { levantamento: LevantamentoDoApagamento }) {
  const { alvo, contas, outros } = levantamento
  const rotuloDoAlvo =
    alvo.tipo === 'cnpj'
      ? `o CNPJ ${cnpjFormatado(alvo.valor)}`
      : `o telefone ${telefone(alvo.valor)}`
  const soma = (campo: 'leads' | 'conversas' | 'mensagens') =>
    contas.reduce((total, conta) => total + conta[campo], 0)
  const resumo = `${plural(soma('conversas'), 'conversa', 'conversas')} e ${plural(soma('leads'), 'empresa da lista', 'empresas da lista')} em ${plural(contas.length, 'conta', 'contas')}`

  if (jaAtendido(levantamento)) {
    return (
      <div className="mt-4 max-w-xl">
        <AvisoFixo tom="sucesso" titulo="Nada a apagar">
          Nenhuma conta tem dado desta empresa
          {levantamento.telefones.length ? ', e os números já estão na lista de bloqueio' : ''}.
          {levantamento.telefones.length === 0 && levantamento.cnpjs.length === 0
            ? ' Confira o número ou o CNPJ.'
            : ''}
        </AvisoFixo>
      </div>
    )
  }

  const { cnpjsEncontrados, foraDoPedido } = levantamento
  return (
    <>
      <Secao
        titulo="O que fica bloqueado"
        descricao={
          alvo.tipo === 'cnpj'
            ? 'Nenhuma conta aborda estes números de novo, e o CNPJ sai das buscas de empresas recém-abertas.'
            : 'Nenhuma conta aborda este número de novo.'
        }
      >
        <ul className="grid gap-2 text-base">
          {levantamento.cnpjs.map((cnpj) => (
            <li key={cnpj}>
              CNPJ <span className="font-semibold">{cnpjFormatado(cnpj)}</span>
            </li>
          ))}
          {levantamento.telefones.map((numeroDaEmpresa) => (
            <li key={numeroDaEmpresa} className="font-semibold whitespace-nowrap">
              {telefone(numeroDaEmpresa)}
            </li>
          ))}
          {levantamento.telefones.length === 0 ? (
            <li className="text-muted-foreground">Nenhum telefone achado para este CNPJ.</li>
          ) : null}
        </ul>
      </Secao>

      <Secao
        titulo="O que sai de cada conta"
        descricao="Só as contagens: o conteúdo não aparece aqui."
      >
        {contas.length > 0 ? (
          <Tabela
            rotulo="O que sai de cada conta"
            cartoes
            chave={(c) => c.contaId}
            linhas={contas}
            colunas={[
              {
                titulo: 'Conta',
                noCartao: 'principal',
                className: 'min-w-40',
                celula: (c) =>
                  c.nome ? (
                    <Conta id={c.contaId} nome={c.nome} />
                  ) : (
                    <span className="text-muted-foreground">Conta apagada</span>
                  ),
              },
              { titulo: 'Conversas', aDireita: true, celula: (c) => numero(c.conversas) },
              { titulo: 'Mensagens', aDireita: true, celula: (c) => numero(c.mensagens) },
              { titulo: 'Empresas da lista', aDireita: true, celula: (c) => numero(c.leads) },
            ]}
          />
        ) : (
          <Nada>Nenhuma conta tem conversa ou empresa da lista com estes dados.</Nada>
        )}
        {outros.reservas + outros.verificacoes + outros.avisos + outros.empresasVistas > 0 ? (
          <p className="text-muted-foreground mt-3 text-base">
            Também saem {plural(outros.reservas, 'reserva', 'reservas')},{' '}
            {plural(outros.verificacoes, 'verificação de WhatsApp', 'verificações de WhatsApp')},{' '}
            {plural(outros.avisos, 'aviso recebido', 'avisos recebidos')} e{' '}
            {plural(outros.empresasVistas, 'marca de empresa vista', 'marcas de empresa vista')}.
          </p>
        ) : null}
      </Secao>

      {cnpjsEncontrados.length > 0 ? (
        <div className="mt-4 max-w-xl">
          <AvisoFixo tom="atencao" titulo="Este pedido não apaga o CNPJ">
            Há {plural(cnpjsEncontrados.length, 'empresa', 'empresas')} da lista com este número e
            CNPJ {cnpjsEncontrados.map(cnpjFormatado).join(', ')}. Só o número sai. Se o titular
            pediu para apagar a empresa, busque pelo CNPJ.
          </AvisoFixo>
        </div>
      ) : null}

      {foraDoPedido.leads + foraDoPedido.conversas > 0 ? (
        <div className="mt-4 max-w-xl">
          <AvisoFixo tom="atencao" titulo="Outras empresas usam estes números">
            Ficam {plural(foraDoPedido.leads, 'empresa da lista', 'empresas da lista')} e{' '}
            {plural(foraDoPedido.conversas, 'conversa', 'conversas')} com estes números, de outro
            CNPJ ou sem CNPJ (pode ser telefone de contador ou de central). Os números ficam
            bloqueados. Para apagar também esses dados, busque pelo telefone.
          </AvisoFixo>
        </div>
      ) : null}

      <div className="mt-6">
        <ApagarEmpresa alvo={alvo.valor} rotuloDoAlvo={rotuloDoAlvo} resumo={resumo} />
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------------------------
// Motor
// ---------------------------------------------------------------------------------------------

export function TabelaDeRotinas({ rotinas, agora }: { rotinas: RotinaDoMotor[]; agora: number }) {
  return (
    <Tabela
      rotulo="Rotinas do motor"
      cartoes
      chave={(r) => r.modulo}
      linhas={rotinas}
      colunas={[
        {
          titulo: 'Módulo',
          noCartao: 'principal',
          className: 'min-w-44',
          celula: (r) => <span className="font-semibold">{MODULO[r.modulo]}</span>,
        },
        {
          titulo: 'Situação',
          celula: (r) =>
            r.intervaloMin === null && r.ultimaExecucaoEm === null ? (
              <Badge variant="contorno">Sem rotina</Badge>
            ) : (
              <Badge variant={ROTINA[r.situacao].tom}>{ROTINA[r.situacao].rotulo}</Badge>
            ),
        },
        {
          titulo: 'Roda a cada',
          noCartao: 'oculta',
          aDireita: true,
          celula: (r) => (r.intervaloMin === null ? '—' : `${r.intervaloMin} min`),
        },
        {
          titulo: 'Última execução',
          aDireita: true,
          celula: (r) => (
            <>
              {quando(r.ultimaExecucaoEm)}
              <span className="text-muted-foreground block">
                {haQuanto(r.ultimaExecucaoEm, agora)}
              </span>
            </>
          ),
        },
        {
          titulo: 'Duração',
          noCartao: 'oculta',
          aDireita: true,
          celula: (r) => duracao(r.duracaoMs),
        },
        {
          titulo: 'Último erro',
          noCartao: 'bloco',
          vazia: (r) => !r.ultimoErro,
          className: 'min-w-64',
          celula: (r) =>
            r.ultimoErro ? (
              <>
                <code className="text-sm break-words">{r.ultimoErro}</code>
                <span className="text-muted-foreground block">{quando(r.ultimoErroEm)}</span>
              </>
            ) : (
              '—'
            ),
        },
      ]}
    />
  )
}
