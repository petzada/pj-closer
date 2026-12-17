// Tratadores das rotas de `/api/onboarding`. Cada `route.ts` só confere a sessão (`comConta`) e
// chama um destes com as dependências; os testes chamam direto, com provedor e modelo simulados.
import { z } from 'zod'
import {
  camposDasRespostas,
  IDS_DAS_PERGUNTAS,
  redigirPerfil,
  validarRespostas,
  type IdDaPergunta,
  type RespostasDaEntrevista,
} from '@shared/agente/entrevista'
import { IDS_DOS_ESTILOS } from '@shared/agente/estilos'
import { TRILHAS_DE_OFERTA } from '@shared/contratos/oferta'
import { contemLink, formatarReais, informaPreco, lerPrecoEmCentavos } from '@shared/agente/regras'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { ErroDeCampanha, repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { DadosDaContaInvalidos, repositorioDeContas } from '@shared/db/repos/contas/contas'
import { janelaDoVendedor, repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import type { ConfiguracaoDoPlano } from '@shared/assinatura'
import {
  EXIGENCIA_DA_RESPONSABILIDADE,
  EXIGENCIAS_DOS_TERMOS,
  MARQUE_A_RESPONSABILIDADE,
  VERSAO_DA_POLITICA,
  VERSAO_DOS_TERMOS,
} from '@/content/legal/versoes'
import { lerOferta, type OfertaDeAssinatura } from '../../assinatura/_lib/tratadores'
import { TIPO_DO_ACEITE_DE_RISCO, VERSAO_DO_AVISO_DE_RISCO } from './aviso-de-risco'
import type { Dependencias } from './dependencias'
import { erro, lerCorpo } from './http'
import { TAMANHO_MAXIMO_DO_PERFIL, TAMANHO_MINIMO_DO_PERFIL } from './limites'
import {
  comRascunho,
  PREVIA_DO_ONBOARDING,
  RASCUNHO_DO_PERFIL,
  semRascunho,
  soAPrevia,
} from './rascunho'
import {
  ESTILOS_PADRAO_DO_COMECO,
  nomeDeApresentacaoPadrao,
  OFERTA_PADRAO_POR_TRILHA,
  PRECO_PADRAO_DO_COMECO,
  TAMANHO_MAXIMO_DA_APRESENTACAO,
  TAMANHO_MAXIMO_DA_OFERTA,
  textoDoPerfilPadrao,
  TRILHA_DA_OFERTA_ESCRITA,
} from './padroes'
import { lerPrevia } from './previa'
import { lerSituacaoDoOnboarding, type PassoDoOnboarding } from './situacao'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

/** Quanto esperar a IA redigir o perfil antes de desistir e deixar o usuário tentar de novo. */
export const ESPERA_DA_REDACAO_MS = 40_000

// ---------------------------------------------------------------------------------------------
// Passo 0: termos de uso e política de privacidade (também o novo aceite quando a versão muda)
// ---------------------------------------------------------------------------------------------

const esquemaDosTermos = z.object({
  aceito: z.literal(true, { error: 'Marque que você leu e aceita os termos para continuar.' }),
  versaoDosTermos: z.string({ error: 'Recarregue a página e leia os termos de novo.' }),
  versaoDaPolitica: z.string({ error: 'Recarregue a página e leia a política de novo.' }),
})

export async function aceitarTermos(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDosTermos)
  if (!corpo.ok) return corpo.resposta
  // O aceite vale só para o texto que a pessoa viu: versão diferente da atual, ela relê.
  if (
    corpo.dados.versaoDosTermos !== VERSAO_DOS_TERMOS ||
    corpo.dados.versaoDaPolitica !== VERSAO_DA_POLITICA
  ) {
    return erro(409, 'Os termos foram atualizados. Recarregue a página e leia de novo.')
  }
  const repo = repositorioDeAceites(deps.d1, deps.contaId)
  const gravados = []
  for (const exigencia of EXIGENCIAS_DOS_TERMOS) {
    gravados.push(await repo.registrar(exigencia.tipo, exigencia.versao, deps.agora))
  }
  // O risco de banimento não entra aqui: ele é lido e aceito na tela Número, na hora de conectar
  // (`aceitarRisco`), que é quando importa. O onboarding não fala de banimento nem de chip.
  // Depois dos termos vem a entrevista.
  await repositorioDeContas(deps.d1, deps.contaId).avancarOnboarding('entrevista', deps.agora)
  return Response.json({
    aceites: gravados.map((a) => ({ tipo: a.tipo, versao: a.versao, aceitoEm: a.aceitoEm })),
  })
}

// ---------------------------------------------------------------------------------------------
// Passo 1: aceite do aviso de risco
// ---------------------------------------------------------------------------------------------

const esquemaDoAceite = z.object({
  aceito: z.literal(true, { error: 'Marque que você leu e entendeu o aviso para continuar.' }),
  versao: z.string({ error: 'Recarregue a página e leia o aviso de novo.' }),
})

export async function aceitarRisco(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoAceite)
  if (!corpo.ok) return corpo.resposta
  if (corpo.dados.versao !== VERSAO_DO_AVISO_DE_RISCO) {
    return erro(409, 'O aviso foi atualizado. Recarregue a página e leia de novo.')
  }
  const aceite = await repositorioDeAceites(deps.d1, deps.contaId).registrar(
    TIPO_DO_ACEITE_DE_RISCO,
    VERSAO_DO_AVISO_DE_RISCO,
    deps.agora,
  )
  await repositorioDeContas(deps.d1, deps.contaId).avancarOnboarding('entrevista', deps.agora)
  return Response.json({ aceitoEm: aceite.aceitoEm, versao: aceite.versao })
}

