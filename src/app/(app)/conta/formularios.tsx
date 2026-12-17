'use client'

// Os formulários das folhas: perfil de venda ("Sua oferta"), estilos de abordagem e dias e horário
// (na página do vendedor, cada um nas rotas daquele vendedor: `base`) e os avisos (na Conta). Cada
// um grava pela rota e devolve o que ficou valendo.

import { useState } from 'react'
import { SparklesIcon } from 'lucide-react'
import { z } from 'zod'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import {
  BotaoDeEnviar,
  CampoDeTexto,
  Formulario,
  useFormulario,
} from '@/components/base/formulario'
import { Button } from '@/components/ui/button'
import {
  IDS_DAS_PERGUNTAS,
  PERGUNTAS_DA_ENTREVISTA,
  perguntasDaTrilha,
  validarRespostas,
  type IdDaPergunta,
  type RespostasDaEntrevista,
} from '@shared/agente/entrevista'
import { IDS_DOS_ESTILOS, type IdDoEstilo } from '@shared/agente/estilos'
import { formatarReais } from '@shared/agente/regras'
import type { JanelaDeEnvio } from '@shared/contratos/conta'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import type { OfertaNaTela } from '@/app/api/conta/_lib/tratadores'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import {
  CamposDoContato,
  esquemaDoContato,
  gravarContato,
  valoresDoContato,
} from '@/app/(onboarding)/comecar/passos/contato'
import { CampoDosEstilos } from '@/app/(onboarding)/comecar/passos/estilos'
import {
  CampoDoTextoDoPerfil,
  esquemaDoTextoDoPerfil,
} from '@/app/(onboarding)/comecar/passos/perfil'
import { CampoDaResposta } from '@/app/(onboarding)/comecar/passos/perguntas'
import { AcoesDaFolha } from './folha'

/** O que as seções de oferta, estilos e avisos precisam saber da conta. Vem do servidor, já gravado. */
export interface OfertaEAvisosIniciais {
  respostas: RespostasDaEntrevista
  texto: string
  precoAPartirDeCentavos: number | null
  portfolioUrl: string | null
  nomeDeApresentacao: string | null
  estilos: IdDoEstilo[]
  whatsappPessoal: string | null
  janela: JanelaDeEnvio
  /** Trilha escolhida no onboarding; `null` nas contas de antes das trilhas (textos genéricos). */
  trilha?: TrilhaDeOferta | null
}

// ---------------------------------------------------------------------------------------------
// Perfil de venda: as respostas das perguntas e o texto, gravados juntos
// ---------------------------------------------------------------------------------------------

const esquemaDoPerfil = z
  .object({
    respostas: z.object({
      apresentacao: z.string(),
      oferta: z.string(),
      publico: z.string(),
      preco: z.string(),
      prazo: z.string(),
      portfolio: z.string(),
      diferenciais: z.string(),
    } satisfies Record<IdDaPergunta, z.ZodString>),
    texto: esquemaDoTextoDoPerfil,
  })
  .superRefine((valores, contexto) => {
    // A mesma conferência do onboarding e do servidor, com o erro em cada pergunta.
    const vistas = new Set<IdDaPergunta>()
    for (const problema of validarRespostas(valores.respostas)) {
      if (vistas.has(problema.pergunta)) continue
      vistas.add(problema.pergunta)
      contexto.addIssue({
        code: 'custom',
        path: ['respostas', problema.pergunta],
        message: problema.mensagem,
      })
    }
  })

type ValoresDoPerfil = z.output<typeof esquemaDoPerfil>

function respostasCompletas(respostas: RespostasDaEntrevista): Record<IdDaPergunta, string> {
  const completas = {} as Record<IdDaPergunta, string>
  for (const id of IDS_DAS_PERGUNTAS) completas[id] = respostas[id] ?? ''
  return completas
}

/** As rotas do perfil e dos estilos do vendedor principal (as de antes dos vendedores). */
const ROTAS_DA_CONTA = '/api/conta'

