'use client'

// O formulário do convite (`equipe.html`, quadros 02 e 05): o e-mail, "Enviar convite" e
// "Voltar". O erro do campo vem da tela (e-mail incompleto) ou da rota (já está na equipe).
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { z } from 'zod'

import { avisar } from '@/components/base/aviso'
import {
  BotaoDeEnviar,
  CampoDeTexto,
  Formulario,
  useFormulario,
} from '@/components/base/formulario'
import { buttonVariants } from '@/components/ui/button'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { lerEmailDoConvite, MENSAGEM_DO_EMAIL_INCOMPLETO } from '@shared/conta/convite'

const ESQUEMA = z.object({
  email: z
    .string()
    .refine((texto) => lerEmailDoConvite(texto) !== null, MENSAGEM_DO_EMAIL_INCOMPLETO),
})

export function FormularioDoConvite() {
  const router = useRouter()
  const formulario = useFormulario(ESQUEMA, { email: '' })

  async function enviar({ email }: z.infer<typeof ESQUEMA>) {
    try {
      const { emailEnviado } = await pedir<{ emailEnviado: boolean }>(
        '/api/equipe/convites',
        'POST',
        { email },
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
        ajuda="Ele informa o WhatsApp e conecta a agenda dele."
      />
      <div className="flex flex-wrap gap-2">
        <BotaoDeEnviar>Enviar convite</BotaoDeEnviar>
        <Link href="/equipe" className={buttonVariants({ variant: 'ghost' })}>
          Voltar
        </Link>
      </div>
    </Formulario>
  )
}
