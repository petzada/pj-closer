// Pix fora do ar no checkout: conta as falhas seguidas da Woovi ao iniciar o Pix Automático e
// avisa o fundador pelo Telegram quando chegam a `FALHAS_PARA_AVISAR` sem nenhum Pix iniciado com
// sucesso no meio. Quando o Pix volta a funcionar depois do aviso, sai um segundo aviso dizendo que
// voltou. (Em 24/11/2026 o Pix ficou mais de 2 horas fora sem ninguém saber.)
//
// O contador fica em `configuracoes` (chave `CHAVE_DAS_FALHAS_DO_PIX`): o valor é o número de
// falhas seguidas, e `atualizado_em` é a hora da última. Incremento e zeragem são um comando só no
// D1, então duas falhas ao mesmo tempo não se perdem e só uma delas dispara o aviso. Sequência
// curta (sem aviso) parada há mais que `JANELA_DAS_FALHAS_MS` recomeça do 1; a que já avisou só
// fecha com um sucesso.
//
// Tudo aqui é melhor-esforço: nunca lança, para não trocar a resposta do checkout.
import type { D1Database } from '@cloudflare/workers-types'
import { eq, sql } from 'drizzle-orm'
import { MINUTO_MS, type Instante } from '../../../contratos/tempo'
import { global } from '../../dono'
import { configuracoes } from '../../esquema'
import { avisarFundador } from './avisos'

export const CHAVE_DAS_FALHAS_DO_PIX = 'pix:falhas_seguidas'
/** Falhas seguidas que disparam o aviso. */
export const FALHAS_PARA_AVISAR = 3
/** Falha com mais que isto desde a anterior começa uma sequência nova. */
export const JANELA_DAS_FALHAS_MS = 30 * MINUTO_MS

/** O que se sabe da falha, para o texto do aviso. Sem dado do pagador. */
export interface FalhaDoPix {
  operacao: string
  status: number | null
  /** Motivo da Woovi já mascarado (`motivoSeguro`): sem e-mail nem sequência de dígitos. */
  motivo: string | null
}

function emUmaLinha(valor: string | null, maximo: number): string {
  return (valor ?? '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maximo)
}

/**
 * Registra uma falha da Woovi ao iniciar o Pix. Devolve quantas falhas seguidas há agora (0 se não
 * deu para registrar). Na falha que completa `FALHAS_PARA_AVISAR`, põe o aviso na fila do Telegram.
 */
export async function registrarFalhaDoPix(
  d1: D1Database,
  falha: FalhaDoPix,
  agora: Instante,
): Promise<number> {
  try {
    const desde = agora - JANELA_DAS_FALHAS_MS
    const [linha] = await global(d1)
      .inserir(configuracoes, { chave: CHAVE_DAS_FALHAS_DO_PIX, valor: '1', atualizadoEm: agora })
      .onConflictDoUpdate({
        target: configuracoes.chave,
        set: {
          // Texto no banco; a conta é feita lá para o incremento ser atômico.
          // Sequência que já avisou fica aberta até um sucesso, mesmo depois da janela: assim o
          // aviso de volta sai, e o de queda não se repete.
          valor: sql`case when ${configuracoes.atualizadoEm} < ${desde}
              and cast(${configuracoes.valor} as integer) < ${FALHAS_PARA_AVISAR} then '1'
            else cast(cast(${configuracoes.valor} as integer) + 1 as text) end` as unknown as string,
          atualizadoEm: agora,
        },
      })
      .returning()
    const falhas = Number(linha?.valor ?? 0)
    if (falhas === FALHAS_PARA_AVISAR) {
      const status = falha.status === null ? 'sem resposta' : `HTTP ${falha.status}`
      const motivo = emUmaLinha(falha.motivo, 160)
      await avisarFundador(
        d1,
        {
          chave: `pix-fora:${agora}`,
          texto: [
            '🚨 Pix fora do ar no checkout',
            `${FALHAS_PARA_AVISAR} tentativas seguidas de iniciar o Pix falharam na Woovi, sem nenhum Pix iniciado no meio.`,
            `Último erro: ${emUmaLinha(falha.operacao, 60)} · ${status}${motivo ? ` · ${motivo}` : ''}`,
            'Quem tenta pagar vê "Não conseguimos falar com o Pix agora". O cartão continua funcionando.',
            'Confira o Sentry (POST /api/pagamento/pix/iniciar) e o painel da Woovi. Aviso de novo quando o Pix voltar.',
          ].join('\n'),
        },
        agora,
      )
    }
    return falhas
  } catch (erro) {
    console.error('falhas do pix: não foi possível registrar', {
      evento: 'falha_do_pix_sem_registro',
      erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
    })
    return 0
  }
}

/**
 * Registra um Pix iniciado com sucesso: zera a sequência. Se ela já tinha disparado o aviso de Pix
 * fora do ar, avisa que voltou.
 */
export async function registrarSucessoDoPix(d1: D1Database, agora: Instante): Promise<void> {
  try {
    const [linha] = await global(d1)
      .apagar(configuracoes, eq(configuracoes.chave, CHAVE_DAS_FALHAS_DO_PIX))
      .returning({ valor: configuracoes.valor })
    // Com `FALHAS_PARA_AVISAR` ou mais, o aviso de queda já saiu (ver `registrarFalhaDoPix`).
    const falhas = Number(linha?.valor ?? 0)
    if (falhas >= FALHAS_PARA_AVISAR) {
      await avisarFundador(
        d1,
        {
          chave: `pix-voltou:${agora}`,
          texto: [
            '✅ Pix voltou no checkout',
            `Um Pix foi iniciado com sucesso depois de ${falhas} falhas seguidas.`,
            'Quem tentou pagar durante a falha pode não ter voltado: confira no painel as assinaturas pendentes com Pix recusado.',
          ].join('\n'),
        },
        agora,
      )
    }
  } catch (erro) {
    console.error('falhas do pix: não foi possível zerar', {
      evento: 'sucesso_do_pix_sem_registro',
      erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
    })
  }
}