// ---------------------------------------------------------------------------------------------
// Passo 2: trilha e respostas das perguntas fixas (uma ou várias por vez)
// ---------------------------------------------------------------------------------------------

const esquemaDasRespostas = z.object({
  respostas: z.partialRecord(
    z.enum(IDS_DAS_PERGUNTAS),
    z.string({ error: 'Escreva a resposta em texto.' }).max(2000, 'Resuma em até 600 caracteres.'),
  ),
  /** A trilha escolhida no topo do passo. Ausente: fica a já gravada. */
  trilha: z
    .enum(TRILHAS_DE_OFERTA, { error: 'Escolha o que você vende para empresas.' })
    .optional(),
})

/** O que o PUT das respostas devolve à tela. */
export interface RespostasGravadas {
  respostas: RespostasDaEntrevista
  trilha: (typeof TRILHAS_DE_OFERTA)[number] | null
}

/**
 * Toda gravação das respostas feita aqui parte de uma leitura anterior. A prévia gravada no banco
 * vence a cópia lida: senão um pedido destes, cruzando com a busca da prévia, desfaria a tentativa
 * tomada (`previa-servidor.ts`) e a conta buscaria de novo no Google.
 */
const MANTER_A_PREVIA = { manter: [PREVIA_DO_ONBOARDING] }

export async function salvarRespostas(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDasRespostas)
  if (!corpo.ok) return corpo.resposta

  const novas: RespostasDaEntrevista = {}
  for (const [id, valor] of Object.entries(corpo.dados.respostas)) {
    if (valor !== undefined) novas[id as IdDaPergunta] = valor.trim()
  }
  const repo = repositorioDePerfil(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
  const perfil = await repo.obter()
  const gravadas = perfil?.respostas ?? {}
  const atuais = semRascunho(gravadas)
  const juntas = { ...atuais, ...novas }
  const trilhaGravada = perfil?.trilha ?? null
  const trilha = corpo.dados.trilha ?? trilhaGravada
  const mudouATrilha = trilha !== trilhaGravada

  // Só reclama das perguntas que vieram neste pedido: as outras ainda serão respondidas.
  const problemas = validarRespostas(juntas).filter((problema) => problema.pergunta in novas)
  if (problemas.length) {
    const campos: Record<string, string> = {}
    for (const problema of problemas) campos[problema.pergunta] ??= problema.mensagem
    return erro(422, problemas[0].mensagem, campos)
  }
  // O rascunho do perfil só vale para as respostas (e a trilha) de que saiu: mudou, rascunho fora.
  const mudou =
    mudouATrilha || IDS_DAS_PERGUNTAS.some((id) => (juntas[id] ?? '') !== (atuais[id] ?? ''))
  const rascunho = mudou ? null : (gravadas[RASCUNHO_DO_PERFIL] ?? null)

  await repo.salvarRespostas(
    comRascunho({ ...juntas, ...soAPrevia(gravadas) }, rascunho),
    deps.agora,
    MANTER_A_PREVIA,
  )
  if (trilha && mudouATrilha) await repo.salvarTrilha(trilha, deps.agora)

  return Response.json({ respostas: juntas, trilha } satisfies RespostasGravadas)
}

