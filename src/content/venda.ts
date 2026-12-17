// Página de venda (RF62): todo o texto e os números, como dados puros. A página
// (`src/app/(publico)/page.tsx`) só desenha o que está aqui, e o teste lê o texto inteiro sem
// montar a tela. Mockup aprovado: `design/telas/pagina-de-venda.html`.
//
// Regras do texto (PRD, seção 4, e DESIGN.md, "Tom de voz"): nunca promete fechamento, nunca
// promete devolução em 14 dias (a garantia é do 1º mês) e a garantia sempre leva "dentro das
// condições".

/** Frase central (D18.1). Não mexer. */
export const FRASE_CENTRAL = 'Acha as empresas, chama no WhatsApp e põe a reunião na sua agenda.'

export const DESCRICAO_DA_PAGINA =
  'O PJ Closer acha as empresas do seu perfil, aborda no WhatsApp, qualifica e marca a reunião na sua agenda. A partir de R$ 297 por mês, sem fidelidade.'

/** Para onde os botões levam. O cadastro exige login: quem não entrou passa pelo `/entrar`. */
export const ROTA_DO_CADASTRO = '/comecar'
export const ROTA_DE_ENTRAR = '/entrar'
/** As páginas do E10.3 e do E10.2. */
export const ROTA_DE_SEGURANCA = '/seguranca'
export const ROTA_DE_REMOCAO = '/remocao'
/** As condições da garantia ficam nos Termos (texto do E10.4). */
export const ROTA_DAS_CONDICOES = '/termos#garantia'

export const PROMESSAS_DO_HERO = [
  'Primeiras conversas no 1º dia.',
  'Sem contratar SDR.',
  'Sem fidelidade.',
] as const

export const TAGS_DO_HERO = ['Pronto em 15 minutos', 'A partir de R$ 297 por mês'] as const

/** Exemplo do painel ao lado do hero. Dados fictícios, só para mostrar a tela do produto. */
export const EXEMPLO_DO_PAINEL = {
  descricao: 'Exemplo do painel do PJ Closer',
  dia: 'ter, 12 jan',
  numeros: [
    { valor: '38', legenda: 'abordadas' },
    { valor: '4', legenda: 'respostas' },
    { valor: '1', legenda: 'reunião' },
  ],
  garantia: {
    titulo: 'Garantia do 1º mês',
    selo: '3 de 4',
    feitas: ['Perfil aprovado', 'Agenda conectada', 'Número conectado o mês inteiro'],
    pendente: { texto: '300 empresas abordadas', andamento: '212 de 300', porcentagem: 71 },
    nota: 'Sem reunião boa até 31 jan, peça os 100% até 7 fev, dentro das condições.',
  },
} as const

/** Os quatro cartões da vitrine (D18.1). */
export const VITRINE = [
  { titulo: 'Acha as empresas certas', texto: 'Na Receita e no Google Maps, no seu perfil.' },
  { titulo: 'Aborda sem perder o número', texto: 'Ritmo seguro no WhatsApp, com aviso se cair.' },
  { titulo: 'Reunião direto na agenda', texto: 'Qualifica antes e marca com Meet.' },
  {
    titulo: 'Sem fidelidade, com garantia',
    texto: 'Mensal. O 1º mês volta se não sair reunião, dentro das condições.',
  },
] as const

export const COMO_FUNCIONA = {
  titulo: 'Pronto em 15 minutos',
  passos: [
    { titulo: 'Cole seu site', texto: 'A IA monta o perfil e as perguntas. Você corrige.' },
    {
      titulo: 'Veja antes de pagar',
      texto: 'A lista e uma conversa simulada com empresa real.',
    },
    { titulo: 'Receba a reunião', texto: 'Na agenda, com a ficha no seu WhatsApp.' },
  ],
  prazo: '1ª reunião esperada em até 14 dias. A IA só fala o que você aprovou.',
} as const

/**
 * Preço publicado (PRD, seção 3.1: D22.1 e D22.2).
 * TODO(E9.1): quando os planos do PJ Closer existirem em `shared/assinatura`, ler de lá.
 */