export function FormularioDoPerfil({
  dados,
  base = ROTAS_DA_CONTA,
  aoFechar,
  aoSalvar,
}: {
  dados: OfertaEAvisosIniciais
  /** As rotas de um vendedor: `/api/vendedores/<id>`. */
  base?: string
  aoFechar: () => void
  aoSalvar: (oferta: OfertaNaTela) => void
}) {
  const formulario = useFormulario(esquemaDoPerfil, {
    respostas: respostasCompletas(dados.respostas),
    texto: dados.texto,
  })
  const [redigindo, setRedigindo] = useState(false)

  /** Mostra no campo certo os erros que a rota apontou. Devolve `false` se não apontou nenhum. */
  function mostrarErrosDosCampos(falha: unknown): boolean {
    const campos = falha instanceof ErroDoPedido ? falha.campos : {}
    let mostrou = false
    for (const [campo, mensagem] of Object.entries(campos)) {
      const id = campo.replace(/^respostas\./, '')
      if (campo === 'texto') formulario.setError('texto', { message: mensagem })
      else if ((IDS_DAS_PERGUNTAS as readonly string[]).includes(id)) {
        formulario.setError(`respostas.${id as IdDaPergunta}`, { message: mensagem })
      } else continue
      mostrou = true
    }
    return mostrou
  }

  async function redigir() {
    // O PJ Closer escreve com as respostas que estão na tela: elas precisam estar certas antes.
    if (!(await formulario.trigger('respostas'))) {
      avisar.atencao('Confira as respostas antes.', 'Há uma resposta para corrigir acima.')
      return
    }
    setRedigindo(true)
    try {
      const { texto } = await pedir<{ texto: string }>(`${base}/oferta/redigir`, 'POST', {
        respostas: formulario.getValues('respostas'),
      })
      formulario.setValue('texto', texto, { shouldDirty: true, shouldValidate: true })
      avisar.sucesso('Texto novo escrito.', 'Leia, ajuste o que quiser e salve.')
    } catch (falha) {
      if (!mostrarErrosDosCampos(falha)) {
        avisar.erro('O texto não foi escrito.', mensagemDoErro(falha))
      }
    } finally {
      setRedigindo(false)
    }
  }

  async function salvar(valores: ValoresDoPerfil) {
    try {
      const oferta = await pedir<OfertaNaTela>(`${base}/oferta`, 'PUT', valores)
      aoSalvar(oferta)
      if (oferta.revisarTexto) {
        avisar.atencao(
          'Perfil salvo. Confira o preço no texto.',
          oferta.precoAPartirDeCentavos === null
            ? 'O texto cita um valor, mas o preço ficou em branco. Se for engano, abra o perfil de novo e ajuste.'
            : `O texto cita um valor diferente de ${formatarReais(oferta.precoAPartirDeCentavos)}. Se for engano, abra o perfil de novo e ajuste.`,
        )
      } else {
        avisar.sucesso('Perfil de venda salvo.', 'O PJ Closer já usa o perfil novo.')
      }
    } catch (falha) {
      if (!mostrarErrosDosCampos(falha)) {
        avisar.erro('Não foi possível salvar o perfil.', mensagemDoErro(falha))
      }
    }
  }

  return (
    <Formulario formulario={formulario} aoEnviar={salvar}>
      <fieldset className="grid gap-5">
        <legend className="mb-1 font-semibold">Suas respostas</legend>
        {(dados.trilha ? perguntasDaTrilha(dados.trilha) : PERGUNTAS_DA_ENTREVISTA).map(
          (pergunta) => (
            <CampoDaResposta
              key={pergunta.id}
              pergunta={pergunta}
              nome={`respostas.${pergunta.id}`}
              rotulo={
                pergunta.obrigatoria
                  ? pergunta.pergunta
                  : `${pergunta.pergunta} (pode ficar em branco)`
              }
              ajuda={pergunta.ajuda}
            />
          ),
        )}
      </fieldset>

      <div className="grid gap-3 border-t pt-5">
        <CampoDoTextoDoPerfil />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            type="button"
            variant="secondary"
            onClick={redigir}
            carregando={redigindo && 'Escrevendo…'}
          >
            <SparklesIcon aria-hidden="true" />
            Escrever de novo com o PJ Closer
          </Button>
          <p className="text-muted-foreground min-w-0 flex-1 basis-56 text-base">
            O PJ Closer escreve um texto novo com as respostas acima e troca o que está no campo.
            Nada muda nas conversas até você salvar.
          </p>
        </div>
      </div>

      <AvisoFixo tom="info" titulo="Mudou uma resposta? Confira o texto">
        O PJ Closer lê o texto do perfil, não as respostas. Se você mudou o preço, o prazo ou o que
        vende, ajuste o texto também (ou peça um novo ao PJ Closer) antes de salvar.
      </AvisoFixo>

      <AcoesDaFolha aoFechar={aoFechar}>
        <BotaoDeEnviar disabled={redigindo} enviando="Salvando…">
          Salvar perfil de venda
        </BotaoDeEnviar>
      </AcoesDaFolha>
    </Formulario>
  )
}

// ---------------------------------------------------------------------------------------------
// Estilos de abordagem
// ---------------------------------------------------------------------------------------------

const esquemaDosEstilos = z.object({
  estilos: z.array(z.enum(IDS_DOS_ESTILOS)).min(1, 'Escolha pelo menos um estilo.'),
})

