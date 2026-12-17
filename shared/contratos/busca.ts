// Busca de leads: classificação do site de cada lugar e o que a busca devolve por grupo.
//
// O Google Maps informa um único campo de site. Ele pode faltar (`sem_site`), apontar só para
// rede social ou link de bio, como Instagram, Linktree ou wa.me (`so_rede_social`), ou apontar
// para um site próprio (`com_site`). A lista de domínios fica em `shared/places/site.ts`.

export const CLASSIFICACOES_DE_SITE = ['sem_site', 'so_rede_social', 'com_site'] as const
/**
 * Como o lead está na internet, pelo campo de site do Google Maps. É também a ordem da busca:
 * `sem_site` é o alvo principal; `so_rede_social` é o segundo alvo ("site fraco").
 * A abertura do bot para `so_rede_social` e `com_site` nunca diz que a empresa "não tem site".
 */
export type ClassificacaoDeSite = (typeof CLASSIFICACOES_DE_SITE)[number]

export const NOME_DA_CLASSIFICACAO_DE_SITE: Record<ClassificacaoDeSite, string> = {
  sem_site: 'Sem site',
  so_rede_social: 'Só rede social',
  com_site: 'Com site',
}

/** Contagem por grupo de site. */
export type TotaisPorSite = Record<ClassificacaoDeSite, number>

export function totaisVazios(): TotaisPorSite {
  return { sem_site: 0, so_rede_social: 0, com_site: 0 }
}

/** Máximo de páginas do Text Search por busca (20 lugares cada, até 60). Cada página é uma chamada cobrada. */
export const PAGINAS_POR_BUSCA = 3

export const ESTADOS_DO_WHATSAPP = ['confirmado', 'nao_confirmado', 'sem_whatsapp'] as const
/**
 * O que se sabe do WhatsApp do lead (`leads.whatsapp`):
 * - `confirmado`: o provedor confirmou que o número tem WhatsApp;
 * - `nao_confirmado`: a verificação falhou ou não respondeu. O lead pode entrar em campanha, e o
 *   motor confere o número de novo imediatamente antes de abordar;
 * - `sem_whatsapp`: o número não tem WhatsApp. Nunca entra em campanha. A busca não grava mais
 *   empresa assim (issue #279, que tirou a lista "Para contato manual"); o motor marca o lead que
 *   descobre sem WhatsApp na conferência antes de abordar e o apaga em seguida.
 */
export type EstadoDoWhatsapp = (typeof ESTADOS_DO_WHATSAPP)[number]

export const ORIGENS_DO_TELEFONE = ['google', 'usuario', 'receita', 'site'] as const
/**
 * De onde veio o telefone do lead: do perfil do Google Maps ou informado pelo usuário (só os leads do
 * tempo da lista "Para contato manual", que saiu na issue #279; nenhum novo nasce assim). Na fase A,
 * também da Receita (telefone do cadastro, RF8) e do site da empresa (WhatsApp publicado, RF8).
 */
export type OrigemDoTelefone = (typeof ORIGENS_DO_TELEFONE)[number]

export const SITUACOES_DA_VERIFICACAO = ['ok', 'falhou', 'anomalia'] as const
/**
 * Como foi a verificação de WhatsApp de uma busca (`buscas.verificacao`):
 * - `ok`: o provedor respondeu (ou nada precisou ser consultado);
 * - `falhou`: o provedor não respondeu; as empresas ficaram como "WhatsApp não confirmado";
 * - `anomalia`: `MINIMO_PARA_ANOMALIA` ou mais números consultados e nenhum com WhatsApp. É sinal
 *   de defeito, não de mercado: nada vai ao cache e as empresas ficam como "não confirmado". O
 *   painel administrativo lê esta marca.
 */
export type SituacaoDaVerificacao = (typeof SITUACOES_DA_VERIFICACAO)[number]

/** A partir de quantos números consultados, todos sem WhatsApp, a busca é marcada como anomalia. */
export const MINIMO_PARA_ANOMALIA = 10

/**
 * Gênero do nome da empresa como se fala (decisão do fundador, 08/12/2026, tema 9): acerta "da" ou
 * "do", "na" ou "no" antes de `{empresa}` ("responsável da Barbearia El Patron", "do Studio Bela").
 * `leads.genero_do_nome` guarda `o` ou `a`; `null` é desconhecido, e o texto usa "empresa" como
 * apoio ("o responsável da empresa El Patron"), que nunca erra.
 */
export const GENEROS_DO_NOME = ['o', 'a'] as const
export type GeneroDoNome = (typeof GENEROS_DO_NOME)[number]

/**
 * Triagem de nicho da busca pela IA (decisão do fundador, 08/12/2026, tema 2, item 1). A triagem não
 * descarta, só marca: `fora_do_ramo` aparece no grupo "Não parecem do ramo", desmarcada e com o
 * motivo, e o usuário pode marcar de volta. `sem_triagem`: a IA não avaliou (falhou, lead antigo,
 * planilha ou Receita); vale como aprovada e vem marcada. Gravada em `leads.triagem`.
 */
export const VEREDITOS_DA_TRIAGEM = ['do_ramo', 'fora_do_ramo', 'sem_triagem'] as const
export type VereditoDaTriagem = (typeof VEREDITOS_DA_TRIAGEM)[number]

/** Tamanho máximo do motivo curto da triagem (`leads.motivo_da_triagem`). */
export const LIMITE_DO_MOTIVO_DA_TRIAGEM = 120

/**
 * Empresa oculta na conta (tema 1, item 1): "Excluir" na busca, na fila, na conversa ou no funil.
 * Não aparece nas buscas (Google e Receita), não entra em campanha e o motor descarta o item que já
 * estiver na fila. Vale só para a conta (nunca toca em `bloqueios`). A chave é o telefone (só
 * dígitos, com DDI) e, quando houver, o `lugarId` do Google, para a empresa não voltar com outro
 * número; pelo menos um dos dois vem preenchido. Linha de `empresas_ocultas`.
 */
export interface EmpresaOculta {
  id: string
  telefone: string | null
  lugarId: string | null
  /** Nome da empresa no momento em que foi oculta, para a lista mostrar. */
  nome: string
  criadoEm: number
}
