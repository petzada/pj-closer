// Estilos de abordagem: o usuário escolhe um ou mais por campanha, e a IA personaliza a primeira
// mensagem de cada lead no estilo da campanha. `nome` e `descricao` aparecem na tela (falam em
// "empresa", nunca em "lead"); `instrucao` vai só para o modelo. Os identificadores ficam gravados no perfil
// (`perfis_dos_vendedores.estilos`) e nas campanhas: não renomeie um identificador existente.

import type { TrilhaDeOferta } from '../contratos/oferta'

export const IDS_DOS_ESTILOS = ['direto', 'consultivo', 'proximo', 'formal'] as const
export type IdDoEstilo = (typeof IDS_DOS_ESTILOS)[number]

export interface EstiloDeAbordagem {
  id: IdDoEstilo
  /** Nome curto mostrado na interface. */
  nome: string
  /** Uma frase para o usuário entender o estilo. */
  descricao: string
  /** Como o modelo deve escrever neste estilo. */
  instrucao: string
}

export const ESTILOS_DE_ABORDAGEM: Record<IdDoEstilo, EstiloDeAbordagem> = {
  direto: {
    id: 'direto',
    nome: 'Direto',
    descricao: 'Curto e objetivo: diz quem é, o que oferece e pergunta se faz sentido conversar.',
    instrucao:
      'Seja breve e objetivo: no máximo três frases curtas. Diga quem você é (seu nome), o que ' +
      'oferece para esse nicho na cidade e termine com uma pergunta simples de sim ou não.',
  },
  consultivo: {
    id: 'consultivo',
    nome: 'Consultivo',
    descricao: 'Começa por uma observação sobre o negócio da empresa e abre com uma pergunta.',
    instrucao:
      'Comece por uma observação útil e concreta sobre esse tipo de negócio na cidade (por ' +
      'exemplo, como os clientes desse nicho costumam procurar), sem elogiar nem comentar o que ' +
      'você não viu. Depois diga quem você é (seu nome), e termine com uma pergunta aberta ' +
      'sobre como a empresa recebe clientes hoje.',
  },
  proximo: {
    id: 'proximo',
    nome: 'Próximo',
    descricao:
      'Tom leve e informal, como uma conversa entre conhecidos de bairro, sem fingir intimidade.',
    instrucao:
      'Use tom leve, simpático e informal, com linguagem simples do dia a dia. Pode usar um emoji. ' +
      'Não finja intimidade nem conhecer o lead: é a primeira conversa. Não elogie o trabalho ' +
      'nem as redes da empresa: você não viu.',
  },
  formal: {
    id: 'formal',
    nome: 'Formal',
    descricao: 'Cordial e profissional, com tratamento respeitoso.',
    instrucao:
      'Use tom cordial e profissional, com tratamento respeitoso ("o senhor", "a senhora" só se ' +
      'souber o nome; senão, "vocês"). Sem gírias e sem emojis.',
  },
}

export const ESTILO_PADRAO: IdDoEstilo = 'direto'

export function ehIdDeEstilo(valor: string): valor is IdDoEstilo {
  return (IDS_DOS_ESTILOS as readonly string[]).includes(valor)
}

/**
 * Instrução do estilo para as trilhas que não vendem site (G2). Os identificadores, nomes e
 * descrições não mudam; só a instrução ao modelo troca o que pressupõe a venda de site ("como a
 * empresa recebe clientes") por algo ligado à oferta da trilha. Estilo sem variante aqui usa a
 * instrução comum. A trilha `sites` e as contas sem trilha usam sempre a instrução comum.
 */
export const INSTRUCOES_POR_TRILHA: Record<
  Exclude<TrilhaDeOferta, 'sites'>,
  Partial<Record<IdDoEstilo, string>>
> = {
  marketing: {
    consultivo:
      'Comece por uma observação útil e concreta sobre como os clientes desse tipo de negócio ' +
      'costumam procurar e escolher na cidade (anúncios, Google, Instagram), sem elogiar nem ' +
      'comentar o que você não viu. Depois diga quem você é (seu nome), e termine com uma ' +
      'pergunta aberta sobre como a empresa atrai clientes novos hoje.',
  },
  outra: {
    consultivo:
      'Comece por uma observação útil e concreta sobre a rotina desse tipo de negócio ligada ao ' +
      'que o perfil oferece (por exemplo, compra de insumos, fornecedores ou o serviço do perfil), ' +
      'sem elogiar nem comentar o que você não viu. Depois diga quem você é (seu nome), e ' +
      'termine com uma pergunta aberta sobre como a empresa resolve isso hoje.',
  },
}

/**
 * O tom de cada estilo nas mensagens depois da primeira (tema 3, item 2, das melhorias do
 * feedback): resposta, fala de passagem, aviso de passagem e acompanhamento. A `instrucao` do
 * estilo é da primeira mensagem (diz para se apresentar e perguntar) e não serve aqui.
 */
const TOM_NAS_CONVERSAS: Record<IdDoEstilo, string> = {
  direto: 'frases curtas e objetivas, sem rodeio.',
  consultivo: 'de quem orienta, com uma observação útil sobre o negócio do lead quando couber.',
  proximo: 'leve e informal, com linguagem do dia a dia; pode usar um emoji.',
  formal: 'cordial e profissional, sem gírias e sem emojis.',
}

/**
 * Tom da campanha para as mensagens depois da primeira. Com mensagem escrita pelo usuário
 * (`mensagemPropria`), o agente acompanha o tom dela, que está no começo da conversa. Sem estilo e
 * sem mensagem própria: vazio (o bloco não entra).
 */
export function tomDaConversa(estilo: string | null | undefined, mensagemPropria = false): string {
  if (mensagemPropria)
    return 'Tom: a primeira mensagem desta conversa foi escrita por mim; acompanhe o tom dela.'
  if (!estilo) return ''
  const { id, nome } = estiloPorId(estilo)
  return `Tom da campanha (${nome}): ${TOM_NAS_CONVERSAS[id]}`
}

/**
 * Estilo pelo identificador; identificador desconhecido cai no padrão. Com a trilha `marketing` ou
 * `outra`, a instrução ao modelo é a da trilha (`INSTRUCOES_POR_TRILHA`), quando houver.
 */
export function estiloPorId(
  id: string | null | undefined,
  trilha?: TrilhaDeOferta,
): EstiloDeAbordagem {
  const estilo = ESTILOS_DE_ABORDAGEM[id && ehIdDeEstilo(id) ? id : ESTILO_PADRAO]
  if (trilha !== 'marketing' && trilha !== 'outra') return estilo
  const instrucao = INSTRUCOES_POR_TRILHA[trilha][estilo.id]
  return instrucao ? { ...estilo, instrucao } : estilo
}
