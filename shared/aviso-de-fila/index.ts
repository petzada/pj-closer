// Texto do aviso de fila acabando (#675, decisão do fundador de 15/12/2026): a fila do vendedor tem
// menos de 1 dia de envio e o reabastecimento automático não resolve. Diz o motivo e o que fazer.
// Sai pelo WhatsApp pessoal (pelo número do vendedor, `motor/src/campanha/aviso-de-fila.ts`) e por
// e-mail (`shared/email/ativacao-do-pagante.ts`); por isso o texto mora aqui, em partes.
//
// Sem preço, sem desconto e sem números médios de outros clientes.
import type { MotivoDaFilaAcabando } from '../contratos/reabastecimento'

export interface DadosDoAvisoDeFila {
  motivo: MotivoDaFilaAcabando
  /** Empresas que ainda esperam a primeira mensagem. */
  naFila: number
  /** Nicho e cidade da campanha principal do vendedor (para `sem_empresas`). */
  nicho: string | null
  cidade: string | null
  /** Quando a cota renova, por extenso ("1º de janeiro"), para `sem_cota`. */
  renovaEm: string | null
  /**
   * Para `estoque`: as empresas já achadas e fora de campanha (o número do recado da trava nas
   * telas de busca) e a tela onde elas estão.
   */
  achadas?: { total: number; caminho: '/buscar' | '/empresas-novas' }
}

export interface PartesDoAvisoDeFila {
  /** Uma linha: negrito no WhatsApp, assunto no e-mail. */
  titulo: string
  paragrafos: string[]
  /** O botão do e-mail e o link do WhatsApp. */
  acao: { texto: string; caminho: string }
}

/** O texto do fundador para a trava de estoque (#675): igual nos três canais. */
export function textoDasAchadas(total: number): string {
  const n = Math.max(0, Math.floor(total))
  return n === 1
    ? 'Você tem 1 empresa já achada e fora de campanha. Revise e ponha para rodar.'
    : `Você tem ${n} empresas já achadas e fora de campanha. Revise e ponha para rodar.`
}

const REVISAR = 'Revisar as empresas'

function restam(naFila: number): string {
  const n = Math.max(0, Math.floor(naFila))
  if (n === 0) return 'Não há mais empresas esperando a primeira mensagem: o vendedor parou.'
  return n === 1
    ? 'Resta 1 empresa esperando a primeira mensagem, menos de um dia de envio.'
    : `Restam ${n} empresas esperando a primeira mensagem, menos de um dia de envio.`
}

/** Título, parágrafos e ação do aviso, sem a formatação de nenhum canal. */
export function partesDoAvisoDeFila(dados: DadosDoAvisoDeFila): PartesDoAvisoDeFila {
  const titulo =
    dados.naFila > 0 ? 'A fila do seu vendedor está acabando' : 'A fila do seu vendedor acabou'
  switch (dados.motivo) {
    case 'desligado':
      return {
        titulo,
        paragrafos: [
          restam(dados.naFila),
          'A busca automática está desligada nas suas campanhas. Ligada, o PJ Closer procura sozinho mais empresas do mesmo tipo, primeiro na sua cidade e depois nas vizinhas, dentro da sua cota.',
          'Para ligar, abra a campanha e ative "Buscar mais empresas sozinho".',
        ],
        acao: { texto: 'Ligar a busca automática', caminho: '/campanhas' },
      }
    case 'sem_cota':
      return {
        titulo,
        paragrafos: [
          restam(dados.naFila),
          `A busca automática parou porque a cota de buscas deste mês está no fim${
            dados.renovaEm ? `. Ela renova em ${dados.renovaEm}` : ''
          }.`,
          'Até lá, você pode buscar na mão com o que sobrou da cota ou pôr empresas de uma planilha na campanha.',
        ],
        acao: { texto: 'Buscar empresas', caminho: '/buscar' },
      }
    case 'sem_empresas': {
      const onde =
        dados.nicho && dados.cidade ? ` de ${dados.nicho} em ${dados.cidade}` : ' na sua campanha'
      return {
        titulo,
        paragrafos: [
          restam(dados.naFila),
          `A busca automática já procurou todas as empresas${onde} e nas cidades vizinhas, e não achou mais nenhuma nova.`,
          'Para continuar, busque outro tipo de empresa ou outra cidade e monte uma campanha nova.',
        ],
        acao: { texto: 'Buscar outras empresas', caminho: '/buscar' },
      }
    }
    case 'empresas_novas':
      return {
        titulo,
        paragrafos: [
          restam(dados.naFila),
          'Busque mais empresas novas e ponha numa campanha para o vendedor seguir.',
        ],
        acao: { texto: 'Buscar empresas novas', caminho: '/empresas-novas' },
      }
    case 'estoque':
      return {
        titulo,
        paragrafos: [restam(dados.naFila), textoDasAchadas(dados.achadas?.total ?? 0)],
        acao: { texto: REVISAR, caminho: dados.achadas?.caminho ?? '/buscar' },
      }
  }
}

