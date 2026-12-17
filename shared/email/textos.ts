// Textos dos e-mails (T47). Curtos, em português, sem prometer resultado e sempre com o caminho de
// suporte (o WhatsApp de suporte e a resposta ao próprio e-mail). Só texto simples.
import {
  linhasDoAviso,
  linkDaConversa,
  tituloDoAviso,
  type ExtraDoEmailDePassagem,
} from '../aviso-de-interessado/aviso-de-interessado'
import {
  canalDeSuporteNoWhatsapp,
  CONTATO_DE_PRIVACIDADE,
  linhaDaEmpresa,
} from '../../src/content/legal/empresa'
import { FIM_DO_ADICIONAL_VENCIDO_MS } from '../assinatura/adicional'
import { LEITURA_DEPOIS_DO_VENCIMENTO_MS, REMOCAO_DA_CONEXAO_MS } from '../assinatura/plano'
import { partesDoAvisoDeProtecao } from '../aviso-de-protecao'
import { FUSO_DO_PRODUTO } from '../contratos/conta'
import type { PlanoDaAssinatura } from '../contratos/assinatura'
import type { DadosDoEmail, TipoDeEmail } from '../contratos/email'
import type { MotivoDaPassagem } from '../contratos/funil'
import { MINUTO_MS, type Instante } from '../contratos/tempo'
import { htmlDoTexto, tituloDoAssunto, type ModeloDoTexto } from './modelo-html'

export interface TextoDoEmail {
  assunto: string
  texto: string
  /** Corpo HTML próprio (modelo com a marca). Sem ele, o HTML sai do texto. */
  html?: string
}

/** Para onde vai a resposta do cliente a um aviso: o e-mail de suporte. */
export const RESPONDER_PARA = CONTATO_DE_PRIVACIDADE

const MOTIVO_DA_PASSAGEM: Record<MotivoDaPassagem, string> = {
  interesse: 'demonstrou interesse',
  pergunta_fora_do_perfil: 'fez uma pergunta que só você sabe responder',
  imagem: 'mandou uma imagem',
  teto_de_mensagens: 'chegou ao limite de mensagens do PJ Closer',
  fora_do_criterio: 'ficou fora do critério da qualificação; você decide se segue',
  sem_resposta_do_assistente: 'ficou sem resposta do seu vendedor',
  possivel_mensagem_automatica:
    'mandou algo que parece mensagem automática; confira se é uma pessoa',
  outro_canal: 'indicou outro número ou canal para falar com a empresa',
  numero_de_outro_vendedor: 'escreveu no número de outro vendedor seu; responda pelo número dele',
}

/**
 * O nome do plano no texto dos e-mails (seção 20).
 * TODO(E9): nomes herdados (Essencial, Completo) para os planos da fase A; os nomes do PJ Closer
 * estão em `TABELA_DOS_PLANOS` (`shared/assinatura/planos-da-fase-a.ts`).
 */
const NOME_DO_PLANO: Record<PlanoDaAssinatura, string> = {
  inicial: 'Essencial',
  crescimento: 'Completo',
  escala: 'Escala',
}

/** "12/11 às 14:05", no horário de Brasília. */
export function dataEHora(instante: Instante): string {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO_DO_PRODUTO,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(instante))
  const valor = (tipo: Intl.DateTimeFormatPartTypes) =>
    partes.find((parte) => parte.type === tipo)?.value ?? ''
  return `${valor('day')}/${valor('month')} às ${valor('hour')}:${valor('minute')}`
}

/** "12/11", no horário de Brasília. */
export function data(instante: Instante): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO_DO_PRODUTO,
    day: '2-digit',
    month: '2-digit',
  }).format(new Date(instante))
}

/** "14/12/2026", no horário de Brasília. */
export function dataComAno(instante: Instante): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO_DO_PRODUTO,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(instante))
}

/** "R$ 383,20": valor de cobrança, sempre com os centavos. */
export function reais(centavos: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
    .format(centavos / 100)
    .replace(/\s/g, ' ')
}

