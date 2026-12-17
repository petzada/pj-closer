// Tratadores das rotas de `/api/conta`: rever, depois do onboarding, o perfil de oferta (respostas
// e texto), os estilos de abordagem e o contato (WhatsApp pessoal e janela de envio). As regras são
// as mesmas do onboarding; o que muda é que aqui as respostas e o texto são gravados juntos, para
// nome de apresentação, preço e portfólio nunca ficarem diferentes do que as respostas dizem.
// Cada `route.ts` só confere a sessão (`comConta`); os testes chamam direto, com modelo simulado.
// O perfil é do vendedor (seção 16): o das rotas de `api/vendedores` (`deps.vendedorId`, já
// conferido contra a conta) ou, sem ele, o principal.
import { z } from 'zod'
import {
  camposDasRespostas,
  IDS_DAS_PERGUNTAS,
  redigirPerfil,
  validarRespostas,
  type IdDaPergunta,
  type RespostasDaEntrevista,
} from '@shared/agente/entrevista'
import { formatarReais, informaPreco } from '@shared/agente/regras'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import type { Dependencias } from '../../onboarding/_lib/dependencias'
import { erro, lerCorpo } from '../../onboarding/_lib/http'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import {
  MUITAS_REDACOES,
  ESPERA_DA_REDACAO_MS,
  esquemaDoPerfil,
  esquemaDosEstilos,
} from '../../onboarding/_lib/tratadores'
import { TRILHAS_DE_OFERTA } from '@shared/contratos/oferta'
import { vendedorPrincipalDa, type IdVendedor } from '@shared/contratos/vendedor'

function vendedorDe(deps: Dependencias): IdVendedor {
  return deps.vendedorId ?? vendedorPrincipalDa(deps.contaId)
}

const esquemaDasRespostas = z.record(
  z.enum(IDS_DAS_PERGUNTAS),
  z.string({ error: 'Escreva a resposta em texto.' }).max(2000, 'Resuma em até 600 caracteres.'),
  { error: 'Recarregue a página e tente de novo.' },
)

function limpar(respostas: Record<IdDaPergunta, string>): RespostasDaEntrevista {
  const limpas: RespostasDaEntrevista = {}
  for (const id of IDS_DAS_PERGUNTAS) limpas[id] = respostas[id].trim()
  return limpas
}

/** Erro 422 com a mensagem de cada pergunta que não passou, ou `null` se está tudo certo. */
function recusaDasRespostas(respostas: RespostasDaEntrevista): Response | null {
  const problemas = validarRespostas(respostas)
  if (!problemas.length) return null
  const campos: Record<string, string> = {}
  for (const problema of problemas) campos[`respostas.${problema.pergunta}`] ??= problema.mensagem
  return erro(422, problemas[0].mensagem, campos)
}

/** O que a tela de conta mostra do perfil de oferta. */
export interface OfertaNaTela {
  respostas: RespostasDaEntrevista
  texto: string
  precoAPartirDeCentavos: number | null
  portfolioUrl: string | null
  /** O texto cita um preço que não é o das respostas: o usuário precisa conferir. */
  revisarTexto: boolean
}

/** A trilha da oferta, opcional: só a criação do vendedor adicional manda (ausente: fica a gravada). */
const esquemaDaTrilha = z.enum(TRILHAS_DE_OFERTA, { error: 'Escolha o que você vende.' }).optional()

const esquemaDaOferta = z.object({
  respostas: esquemaDasRespostas,
  texto: esquemaDoPerfil.shape.texto,
  trilha: esquemaDaTrilha,
})

/** PUT /api/conta/oferta: grava as respostas e o texto do perfil de uma vez. */
export async function salvarOferta(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaOferta)
  if (!corpo.ok) return corpo.resposta

  const respostas = limpar(corpo.dados.respostas)
  const recusa = recusaDasRespostas(respostas)
  if (recusa) return recusa

  const repo = repositorioDePerfil(deps.d1, deps.contaId, vendedorDe(deps))
  const campos = camposDasRespostas(respostas)
  if (corpo.dados.trilha) await repo.salvarTrilha(corpo.dados.trilha, deps.agora)
  await repo.salvarRespostas(respostas as Record<string, string>, deps.agora)
  const perfil = await repo.salvarRevisado({ ...campos, texto: corpo.dados.texto }, deps.agora)
  const texto = perfil?.texto ?? corpo.dados.texto

  return Response.json({
    respostas,
    texto,
    precoAPartirDeCentavos: campos.precoAPartirDeCentavos,
    portfolioUrl: campos.portfolioUrl,
    // Sem preço (#613), qualquer valor citado no texto é um valor que o perfil não tem.
    revisarTexto:
      informaPreco(texto) &&
      (campos.precoAPartirDeCentavos === null ||
        !texto.includes(formatarReais(campos.precoAPartirDeCentavos))),
  } satisfies OfertaNaTela)
}

const esquemaDaRedacao = z.object({ respostas: esquemaDasRespostas, trilha: esquemaDaTrilha })

/**
 * POST /api/conta/oferta/redigir: a IA escreve o texto a partir das respostas que estão na tela.
 * Não grava nada: o perfil em uso continua o mesmo até o usuário salvar.
 */
export async function redigirOferta(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaRedacao)
  if (!corpo.ok) return corpo.resposta

  const respostas = limpar(corpo.dados.respostas)
  const recusa = recusaDasRespostas(respostas)
  if (recusa) return recusa
  if (!(await repositorioDeContas(deps.d1, deps.contaId).registrarRedacao(deps.agora))) {
    return erro(429, MUITAS_REDACOES)
  }

  // A trilha crua da conta: sem trilha (contas de antes das trilhas), a redação é a de sempre.
  // Na criação do vendedor a trilha vem da tela (ainda não foi gravada).
  const trilha =
    corpo.dados.trilha ??
    (await repositorioDePerfil(deps.d1, deps.contaId, vendedorDe(deps)).obter())?.trilha ??
    undefined
  try {
    const redigido = await redigirPerfil(deps.modelo(), respostas, {
      trilha,
      sinal: AbortSignal.timeout(ESPERA_DA_REDACAO_MS),
    })
    return Response.json({ texto: redigido.texto })
  } catch (falha) {
    console.error('conta: a redação do perfil falhou:', (falha as Error)?.message ?? falha)
    return erro(
      503,
      'Não conseguimos escrever o texto agora. Tente de novo em instantes ou escreva você mesmo.',
    )
  }
}

const esquemaDosEstilosDaConta = z.object({ estilos: esquemaDosEstilos.shape.estilos })

/** PUT /api/conta/estilos: troca os estilos de abordagem que a conta usa. */
export async function salvarEstilos(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDosEstilosDaConta)
  if (!corpo.ok) return corpo.resposta

  const estilos = [...new Set(corpo.dados.estilos)]
  await repositorioDePerfil(deps.d1, deps.contaId, vendedorDe(deps)).salvarEstilos(
    estilos,
    deps.agora,
  )
  return Response.json({ estilos })
}