// ---------------------------------------------------------------------------------------------
// Passo 3: perfil de oferta (a IA redige, o usuário revisa e confirma)
// ---------------------------------------------------------------------------------------------

const FALTAM_RESPOSTAS = 'Responda as perguntas obrigatórias antes de montar o perfil.'
/** Teto diário de redações pela IA atingido (`registrarRedacao`). Também usado pela Conta. */
export const MUITAS_REDACOES =
  'Você já pediu muitos textos hoje. Escreva você mesmo ou tente de novo amanhã.'

export async function redigirTextoDoPerfil(_: Request, deps: Dependencias): Promise<Response> {
  const repo = repositorioDePerfil(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
  const perfil = await repo.obter()
  const respostas = semRascunho(perfil?.respostas ?? {})
  if (validarRespostas(respostas).length) return erro(409, FALTAM_RESPOSTAS)
  if (!(await repositorioDeContas(deps.d1, deps.contaId).registrarRedacao(deps.agora))) {
    return erro(429, MUITAS_REDACOES)
  }

  let texto: string
  try {
    // A trilha crua: conta sem trilha (de antes das trilhas) redige exatamente como antes.
    const redigido = await redigirPerfil(deps.modelo(), respostas, {
      trilha: perfil?.trilha ?? undefined,
      sinal: AbortSignal.timeout(ESPERA_DA_REDACAO_MS),
    })
    texto = redigido.texto
  } catch (falha) {
    // O motivo fica no registro do Worker; para a tela vai só a saída possível.
    console.error('onboarding: a redação do perfil falhou:', (falha as Error)?.message ?? falha)
    return erro(
      503,
      'Não conseguimos escrever o texto agora. Tente de novo em instantes ou escreva você mesmo.',
    )
  }
  // Enquanto o usuário não confirma o perfil, o texto redigido fica guardado como rascunho:
  // recarregar a página mostra o mesmo texto, sem pedir (e pagar) outra redação.
  if (perfil?.revisadoEm == null) {
    const gravadas = perfil?.respostas ?? {}
    await repo.salvarRespostas(
      comRascunho({ ...respostas, ...soAPrevia(gravadas) }, texto),
      deps.agora,
      MANTER_A_PREVIA,
    )
  }
  return Response.json({ texto })
}

export const esquemaDoPerfil = z.object({
  texto: z
    .string({ error: 'Escreva o texto do perfil.' })
    .trim()
    .min(
      TAMANHO_MINIMO_DO_PERFIL,
      'O texto está curto demais. Conte um pouco mais do que você faz.',
    )
    .max(
      TAMANHO_MAXIMO_DO_PERFIL,
      `O texto está longo demais. Resuma em até ${TAMANHO_MAXIMO_DO_PERFIL} caracteres.`,
    )
    .refine((texto) => !contemLink(texto), {
      error: 'Tire os links do texto. O link do seu portfólio fica guardado à parte.',
    }),
})

/** O aceite da responsabilidade pela oferta, que vai junto com o perfil no onboarding. */
const esquemaDaResponsabilidade = z
  .object(
    {
      aceito: z.literal(true, { error: MARQUE_A_RESPONSABILIDADE }),
      versao: z.string({ error: 'Recarregue a página e leia o aceite de novo.' }),
    },
    { error: MARQUE_A_RESPONSABILIDADE },
  )
  .optional()

const esquemaDoPerfilNoOnboarding = esquemaDoPerfil.extend({
  responsabilidade: esquemaDaResponsabilidade,
})

/**
 * Responsabilidade pela oferta: exigida enquanto a conta não aceitou a versão em vigor. Grava o
 * aceite (da conta e do vendedor principal) e devolve `null`, ou devolve a resposta de erro.
 */
async function exigirResponsabilidade(
  enviado: z.infer<typeof esquemaDaResponsabilidade>,
  deps: Dependencias,
): Promise<Response | null> {
  const aceites = repositorioDeAceites(deps.d1, deps.contaId)
  const { tipo, versao } = EXIGENCIA_DA_RESPONSABILIDADE
  if (!(await aceites.pendentes([EXIGENCIA_DA_RESPONSABILIDADE])).length) return null
  if (!enviado) {
    return erro(422, MARQUE_A_RESPONSABILIDADE, { responsabilidade: MARQUE_A_RESPONSABILIDADE })
  }
  if (enviado.versao !== versao) {
    return erro(409, 'O texto do aceite foi atualizado. Recarregue a página e leia de novo.')
  }
  await aceites.registrar(tipo, versao, deps.agora)
  // O aceite também é do vendedor (seção 16: gravado na criação de cada vendedor).
  await repositorioDeVendedores(deps.d1, deps.contaId).registrarAceiteDaOferta(
    vendedorPrincipalDa(deps.contaId),
    deps.agora,
  )
  return null
}

export async function salvarPerfil(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoPerfilNoOnboarding)
  if (!corpo.ok) return corpo.resposta

  const repo = repositorioDePerfil(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
  const gravadas = (await repo.obter())?.respostas ?? {}
  const respostas = semRascunho(gravadas)
  if (validarRespostas(respostas).length) return erro(409, FALTAM_RESPOSTAS)

  const semAceite = await exigirResponsabilidade(corpo.dados.responsabilidade, deps)
  if (semAceite) return semAceite

  const perfil = await repo.salvarRevisado(
    { ...camposDasRespostas(respostas), texto: corpo.dados.texto },
    deps.agora,
  )
  // Perfil confirmado: o rascunho já cumpriu o papel.
  if (RASCUNHO_DO_PERFIL in gravadas) {
    await repo.salvarRespostas(
      { ...respostas, ...soAPrevia(gravadas) },
      deps.agora,
      MANTER_A_PREVIA,
    )
  }
  return Response.json({
    texto: perfil?.texto ?? corpo.dados.texto,
    precoAPartirDeCentavos: perfil?.precoAPartirDeCentavos ?? null,
  })
}

// ---------------------------------------------------------------------------------------------
// Passo 4: preço "a partir de" e estilos de abordagem
// ---------------------------------------------------------------------------------------------

export const esquemaDosEstilos = z.object({
  estilos: z
    .array(z.enum(IDS_DOS_ESTILOS, { error: 'Estilo desconhecido. Recarregue a página.' }), {
      error: 'Escolha pelo menos um estilo.',
    })
    .min(1, 'Escolha pelo menos um estilo.'),
  // Opcional (#613): em branco, o perfil fica sem preço e o agente não cita valores.
  preco: z
    .string({ error: 'Informe o seu preço "a partir de" ou deixe em branco.' })
    .trim()
    .optional()
    .refine((preco) => !preco || lerPrecoEmCentavos(preco) !== null, {
      error: 'Informe um valor em reais, por exemplo R$ 800, ou deixe em branco.',
    }),
})

export async function salvarEstilosEPreco(
  requisicao: Request,
  deps: Dependencias,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDosEstilos)
  if (!corpo.ok) return corpo.resposta

  const repo = repositorioDePerfil(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
  const perfil = await repo.obter()
  if (!perfil?.texto || !perfil.nomeDeApresentacao || perfil.revisadoEm === null) {
    return erro(409, 'Revise e confirme o seu perfil antes de escolher o estilo.')
  }

  // Sem o campo, o preço gravado fica; em branco, sai do perfil.
  const centavos =
    corpo.dados.preco === undefined
      ? perfil.precoAPartirDeCentavos
      : corpo.dados.preco
        ? lerPrecoEmCentavos(corpo.dados.preco)
        : null
  const precoMudou = centavos !== perfil.precoAPartirDeCentavos
  if (precoMudou) {
    // A resposta da entrevista acompanha o preço, para uma nova redação sair com o valor certo.
    await repo.salvarRespostas(
      { ...perfil.respostas, preco: centavos === null ? '' : formatarReais(centavos) },
      deps.agora,
      MANTER_A_PREVIA,
    )
    await repo.salvarRevisado(
      {
        nomeDeApresentacao: perfil.nomeDeApresentacao,
        texto: perfil.texto,
        precoAPartirDeCentavos: centavos,
        portfolioUrl: perfil.portfolioUrl,
      },
      deps.agora,
    )
  }
  const estilos = [...new Set(corpo.dados.estilos)]
  await repo.salvarEstilos(estilos, deps.agora)

  return Response.json({
    estilos,
    precoAPartirDeCentavos: centavos,
    /** O preço mudou e o texto do perfil cita um valor: o usuário precisa conferir o texto. */
    revisarTexto:
      precoMudou &&
      informaPreco(perfil.texto) &&
      (centavos === null || !perfil.texto.includes(formatarReais(centavos))),
  })
}

// ---------------------------------------------------------------------------------------------
// Começo em conversa (#593): "o que você vende" grava o perfil inteiro com os padrões
// ---------------------------------------------------------------------------------------------

const DIGA_O_QUE_VENDE = 'Diga o que você vende.'
const DIGA_COMO_SE_APRESENTA = 'Diga como você se apresenta para as empresas.'
export const COMECO_JA_CONCLUIDO =
  'O seu cadastro já está pronto. Mude o que você vende em Conta, no perfil.'

const esquemaDaOfertaDoComeco = z.object({
  /** A sugestão tocada ("Sites", "Tráfego pago", "Outra coisa"). Ausente com texto: `outra`. */
  trilha: z.enum(TRILHAS_DE_OFERTA, { error: 'Escolha o que você vende.' }).optional(),
  /** O que vende, com as palavras da pessoa. Obrigatório em "Outra coisa". */
  oferta: z
    .string({ error: DIGA_O_QUE_VENDE })
    .trim()
    .max(TAMANHO_MAXIMO_DA_OFERTA, `Resuma em até ${TAMANHO_MAXIMO_DA_OFERTA} caracteres.`)
    .refine((texto) => !contemLink(texto), { error: 'Tire o link: diga só o que você vende.' })
    .optional(),
  /** Só quando o login não traz um nome que sirva (ou a pessoa quer outro). */
  apresentacao: z
    .string({ error: DIGA_COMO_SE_APRESENTA })
    .trim()
    .max(
      TAMANHO_MAXIMO_DA_APRESENTACAO,
      `Use um nome curto, de até ${TAMANHO_MAXIMO_DA_APRESENTACAO} caracteres.`,
    )
    .refine((texto) => !contemLink(texto), { error: 'Use só o nome, sem link nem site.' })
    .optional(),
  responsabilidade: esquemaDaResponsabilidade,
})

/** O que o PUT de "o que você vende" devolve à conversa. */
export interface OfertaDoComecoGravada {
  trilha: (typeof TRILHAS_DE_OFERTA)[number]
  oferta: string
  nomeDeApresentacao: string
  textoDoPerfil: string
  precoAPartirDeCentavos: number | null
  estilos: string[]
}

/**
 * PUT /api/onboarding/oferta: a terceira pergunta do começo em conversa. Com a trilha (toque) e/ou
 * o texto do que a pessoa vende, grava tudo o que o fluxo de telas pedia em passos: trilha, as
 * respostas `oferta` e `apresentacao`, o perfil confirmado (nome do login, texto montado sem IA,
 * sem preço, portfólio como estava), o estilo padrão e o aceite da responsabilidade. A conta sai
 * no passo `estilo`, pronta para a primeira mensagem da prévia e para concluir. Repetir ("Mudar")
 * troca a oferta; o texto do perfil só é trocado se ainda for o padrão (o que a pessoa escreveu
 * fica), e a primeira mensagem da prévia sai para ser escrita de novo com a oferta nova.
 */
export async function salvarOfertaDoComeco(
  requisicao: Request,
  deps: Dependencias,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDaOfertaDoComeco)
  if (!corpo.ok) return corpo.resposta

  const situacao = await lerSituacaoDoOnboarding(deps.d1, deps.contaId, deps.agora)
  if (situacao.concluido) return erro(409, COMECO_JA_CONCLUIDO)
  if (situacao.passo === 'nicho' || situacao.passo === 'empresas') {
    return Response.json(
      { erro: O_QUE_FALTA[situacao.passo], passo: situacao.passo },
      { status: 409 },
    )
  }

  const repo = repositorioDePerfil(deps.d1, deps.contaId, vendedorPrincipalDa(deps.contaId))
  const perfil = await repo.obter()
  const gravadas = perfil?.respostas ?? {}
  const atuais = semRascunho(gravadas)

  const textoDaOferta = corpo.dados.oferta || ''
  const trilha = corpo.dados.trilha ?? (textoDaOferta ? TRILHA_DA_OFERTA_ESCRITA : null)
  const oferta = textoDaOferta || (trilha ? OFERTA_PADRAO_POR_TRILHA[trilha] : undefined)
  if (!trilha || !oferta || oferta.length < 2) {
    return erro(422, DIGA_O_QUE_VENDE, { oferta: DIGA_O_QUE_VENDE })
  }
  const nome =
    corpo.dados.apresentacao ||
    perfil?.nomeDeApresentacao ||
    nomeDeApresentacaoPadrao(deps.nomeDoLogin)
  if (!nome) return erro(422, DIGA_COMO_SE_APRESENTA, { apresentacao: DIGA_COMO_SE_APRESENTA })

  const semAceite = await exigirResponsabilidade(corpo.dados.responsabilidade, deps)
  if (semAceite) return semAceite

  // O texto que a pessoa escreveu (fluxo de telas ou Conta) nunca é trocado pelo padrão.
  const textoAnteriorEraPadrao =
    !perfil?.texto ||
    (perfil.nomeDeApresentacao !== null &&
      atuais.oferta !== undefined &&
      perfil.texto === textoDoPerfilPadrao(perfil.nomeDeApresentacao, atuais.oferta))
  const texto = textoAnteriorEraPadrao ? textoDoPerfilPadrao(nome, oferta) : perfil.texto!
  const mudou =
    oferta !== atuais.oferta || trilha !== perfil?.trilha || nome !== perfil?.nomeDeApresentacao

  await repo.salvarRespostas(
    {
      ...atuais,
      oferta,
      apresentacao: corpo.dados.apresentacao || atuais.apresentacao?.trim() || nome,
      ...soAPrevia(gravadas),
    },
    deps.agora,
    MANTER_A_PREVIA,
  )
  if (trilha !== perfil?.trilha) await repo.salvarTrilha(trilha, deps.agora)
  const gravado = await repo.salvarRevisado(
    {
      nomeDeApresentacao: nome,
      texto,
      precoAPartirDeCentavos: perfil?.precoAPartirDeCentavos ?? PRECO_PADRAO_DO_COMECO,
      portfolioUrl: perfil?.portfolioUrl ?? null,
    },
    deps.agora,
  )
  const estilos = gravado?.estilos.length
    ? gravado.estilos
    : ((await repo.salvarEstilos([...ESTILOS_PADRAO_DO_COMECO], deps.agora))?.estilos ?? [])

  // A primeira mensagem da prévia foi escrita para a oferta antiga: sai, e a conversa pede outra
  // (sem devolver as gerações já gastas). Se a prévia mudou no meio, quem mudou já cuidou dela.
  const previa = lerPrevia(gravado?.respostas)
  if (mudou && previa?.mensagem) {
    await repo.trocarResposta(
      PREVIA_DO_ONBOARDING,
      gravado!.respostas[PREVIA_DO_ONBOARDING]!,
      JSON.stringify({ ...previa, mensagem: null }),
      deps.agora,
    )
  }

  return Response.json({
    trilha,
    oferta,
    nomeDeApresentacao: nome,
    textoDoPerfil: texto,
    precoAPartirDeCentavos: gravado?.precoAPartirDeCentavos ?? null,
    estilos,
  } satisfies OfertaDoComecoGravada)
}