export const PLANOS = [
  {
    nome: 'Inicial',
    preco: 'R$ 297',
    itens: ['1 agente', '500 empresas abordadas', 'Usuários incluídos'],
    destaque: false,
  },
  {
    nome: 'Crescimento',
    preco: 'R$ 697',
    itens: ['2 agentes', '1.500 empresas abordadas', 'Usuários incluídos'],
    destaque: true,
  },
  {
    nome: 'Escala',
    preco: 'R$ 1.497',
    itens: ['5 agentes', '4.000 empresas abordadas', 'Usuários incluídos'],
    destaque: false,
  },
] as const

export const PRECOS = {
  titulo: 'Mensal, sem fidelidade',
  selo: 'tudo em todos os planos',
  porMes: 'por mês',
  extras:
    'Extras: agente adicional por R$ 197 por mês e +500 empresas abordadas por R$ 97 por mês.',
  /** A garantia em uma frase; "condições" é o link para os Termos. */
  garantia: {
    antes: 'Sem reunião no 1º mês, devolvemos 100% da mensalidade, dentro das ',
    link: 'condições',
    depois: '.',
  },
} as const

/**
 * Comparação de preço mensal (PRD, seção 4, "Contra quem"). Só preço por mês: o custo por reunião
 * entra quando houver dados reais (decisão do fundador).
 */
export const COMPARACAO = {
  titulo: 'Quanto custa por mês',
  colunas: [
    { valor: 'a partir de R$ 297', legenda: 'PJ Closer', rotulo: 'sem fidelidade' },
    { valor: 'R$ 2,5 mil a 15 mil', legenda: 'Agência de outbound', rotulo: '' },
    { valor: 'R$ 8 mil a 9,5 mil', legenda: 'SDR CLT', rotulo: '' },
  ],
  nota: 'O PJ Closer marca a reunião; quem fecha é você.',
} as const

export const PLANO_B = {
  titulo: 'E se o número cair?',
  texto: 'Pode acontecer. Por isso o plano B já vem pronto.',
  itens: [
    { forte: 'Cada agente tem o seu número.', apoio: 'Se um cai, os outros seguem.' },
    { forte: 'Você é avisado na hora.', apoio: 'E reconecta pelo painel.' },
    { forte: 'Use um número dedicado.', apoio: 'É o que recomendamos.' },
  ],
} as const

export const RODAPE = {
  empresa: 'Um produto da marct.co',
  seguranca: 'Segurança e LGPD',
  remocao: 'Remover meus dados',
} as const

/** Todo o texto da página numa string só (para o teste das promessas). */
export function textoDaPaginaDeVenda(): string {
  const garantiaDoExemplo = EXEMPLO_DO_PAINEL.garantia
  return [
    FRASE_CENTRAL,
    DESCRICAO_DA_PAGINA,
    ...PROMESSAS_DO_HERO,
    ...TAGS_DO_HERO,
    garantiaDoExemplo.titulo,
    ...garantiaDoExemplo.feitas,
    garantiaDoExemplo.pendente.texto,
    garantiaDoExemplo.nota,
    ...VITRINE.flatMap((cartao) => [cartao.titulo, cartao.texto]),
    COMO_FUNCIONA.titulo,
    ...COMO_FUNCIONA.passos.flatMap((passo) => [passo.titulo, passo.texto]),
    COMO_FUNCIONA.prazo,
    PRECOS.titulo,
    PRECOS.selo,
    ...PLANOS.flatMap((plano) => [plano.nome, plano.preco, ...plano.itens]),
    PRECOS.extras,
    PRECOS.garantia.antes + PRECOS.garantia.link + PRECOS.garantia.depois,
    COMPARACAO.titulo,
    ...COMPARACAO.colunas.flatMap((coluna) => [coluna.valor, coluna.legenda, coluna.rotulo]),
    COMPARACAO.nota,
    PLANO_B.titulo,
    PLANO_B.texto,
    ...PLANO_B.itens.flatMap((item) => [item.forte, item.apoio]),
    RODAPE.empresa,
  ]
    .filter(Boolean)
    .join('\n')
}
