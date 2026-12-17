// Tratadores das rotas do Pix Automático (T41). As rotas (`route.ts`) só ligam a sessão e o
// ambiente; a regra fica aqui para os testes chamarem direto.
//
//   POST /api/pagamento/pix/iniciar   reserva a vaga e cria a recorrência (comConta); só mensal:
//                                     `ciclo` diferente de `mensal` → 409 `anual_indisponivel`;
//                                     sem os aceites em vigor e sem `aceitouOsTermos: true` →
//                                     403 `aceites_pendentes` (#392); `plano?: 'essencial' |
//                                     'completo'` (seção 20, padrão Essencial): fora da lista,
//                                     ignorado com a chave `planos` desligada (como antes) e 400
//                                     `plano_invalido` com ela ligada; Completo com a chave
//                                     desligada → 409 `plano_indisponivel`. Sucesso: 200
//                                     `{ situacao: 'aguardando_autorizacao', copiaECola,
//                                     linkDePagamento, valorCentavos, validoAte, plano }`
//   POST /api/pagamento/pix/cancelar  cancela a recorrência e a assinatura (comConta)
//   POST /api/pagamento/pix/aviso     avisos da Woovi (sem login; assinatura conferida)
//
// O `contaId`, o nome e o e-mail saem da sessão. Do corpo só vêm os dados do pagador que a Woovi
// exige; valor, plano e período saem da assinatura gravada. Quem vinha pelo cartão troca para o Pix
// no `iniciar` (o cartão guardado sai antes de a recorrência ser criada). Falhas seguidas da Woovi
// no `iniciar` avisam o fundador pelo Telegram (`shared/db/repos/fundador/falhas-do-pix.ts`), menos a
// recusa dos dados de quem paga.
import { z } from 'zod'
import type { IdConta } from '@shared/contratos/conta'
import { lerPlanoDoPedido, planoDoPedido } from '@shared/pagamento/abacatepay'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { registrarFalhaDoPix, registrarSucessoDoPix } from '@shared/db/repos/fundador/falhas-do-pix'
import {
  ErroDaWoovi,
  PixAbertoAoMesmoTempo,
  WooviNaoConfigurada,
  cancelarPixAutomatico,
  iniciarPixAutomatico,
  type DependenciasDoPix,
} from '@shared/pagamento/woovi'
import { FALTAM_OS_ACEITES, garantirAceitesDoPagamento } from '../../_lib/aceites'

const UFS = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
] as const

/** Confere os dígitos verificadores do CPF (só dígitos). */
export function cpfValido(cpf: string): boolean {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false
  const digito = (ate: number) => {
    let soma = 0
    for (let i = 0; i < ate; i++) soma += Number(cpf[i]) * (ate + 1 - i)
    const resto = (soma * 10) % 11
    return resto === 10 ? 0 : resto
  }
  return digito(9) === Number(cpf[9]) && digito(10) === Number(cpf[10])
}

const digitos = (valor: string) => valor.replace(/\D/g, '')
const textoCurto = (rotulo: string, maximo = 120) =>
  z
    .string({ error: `Informe ${rotulo}.` })
    .trim()
    .min(1, `Informe ${rotulo}.`)
    .max(maximo, `Confira ${rotulo}.`)

export const esquemaDoPagador = z.object({
  cpf: z.string({ error: 'Informe o CPF.' }).transform(digitos).refine(cpfValido, 'Confira o CPF.'),
  telefone: z
    .string({ error: 'Informe o telefone.' })
    .transform(digitos)
    .refine((t) => /^(55)?\d{10,11}$/.test(t), 'Confira o telefone com DDD.')
    .transform((t) => (t.length <= 11 ? `55${t}` : t))
    // O formulário do Pix só pede CPF e CEP (#548): o celular é opcional em todos os usos.
    .optional(),
  endereco: z.object(
    {
      cep: z
        .string({ error: 'Informe o CEP.' })
        .transform(digitos)
        .refine((c) => c.length === 8, 'Confira o CEP.'),
      rua: textoCurto('a rua'),
      numero: textoCurto('o número', 20),
      bairro: textoCurto('o bairro'),
      cidade: textoCurto('a cidade'),
      uf: z
        .string({ error: 'Informe o estado.' })
        .trim()
        .toUpperCase()
        .pipe(z.enum(UFS, { error: 'Confira o estado (UF).' })),
      complemento: z.string().trim().max(60, 'Complemento muito longo.').optional(),
    },
    { error: 'Informe o endereço.' },
  ),
})

