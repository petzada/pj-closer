// O e-mail do convite de responsável (RF3, E1.3), no modelo da marca (`shared/email/modelo-html.ts`).
import type { EmailParaEnviar } from '../contratos/email'
import type { PapelNaConta } from '../contratos/usuarios-da-conta'
import { htmlDoModelo } from '../email/modelo-html'

export interface DadosDoEmailDoConvite {
  para: string
  /** Para que a pessoa foi convidada: o texto muda (só o responsável informa WhatsApp e agenda). */
  papel: PapelNaConta
  /** Nome de quem convidou (o gestor logado). */
  quemConvidou: string
  /** Razão social da conta, se já tem. */
  empresa: string | null
  link: string
}

/** O e-mail do convite, no modelo da marca. */
export function montarEmailDoConvite(dados: DadosDoEmailDoConvite): EmailParaEnviar {
  const deQuem = dados.empresa ? `${dados.quemConvidou}, da ${dados.empresa},` : dados.quemConvidou
  const assunto = `${dados.quemConvidou} convidou você para o PJ Closer`
  // O link abre uma tela de confirmação: o convite só vale depois do botão "Aceitar convite"
  // (`equipe.html`, quadro 04).
  const frases =
    dados.papel === 'gestor'
      ? [
          `${deQuem} convidou você para cuidar da conta no PJ Closer, como gestor.`,
          'Entre com o Google usando este e-mail e toque em "Aceitar convite".',
          'O convite vale por 7 dias.',
        ]
      : [
          `${deQuem} convidou você para receber as reuniões que o PJ Closer marca.`,
          'Entre com o Google usando este e-mail e toque em "Aceitar convite". Depois, informe seu WhatsApp e conecte sua agenda.',
          'O convite vale por 7 dias.',
        ]
  const texto = [...frases, `Para aceitar: ${dados.link}`].join('\n\n')
  return {
    para: dados.para,
    assunto,
    texto,
    html: htmlDoModelo({
      previa: frases[0],
      titulo: 'Você foi convidado',
      blocos: [
        ...frases.map((frase) => ({ tipo: 'paragrafo' as const, texto: frase })),
        { tipo: 'botao', texto: 'Aceitar o convite', link: dados.link },
      ],
      rodape: ['Você recebeu este e-mail porque alguém da sua empresa convidou você.'],
    }),
  }
}
