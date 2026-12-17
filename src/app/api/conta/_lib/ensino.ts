// Tratadores das rotas do ensino do vendedor na Conta (temas 3 e 5 das melhorias do feedback):
// "Como eu falo", garantia, condições, material para enviar, perguntas frequentes, a lista "Não
// soube responder" e o medidor "O que seu vendedor sabe". Cada `route.ts` só confere a sessão
// (`comContaPronta`) e o vendedor escolhido (`dependenciasDoVendedor`: `?vendedor=` ou o cookie,
// conferido contra a conta da sessão; sem ele, o principal). Os testes chamam direto.
import { z } from 'zod'
import { problemasDoEnsino, type MedidorDoVendedor } from '@shared/agente/ensino'
import { LIMITE_DA_PERGUNTA_FREQUENTE, type PerguntaFrequente } from '@shared/contratos/agente'
import { vendedorPrincipalDa, type IdVendedor } from '@shared/contratos/vendedor'
import { repositorioDeEnsino } from '@shared/db/repos/ensino/ensino'
import { repositorioDePerfil, type PerfilDeOferta } from '@shared/db/repos/perfil/perfil'
import type { Dependencias } from '../../onboarding/_lib/dependencias'
import { erro, erroComCodigo, lerCorpo } from '../../onboarding/_lib/http'

function vendedorDe(deps: Dependencias): IdVendedor {
  return deps.vendedorId ?? vendedorPrincipalDa(deps.contaId)
}

const ensinoDe = (deps: Dependencias) =>
  repositorioDeEnsino(deps.d1, deps.contaId, vendedorDe(deps))
const perfilDe = (deps: Dependencias) =>
  repositorioDePerfil(deps.d1, deps.contaId, vendedorDe(deps))

/** O que a Conta mostra do ensino do vendedor. */
export interface EnsinoNaTela {
  comoEuFalo: string | null
  garantia: string | null
  condicoes: string | null
  materialParaEnviar: string | null
  perguntasFrequentes: PerguntaFrequente[]
  medidor: MedidorDoVendedor
}

async function ensinoNaTela(deps: Dependencias, perfil?: PerfilDeOferta | null) {
  const gravado = perfil === undefined ? await perfilDe(deps).obter() : perfil
  return {
    comoEuFalo: gravado?.comoEuFalo ?? null,
    garantia: gravado?.garantia ?? null,
    condicoes: gravado?.condicoes ?? null,
    materialParaEnviar: gravado?.materialParaEnviar ?? null,
    perguntasFrequentes: gravado?.perguntasFrequentes ?? [],
    medidor: await ensinoDe(deps).medidor(),
  } satisfies EnsinoNaTela
}

/** GET /api/conta/ensino: o ensino do vendedor e o medidor. */
export async function lerEnsino(deps: Dependencias): Promise<Response> {
  return Response.json(await ensinoNaTela(deps))
}

// Os limites de verdade (500, 400, 600, 120, 10...) são conferidos por `problemasDoEnsino`, com a
// mensagem de cada campo; o esquema só barra o corpo absurdo.
const texto = z.string({ error: 'Escreva em texto.' }).max(5_000, 'Texto longo demais.')
const esquemaDoEnsino = z.object({
  comoEuFalo: texto.nullable().optional(),
  garantia: texto.nullable().optional(),
  condicoes: texto.nullable().optional(),
  materialParaEnviar: texto.nullable().optional(),
  perguntasFrequentes: z
    .array(z.object({ pergunta: texto, resposta: texto }), {
      error: 'Recarregue a página e tente de novo.',
    })
    .max(50, 'Perguntas demais.')
    .optional(),
})

/**
 * PUT /api/conta/ensino: grava os campos presentes no corpo (ausente não muda; vazio ou `null`
 * apaga). `perguntasFrequentes` troca a lista inteira, na ordem enviada.
 */
export async function salvarEnsino(requisicao: Request, deps: Dependencias): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoEnsino)
  if (!corpo.ok) return corpo.resposta
  const ensino = {
    ...corpo.dados,
    perguntasFrequentes: corpo.dados.perguntasFrequentes?.map((par) => ({
      pergunta: par.pergunta.trim(),
      resposta: par.resposta.trim(),
    })),
  }
  const campos = problemasDoEnsino({
    comoEuFalo: ensino.comoEuFalo?.trim(),
    garantia: ensino.garantia?.trim(),
    condicoes: ensino.condicoes?.trim(),
    materialParaEnviar: ensino.materialParaEnviar?.trim(),
    perguntasFrequentes: ensino.perguntasFrequentes,
  })
  const [primeiro] = Object.values(campos)
  if (primeiro) return erro(422, primeiro, campos)
  const perfil = await perfilDe(deps).salvarEnsino(ensino, deps.agora)
  return Response.json(await ensinoNaTela(deps, perfil))
}

/** GET /api/conta/medidor: o medidor "O que seu vendedor sabe" (painel e Conta). */
export async function lerMedidor(deps: Dependencias): Promise<Response> {
  return Response.json((await ensinoDe(deps).medidor()) satisfies MedidorDoVendedor)
}

