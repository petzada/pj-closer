// Entrada dos avisos (webhooks) da Woovi: confere a assinatura (com a chave do ambiente e, na troca
// de chave, com a lista que a Woovi publica), grava o resumo do fato uma única
// vez em `avisos_recebidos` e publica `cobranca.aviso` na fila. Responde rápido; o tratamento é de
// `processar.ts`, no motor. Mesmo desenho da entrada dos avisos do WhatsApp
// (`motor/src/avisos/entrada.ts`).
//
// Nada se perde: se gravar ou publicar falhar, responde 500 e a Woovi reenvia em segundos; o aviso
// já gravado e ainda em `recebido` há mais de 3 s é publicado de novo (ver `repositorioDeAvisos`).
// Se a Woovi não reenviar, a conferência do motor publica (`motor/src/avisos/conferencia.ts`).
// Repetido na mesma hora: só responde 200.
import type { D1Database } from '@cloudflare/workers-types'
import type { EventoDoMotor } from '../../contratos/eventos'
import {
  AVISO_DE_PAGAMENTO_PARADO_APOS_MS,
  repositorioDeAvisos,
} from '../../db/repos/avisos/avisos'
import { CABECALHO_DA_ASSINATURA } from './assinatura-do-aviso'
import { conferirAssinaturaDoAviso, type ListaDeChaves } from './chaves-publicas'
import { lerAviso, pingDeCadastro } from './aviso'

/** Aviso real da Woovi tem poucos KB. */
export const TAMANHO_MAXIMO_DO_AVISO = 64 * 1024

export interface DependenciasDaEntrada {
  d1: D1Database
  fila: { send(evento: EventoDoMotor): Promise<unknown> }
  /** `WOOVI_WEBHOOK_PUBLIC_KEY`. Sem ela, nenhum aviso é aceito. */
  chavePublica: string | undefined
  /**
   * Lista de chaves que a Woovi publica, consultada só quando a chave do ambiente não valida a
   * assinatura (troca de chave). Sem isto, vale só a chave do ambiente.
   */
  listaDeChaves?: ListaDeChaves
  agora: number
}

function resposta(corpo: unknown, status = 200): Response {
  return Response.json(corpo, { status, headers: { 'cache-control': 'no-store' } })
}

export async function receberAvisoDaWoovi(
  requisicao: Request,
  deps: DependenciasDaEntrada,
): Promise<Response> {
  if (!deps.chavePublica?.trim()) {
    // Falha fechada. A Woovi reenvia depois que a chave for cadastrada.
    console.error('aviso da Woovi recusado: WOOVI_WEBHOOK_PUBLIC_KEY não está configurada')
    return resposta({ ok: false, erro: 'indisponível' }, 503)
  }
  const declarado = Number(requisicao.headers.get('content-length') ?? '0')
  if (declarado > TAMANHO_MAXIMO_DO_AVISO) return resposta({ ok: false }, 413)
  const corpoBruto = await requisicao.text()
  if (corpoBruto.length > TAMANHO_MAXIMO_DO_AVISO) return resposta({ ok: false }, 413)

  // O cadastro do endereço no painel manda um teste sem assinatura: só precisa de 200.
  if (pingDeCadastro(corpoBruto)) return resposta({ ok: true })

  const assinatura = requisicao.headers.get(CABECALHO_DA_ASSINATURA)
  const origem = await conferirAssinaturaDoAviso(
    corpoBruto,
    assinatura,
    deps.chavePublica,
    deps.listaDeChaves,
    deps.agora,
  )
  if (!origem) {
    if (assinatura) console.warn('aviso da Woovi com assinatura que não confere')
    return resposta({ ok: false, erro: 'assinatura inválida' }, 401)
  }
  if (origem === 'lista') {
    // Sinal de troca de chave na Woovi: o aviso vale, e a chave do ambiente precisa ser atualizada.
    console.warn(
      'aviso da Woovi validado por uma chave da lista da Woovi, e não pela WOOVI_WEBHOOK_PUBLIC_KEY: atualize a chave do ambiente',
    )
  }

  let corpo: unknown
  try {
    corpo = JSON.parse(corpoBruto)
  } catch {
    return resposta({ ok: false, erro: 'corpo inválido' }, 400)
  }

  const leitura = lerAviso(corpo)
  if (leitura.acao !== 'processar') {
    // Evento que não muda a assinatura (autorização aprovada, tentativa intermediária, ping de
    // cadastro assinado, outros produtos da conta). 200 para a Woovi não reenviar.
    if (leitura.acao === 'invalido') {
      console.warn('aviso da Woovi sem os campos esperados', { evento: leitura.evento })
    } else if (!leitura.conhecido) {
      // Evento que a documentação não lista (produto novo da Woovi, nome que mudou). Só o nome: o
      // corpo pode trazer dado do pagador.
      console.warn('aviso da Woovi de evento desconhecido', { evento: leitura.evento })
    }
    return resposta({ ok: true, ignorado: true })
  }

  try {
    const registrado = await repositorioDeAvisos(deps.d1).registrar(
      {
        provedor: 'woovi',
        idNoProvedor: leitura.chave,
        instancia: null,
        tipo: leitura.resumo.evento,
        corpo: leitura.resumo,
      },
      deps.agora,
      { paradoAposMs: AVISO_DE_PAGAMENTO_PARADO_APOS_MS },
    )
    if (registrado.publicar) {
      await deps.fila.send({ tipo: 'cobranca.aviso', avisoId: registrado.id })
    }
    return resposta({ ok: true, novo: registrado.novo })
  } catch (erro) {
    console.error('aviso da Woovi não gravado', {
      erro: erro instanceof Error ? erro.message : String(erro),
    })
    return resposta({ ok: false }, 500)
  }
}