// ---------------------------------------------------------------------------------------------
// Passo de contato (depois da assinatura, 25/11/2026): janela de envio e, opcional (só na Conta),
// o WhatsApp pessoal para avisos
// ---------------------------------------------------------------------------------------------

const esquemaDoContato = z.object({
  /** Opcional desde o número único: o onboarding não manda; a Conta manda vazio para apagar. */
  whatsappPessoal: z.string().nullable().optional(),
  janela: z.object(
    {
      dias: z.array(z.number().int(), { error: 'Escolha pelo menos um dia.' }),
      inicioMinutos: z.number({ error: 'Escolha o horário de início.' }).int(),
      fimMinutos: z.number({ error: 'Escolha o horário de fim.' }).int(),
    },
    { error: 'Escolha os dias e os horários de envio.' },
  ),
})

export async function salvarContato(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoContato)
  if (!corpo.ok) return corpo.resposta

  const contas = repositorioDeContas(deps.d1, deps.contaId)
  try {
    const conta = await contas.salvarAvisosEJanela(corpo.dados, deps.agora)
    await contas.avancarOnboarding('conexao', deps.agora)
    const principal = await repositorioDeVendedores(deps.d1, deps.contaId).principal()
    return Response.json({
      whatsappPessoal: conta?.whatsappPessoal ?? null,
      janela: principal ? janelaDoVendedor(principal) : corpo.dados.janela,
    })
  } catch (falha) {
    if (!(falha instanceof DadosDaContaInvalidos)) throw falha
    const doCelular = falha.erros.find((mensagem) => mensagem.includes('celular'))
    const daJanela = falha.erros.filter((mensagem) => mensagem !== doCelular)
    return erro(422, falha.erros.join(' '), {
      ...(doCelular ? { whatsappPessoal: doCelular } : {}),
      ...(daJanela.length ? { janela: daJanela.join(' ') } : {}),
    })
  }
}

