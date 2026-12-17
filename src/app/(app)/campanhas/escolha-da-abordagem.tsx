'use client'

// Como a campanha puxa conversa: o PJ Closer escreve no estilo escolhido, ou o próprio usuário
// escreve a mensagem (até 3 versões, com variáveis), que sai variando a cada empresa ou exatamente
// como escrita. Usada ao criar a campanha (janela da busca) e ao editar uma campanha existente.
import { useId, useRef, useState } from 'react'
import { ESTILOS_DE_ABORDAGEM, IDS_DOS_ESTILOS, type IdDoEstilo } from '@shared/agente/estilos'
import {
  DESCRICAO_DAS_VARIAVEIS,
  limparAbordagemPropria,
  preencherMensagem,
  problemasDaAbordagemPropria,
  problemasDaVersao,
  saudacaoDaHora,
  TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA,
  VARIAVEIS_DA_MENSAGEM,
  variaveisDoTexto,
  type VariavelDaMensagem,
} from '@shared/agente/modelo-de-mensagem'
import {
  MAXIMO_DE_VERSOES,
  type AbordagemPropria,
  type ModoDaAbordagemPropria,
} from '@shared/contratos/abordagem'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import { exemploDoEstiloNaBusca } from '@/app/(app)/buscar/exemplos-de-estilo'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

export interface RascunhoDaAbordagem {
  tipo: 'pj-closer' | 'propria'
  estilo: IdDoEstilo
  modo: ModoDaAbordagemPropria
  versoes: string[]
}

/** Empresa de exemplo para a prévia da mensagem própria. */
export interface EmpresaDeExemplo {
  empresa: string
  nicho: string | null
  cidade: string | null
}

const EMPRESA_PADRAO: EmpresaDeExemplo = {
  empresa: 'Barbearia do Zé',
  nicho: 'barbearia',
  cidade: 'Santo André',
}

export function rascunhoInicial(
  estilo: IdDoEstilo,
  propria: AbordagemPropria | null = null,
): RascunhoDaAbordagem {
  return propria
    ? { tipo: 'propria', estilo, modo: propria.modo, versoes: [...propria.versoes] }
    : { tipo: 'pj-closer', estilo, modo: 'variar', versoes: [''] }
}

/** O que vai para a API: o estilo e a mensagem própria (ou `null`). */
export function abordagemDoRascunho(rascunho: RascunhoDaAbordagem): {
  estilo: IdDoEstilo
  abordagemPropria: AbordagemPropria | null
} {
  return {
    estilo: rascunho.estilo,
    abordagemPropria:
      rascunho.tipo === 'propria'
        ? limparAbordagemPropria({ modo: rascunho.modo, versoes: rascunho.versoes })
        : null,
  }
}

/** Primeiro problema que impede salvar, ou `null`. */
export function problemaDoRascunho(rascunho: RascunhoDaAbordagem): string | null {
  const { abordagemPropria } = abordagemDoRascunho(rascunho)
  if (!abordagemPropria) return null
  return problemasDaAbordagemPropria(abordagemPropria)[0] ?? null
}

function OpcaoDeRadio({
  nome,
  marcada,
  aoMarcar,
  titulo,
  descricao,
}: {
  nome: string
  marcada: boolean
  aoMarcar: () => void
  titulo: string
  descricao: string
}) {
  return (
    <label
      className={cardVariants({
        variante: 'selecionavel',
        espaco: 'compacto',
        className: 'flex items-start gap-3',
      })}
    >
      <input
        type="radio"
        name={nome}
        className="accent-petroleo mt-1 size-5 shrink-0"
        checked={marcada}
        onChange={aoMarcar}
      />
      <span className="grid min-w-0 gap-0.5">
        <span className="text-base font-semibold">{titulo}</span>
        <span className="text-muted-foreground text-base leading-snug">{descricao}</span>
      </span>
    </label>
  )
}

function EscolhaDoEstilo({
  estilo,
  aoMudar,
  trilha,
}: {
  estilo: IdDoEstilo
  aoMudar: (estilo: IdDoEstilo) => void
  trilha?: TrilhaDeOferta | null
}) {
  const nome = useId()
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-base font-semibold">Estilo</legend>
      {IDS_DOS_ESTILOS.map((id) => (
        <OpcaoDeRadio
          key={id}
          nome={nome}
          marcada={estilo === id}
          aoMarcar={() => aoMudar(id)}
          titulo={ESTILOS_DE_ABORDAGEM[id].nome}
          descricao={ESTILOS_DE_ABORDAGEM[id].descricao}
        />
      ))}
      <div className="bg-muted mt-1 rounded-lg p-3">
        <p className="text-muted-foreground text-base font-semibold">
          Exemplo no estilo {ESTILOS_DE_ABORDAGEM[estilo].nome.toLowerCase()}
        </p>
        <p className="mt-1 text-base leading-snug">{exemploDoEstiloNaBusca(estilo, trilha)}</p>
        <p className="text-muted-foreground mt-2 text-base leading-snug">
          A mensagem de verdade é escrita para cada empresa, com o seu nome e a sua oferta.
        </p>
      </div>
    </fieldset>
  )
}