function json(corpo: unknown, status = 200): Response {
  return Response.json(corpo, { status, headers: { 'cache-control': 'no-store' } })
}

/** Mensagens do Pix que falhou na Woovi, para a tela. */
export const PIX_FORA_DO_AR = 'Não conseguimos falar com o Pix agora. Tente de novo em instantes.'
export const PIX_RECUSOU_OS_DADOS =
  'O Pix não aceitou os dados de quem paga. Confira o CPF e o telefone (e o endereço) e tente de novo.'
/** A mesma recusa no pedido sem celular (formulário curto, #548): não há telefone para conferir. */
export const PIX_RECUSOU_OS_DADOS_SEM_CELULAR =
  'O Pix não aceitou os dados de quem paga. Confira o CPF e o CEP e tente de novo, ou assine com o cartão.'

/** Campos de quem paga, como a Woovi os cita nas recusas (em inglês ou em português). */
const CAMPO_DO_PAGADOR =
  /tax\s?id|\bcpf\b|\bcnpj\b|documento|phone|telefone|celular|e-?mail|zip\s?code|\bcep\b|address|endere[cç]o|customer|cliente|pagador/i

/**
 * A Woovi recusou os dados de quem paga (400 ou 422 citando CPF, telefone, e-mail ou endereço). Um
 * 400 por outro motivo (data da cobrança, texto do contrato, regra nova da Woovi) é erro nosso ou
 * dela, não de quem paga: vai como Pix fora do ar e conta para o aviso ao fundador. Em 24/11/2026
 * um 400 de `dayGenerateCharge` pediu para conferir o CPF por quase uma hora sem avisar ninguém.
 */
export function wooviRecusouOsDados(erro: ErroDaWoovi): boolean {
  if (erro.status !== 400 && erro.status !== 422) return false
  return CAMPO_DO_PAGADOR.test(erro.motivo ?? '')
}

/** `noInicio`: falha ao criar o Pix com os dados de quem paga (a recusa de dados muda a mensagem). */
function erroDoProvedor(erro: unknown, noInicio = false, semCelular = false): Response {
  if (erro instanceof WooviNaoConfigurada) {
    console.error(erro.message)
    return json({ erro: 'O Pix Automático está indisponível no momento. Tente o cartão.' }, 503)
  }
  if (erro instanceof PixAbertoAoMesmoTempo) {
    return json(
      { erro: 'Seu Pix foi aberto em outra aba ao mesmo tempo. Nada foi cobrado: tente de novo.' },
      409,
    )
  }
  if (erro instanceof ErroDaWoovi) {
    console.error('falha na Woovi', {
      operacao: erro.operacao,
      status: erro.status,
      motivo: erro.motivo,
      desafio: erro.desafio,
    })
    if (noInicio && wooviRecusouOsDados(erro)) {
      return json(
        {
          erro: semCelular ? PIX_RECUSOU_OS_DADOS_SEM_CELULAR : PIX_RECUSOU_OS_DADOS,
          motivo: 'dados_recusados',
        },
        422,
      )
    }
    // `repetir`: a falha é passageira e nada mudou na Woovi (desafio da borda, 429): a tela tenta
    // de novo sozinha por um tempo antes de mostrar o erro. Vale para o início e para o
    // cancelamento (o 429 da Woovi barrou quem queria cancelar).
    const repetir = erro.desafio || erro.status === 429
    return json(
      { erro: PIX_FORA_DO_AR, motivo: 'fora_do_ar', ...(repetir ? { repetir: true } : {}) },
      502,
    )
  }
  throw erro
}

export interface DependenciasDaRota extends DependenciasDoPix {
  contaId: IdConta
  usuario: { nome: string; email: string }
  agora: number
}

