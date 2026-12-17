// Aviso de passagem pelo WhatsApp, enviado pelo número conectado para a conversa "Você" (o próprio
// número) e, se houver, para o WhatsApp pessoal cadastrado. O texto é o mesmo do e-mail
// (`shared/aviso-de-interessado`, entrega 4.4).
import {
  avisoNoWhatsapp,
  linkDaConversa,
  type DadosDoAvisoDeInteressado,
} from '../../../shared/aviso-de-interessado/aviso-de-interessado'
import type { FichaDaEmpresa } from '../../../shared/aviso-de-interessado/ficha'
import type { MotivoDaPassagem } from '../../../shared/contratos/funil'

/** `reforco`: mensagem nova do lead enquanto a conversa espera o usuário (tema 4, item 2). */
export type TipoDoAvisoAoUsuario = 'passagem' | 'lembrete_2h' | 'lembrete_dia_seguinte' | 'reforco'

/** Número do aviso (1 de 3, 2 de 3, 3 de 3) de cada tipo; o reforço fica fora da contagem. */
export const NUMERO_DO_AVISO: Record<TipoDoAvisoAoUsuario, DadosDoAvisoDeInteressado['numero']> = {
  passagem: 1,
  lembrete_2h: 2,
  lembrete_dia_seguinte: 3,
  reforco: 'reforco',
}

export interface DadosDoAvisoAoUsuario {
  tipo: TipoDoAvisoAoUsuario
  empresa: string
  cidade: string | null
  ultimaMensagem: string | null
  motivo: MotivoDaPassagem
  resumo: string
  /** Resumo da IA na passagem (tema 8). `null`: vale `resumo`. */
  resumoDoLead?: string | null
  /** Ficha da empresa (tema 8). `null`: o aviso sai sem ela. */
  ficha?: FichaDaEmpresa | null
  /** Fatos que o lead contou (tema 5): entram quando não há `resumoDoLead`. */
  fatosDoLead?: string[] | null
  conversaId: string
  /** Endereço da plataforma (`SITE_URL`). */
  siteUrl: string
  /** Há quanto tempo a passagem espera (lembretes). */
  esperandoHaMs: number
}

/** `5511999990000` vira `+55 11 99999-0000`. Outros formatos saem como vieram, com `+`. */
export function formatarNumero(numero: string): string {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(numero)
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : `+${numero}`
}

export function textoDoAvisoAoUsuario(dados: DadosDoAvisoAoUsuario): string {
  return avisoNoWhatsapp({
    numero: NUMERO_DO_AVISO[dados.tipo],
    esperandoHaMs: dados.esperandoHaMs,
    empresa: dados.empresa,
    cidade: dados.cidade,
    ultimaMensagem: dados.ultimaMensagem,
    resumo: dados.resumo,
    resumoDoLead: dados.resumoDoLead ?? null,
    fatosDoLead: dados.fatosDoLead ?? null,
    ficha: dados.ficha ?? null,
    motivo: dados.motivo,
    link: linkDaConversa(dados.siteUrl, dados.conversaId),
  })
}
