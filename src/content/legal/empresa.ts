// Quem responde pelo PJ Closer nos textos legais, nos e-mails e no suporte. Campo vazio não
// aparece na página nem no rodapé; preencher aqui basta para ele aparecer.
//
// Dados públicos da empresa, passados pelo fundador para as páginas legais (razão social, CNPJ,
// encarregado e o e-mail dele): são mostrados no site, por isso ficam no código. Sem endereço por
// enquanto. TODO(E10.4): e-mail e WhatsApp de suporte definitivos.

/**
 * E-mail de suporte geral e de pedido de reembolso (resposta dos e-mails da plataforma, atendente,
 * avisos). O nome é herdado: o contato de privacidade agora é `EMAIL_DE_PRIVACIDADE`.
 * TODO(serial): renomear para `EMAIL_DE_SUPORTE` em quem usa (`shared/email`, `shared/suporte`,
 * admin), fora dos caminhos do E10.
 */
export const CONTATO_DE_PRIVACIDADE = 'suporte@pjcloser.com'

/** Contato de privacidade (LGPD): o que as páginas públicas e legais mostram ao titular. */
export const EMAIL_DE_PRIVACIDADE = 'marcio@marct.co'

/** Encarregado pelo tratamento de dados pessoais (LGPD) e o e-mail dele. */
export const NOME_DO_ENCARREGADO = 'Marcio Petigrosso'
export const EMAIL_DO_ENCARREGADO = 'marcio@marct.co'

/** Nome do produto e da empresa por trás dele, como aparecem nos textos. */
export const NOME_DO_PRODUTO = 'PJ Closer'
export const ENDERECO_DO_PRODUTO = 'pjcloser.com'
export const NOME_DA_AGENCIA = 'marct.co'

/** Dados da empresa. A página não mostra campo vazio. */
export const RAZAO_SOCIAL = 'Marct Tecnologia'
export const CNPJ = '63.940.273/0001-36'
export const ENDERECO = ''

/** WhatsApp de suporte e de pedido de reembolso, só dígitos com DDI. TODO(E10.4): número fictício. */
export const WHATSAPP_DE_SUPORTE = '5511999990000'

/** Os dados da empresa que estão preenchidos, na ordem em que aparecem. */
export function dadosDaEmpresa(): { rotulo: string; valor: string }[] {
  return [
    { rotulo: 'Razão social', valor: RAZAO_SOCIAL },
    { rotulo: 'CNPJ', valor: CNPJ },
    { rotulo: 'Endereço', valor: ENDERECO },
  ].filter((dado) => dado.valor.trim() !== '')
}

/** Uma linha com os dados preenchidos ("Razão social: X · CNPJ: Y"), ou vazio. */
export function linhaDaEmpresa(): string {
  return dadosDaEmpresa()
    .map((dado) => `${dado.rotulo}: ${dado.valor}`)
    .join(' · ')
}

/** Como o texto se refere ao canal de suporte no WhatsApp. */
export function canalDeSuporteNoWhatsapp(): string {
  const digitos = WHATSAPP_DE_SUPORTE.replace(/\D/g, '')
  if (!digitos) return `pelo suporte em ${CONTATO_DE_PRIVACIDADE}`
  const local = digitos.startsWith('55') ? digitos.slice(2) : digitos
  const ddd = local.slice(0, 2)
  const numero = local.slice(2)
  const formatado = `(${ddd}) ${numero.slice(0, numero.length - 4)}-${numero.slice(-4)}`
  return `pelo WhatsApp de suporte ${formatado}`
}