/** Uma pergunta da lista "Não soube responder". */
export interface PerguntaNaTela {
  id: string
  pergunta: string
  /** Conversa em que o lead perguntou (para abrir). `null` se a conversa saiu. */
  conversaId: string | null
  criadoEm: number
}

/** GET /api/conta/nao-soube-responder: as perguntas abertas, da mais nova para a mais antiga. */
export async function listarNaoSoubeResponder(deps: Dependencias): Promise<Response> {
  const perguntas = await ensinoDe(deps).listar('aberta')
  return Response.json({
    perguntas: perguntas.map(({ id, pergunta, conversaId, criadoEm }): PerguntaNaTela => ({
      id,
      pergunta,
      conversaId,
      criadoEm,
    })),
  })
}

const esquemaDoEnsinar = z.object({
  resposta: texto,
  /** A pergunta editada pelo usuário. Ausente: vale a do lead. */
  pergunta: texto.optional(),
})

const NAO_ENCONTRADA = 'Essa pergunta não está mais na lista. Recarregue a página.'

/**
 * Código estável dos 409 do "Ensinar a resposta" (a tela compara o código, nunca a frase):
 * `lista_cheia` (já há 10 perguntas frequentes) e `ja_tratada` (ensinada ou dispensada em outra aba).
 */
export type CodigoDoConflitoDoEnsinar = 'lista_cheia' | 'ja_tratada'
const PERGUNTA_DO_LEAD_RECUSADA =
  'A pergunta do lead tem link ou instrução que o vendedor não pode seguir. Edite a pergunta antes de ensinar.'

/**
 * POST /api/conta/nao-soube-responder/<id>/ensinar: cria a pergunta frequente com a resposta (e a
 * pergunta, se editada) e tira a pergunta da lista.
 */
export async function ensinarResposta(
  requisicao: Request,
  deps: Dependencias,
  id: string,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoEnsinar)
  if (!corpo.ok) return corpo.resposta
  const resposta = corpo.dados.resposta.trim()
  const pergunta = corpo.dados.pergunta?.trim()
  // A pergunta conferida é a que vai ser gravada: a editada ou, sem edição, a do lead (que entra
  // nas instruções do agente). O repositório confere de novo ao gravar.
  // A do lead é cortada no limite só para esta conferência: a longa demais é recusada pelo
  // repositório com a mensagem própria ("Resuma a pergunta").
  const gravada = pergunta ? null : await ensinoDe(deps).obter(id)
  if (!pergunta && !gravada) return erro(404, NAO_ENCONTRADA)
  const perguntaConferida =
    pergunta || (gravada?.pergunta ?? '').trim().slice(0, LIMITE_DA_PERGUNTA_FREQUENTE)
  const problemas = problemasDoEnsino({
    perguntasFrequentes: [{ pergunta: perguntaConferida, resposta }],
  })
  const campos: Record<string, string> = {}
  const problemaDaPergunta = problemas['perguntasFrequentes.0.pergunta']
  if (problemaDaPergunta)
    campos.pergunta = pergunta ? problemaDaPergunta : PERGUNTA_DO_LEAD_RECUSADA
  if (problemas['perguntasFrequentes.0.resposta'])
    campos.resposta = problemas['perguntasFrequentes.0.resposta']
  const [primeiro] = Object.values(campos)
  if (primeiro) return erro(422, primeiro, campos)

  const resultado = await ensinoDe(deps).ensinar(id, { resposta, pergunta }, deps.agora)
  if (!resultado.ok) {
    switch (resultado.motivo) {
      case 'nao_encontrada':
        return erro(404, NAO_ENCONTRADA)
      case 'ja_tratada':
        return erroComCodigo(
          409,
          'ja_tratada' satisfies CodigoDoConflitoDoEnsinar,
          'Essa pergunta já foi ensinada ou dispensada.',
        )
      case 'lista_cheia':
        return erroComCodigo(
          409,
          'lista_cheia' satisfies CodigoDoConflitoDoEnsinar,
          'Você já tem 10 perguntas frequentes. Apague uma na Conta para ensinar esta.',
        )
      case 'pergunta_recusada': {
        const mensagem = pergunta ? resultado.problema : PERGUNTA_DO_LEAD_RECUSADA
        return erro(422, mensagem, { pergunta: mensagem })
      }
      case 'pergunta_longa':
        return erro(422, 'Resuma a pergunta em até 120 caracteres.', {
          pergunta: 'Resuma a pergunta em até 120 caracteres.',
        })
    }
  }
  return Response.json({
    perguntaFrequente: { pergunta: resultado.pergunta, resposta: resultado.resposta },
    medidor: await ensinoDe(deps).medidor(),
  })
}

/** POST /api/conta/nao-soube-responder/<id>/dispensar: tira a pergunta da lista, sem ensinar. */
export async function dispensarPergunta(deps: Dependencias, id: string): Promise<Response> {
  if (!(await ensinoDe(deps).dispensar(id, deps.agora))) return erro(404, NAO_ENCONTRADA)
  return Response.json({ ok: true })
}
