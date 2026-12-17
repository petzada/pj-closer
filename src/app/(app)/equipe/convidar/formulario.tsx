'use client'

// O formulário do convite (`equipe.html`, quadros 02 e 05): o e-mail, "Enviar convite" e
// "Voltar". O erro do campo vem da tela (e-mail incompleto) ou da rota (já está na equipe).
import { useId } from 'react'
import Link from 'next/link'
import { useFormContext } from 'react-hook-form'
import { useRouter } from 'next/navigation'
import { z } from 'zod'

import { avisar } from '@/components/base/aviso'
import {
  BotaoDeEnviar,
  CampoDeTexto,
  Formulario,
  useFormulario,
} from '@/components/base/formulario'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { FormField } from '@/components/ui/form'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { lerEmailDoConvite, MENSAGEM_DO_EMAIL_INCOMPLETO } from '@shared/conta/convite'
import type { PapelNaConta } from '@shared/contratos/usuarios-da-conta'

const ESQUEMA = z.object({
  email: z
    .string()
    .refine((texto) => lerEmailDoConvite(texto) !== null, MENSAGEM_DO_EMAIL_INCOMPLETO),
  papel: z.enum(['responsavel', 'gestor']),
})

const PAPEIS: { valor: PapelNaConta; titulo: string; descricao: string; recomendado?: true }[] = [
  {
    valor: 'responsavel',
    titulo: 'Responsável',
    descricao: 'Recebe as reuniões e as conversas dele.',
    recomendado: true,
  },
  {
    valor: 'gestor',
    titulo: 'Gestor',
    descricao: 'Vê e muda tudo, inclusive o plano e a equipe. Não pode excluir a conta.',
  },
]

/** "O que essa pessoa vai fazer" (`equipe.html`, quadro 02): responsável já vem marcado. */
function EscolhaDoPapel() {
  const { control } = useFormContext<z.input<typeof ESQUEMA>>()
  const nome = useId()
  return (
    <FormField
      control={control}
      name="papel"
      render={({ field }) => (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-base font-semibold">O que essa pessoa vai fazer</legend>
          {PAPEIS.map((papel) => (
            <label
              key={papel.valor}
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
                checked={field.value === papel.valor}
                onChange={() => field.onChange(papel.valor)}
              />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-base font-semibold">{papel.titulo}</span>
                <span className="text-muted-foreground text-base leading-snug">
                  {papel.descricao}
                </span>
              </span>
              {papel.recomendado ? <Badge variant="contorno">recomendado</Badge> : null}
            </label>
          ))}
        </fieldset>
      )}
    />
  )
}

export function FormularioDoConvite() {
  const router = useRouter()
  const formulario = useFormulario(ESQUEMA, { email: '', papel: 'responsavel' })

  async function enviar({ email, papel }: z.infer<typeof ESQUEMA>) {
    try {
      const { emailEnviado } = await pedir<{ emailEnviado: boolean }>(
        '/api/equipe/convites',
        'POST',
        { email, papel },
      )
      if (emailEnviado) avisar.sucesso('Convite enviado.', 'Ele vale por 7 dias.')
      else avisar.atencao('Convite criado, mas o e-mail não saiu.', 'Reenvie pela lista da equipe.')
      router.push('/equipe')
      router.refresh()
    } catch (erro) {
      if (erro instanceof ErroDoPedido && (erro.status === 409 || erro.status === 422)) {
        formulario.setError('email', { message: erro.message })
        return
      }
      avisar.erro('Não deu para enviar o convite.', mensagemDoErro(erro))
    }
  }

  return (
    <Formulario formulario={formulario} aoEnviar={enviar}>
      <CampoDeTexto
        nome="email"
        rotulo="E-mail"
        type="email"
        autoComplete="off"
        inputMode="email"
      />
      <EscolhaDoPapel />
      <div className="flex flex-wrap gap-2">
        <BotaoDeEnviar>Enviar convite</BotaoDeEnviar>
        <Link href="/equipe" className={buttonVariants({ variant: 'ghost' })}>
          Voltar
        </Link>
      </div>
    </Formulario>
  )
}