// ---------------------------------------------------------------------------------------------
// Assinatura (entre a prévia e o contato; o pagamento em si é na página `/assinar`)
// ---------------------------------------------------------------------------------------------

/** O que o passo de assinatura mostra: a oferta resumida. */
export interface AssinaturaNoOnboarding extends OfertaDeAssinatura {
  /** Já pagou (ou é isenta): o passo é pulado. */
  paga: boolean
}

const AINDA_NAO_E_A_HORA = 'Termine os passos anteriores antes de assinar.'

/**
 * GET /api/onboarding/assinatura: a oferta para quem chegou ao passo de assinatura. Preço e vaga
 * guardada saem do servidor (`lerOferta`, a mesma leitura da página `/assinar`).
 */
export async function ofertaNoOnboarding(
  deps: Dependencias & { plano?: ConfiguracaoDoPlano },
): Promise<Response> {
  const situacao = await lerSituacaoDoOnboarding(deps.d1, deps.contaId, deps.agora)
  const chegou = situacao.concluido || situacao.passo === 'contato' || situacao.passo === 'conexao'
  if (!chegou) {
    return Response.json({ erro: AINDA_NAO_E_A_HORA, passo: situacao.passo }, { status: 409 })
  }

  const oferta = await lerOferta({
    d1: deps.d1,
    contaId: deps.contaId,
    agora: deps.agora,
    plano: deps.plano,
  })
  const paga = situacao.assinaturaPaga
  return Response.json({ ...oferta, paga } satisfies AssinaturaNoOnboarding)
}