function site(siteUrl: string | null | undefined): string {
  return (siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
}

function rodape(): string[] {
  const empresa = linhaDaEmpresa()
  return [
    '',
    `Dúvidas? Responda este e-mail ou fale com a gente ${canalDeSuporteNoWhatsapp()}.`,
    '',
    'Equipe PJ Closer',
    '--',
    'Você recebe este aviso porque tem uma conta no PJ Closer.',
    ...(empresa ? [empresa] : []),
  ]
}

/** O texto no modelo único: o texto continua igual e o HTML sai dele (`htmlDoTexto`). */
export function noModelo(email: TextoDoEmail, modelo: ModeloDoTexto = {}): TextoDoEmail {
  return {
    ...email,
    html: htmlDoTexto(email.texto, {
      ...modelo,
      titulo: modelo.titulo ?? tituloDoAssunto(email.assunto),
    }),
  }
}

/**
 * Texto que veio de fora (nome da empresa no Google ou no WhatsApp) antes de entrar no assunto ou
 * no corpo: uma linha só, sem caracteres de controle e com tamanho limitado.
 */
export function emUmaLinha(valor: string | null | undefined, maximo = 80): string {
  return (valor ?? '')
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maximo)
}

interface ModeloDoAviso extends ModeloDoTexto {
  /** O corpo do HTML, quando difere do texto (o aviso de interessado tira o título repetido). */
  corpoDoHtml?: string[]
}

function montar(assunto: string, corpo: string[], modelo: ModeloDoAviso = {}): TextoDoEmail {
  const { corpoDoHtml, ...doModelo } = modelo
  const texto = ['Olá,', '', ...corpo, ...rodape()].join('\n')
  const titulo = doModelo.titulo ?? tituloDoAssunto(assunto)
  const base = corpoDoHtml ? [...corpoDoHtml, ...rodape()].join('\n') : texto
  return { assunto, texto, html: htmlDoTexto(base, { ...doModelo, titulo }) }
}

/** O selo vermelho dos e-mails (DESIGN.md, vocabulário): diz o que parou. */
const ENVIOS_PARADOS = 'Envios parados'
const COBRANCA_RECUSADA = 'Cobrança recusada'