export function FormularioDosEstilos({
  estilos,
  nome,
  trilha,
  base = ROTAS_DA_CONTA,
  aoFechar,
  aoSalvar,
}: {
  base?: string
  estilos: IdDoEstilo[]
  nome: string
  trilha: TrilhaDeOferta | null
  aoFechar: () => void
  aoSalvar: (estilos: IdDoEstilo[]) => void
}) {
  const formulario = useFormulario(esquemaDosEstilos, { estilos })

  async function salvar(valores: z.output<typeof esquemaDosEstilos>) {
    try {
      const salvo = await pedir<{ estilos: IdDoEstilo[] }>(`${base}/estilos`, 'PUT', valores)
      aoSalvar(salvo.estilos)
      avisar.sucesso('Estilos salvos.', 'Eles aparecem na criação da próxima campanha.')
    } catch (falha) {
      const doCampo = falha instanceof ErroDoPedido ? falha.campos.estilos : undefined
      if (doCampo) formulario.setError('estilos', { message: doCampo })
      else avisar.erro('Não foi possível salvar os estilos.', mensagemDoErro(falha))
    }
  }

  return (
    <Formulario formulario={formulario} aoEnviar={salvar}>
      <CampoDosEstilos nome={nome} trilha={trilha} />
      <AcoesDaFolha aoFechar={aoFechar}>
        <BotaoDeEnviar enviando="Salvando…">Salvar estilos</BotaoDeEnviar>
      </AcoesDaFolha>
    </Formulario>
  )
}

// ---------------------------------------------------------------------------------------------
// Dias e horário de envio de um vendedor (cada vendedor tem o seu)
// ---------------------------------------------------------------------------------------------

export function FormularioDoHorario({
  janela,
  base,
  aoFechar,
  aoSalvar,
}: {
  janela: JanelaDeEnvio
  /** As rotas do vendedor: `/api/vendedores/<id>`. */
  base: string
  aoFechar: () => void
  aoSalvar: (janela: JanelaDeEnvio) => void
}) {
  const formulario = useFormulario(esquemaDoContato, valoresDoContato(null, janela))

  async function salvar(valores: z.output<typeof esquemaDoContato>) {
    try {
      const salvo = await pedir<{ janela: JanelaDeEnvio }>(`${base}/horario`, 'PUT', {
        janela: {
          dias: valores.dias,
          inicioMinutos: Number(valores.inicio),
          fimMinutos: Number(valores.fim),
        },
      })
      aoSalvar(salvo.janela)
      avisar.sucesso('Dias e horário salvos.')
    } catch (falha) {
      const daJanela = falha instanceof ErroDoPedido ? falha.campos.janela : undefined
      if (daJanela) formulario.setError('fim', { message: daJanela })
      else avisar.erro('Não foi possível salvar.', mensagemDoErro(falha))
    }
  }

  return (
    <Formulario formulario={formulario} aoEnviar={salvar}>
      <CamposDoContato comWhatsappPessoal={false} />
      <AcoesDaFolha aoFechar={aoFechar}>
        <BotaoDeEnviar enviando="Salvando…">Salvar dias e horário</BotaoDeEnviar>
      </AcoesDaFolha>
    </Formulario>
  )
}

// ---------------------------------------------------------------------------------------------
// WhatsApp opcional para avisos (da conta; os dias e o horário são de cada vendedor)
// ---------------------------------------------------------------------------------------------

export function FormularioDosAvisos({
  whatsappPessoal,
  janela,
  aoFechar,
  aoSalvar,
}: {
  whatsappPessoal: string | null
  /** A janela do vendedor principal, que a rota recebe junto e fica como está. */
  janela: JanelaDeEnvio
  aoFechar: () => void
  aoSalvar: (whatsappPessoal: string | null) => void
}) {
  const formulario = useFormulario(esquemaDoContato, valoresDoContato(whatsappPessoal, janela))

  async function salvar(valores: z.output<typeof esquemaDoContato>) {
    const salvo = await gravarContato('/api/conta/contato', formulario, valores, {
      comWhatsappPessoal: true,
    })
    if (!salvo) return
    aoSalvar(salvo.whatsappPessoal)
    avisar.sucesso('Avisos salvos.')
  }

  return (
    <Formulario formulario={formulario} aoEnviar={salvar}>
      <CampoDeTexto
        nome="whatsappPessoal"
        rotulo="Outro WhatsApp para avisos (opcional)"
        ajuda="Com DDD. Se quiser, o PJ Closer também manda os avisos para este número, além do e-mail e da conversa “Você”. Ele nunca é usado para falar com empresas."
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        placeholder="(11) 91234-5678"
        className="max-w-xs"
      />
      <AcoesDaFolha aoFechar={aoFechar}>
        <BotaoDeEnviar enviando="Salvando…">Salvar avisos</BotaoDeEnviar>
      </AcoesDaFolha>
    </Formulario>
  )
}
