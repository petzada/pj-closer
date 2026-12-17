// Texto do aviso ao usuário quando os envios pausam para proteger o número (recusas, silêncio ou
// restrição do WhatsApp) e quando voltam. Em linguagem de leigo: o que aconteceu, que os envios
// voltam sozinhos e o que ele pode fazer.
//
// O mesmo conteúdo sai por dois canais: no WhatsApp pessoal, pelo número do bot
// (`motor/src/saude/aviso-ao-usuario.ts`), e por e-mail quando esse canal não existe
// (`shared/email/textos.ts`, tipo `protecao_do_numero`). Por isso o texto mora aqui, em partes.
import type { MudancaDaProtecao } from '../contratos/email'
import { JANELA_DE_SILENCIO } from '../regras/saude'

export type { MudancaDaProtecao }

export interface PartesDoAvisoDeProtecao {
  /** Uma linha: negrito no WhatsApp, assunto no e-mail. */
  titulo: string
  paragrafos: string[]
}

const O_QUE_ACONTECEU: Record<Extract<MudancaDaProtecao, { tipo: 'pausa' }>['motivo'], string> = {
  recusas:
    'Nas últimas mensagens, algumas empresas pediram para não receber mais contato. Quando isso se repete, o WhatsApp pode bloquear o número.',
  silencio: `Nas últimas ${JANELA_DE_SILENCIO} mensagens, nenhuma empresa respondeu. Muitas mensagens seguidas sem resposta fazem o WhatsApp desconfiar do número e podem levar a um bloqueio.`,
}

function linkDaConta(siteUrl: string | null | undefined): string {
  const site = (siteUrl ?? '').trim().replace(/\/+$/, '')
  return site ? `${site}/conta` : 'Conta, na plataforma'
}

function linkDoNumero(siteUrl: string | null | undefined): string {
  const site = (siteUrl ?? '').trim().replace(/\/+$/, '')
  return site ? `${site}/numero` : 'Número, na plataforma'
}

/** Título e parágrafos do aviso, sem a formatação de nenhum canal. */
export function partesDoAvisoDeProtecao(
  mudanca: MudancaDaProtecao,
  siteUrl: string | null | undefined,
): PartesDoAvisoDeProtecao {
  const conta = linkDaConta(siteUrl)
  if (mudanca.tipo === 'restricao') {
    // Sem afirmar o que não se sabe ao certo.
    const prazo = mudanca.horas === 1 ? '1 hora' : `${mudanca.horas} horas`
    return {
      titulo: 'PJ Closer: o WhatsApp não está deixando o seu número começar conversas novas agora.',
      paragrafos: [
        mudanca.repetida
          ? 'O PJ Closer tentou de novo uma mensagem para uma empresa nova e o WhatsApp recusou outra vez.'
          : 'Ao mandar a mensagem para uma empresa nova, o WhatsApp recusou o envio. O número continua conectado.',
        'Isso costuma acontecer com chip novo ou usado há pouco tempo no WhatsApp. Por isso o PJ Closer parou de chamar empresas novas e não gastou nenhuma: elas continuam na fila.',
        `O PJ Closer tenta de novo sozinho, com uma mensagem só, daqui a cerca de ${prazo}. Se der certo, os envios seguem normalmente.`,
        'O que costuma ajudar: usar o WhatsApp desse número normalmente por alguns dias, conversando com seus contatos, e colocar foto e nome no perfil.',
        `Detalhes em ${linkDoNumero(siteUrl)}`,
      ],
    }
  }
  if (mudanca.tipo === 'pausa') {
    return {
      titulo: 'PJ Closer: pausamos as mensagens novas para proteger o seu número.',
      paragrafos: [
        O_QUE_ACONTECEU[mudanca.motivo],
        'Por isso o PJ Closer parou de chamar empresas novas por enquanto. Quem já está conversando com você continua recebendo resposta.',
        'Você não precisa fazer nada: os envios voltam sozinhos em 24 horas, num ritmo menor, e sobem aos poucos até o normal.',
        `Se quiser, aproveite para rever a sua abordagem (o seu perfil de oferta e o estilo das mensagens) em ${conta}`,
      ],
    }
  }
  const ritmo =
    mudanca.limiteDoDia !== null
      ? `num ritmo menor (até ${mudanca.limiteDoDia} por dia)`
      : 'num ritmo menor'
  return {
    titulo: 'PJ Closer: as mensagens novas voltaram.',
    paragrafos: [
      `A pausa de proteção terminou e o PJ Closer voltou a chamar empresas, ${ritmo}. O ritmo sobe um pouco a cada dia até o normal.`,
      `Se ainda não fez, vale rever a sua abordagem em ${conta}`,
    ],
  }
}

/** O aviso como vai no WhatsApp: título em negrito e um parágrafo por bloco. */
export function textoDoAvisoDeProtecao(
  mudanca: MudancaDaProtecao,
  siteUrl: string | null | undefined,
): string {
  const { titulo, paragrafos } = partesDoAvisoDeProtecao(mudanca, siteUrl)
  return [`*${titulo}*`, ...paragrafos].join('\n\n')
}

/** Aviso da pausa por restrição do WhatsApp (erro 463). */
export function textoDoAvisoDeRestricao(
  mudanca: Extract<MudancaDaProtecao, { tipo: 'restricao' }>,
  siteUrl: string | null | undefined,
): string {
  return textoDoAvisoDeProtecao(mudanca, siteUrl)
}