function EditorDaVersao({
  indice,
  texto,
  aoMudar,
  aoRemover,
  exemplo,
}: {
  indice: number
  texto: string
  aoMudar: (texto: string) => void
  aoRemover: (() => void) | null
  exemplo: EmpresaDeExemplo
}) {
  const id = useId()
  const campo = useRef<HTMLTextAreaElement>(null)
  // A saudação da prévia é a da hora em que a janela abriu.
  const [saudacao] = useState(() => saudacaoDaHora(Date.now()))
  const problemas = texto.trim() ? problemasDaVersao(texto) : []
  const previa = texto.trim()
    ? preencherMensagem(texto, {
        saudacao,
        empresa: exemplo.empresa,
        nicho: exemplo.nicho,
        cidade: exemplo.cidade,
      })
    : null
  // Variáveis conhecidas que o exemplo não tem: a prévia não sai e a tela diz por quê.
  const semValor = texto.trim()
    ? VARIAVEIS_DA_MENSAGEM.filter(
        (variavel) =>
          variavel !== 'saudacao' &&
          variaveisDoTexto(texto).includes(variavel) &&
          !exemplo[variavel]?.trim(),
      )
    : []

  function inserir(variavel: VariavelDaMensagem) {
    const elemento = campo.current
    const marcador = `{${variavel}}`
    if (!elemento) {
      aoMudar(`${texto}${marcador}`)
      return
    }
    const inicio = elemento.selectionStart ?? texto.length
    const fim = elemento.selectionEnd ?? texto.length
    aoMudar(`${texto.slice(0, inicio)}${marcador}${texto.slice(fim)}`)
    requestAnimationFrame(() => {
      elemento.focus()
      elemento.setSelectionRange(inicio + marcador.length, inicio + marcador.length)
    })
  }

  return (
    <div className="grid min-w-0 gap-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>Versão {indice + 1}</Label>
        {aoRemover ? (
          <Button type="button" variant="link" onClick={aoRemover}>
            Remover
          </Button>
        ) : null}
      </div>
      <Textarea
        id={id}
        ref={campo}
        rows={5}
        value={texto}
        placeholder="{saudacao}! Tudo bem? Aqui é a Ana, faço sites para {nicho} em {cidade}. Posso mostrar como ficaria o da {empresa}?"
        // Teclado do celular: frase com maiúscula no começo e "Enter" quebrando linha.
        autoCapitalize="sentences"
        enterKeyHint="enter"
        aria-invalid={problemas.length ? true : undefined}
        onChange={(evento) => aoMudar(evento.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-base">Inserir:</span>
        {VARIAVEIS_DA_MENSAGEM.map((variavel) => (
          <button
            key={variavel}
            type="button"
            title={DESCRICAO_DAS_VARIAVEIS[variavel]}
            className="bg-muted hover:bg-border active:bg-border focus-visible:ring-ring min-h-11 cursor-pointer rounded-full px-3.5 font-mono text-sm focus-visible:ring-2 focus-visible:outline-none"
            onClick={() => inserir(variavel)}
          >
            {`{${variavel}}`}
          </button>
        ))}
        <span className="text-muted-foreground ml-auto text-base tabular-nums">
          {texto.trim().length}/{TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA}
        </span>
      </div>
      {problemas.length ? (
        <ul role="alert" className="text-destructive grid gap-1 text-base leading-snug font-medium">
          {problemas.map((problema) => (
            <li key={problema}>{problema}</li>
          ))}
        </ul>
      ) : null}
      {previa ? (
        <div className="bg-muted rounded-lg p-3">
          <p className="text-muted-foreground text-base font-semibold wrap-anywhere">
            Como chega para a {exemplo.empresa}
          </p>
          <p className="mt-1 text-base leading-snug wrap-anywhere whitespace-pre-line">{previa}</p>
        </div>
      ) : semValor.length ? (
        <p className="text-muted-foreground text-base leading-snug">
          Sem prévia: a empresa de exemplo não tem{' '}
          <span className="font-mono">{semValor.map((nome) => `{${nome}}`).join(', ')}</span>.
          Empresas assim recebem outra versão ou a mensagem escrita pelo PJ Closer.
        </p>
      ) : null}
    </div>
  )
}

function EditorDaMensagemPropria({
  rascunho,
  aoMudar,
  exemplo,
}: {
  rascunho: RascunhoDaAbordagem
  aoMudar: (rascunho: RascunhoDaAbordagem) => void
  exemplo: EmpresaDeExemplo
}) {
  const nomeDoModo = useId()
  const versoes = rascunho.versoes.length ? rascunho.versoes : ['']

  function mudarVersao(indice: number, texto: string) {
    aoMudar({ ...rascunho, versoes: versoes.map((v, i) => (i === indice ? texto : v)) })
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <p className="text-base">
          Escreva a primeira mensagem do seu jeito. Use as variáveis para cada empresa receber o
          próprio nome, tipo de empresa e cidade.
        </p>
        <ul className="text-muted-foreground grid gap-0.5 text-base leading-snug">
          {VARIAVEIS_DA_MENSAGEM.map((variavel) => (
            <li key={variavel}>
              <span className="font-mono">{`{${variavel}}`}</span>:{' '}
              {DESCRICAO_DAS_VARIAVEIS[variavel]}
            </li>
          ))}
        </ul>
      </div>

      {versoes.map((texto, indice) => (
        <EditorDaVersao
          key={indice}
          indice={indice}
          texto={texto}
          exemplo={exemplo}
          aoMudar={(novo) => mudarVersao(indice, novo)}
          aoRemover={
            versoes.length > 1
              ? () => aoMudar({ ...rascunho, versoes: versoes.filter((_, i) => i !== indice) })
              : null
          }
        />
      ))}
      {versoes.length < MAXIMO_DE_VERSOES ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => aoMudar({ ...rascunho, versoes: [...versoes, ''] })}
        >
          Adicionar outra versão
        </Button>
      ) : null}
      {versoes.length > 1 ? (
        <p className="text-muted-foreground -mt-2 text-base">
          O PJ Closer alterna entre as versões, uma por empresa.
        </p>
      ) : null}

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-base font-semibold">Como a mensagem sai</legend>
        <OpcaoDeRadio
          nome={nomeDoModo}
          marcada={rascunho.modo === 'variar'}
          aoMarcar={() => aoMudar({ ...rascunho, modo: 'variar' })}
          titulo="Variando a cada empresa (recomendado)"
          descricao="O PJ Closer varia só a saudação e o jeito de chamar a empresa (por exemplo, “Oi”, “Boa tarde, pessoal do Salão Bela”). O resto sai exatamente como você escreveu. Comece a mensagem com uma saudação para ela variar."
        />
        <OpcaoDeRadio
          nome={nomeDoModo}
          marcada={rascunho.modo === 'exato'}
          aoMarcar={() => aoMudar({ ...rascunho, modo: 'exato' })}
          titulo="Exatamente como escrevi"
          descricao="Só as variáveis mudam de uma empresa para outra."
        />
        {rascunho.modo === 'exato' ? (
          <p
            role="note"
            className="bg-atencao-claro text-foreground rounded-lg p-3 text-base leading-snug"
          >
            <strong>Atenção:</strong> mensagens iguais enviadas para muitas empresas aumentam o
            risco de restrição do seu número pelo WhatsApp. Escrever 2 ou 3 versões diminui esse
            risco.
          </p>
        ) : null}
      </fieldset>

      <p className="text-muted-foreground text-base leading-snug">
        A mensagem não pode ter link nem passar de {TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA} caracteres.
        Se uma versão não servir para alguma empresa (por exemplo, empresa sem cidade com{' '}
        <span className="font-mono">{'{cidade}'}</span>), o PJ Closer escreve a mensagem dela no
        estilo {ESTILOS_DE_ABORDAGEM[rascunho.estilo].nome.toLowerCase()}. As retomadas e as
        respostas continuam com o PJ Closer.
      </p>
    </div>
  )
}

