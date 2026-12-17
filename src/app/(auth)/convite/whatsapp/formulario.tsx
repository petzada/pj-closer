'use client'

// O formulário do WhatsApp (`equipe.html`, quadros 06 e 09). Grava por `PUT /api/equipe/whatsapp`,
// que confere de novo e guarda só os dígitos com DDI.
import { useRouter } from 'next/navigation'
import { z } from 'zod'

import {
  BotaoDeEnviar,
  CampoDeTexto,
  Formulario,
  useFormulario,
} from '@/components/base/formulario'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { lerWhatsappDoResponsavel, MENSAGEM_DO_WHATSAPP_INVALIDO } from '@shared/conta/convite'
import { TituloDoConvite } from '../pecas'

const ESQUEMA = z.object({
  whatsapp: z
    .string()
    .refine((texto) => lerWhatsappDoResponsavel(texto) !== null, MENSAGEM_DO_WHATSAPP_INVALIDO),
})

export function FormularioDoWhatsapp({ inicial }: { inicial: string }) {
  const router = useRouter()
  const formulario = useFormulario(ESQUEMA, { whatsapp: inicial })

  async function enviar({ whatsapp }: z.infer<typeof ESQUEMA>) {
    try {
      await pedir('/api/equipe/whatsapp', 'PUT', { whatsapp })
      router.push('/convite/agenda')
    } catch (erro) {
      formulario.setError('whatsapp', {
        message:
          erro instanceof ErroDoPedido && erro.status === 422 ? erro.message : mensagemDoErro(erro),
      })
    }
  }

  return (
    <Formulario formulario={formulario} aoEnviar={enviar}>
      <TituloDoConvite>Qual é o seu WhatsApp?</TituloDoConvite>
      <CampoDeTexto
        nome="whatsapp"
        rotulo="Celular com DDD"
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        ajuda="É nele que chega o aviso quando uma empresa quer conversar. Assim você responde na hora."
      />
      <div>
        <BotaoDeEnviar enviando="Salvando…">Continuar</BotaoDeEnviar>
      </div>
    </Formulario>
  )
}