/** O e-mail de um aviso ao cliente, a partir do tipo e dos dados guardados na fila. */
export function montarEmail(
  tipo: TipoDeEmail,
  dados: DadosDoEmail | null,
  contexto: { siteUrl: string | null | undefined; agora: Instante },
): TextoDoEmail {
  const endereco = site(contexto.siteUrl)
  switch (tipo) {
    case 'cobranca_falhou': {
      const quando = dados?.novaTentativaEm
      return montar(
        'PJ Closer: a cobrança da sua assinatura não foi aprovada',
        [
          'A cobrança da sua assinatura do PJ Closer não foi aprovada.',
          '',
          quando
            ? `Vamos tentar cobrar de novo em ${dataEHora(quando)}. Até lá, tudo continua funcionando normalmente.`
            : 'Vamos tentar cobrar de novo em breve. Até lá, tudo continua funcionando normalmente.',
          '',
          'Se nenhuma nova tentativa for aprovada, a assinatura vence: as campanhas pausam e você tem 3 dias para ler e responder as conversas.',
          '',
          `Para pagar agora, usar outro cartão ou conferir a sua assinatura: ${endereco}/conta#assinatura`,
        ],
        {
          parou: COBRANCA_RECUSADA,
          botao: { texto: 'Pagar agora', link: `${endereco}/conta#assinatura` },
        },
      )
    }
    case 'assinatura_vencida': {
      const vencidaEm = dados?.vencidaEm ?? contexto.agora
      return montar(
        'PJ Closer: sua assinatura venceu e as campanhas foram pausadas',
        [
          `A sua assinatura do PJ Closer venceu em ${data(vencidaEm)}.`,
          '',
          'As campanhas foram pausadas: o PJ Closer não chama empresas novas.',
          `Até ${dataEHora(vencidaEm + LEITURA_DEPOIS_DO_VENCIMENTO_MS)} você ainda pode ler e responder as conversas na plataforma.`,
          `A conexão do seu número com o PJ Closer é removida em ${data(vencidaEm + REMOCAO_DA_CONEXAO_MS)}.`,
          '',
          `Para voltar a usar, é só assinar de novo: ${endereco}/assinar`,
        ],
        {
          titulo: 'Sua assinatura venceu',
          parou: ENVIOS_PARADOS,
          botao: { texto: 'Assinar de novo', link: `${endereco}/assinar` },
        },
      )
    }
    case 'adicional_cobranca_falhou': {
      const quando = dados?.novaTentativaEm
      const nome = dados?.vendedor ?? 'vendedor adicional'
      return montar(
        `PJ Closer: a cobrança do vendedor ${nome} não foi aprovada`,
        [
          `A cobrança mensal do vendedor adicional "${nome}" não foi aprovada.`,
          '',
          quando
            ? `Vamos tentar cobrar de novo em ${dataEHora(quando)}. Até lá, ele continua procurando clientes normalmente.`
            : 'Vamos tentar cobrar de novo em um dia. Até lá, ele continua procurando clientes normalmente.',
          '',
          'Se o pagamento não entrar, esse vendedor vence: ele para de chamar empresas e você tem 3 dias para ler e responder as conversas dele. A sua assinatura e o seu vendedor principal não mudam.',
          '',
          `Para conferir: ${endereco}/conta`,
        ],
        {
          parou: COBRANCA_RECUSADA,
          botao: { texto: 'Conferir na Conta', link: `${endereco}/conta` },
        },
      )
    }
    case 'adicional_vencido': {
      const vencidaEm = dados?.vencidaEm ?? contexto.agora
      const nome = dados?.vendedor ?? 'vendedor adicional'
      const pagar = dados?.vendedorId
        ? `${endereco}/vendedores/${encodeURIComponent(dados.vendedorId)}/pagar`
        : `${endereco}/conta`
      return montar(
        `PJ Closer: o vendedor ${nome} venceu`,
        [
          `O vendedor adicional "${nome}" venceu em ${data(vencidaEm)} porque a cobrança dele não foi aprovada.`,
          '',
          'Ele parou de chamar empresas novas.',
          `Até ${dataEHora(vencidaEm + LEITURA_DEPOIS_DO_VENCIMENTO_MS)} você ainda pode ler e responder as conversas dele.`,
          'A sua assinatura e o seu vendedor principal continuam normalmente.',
          '',
          `Para ter esse mesmo vendedor de volta, com as conversas e campanhas dele, pague até ${dataEHora(vencidaEm + FIM_DO_ADICIONAL_VENCIDO_MS)}: ${pagar}`,
          'Depois dessa data, o vendedor é removido e o número dele é desconectado.',
        ],
        { parou: COBRANCA_RECUSADA, botao: { texto: 'Pagar agora', link: pagar } },
      )
    }
    case 'renovacao_anual': {
      // Quem enfileira sempre manda a data e o valor; sem eles o envio descarta antes daqui.
      if (!dados?.renovacaoEm || !dados.valorCentavos) {
        throw new Error('E-mail da renovação anual sem a data ou o valor.')
      }
      const quando = dataComAno(dados.renovacaoEm)
      const valor = reais(dados.valorCentavos)
      return montar(
        `PJ Closer: sua assinatura anual renova em ${quando}`,
        [
          // Com o plano (seção 20), o texto diz em que plano renova e não chama o valor de "atual":
          // com a descida marcada, o plano e o valor mudam. Aviso antigo na fila vem sem o plano.
          ...(dados.plano
            ? [
                `Sua assinatura anual do plano ${NOME_DO_PLANO[dados.plano]} renova em ${quando} por ${valor}.`,
                '',
                `Nesse dia, vamos cobrar ${valor} à vista no cartão de crédito cadastrado. Para continuar, você não precisa fazer nada.`,
              ]
            : [
                `A sua assinatura anual do PJ Closer renova automaticamente em ${quando}.`,
                '',
                `Nesse dia, vamos cobrar ${valor} à vista no cartão de crédito cadastrado, o valor atual da sua assinatura anual. Para continuar, você não precisa fazer nada.`,
              ]),
          '',
          `Se não quiser renovar, cancele antes dessa data em Conta › Assinatura: ${endereco}/conta`,
          'Cancelando, o acesso continua até o fim do ano já pago e nada mais é cobrado.',
        ],
        { botao: { texto: 'Ver a assinatura', link: `${endereco}/conta` } },
      )
    }
    case 'acesso_encerrado':
      return montar(
        'PJ Closer: o seu número foi desconectado',
        [
          'A sua assinatura do PJ Closer venceu há 7 dias e o acesso foi encerrado.',
          '',
          'O número que o PJ Closer usava para conversar com as empresas foi desconectado: nada mais é enviado nem respondido por ele.',
          'As suas conversas, empresas e configurações continuam guardadas.',
          '',
          `Para voltar, assine de novo em ${endereco}/assinar e conecte o número outra vez.`,
        ],
        {
          titulo: 'Seu número foi desconectado',
          parou: ENVIOS_PARADOS,
          botao: { texto: 'Assinar de novo', link: `${endereco}/assinar` },
        },
      )
    case 'numero_caiu':
      return montar(
        'PJ Closer: o seu número está desconectado',
        [
          'O número que o PJ Closer usa para conversar com as empresas caiu e não voltou sozinho.',
          '',
          'Enquanto ele estiver desconectado, o PJ Closer não envia mensagens nem responde as empresas.',
          `Para reconectar, abra ${endereco}/numero e leia o QR code com o WhatsApp desse número.`,
          '',
          'Suas empresas, campanhas e conversas continuam guardadas.',
          `Passo a passo: ${endereco}/ajuda`,
        ],
        {
          titulo: 'Seu número caiu',
          parou: ENVIOS_PARADOS,
          botao: { texto: 'Conectar de novo', link: `${endereco}/numero` },
        },
      )
    case 'numero_banido':
      return montar(
        'PJ Closer: o WhatsApp bloqueou o seu número',
        [
          'O WhatsApp bloqueou o número que o PJ Closer usava para conversar com as empresas.',
          '',
          'Os envios estão parados. Suas empresas, campanhas e conversas continuam guardadas.',
          `Para continuar, conecte um número novo em ${endereco}/numero (a troca está incluída na assinatura).`,
          '',
          `Passo a passo: ${endereco}/ajuda`,
        ],
        {
          parou: ENVIOS_PARADOS,
          botao: { texto: 'Conectar outro número', link: `${endereco}/numero` },
        },
      )
    case 'passagem': {
      const empresa = emUmaLinha(dados?.empresa) || 'Uma empresa'
      // E-mails enfileirados antes de 26/11/2026 não têm a conversa: saem no formato antigo.
      if (!dados?.conversaId || !dados.motivo) {
        const motivo = dados?.motivo ? MOTIVO_DA_PASSAGEM[dados.motivo] : 'precisa de você'
        const assunto = dados?.lembrete
          ? `Lembrete do PJ Closer: ${empresa} ainda espera sua resposta`
          : `PJ Closer: ${empresa} precisa de você`
        return montar(
          assunto,
          [
            `${empresa} ${motivo}, e a conversa agora é com você.`,
            '',
            `Responda pela plataforma: ${endereco}/conversas`,
            `Ou direto no WhatsApp conectado ao PJ Closer, na conversa com ${empresa}.`,
            ...(dados?.lembrete === 'lembrete_dia_seguinte'
              ? ['', 'Este é o último lembrete.']
              : []),
          ],
          {
            titulo: `${empresa} está esperando a sua resposta`,
            botao: { texto: 'Abrir as conversas', link: `${endereco}/conversas` },
          },
        )
      }
      // Ficha e resumo do tema 8 (e-mails enfileirados antes não têm e saem sem).
      const extra = dados as DadosDoEmail & ExtraDoEmailDePassagem
      const aviso = {
        ficha: extra.ficha ?? null,
        resumoDoLead: extra.resumoDoLead ?? null,
        fatosDoLead: extra.fatosDoLead ?? null,
        numero: (dados.lembrete === 'lembrete_2h'
          ? 2
          : dados.lembrete === 'lembrete_dia_seguinte'
            ? 3
            : 1) as 1 | 2 | 3,
        esperandoHaMs: contexto.agora - (dados.passagemEm ?? contexto.agora),
        empresa,
        cidade: emUmaLinha(dados.cidade ?? undefined) || null,
        ultimaMensagem: dados.ultimaMensagem ?? null,
        resumo: dados.resumo ?? '',
        motivo: dados.motivo,
        link: linkDaConversa(endereco, dados.conversaId),
      }
      const titulo = tituloDoAviso(aviso)
      const linhas = linhasDoAviso(aviso)
      return montar(`PJ Closer: ${titulo} · ${empresa}`, [titulo, ...linhas], {
        // No HTML, a empresa vai no título (quadro 01) e o título do WhatsApp não se repete.
        titulo:
          aviso.numero === 1 && dados.motivo === 'interesse'
            ? `${empresa} quer falar com você`
            : `${empresa} está esperando a sua resposta`,
        corpoDoHtml: linhas,
        botao: { texto: 'Abrir a conversa', link: aviso.link },
      })
    }
    case 'protecao_do_numero': {
      // Quem enfileira sempre manda a mudança; sem ela o e-mail é descartado antes de chegar aqui.
      if (!dados?.protecao) throw new Error('E-mail de proteção do número sem a mudança.')
      // O mesmo aviso do WhatsApp: o título vira o assunto e cada parágrafo, um bloco.
      const { titulo, paragrafos } = partesDoAvisoDeProtecao(dados.protecao, endereco)
      const mudanca = dados.protecao
      return montar(
        titulo.replace(/\.$/, ''),
        paragrafos.flatMap((paragrafo, indice) => (indice === 0 ? [paragrafo] : ['', paragrafo])),
        // A pausa de proteção volta sozinha ("você não precisa fazer nada"): tom calmo, sem o selo
        // vermelho nem o botão escuro do que parou.
        mudanca.tipo === 'restricao'
          ? {
              parou: ENVIOS_PARADOS,
              botao: { texto: 'Abrir o número', link: `${endereco}/numero` },
            }
          : { botao: { texto: 'Rever a abordagem', link: `${endereco}/conta` } },
      )
    }
    case 'recuperacao_oferta':
    case 'recuperacao_lembrete':
      // Precisam do banco (oferta, preço, nome): `prepararEmailDeRecuperacao`.
      throw new Error('E-mail de oferta é montado em shared/email/recuperacao.ts.')
    case 'onboarding_lembrete':
      // Precisa do banco (o que falta, nome): `prepararLembreteDeOnboarding`.
      throw new Error('Lembrete de onboarding é montado em shared/email/onboarding.ts.')
    case 'progresso_da_ativacao':
      // Precisa do banco (números da conta, último acesso, nome): `prepararEmailDeProgresso`.
      throw new Error('E-mail de progresso é montado em shared/email/progresso.ts.')
    case 'ativacao_do_pagante':
      // Precisa do banco (situação de envio, nome): `prepararEmailDeAtivacao`.
      throw new Error('E-mail de ativação é montado em shared/email/ativacao-do-pagante.ts.')
    case 'recuperacao_do_checkout':
      // Precisa do banco (prévia, oferta, nome): `prepararEmailDoCheckout`.
      throw new Error('E-mail do checkout é montado em shared/email/checkout.ts.')
    case 'novidade_da_receita':
      // Precisa do banco (público da conta, nome, descadastro): `prepararEmailDaNovidade`.
      throw new Error('E-mail da novidade é montado em shared/email/novidade-da-receita.ts.')
    case 'vendedor_parado':
    case 'resumo_semanal':
      // Precisam do banco (vendedores, fila, números da semana): `shared/email/vendedor/preparar.ts`.
      throw new Error('E-mail do vendedor é montado em shared/email/vendedor/preparar.ts.')
    case 'oferta_recusada':
    case 'oferta_liberada':
      // Descontinuados (#210): o envio descarta antes de montar (`motivoParaDescartar`).
      throw new Error('E-mail descontinuado: é descartado no envio.')
  }
}

