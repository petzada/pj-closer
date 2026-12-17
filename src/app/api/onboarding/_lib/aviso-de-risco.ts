// Texto do aviso de risco de banimento. Desde 27/11 (#252) nenhuma tela do app o mostra; desde
// 07/12 (#392) é a página pública `/aviso-de-risco`, ligada ao texto passivo do /assinar, e o
// pagamento grava o aceite com a versão abaixo: MUDOU O TEXTO, MUDE A VERSÃO. Sem dependências.

export const TIPO_DO_ACEITE_DE_RISCO = 'risco_de_banimento' as const
// 17/11 (número único): sai a exigência de chip dedicado; o usuário escolhe o número, inclusive o
// pessoal, e o risco de perder esse número é dele.
// 08/12 (teto 40): o limite passa a ir de 30 a 40 mensagens por dia, contando as retomadas. Só
// diminui o que o PJ Closer faz; o aceite da versão de 26/11 continua valendo (como nos Termos).
export const VERSAO_DO_AVISO_DE_RISCO = '2026-12-08'
/** Data em que a versão atual passou a valer, como aparece no topo de `/aviso-de-risco`. */
export const VIGENCIA_DO_AVISO_DE_RISCO = '8 de dezembro de 2026'

/** O aceite exigido do aviso: a versão atual, ou uma anterior que continua valendo. */
export const EXIGENCIA_DO_AVISO_DE_RISCO = {
  tipo: TIPO_DO_ACEITE_DE_RISCO,
  versao: VERSAO_DO_AVISO_DE_RISCO,
  versoesAnterioresValidas: ['2026-11-26'],
}

export const AVISO_DE_RISCO = {
  titulo: 'Antes de conectar: o número pode ser banido',
  resumo:
    'Leia com calma. É o único ponto do PJ Closer em que você pode perder alguma coisa, e queremos que você decida sabendo disso.',
  pontos: [
    {
      titulo: 'O PJ Closer usa uma conexão não oficial com o WhatsApp',
      texto:
        'Funciona como o WhatsApp Web: você lê um QR code e o PJ Closer passa a enviar mensagens pelo seu número. Esse tipo de conexão não é autorizado pelo WhatsApp.',
    },
    {
      titulo: 'O número que você conectar pode ser banido',
      texto:
        'O WhatsApp pode bloquear, por um tempo ou para sempre, números que mandam mensagens para quem não os conhece. Pode acontecer mesmo com todos os cuidados, e ninguém consegue garantir o contrário. Nem nós.',
    },
    {
      titulo: 'Você escolhe o número, e o risco é seu',
      texto:
        'Pode ser o WhatsApp que você já usa, inclusive o pessoal, ou um chip só para o PJ Closer. Se o número conectado for banido, você pode perder o acesso a ele e aos contatos, grupos e conversas guardados nele. Com um chip separado, o que fica em risco é esse chip, e não o número do dia a dia.',
    },
    {
      titulo: 'O que o PJ Closer faz para diminuir o risco',
      texto:
        'O limite começa em 30 mensagens por dia, contando as retomadas, e pode chegar a 40 conforme a saúde do número. Você também pode escolher um ritmo menor. Espera alguns minutos entre uma mensagem e outra. Só puxa conversa no horário que você definir, nunca aos domingos. E para sozinho se muita gente recusar ou ignorar. Isso diminui o risco, mas não acaba com ele.',
    },
    {
      titulo: 'Se o número cair',
      texto:
        'O PJ Closer para os envios, avisa você e mostra como conectar outro número. Suas empresas e conversas continuam guardadas, e a troca não tem custo no PJ Closer. O novo número é por sua conta.',
    },
  ],
  aceite:
    'Li e entendi: o número que eu conectar pode ser banido pelo WhatsApp, e escolho esse número por minha conta e risco.',
} as const
