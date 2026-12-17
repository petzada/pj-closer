// Textos do número em linguagem de gente, usados pela tela e pelas mensagens de erro das rotas.
// Arquivo puro (sem banco nem servidor): pode ser importado por componente de navegador.
import type { MotivoDePausa } from '@shared/contratos/campanha'
import type { JanelaDeEnvio } from '@shared/contratos/conta'
import { FALE_COM_O_SUPORTE } from '@/components/base/suporte'

export interface TextoDaPausa {
  titulo: string
  explicacao: string
  /**
   * A pausa sai com o botão "Retomar os envios": a feita pelo próprio usuário e a da restrição do
   * WhatsApp (ele pode tentar antes do prazo, sabendo do risco).
   */
  usuarioPodeRetomar: boolean
  /** Aviso ao lado do botão, quando retomar tem risco. */
  riscoDeRetomar?: string
}

export const TEXTOS_DA_PAUSA: Record<MotivoDePausa, TextoDaPausa> = {
  usuario: {
    titulo: 'Você pausou os envios',
    explicacao:
      'O PJ Closer não puxa conversa com empresas novas enquanto estiver pausado. Quem já está conversando continua sendo respondido.',
    usuarioPodeRetomar: true,
  },
  recusas: {
    titulo: 'Envios pausados: muitas empresas recusaram',
    explicacao:
      'Várias empresas seguidas pediram para não receber mensagens. Continuar assim é o caminho mais rápido para o WhatsApp banir o número, então o PJ Closer parou sozinho. Vale rever o tipo de empresa que você busca e o seu perfil de oferta. Quando os envios voltarem, será com um limite menor, que sobe aos poucos.',
    usuarioPodeRetomar: false,
  },
  silencio: {
    titulo: 'Envios pausados: ninguém está respondendo',
    explicacao:
      'As últimas abordagens ficaram todas sem resposta. Insistir aumenta a chance de bloqueio, então o PJ Closer parou sozinho. Vale rever o tipo de empresa que você busca e o estilo de abordagem. Quando os envios voltarem, será com um limite menor, que sobe aos poucos.',
    usuarioPodeRetomar: false,
  },
  conexao_caiu: {
    titulo: 'Envios pausados: o número caiu',
    explicacao: 'Assim que o número for conectado de novo, os envios voltam sozinhos.',
    usuarioPodeRetomar: false,
  },
  assinatura: {
    titulo: 'Envios pausados por causa da assinatura',
    explicacao: 'Assim que a assinatura for regularizada, os envios voltam sozinhos.',
    usuarioPodeRetomar: false,
  },
  restricao_do_whatsapp: {
    titulo:
      'Envios pausados: o WhatsApp não está deixando este número começar conversas novas agora',
    explicacao:
      'O número continua conectado, mas o WhatsApp recusou a mensagem para uma empresa nova. Isso costuma acontecer com chip novo ou usado há pouco tempo no WhatsApp. Nenhuma empresa foi gasta: elas continuam na fila, e quem já está conversando com você continua recebendo resposta. O PJ Closer tenta de novo sozinho em algumas horas, com uma mensagem só, e segue normalmente se der certo. O que costuma ajudar: usar o WhatsApp desse número normalmente por alguns dias, conversando com seus contatos, e colocar foto e nome no perfil.',
    usuarioPodeRetomar: true,
    riscoDeRetomar:
      'Se retomar agora, o PJ Closer tenta antes do prazo. Se o WhatsApp recusar de novo, os envios param por mais tempo, e insistir pode piorar a situação do número.',
  },
  vendedor_fora_de_vigor: {
    titulo: 'Envios pausados: a cobrança deste vendedor não está em dia',
    explicacao:
      'Este vendedor parou porque a cobrança dele venceu ou foi cancelada. A assinatura e os outros vendedores seguem normalmente. Assim que a cobrança do vendedor estiver em dia, os envios voltam sozinhos.',
    usuarioPodeRetomar: false,
  },
  administracao: {
    titulo: 'Envios pausados pela equipe do PJ Closer',
    explicacao: `A equipe do PJ Closer pausou os envios desta conta, e só ela pode retomar. Quem já está conversando com você continua recebendo resposta. ${FALE_COM_O_SUPORTE}`,
    usuarioPodeRetomar: false,
  },
}

/** `5511912345678` vira `(11) 91234-5678`. O que não for número brasileiro sai como veio. */
export function formatarTelefone(numero: string | null | undefined): string {
  if (!numero) return ''
  const digitos = numero.replace(/\D/g, '')
  const local = digitos.length > 11 && digitos.startsWith('55') ? digitos.slice(2) : digitos
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`
  return numero
}

const NOMES_DOS_DIAS: Record<number, { curto: string; longo: string }> = {
  1: { curto: 'seg', longo: 'segunda' },
  2: { curto: 'ter', longo: 'terça' },
  3: { curto: 'qua', longo: 'quarta' },
  4: { curto: 'qui', longo: 'quinta' },
  5: { curto: 'sex', longo: 'sexta' },
  6: { curto: 'sáb', longo: 'sábado' },
}

/** `540` vira `9h`; `570` vira `9h30`. */
export function formatarHora(minutos: number): string {
  const resto = minutos % 60
  return `${Math.floor(minutos / 60)}h${resto ? String(resto).padStart(2, '0') : ''}`
}

/** "de segunda a sexta, das 9h às 18h" ou "seg, qua e sáb, das 8h às 12h". */
export function descreverJanela(janela: JanelaDeEnvio): string {
  const dias = [...janela.dias].sort((a, b) => a - b)
  const horas = `das ${formatarHora(janela.inicioMinutos)} às ${formatarHora(janela.fimMinutos)}`
  if (dias.length === 0) return horas
  const seguidos = dias.every((dia, i) => i === 0 || dia === dias[i - 1] + 1)
  if (dias.length === 1) return `${NOMES_DOS_DIAS[dias[0]]?.longo ?? ''}, ${horas}`
  if (seguidos && dias.length > 2) {
    return `de ${NOMES_DOS_DIAS[dias[0]]?.longo} a ${NOMES_DOS_DIAS[dias[dias.length - 1]]?.longo}, ${horas}`
  }
  const nomes = dias.map((dia) => NOMES_DOS_DIAS[dia]?.curto ?? '')
  return `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}, ${horas}`
}
