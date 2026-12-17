// O canal de suporte como as telas da área logada o mostram. O suporte é o chat
// (`src/components/suporte/`): os links de suporte apontam para `#suporte`, que abre o chat. Não
// existe mais balão flutuante (DESIGN.md, 05/12/2026): chega-se ao suporte por "Mais" (no
// computador, pelo pé da barra lateral) e pelas telas de erro. O WhatsApp de suporte só aparece
// quando o cliente encerra o chat ou pede uma pessoa.
import { WHATSAPP_DE_SUPORTE } from '@/content/legal/empresa'

/** Abre o chat de suporte (o chat intercepta links para `#suporte`). */
export const LINK_DO_SUPORTE = '#suporte'

/** Conversa com o fundador no WhatsApp de suporte: só na saída do chat. */
export const LINK_DO_WHATSAPP_DE_SUPORTE = `https://wa.me/${WHATSAPP_DE_SUPORTE.replace(/\D/g, '')}`

/** "Fale com o suporte pelo chat..." */
export const FALE_COM_O_SUPORTE =
  'Fale com o suporte pelo chat, em Suporte (no celular, toque em "Mais").'

/** O texto que o cliente lê quando a equipe do PJ Closer pausou os envios da conta. */
export const PAUSA_DA_ADMINISTRACAO = {
  titulo: 'Envios pausados pela equipe do PJ Closer',
  rotuloDoLink: 'Falar com o suporte',
} as const