/** E-mail de teste do painel administrativo. */
export function montarEmailDeTeste(agora: Instante): TextoDoEmail {
  return montar(
    'PJ Closer: e-mail de teste',
    [
      `Este é um e-mail de teste do PJ Closer, pedido no painel administrativo em ${dataEHora(agora)} (horário de Brasília).`,
      '',
      'Se ele chegou, o envio de e-mail pela MillionSend está funcionando.',
    ],
    // Sem botão de propósito: o teste confere o envio, não leva a lugar nenhum.
    { titulo: 'E-mail de teste' },
  )
}

/** Alerta ao fundador: o agendador do motor parou. */
export function montarAlertaDoAgendador(dados: {
  ultimaExecucaoEm: Instante
  agora: Instante
  siteUrl: string | null | undefined
}): TextoDoEmail {
  const minutos = Math.max(0, Math.round((dados.agora - dados.ultimaExecucaoEm) / MINUTO_MS))
  const painel = `${site(dados.siteUrl)}/admin/motor`
  return noModelo(
    {
      assunto: 'PJ Closer: o agendador do motor parou',
      texto: [
        `A última execução do agendador do motor foi em ${dataEHora(dados.ultimaExecucaoEm)} (há ${minutos} minutos).`,
        '',
        'Enquanto ele estiver parado, nenhuma campanha envia mensagens e as rotinas (passagem, saúde, cobrança, expurgo, e-mails) não rodam.',
        '',
        `Confira ${painel} e os registros do Worker pj-closer-motor no painel da Cloudflare.`,
        '',
        'Este alerta sai uma vez por parada.',
        '--',
        'Você recebe este alerta porque é o fundador do PJ Closer.',
      ].join('\n'),
    },
    // Quadro 06: o alerta ao fundador no mesmo modelo, com o selo do que parou.
    { parou: ENVIOS_PARADOS, botao: { texto: 'Abrir o painel', link: painel } },
  )
}