// ---------------------------------------------------------------------------------------------
// Fim: marca o onboarding como concluído, se nada ficou para trás
// ---------------------------------------------------------------------------------------------

const O_QUE_FALTA: Record<PassoDoOnboarding, string> = {
  nicho: 'Falta dizer que empresas você quer abordar e em que cidade.',
  empresas: 'Falta ver as empresas e aceitar os termos de uso e a política de privacidade.',
  oferta: 'Falta contar o que você vende.',
  perfil: 'Falta revisar e confirmar o seu perfil e aceitar a responsabilidade pela oferta.',
  estilo: 'Falta escolher o estilo da primeira mensagem.',
  contato: 'Falta escolher os dias e o horário em que o PJ Closer pode puxar conversa.',
  conexao: 'Falta conectar o número. Leia o QR code com o WhatsApp.',
}

/**
 * Para onde a pessoa vai depois de montar a campanha: Campanhas, com a campanha pronta e o botão
 * "Iniciar campanha" (que leva ao número e, sem assinatura, a `/assinar`). Quem já assina e ainda
 * não escolheu os dias e o horário vai ao passo de contato; quem já fez tudo, ao número.
 */
export const DESTINO_DEPOIS_DO_ONBOARDING = '/numero'
export const DESTINO_DA_CAMPANHA_MONTADA = '/campanhas'
export const DESTINO_DO_CONTATO = '/comecar'