function site(siteUrl: string | null | undefined): string {
  return (siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
}

/** O aviso no WhatsApp pessoal: título em negrito, parágrafos e o link. */
export function textoDoAvisoDeFilaNoWhatsApp(
  dados: DadosDoAvisoDeFila,
  siteUrl: string | null | undefined,
): string {
  const partes = partesDoAvisoDeFila(dados)
  return [
    `*${partes.titulo}*`,
    '',
    ...partes.paragrafos.flatMap((p) => [p, '']),
    `${partes.acao.texto}: ${site(siteUrl)}${partes.acao.caminho}`,
  ].join('\n')
}

/** Endereço completo da ação, para o e-mail. */
export function linkDaAcaoDoAvisoDeFila(
  dados: DadosDoAvisoDeFila,
  siteUrl: string | null | undefined,
): string {
  return `${site(siteUrl)}${partesDoAvisoDeFila(dados).acao.caminho}`
}

/** O cartão do Início (design/telas/fila-automatica.html, quadros 04 a 06): curto, com a assistente. */
export interface AvisoDeFilaNoInicio {
  titulo: string
  descricao: string
  acao: { texto: string; caminho: string }
  pose: 'curiosa' | 'preocupada' | 'espiando'
}

function restamNoInicio(naFila: number): string {
  const n = Math.max(0, Math.floor(naFila))
  if (n === 0) return 'O vendedor parou.'
  return n === 1
    ? 'Resta 1 empresa, menos de um dia de envio.'
    : `Restam ${n} empresas, menos de um dia de envio.`
}

/**
 * Texto do Início. `campanhaId`: a campanha principal do vendedor, onde fica o interruptor (o
 * botão do motivo `desligado` abre nela).
 */
export function avisoDeFilaNoInicio(
  dados: DadosDoAvisoDeFila,
  campanhaId: string | null,
): AvisoDeFilaNoInicio {
  const titulo =
    dados.naFila > 0 ? 'A fila do seu vendedor está acabando' : 'A fila do seu vendedor acabou'
  switch (dados.motivo) {
    case 'desligado':
      return {
        titulo,
        descricao: `${restamNoInicio(dados.naFila)} Ligue a busca automática e o PJ Closer procura mais sozinho.`,
        acao: {
          texto: 'Ligar a busca automática',
          caminho: campanhaId
            ? `/campanhas/${encodeURIComponent(campanhaId)}#busca-automatica`
            : '/campanhas',
        },
        pose: 'curiosa',
      }
    case 'sem_cota':
      return {
        titulo,
        descricao: `A cota de buscas deste mês está no fim${
          dados.renovaEm ? ` e renova em ${dados.renovaEm}` : ''
        }. Até lá, busque com o que sobrou ou importe uma planilha.`,
        acao: { texto: 'Buscar empresas', caminho: '/buscar' },
        pose: 'preocupada',
      }
    case 'sem_empresas':
      return {
        titulo,
        descricao:
          dados.nicho && dados.cidade
            ? `Acabaram as empresas novas de ${dados.nicho.toLocaleLowerCase('pt-BR')} em ${dados.cidade} e nas cidades vizinhas. Busque outro tipo de empresa ou outra cidade.`
            : 'Acabaram as empresas novas desta busca e das cidades vizinhas. Busque outro tipo de empresa ou outra cidade.',
        acao: { texto: 'Buscar outras empresas', caminho: '/buscar' },
        pose: 'espiando',
      }
    case 'empresas_novas':
      return {
        titulo,
        descricao: `${restamNoInicio(dados.naFila)} Busque mais empresas novas para o vendedor seguir.`,
        acao: { texto: 'Buscar empresas novas', caminho: '/empresas-novas' },
        pose: 'espiando',
      }
    case 'estoque':
      return {
        titulo,
        descricao: textoDasAchadas(dados.achadas?.total ?? 0),
        acao: { texto: REVISAR, caminho: dados.achadas?.caminho ?? '/buscar' },
        pose: 'curiosa',
      }
  }
}
