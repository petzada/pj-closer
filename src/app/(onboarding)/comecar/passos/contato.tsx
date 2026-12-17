'use client'

import { useFormContext, type UseFormReturn } from 'react-hook-form'
import { z } from 'zod'

import { avisar } from '@/components/base/aviso'
import { CampoDeEscolha, CampoDeTexto } from '@/components/base/formulario'
import { FormField, FormItem, FormMessage } from '@/components/ui/form'
import type { JanelaDeEnvio } from '@shared/contratos/conta'
import {
  DIAS_PERMITIDOS,
  errosDaJanela,
  FIM_MAIS_TARDE_MINUTOS,
  INICIO_MAIS_CEDO_MINUTOS,
} from '@shared/regras/janela'
import { normalizarCelular } from '@shared/regras/telefone'
import { formatarHora, formatarTelefone } from '@/app/api/numero/_lib/textos'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { cn } from '@/lib/utils'

export const NOMES_DOS_DIAS: Record<number, string> = {
  1: 'Seg',
  2: 'Ter',
  3: 'Qua',
  4: 'Qui',
  5: 'Sex',
  6: 'Sáb',
}

/** Horas cheias entre os limites da plataforma (8h às 20h). */
export const HORAS: number[] = []
for (let m = INICIO_MAIS_CEDO_MINUTOS; m <= FIM_MAIS_TARDE_MINUTOS; m += 60) HORAS.push(m)

export const esquemaDoContato = z
  .object({
    /** Opcional (só na Conta): vazio = sem WhatsApp pessoal para avisos. */
    whatsappPessoal: z
      .string()
      .refine((numero) => !numero.trim() || normalizarCelular(numero) !== null, {
        error: 'Informe um celular com DDD, por exemplo (11) 91234-5678.',
      }),
    dias: z.array(z.number()),
    inicio: z.string(),
    fim: z.string(),
  })
  .superRefine((valores, contexto) => {
    const [primeiro] = errosDaJanela({
      dias: valores.dias,
      inicioMinutos: Number(valores.inicio),
      fimMinutos: Number(valores.fim),
    })
    if (!primeiro) return
    // O erro aparece junto do campo que o usuário precisa mexer.
    const campo = /dia/i.test(primeiro) ? 'dias' : 'fim'
    contexto.addIssue({ code: 'custom', path: [campo], message: primeiro })
  })

type EntradaDoContato = z.input<typeof esquemaDoContato>
export type ValoresDoContato = z.output<typeof esquemaDoContato>
export interface ContatoSalvo {
  whatsappPessoal: string | null
  janela: JanelaDeEnvio
}

/** Valores iniciais do formulário de contato, a partir do que está gravado na conta. */
export function valoresDoContato(
  whatsappPessoal: string | null,
  janela: JanelaDeEnvio,
): EntradaDoContato {
  return {
    whatsappPessoal: formatarTelefone(whatsappPessoal),
    dias: janela.dias,
    inicio: String(janela.inicioMinutos),
    fim: String(janela.fimMinutos),
  }
}

/**
 * Grava o contato em `caminho` (rota do onboarding ou da conta, que têm a mesma regra). Devolve o
 * que ficou gravado, ou `null` depois de mostrar o erro no campo certo do formulário. O onboarding
 * não pergunta o WhatsApp pessoal (`comWhatsappPessoal: false`): o que estiver gravado fica.
 */
export async function gravarContato(
  caminho: string,
  formulario: UseFormReturn<EntradaDoContato, unknown, ValoresDoContato>,
  valores: ValoresDoContato,
  { comWhatsappPessoal }: { comWhatsappPessoal: boolean },
): Promise<ContatoSalvo | null> {
  try {
    return await pedir<ContatoSalvo>(caminho, 'PUT', {
      ...(comWhatsappPessoal ? { whatsappPessoal: valores.whatsappPessoal.trim() || null } : {}),
      janela: {
        dias: valores.dias,
        inicioMinutos: Number(valores.inicio),
        fimMinutos: Number(valores.fim),
      },
    })
  } catch (falha) {
    const campos = falha instanceof ErroDoPedido ? falha.campos : {}
    if (campos.whatsappPessoal) {
      formulario.setError('whatsappPessoal', { message: campos.whatsappPessoal })
    }
    if (campos.janela) formulario.setError('fim', { message: campos.janela })
    if (!campos.whatsappPessoal && !campos.janela) {
      avisar.erro('Não foi possível salvar.', mensagemDoErro(falha))
    }
    return null
  }
}

/**
 * Os campos do contato (dias e horário e, na Conta, o WhatsApp opcional para avisos), para dentro
 * de um formulário criado com `esquemaDoContato`. Usados pelo onboarding e pela tela de conta.
 */
export function CamposDoContato({ comWhatsappPessoal }: { comWhatsappPessoal: boolean }) {
  const formulario = useFormContext<EntradaDoContato>()

  return (
    <>
      {comWhatsappPessoal ? (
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
      ) : null}

      <FormField
        control={formulario.control}
        name="dias"
        render={({ field }) => (
          <FormItem>
            <fieldset>
              <legend className="font-semibold">Dias em que o PJ Closer pode puxar conversa</legend>
              <p className="text-muted-foreground mt-1 text-base">
                De segunda a sábado. Domingo nunca.
              </p>
              <div className="mt-3 grid grid-cols-6 gap-1.5 sm:flex sm:flex-wrap">
                {DIAS_PERMITIDOS.map((dia) => {
                  const marcado = field.value.includes(dia)
                  return (
                    <label
                      key={dia}
                      className={cn(
                        // O mesmo desenho do onboarding: ficha em pílula, a escolhida em petróleo.
                        'has-focus-visible:ring-ring flex h-11 cursor-pointer items-center justify-center rounded-full font-semibold select-none has-focus-visible:ring-2 has-focus-visible:ring-offset-2 sm:min-w-14 sm:px-3',
                        marcado ? 'bg-petroleo text-white' : 'bg-pedra',
                      )}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={marcado}
                        onChange={(evento) =>
                          field.onChange(
                            evento.target.checked
                              ? [...field.value, dia].sort((a, b) => a - b)
                              : field.value.filter((outro) => outro !== dia),
                          )
                        }
                      />
                      {NOMES_DOS_DIAS[dia]}
                    </label>
                  )
                })}
              </div>
            </fieldset>
            <FormMessage />
          </FormItem>
        )}
      />

      <div className="grid grid-cols-2 gap-4 sm:max-w-sm">
        <CampoDeEscolha nome="inicio" rotulo="Começa às">
          {HORAS.slice(0, -1).map((minutos) => (
            <option key={minutos} value={minutos}>
              {formatarHora(minutos)}
            </option>
          ))}
        </CampoDeEscolha>
        <CampoDeEscolha nome="fim" rotulo="Termina às">
          {HORAS.slice(1).map((minutos) => (
            <option key={minutos} value={minutos}>
              {formatarHora(minutos)}
            </option>
          ))}
        </CampoDeEscolha>
      </div>
      <p className="text-muted-foreground -mt-2 text-base">
        Horário de Brasília. O padrão é de segunda a sexta, das 9h às 18h, quando as empresas estão
        abertas. Esse horário vale para a primeira mensagem e as retomadas: se uma empresa responder
        fora dele, o PJ Closer responde mesmo assim.
      </p>
    </>
  )
}