/** "Clínicas de estética · Santo André": o nome da campanha montada no onboarding. */
export function nomeDaCampanhaMontada(nicho: string, cidade: string): string {
  const primeira = (texto: string) => texto.trim().charAt(0).toUpperCase() + texto.trim().slice(1)
  const cidadeSemEstado = cidade.split(/[,-]/)[0]?.trim() || cidade.trim()
  return `${primeira(nicho)} · ${cidadeSemEstado}`.slice(0, 80)
}

/**
 * POST /api/onboarding/concluir ("Montar minha campanha", etapa 5): com o estilo (e o preço, se houver)
 * gravados, cria a campanha "<Nicho> · <Cidade>" com o estilo escolhido e as empresas da busca
 * grátis (em foco, se houver vaga; o envio só começa com a assinatura e o número conectado) e fecha
 * o onboarding. Repetir não cria outra campanha: o onboarding já concluído só devolve o destino.
 */
export async function concluirOnboarding(_: Request, deps: Dependencias): Promise<Response> {
  const situacao = await lerSituacaoDoOnboarding(deps.d1, deps.contaId, deps.agora)
  if (!situacao.concluido) {
    // O preço não segura a conclusão: o começo em conversa (#593) conclui sem preço, que vira
    // ajuste opcional na Conta (`PRECO_PADRAO_DO_COMECO`).
    const pronto = situacao.passo === 'estilo' && situacao.estilos.length > 0
    if (!pronto) {
      const falta = situacao.passo === 'estilo' ? 'estilo' : situacao.passo
      return Response.json({ erro: O_QUE_FALTA[falta], passo: situacao.passo }, { status: 409 })
    }
    const previa = situacao.previa
    const leadIds = (previa?.empresas ?? []).flatMap((e) => (e.leadId ? [e.leadId] : []))
    if (previa && leadIds.length > 0) {
      try {
        await repositorioDeCampanhas(deps.d1, deps.contaId).criar(
          {
            nome: nomeDaCampanhaMontada(previa.nicho, previa.cidade),
            estilo: situacao.estilos[0]!,
            nicho: previa.nicho,
            cidade: previa.cidade,
            leadIds,
          },
          deps.agora,
        )
      } catch (falha) {
        // Nenhuma empresa ainda livre (todas abordadas ou em outra campanha): conclui sem campanha.
        if (!(falha instanceof ErroDeCampanha)) throw falha
      }
    }
    await repositorioDeContas(deps.d1, deps.contaId).avancarOnboarding('concluido', deps.agora)
    // Quem já assina (isenta, pagou antes) segue na conversa: o número e, depois, o contato.
    const contatoJaConfirmado = await repositorioDeContas(deps.d1, deps.contaId).contatoConfirmado()
    return Response.json({
      destino: !situacao.assinaturaPaga
        ? DESTINO_DA_CAMPANHA_MONTADA
        : contatoJaConfirmado
          ? DESTINO_DEPOIS_DO_ONBOARDING
          : DESTINO_DO_CONTATO,
    })
  }
  return Response.json({
    destino: !situacao.assinaturaPaga
      ? DESTINO_DA_CAMPANHA_MONTADA
      : situacao.passo === 'contato'
        ? DESTINO_DO_CONTATO
        : DESTINO_DEPOIS_DO_ONBOARDING,
  })
}