export function EscolhaDaAbordagem({
  rascunho,
  aoMudar,
  trilha,
  exemplo = EMPRESA_PADRAO,
}: {
  rascunho: RascunhoDaAbordagem
  aoMudar: (rascunho: RascunhoDaAbordagem) => void
  trilha?: TrilhaDeOferta | null
  exemplo?: EmpresaDeExemplo
}) {
  const nomeDoTipo = useId()
  return (
    <div className="grid gap-4">
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-base font-semibold">Como o PJ Closer puxa conversa</legend>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { valor: 'pj-closer', rotulo: 'O PJ Closer escreve' },
              { valor: 'propria', rotulo: 'Eu escrevo' },
            ] as const
          ).map((opcao) => (
            <label
              key={opcao.valor}
              className="bg-pedra has-checked:bg-petroleo has-focus-visible:ring-ring flex min-h-11 cursor-pointer items-center justify-center rounded-full px-3 py-2 text-center text-base font-semibold has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-offset-2"
            >
              <input
                type="radio"
                name={nomeDoTipo}
                className="sr-only"
                checked={rascunho.tipo === opcao.valor}
                onChange={() => aoMudar({ ...rascunho, tipo: opcao.valor })}
              />
              {opcao.rotulo}
            </label>
          ))}
        </div>
      </fieldset>
      {rascunho.tipo === 'pj-closer' ? (
        <EscolhaDoEstilo
          estilo={rascunho.estilo}
          aoMudar={(estilo) => aoMudar({ ...rascunho, estilo })}
          trilha={trilha}
        />
      ) : (
        <EditorDaMensagemPropria rascunho={rascunho} aoMudar={aoMudar} exemplo={exemplo} />
      )}
    </div>
  )
}