export async function iniciar(requisicao: Request, deps: DependenciasDaRota): Promise<Response> {
  let corpo: unknown
  try {
    corpo = await requisicao.json()
  } catch {
    return json({ erro: 'Pedido inválido.' }, 400)
  }
  // O Pix Automático é só do mensal (seção 17): pedido com outro ciclo não reserva nada.
  const ciclo =
    corpo && typeof corpo === 'object' ? (corpo as { ciclo?: unknown }).ciclo : undefined
  if (ciclo !== undefined && ciclo !== 'mensal') {
    return json(
      { situacao: 'anual_indisponivel', erro: 'O plano anual é só no cartão de crédito.' },
      409,
    )
  }
  // Plano (seção 20): sem ele, Essencial, como antes.
  const plano = lerPlanoDoPedido(
    await planoDoPedido(
      deps.d1,
      corpo && typeof corpo === 'object' ? (corpo as { plano?: unknown }).plano : undefined,
    ),
  )
  if (plano === null) {
    return json(
      { situacao: 'plano_invalido', erro: 'Escolha o plano Essencial ou o Completo.' },
      400,
    )
  }
  const lido = esquemaDoPagador.safeParse(corpo)
  if (!lido.success) {
    const campos: Record<string, string> = {}
    for (const problema of lido.error.issues) {
      const campo = problema.path.join('.') || 'corpo'
      campos[campo] ??= problema.message
    }
    return json({ erro: 'Confira os dados do pagador.', campos }, 422)
  }
  // Termos, política e aviso de risco antes de criar a recorrência (#392): grava os que faltam se o
  // pedido vier do /assinar com o texto exibido; sem eles, nada é reservado nem criado na Woovi.
  const aceitouOsTermos = (corpo as { aceitouOsTermos?: unknown }).aceitouOsTermos
  if (!(await garantirAceitesDoPagamento(deps.d1, deps.contaId, aceitouOsTermos, deps.agora))) {
    return json({ situacao: 'aceites_pendentes', erro: FALTAM_OS_ACEITES }, 403)
  }

  try {
    const resultado = await iniciarPixAutomatico(deps, lido.data, plano ? { plano } : {})
    // Pix iniciado: fecha a sequência de falhas (e avisa que voltou, se ela tinha avisado).
    if (resultado.situacao === 'aguardando_autorizacao') {
      await registrarSucessoDoPix(deps.d1, deps.agora)
    }
    switch (resultado.situacao) {
      case 'ja_assinante':
        return json(
          {
            situacao: 'ja_assinante',
            erro:
              resultado.motivo === 'confirmando'
                ? 'Seu Pix Automático já foi autorizado. A confirmação chega em instantes.'
                : 'Sua assinatura já está em dia.',
          },
          409,
        )
      case 'plano_indisponivel':
        return json(
          {
            situacao: 'plano_indisponivel',
            erro: 'O plano Completo não está disponível no momento.',
          },
          409,
        )
      case 'cartao_em_andamento':
        return json(
          {
            situacao: 'cartao_em_andamento',
            erro: 'Seu pagamento no cartão ainda está sendo processado. Espere alguns minutos antes de trocar para o Pix.',
          },
          409,
        )
      case 'aguardando_autorizacao': {
        // O plano da reserva (seção 20): pode não ser o pedido (cobrança anterior sem resposta), e
        // a tela confere antes de mostrar o código.
        const reservada = await repositorioDeAssinaturas(deps.d1, deps.contaId).obter()
        return json({ ...resultado, plano: reservada?.plano ?? 'essencial' })
      }
      default:
        return json(resultado)
    }
  } catch (erro) {
    // Só a falha da Woovi no checkout conta para o aviso de Pix fora do ar. Recusa dos dados de
    // quem paga não conta: a Woovi respondeu, só não aceitou o CPF, o telefone ou o endereço.
    if (erro instanceof ErroDaWoovi && !wooviRecusouOsDados(erro)) {
      await registrarFalhaDoPix(
        deps.d1,
        { operacao: erro.operacao, status: erro.status, motivo: erro.motivo },
        deps.agora,
      )
    }
    return erroDoProvedor(erro, true, !lido.data.telefone)
  }
}

export async function cancelar(deps: Omit<DependenciasDaRota, 'usuario'>): Promise<Response> {
  try {
    const resultado = await cancelarPixAutomatico(deps)
    switch (resultado.resultado) {
      case 'cancelada':
        return json({ ok: true, situacao: resultado.situacao })
      case 'sem_assinatura':
        return json({ erro: 'Você não tem assinatura para cancelar.' }, 404)
      case 'outro_meio':
        return json({ erro: 'Sua assinatura não é por Pix Automático.' }, 409)
    }
  } catch (erro) {
    return erroDoProvedor(erro)
  }
}
