// Lead da Receita Federal no agente (RF6: R4.5, R4.6, R5.2, R6.5, R6.8 de
// `docs/prd.md`).
//
// - Abertura genérica: apresenta a oferta do perfil e nunca cita a abertura recente da empresa, a
//   Receita, o CNPJ nem o site da empresa (R4.5, R4.6).
// - O lead da Receita não tem classificação de site: o `classificacaoDeSite` que vier dele (a
//   coluna nasce com `sem_site`) é ignorado, e o bot não fala do site da empresa (R4.6).
// - Nome: o bot só chama pelo primeiro nome do titular (MEI ou empresário individual, que são os
//   únicos com `primeiroNomeTitular`). Nas demais, usa o nome exibido, sem a marca "(MEI)" (R6.5).
// - Contexto da IA: ramo (descrição do CNAE), porte e há quanto tempo abriu, sem citar a fonte
//   (R6.8). A origem do número só sai se a empresa perguntar: "do cadastro público de CNPJ da
//   Receita Federal" (R5.2).
//
// Os campos da Receita são opcionais: o lead do Google não os traz e segue exatamente como antes.
//
// Lead de planilha (`origem: 'planilha'`, melhorias do feedback, tema 7): como o da Receita, sem
// classificação de site (`siteDesconhecido`); a origem do número, só se a empresa perguntar, é a
// lista de contatos do próprio usuário (`ORIGEM_DO_NUMERO_DA_PLANILHA`), nunca o Google.
import type { LeadParaOAgente } from '../contratos/agente'
import { NOME_DO_PORTE, type OrigemDoLead, type PorteDaReceita } from '../contratos/receita'
import { DIA_MS, type Instante } from '../contratos/tempo'
import { generoPorRegra, limparNomeParaConversa, type GeneroDaEmpresa } from './nome-da-empresa'
import { dizQueProcurouAEmpresa, mencionaFaltaDeSite } from './regras'

/** O que a Receita acrescenta ao lead (`leads.origem`, `aberta_em`, `porte`, `primeiro_nome_titular`). */
export interface DadosDaReceitaParaOAgente {
  /** Ausente: `google`. Também `planilha`, sem os demais campos. */
  origem?: OrigemDoLead
  /** Data de abertura da empresa. */
  abertaEm?: Instante | null
  porte?: PorteDaReceita | null
  /** Só MEI e empresário individual. */
  primeiroNomeTitular?: string | null
}

/** Lead como o agente recebe: o contrato comum mais os dados da Receita, quando houver. */
export type LeadDoAgente = LeadParaOAgente & DadosDaReceitaParaOAgente

/** Resposta à pergunta sobre a origem do número (R5.2). */
export const ORIGEM_DO_NUMERO_DA_RECEITA = 'do cadastro público de CNPJ da Receita Federal'

/** O lead veio da base da Receita (e não foi o contato quem procurou o usuário). */
export function leadDaReceita(lead: LeadParaOAgente): boolean {
  const dados = lead as LeadDoAgente
  return dados.origem === 'receita' && !lead.procurouOUsuario
}

/**
 * Resposta à pergunta sobre a origem do número do lead importado de planilha (melhorias do
 * feedback, tema 7): o número estava na lista de contatos do próprio usuário. Sem inventar onde ou
 * como ele conseguiu o contato.
 */
export const ORIGEM_DO_NUMERO_DA_PLANILHA = 'da sua própria lista de contatos'

/** O lead veio de uma planilha importada pelo usuário (e não foi o contato quem o procurou). */
export function leadDaPlanilha(lead: LeadParaOAgente): boolean {
  const dados = lead as LeadDoAgente
  return dados.origem === 'planilha' && !lead.procurouOUsuario
}

/**
 * Não sabemos nada do site da empresa: lead da Receita ou de planilha. A coluna
 * `classificacao_de_site` deles traz o padrão `sem_site`, que não vale: o agente não afirma nem
 * insinua nada sobre o site (que tem ou que não tem).
 */
export function siteDesconhecido(lead: LeadParaOAgente): boolean {
  return leadDaReceita(lead) || leadDaPlanilha(lead)
}

/** Linha "Presença na internet" do lead sem informação de site (planilha). */
export const PRESENCA_DESCONHECIDA =
  'não sabemos se a empresa tem site ou rede social. Não fale de site da empresa (se tem ou não tem) nem de presença na internet'

/** Marca do MEI sem nome fantasia no nome exibido (R6.5). */
const MARCA_DO_MEI = /\s*\(\s*MEI\s*\)\s*/gi

/** O nome exibido veio da razão social do MEI (nome do próprio titular, com a marca "(MEI)"). */
export function nomeEhDoTitular(lead: LeadParaOAgente): boolean {
  return leadDaReceita(lead) && /\(\s*MEI\s*\)/i.test(lead.nome)
}

/**
 * Nome da empresa em todo texto do bot (tema 9). Vale o nome para conversa gravado no lead
 * (`leads.nome_na_conversa`). Lead antigo, sem ele: lead da Receita, o nome exibido sem a marca
 * "(MEI)"; lead do Google, a limpeza por regra na hora (`limparNomeParaConversa`). O nome original
 * continua em `lead.nome`.
 */
export function nomeNaConversa(lead: LeadParaOAgente): string {
  const gravado = lead.nomeNaConversa?.trim()
  if (gravado) return gravado
  if (!leadDaReceita(lead)) {
    // Quem procurou o usuário: o nome é o do contato no WhatsApp, não do Google.
    if (lead.procurouOUsuario) return lead.nome
    return limparNomeParaConversa(lead.nome, lead.cidade)
  }
  return lead.nome.replace(MARCA_DO_MEI, ' ').replace(/\s+/g, ' ').trim() || lead.nome
}

/**
 * Gênero do nome para conversa: o gravado no lead; no lead antigo (sem nome para conversa), a
 * regra simples sobre o nome limpo. `null` = desconhecido, e o texto usa "empresa" como apoio.
 */
export function generoDaEmpresa(lead: LeadParaOAgente): GeneroDaEmpresa {
  if (lead.generoDoNome) return lead.generoDoNome
  if (lead.nomeNaConversa?.trim()) return null
  return generoPorRegra(nomeNaConversa(lead))
}

/**
 * Nicho do lead nos textos e nas instruções: o que o usuário buscou (`leads.nicho_da_busca`, tema
 * 2, item 6). Lead antigo, sem ele: a categoria do Google. `null` sem nenhum dos dois.
 */
export function nichoDoLead(lead: LeadParaOAgente): string | null {
  return lead.nichoDaBusca?.trim() || lead.categoria?.trim() || null
}

/**
 * A categoria do Google, quando ela é diferente do nicho buscado: vai às instruções só como
 * contexto. `null` quando é a mesma coisa ou não existe.
 */
export function categoriaComoContexto(lead: LeadParaOAgente): string | null {
  const categoria = lead.categoria?.trim()
  const nicho = lead.nichoDaBusca?.trim()
  if (!categoria || !nicho) return null
  return categoria.toLocaleLowerCase('pt-BR') === nicho.toLocaleLowerCase('pt-BR')
    ? null
    : categoria
}

/** Primeiro nome do titular, com a primeira letra maiúscula ("MARIA" → "Maria"). */
export function primeiroNomeDoTitular(lead: LeadParaOAgente): string | null {
  if (!leadDaReceita(lead)) return null
  const bruto = (lead as LeadDoAgente).primeiroNomeTitular?.trim().split(/\s+/)[0] ?? ''
  if (!bruto) return null
  const minusculo = bruto.toLocaleLowerCase('pt-BR')
  return minusculo.charAt(0).toLocaleUpperCase('pt-BR') + minusculo.slice(1)
}

/**
 * Há quanto tempo a empresa abriu, em linguagem de conversa ("há cerca de 3 meses"). `null` sem a
 * data ou com data no futuro.
 */
export function tempoDesdeAAbertura(abertaEm: Instante | null | undefined, agora: Instante) {
  if (abertaEm === null || abertaEm === undefined) return null
  const dias = Math.floor((agora - abertaEm) / DIA_MS)
  if (dias < 0) return null
  if (dias < 30) return 'há menos de um mês'
  const meses = Math.floor(dias / 30)
  if (meses < 12) return meses === 1 ? 'há cerca de um mês' : `há cerca de ${meses} meses`
  return meses < 24 ? 'há cerca de um ano' : `há mais de ${Math.floor(meses / 12)} anos`
}

/** Como chamar quem atende, para as instruções. */
function comoChamar(lead: LeadParaOAgente): string {
  const titular = primeiroNomeDoTitular(lead)
  if (!titular) {
    return '- Quem atende: não sabemos o nome. Não chame ninguém pelo nome, a não ser que a pessoa diga o nome dela.'
  }
  const empresa = nomeEhDoTitular(lead)
    ? ` O nome da empresa é o nome do próprio titular: chame só por "${titular}" e nunca escreva o nome completo.`
    : ''
  return `- Titular: ${titular} (empresa de um dono só). Você pode chamar a pessoa pelo primeiro nome, ${titular}, e por nenhum outro nome.${empresa}`
}

/**
 * Bloco do lead da Receita para a primeira mensagem: sem data de abertura nem porte, que a
 * abertura não usa (R4.5).
 */
export function blocoDoLeadDaReceitaNaAbertura(lead: LeadParaOAgente): string {
  return [
    'Empresa abordada (lead):',
    `- Nome: ${nomeNaConversa(lead)}`,
    `- Ramo: ${lead.categoria ?? 'não informado'}`,
    `- Cidade: ${lead.cidade ?? 'não informada'}`,
    comoChamar(lead),
    '- Presença na internet: não sabemos se a empresa tem site ou rede social. Não fale de site da empresa (se tem ou não tem) nem de presença na internet.',
  ].join('\n')
}

/** Bloco do lead da Receita para a conversa: ramo, porte e há quanto tempo abriu (R6.8). */
export function blocoDoLeadDaReceitaNaConversa(lead: LeadParaOAgente, agora: Instante): string {
  const dados = lead as LeadDoAgente
  const abertura = tempoDesdeAAbertura(dados.abertaEm, agora)
  return [
    'Empresa abordada (lead):',
    `- Nome: ${nomeNaConversa(lead)}`,
    `- Ramo: ${lead.categoria ?? 'não informado'}`,
    `- Cidade: ${lead.cidade ?? 'não informada'}`,
    ...(dados.porte ? [`- Porte: ${NOME_DO_PORTE[dados.porte]}`] : []),
    ...(abertura ? [`- Abriu: ${abertura}`] : []),
    comoChamar(lead),
    '- Presença na internet: não sabemos se a empresa tem site ou rede social. Não fale de site da empresa (se tem ou não tem) nem diga que a encontrou no Google, no Maps ou nas redes.',
    `Você pode usar o ramo, o porte e o tempo de abertura para entender a empresa e adaptar a conversa, sem dizer de onde sabe isso. Só diga de onde veio o número se a empresa perguntar: veio ${ORIGEM_DO_NUMERO_DA_RECEITA}.`,
  ].join('\n')
}

/** Motivo do contato na primeira mensagem para o lead da Receita, com qualquer perfil. */
export const MOTIVO_DO_CONTATO_DA_RECEITA =
  'O motivo do contato é a oferta descrita no perfil: diga com clareza, em primeira pessoa e em uma frase, o que você faz ou vende (o serviço ou produto do perfil, com o nome dele) para negócios desse ramo na cidade e por que isso pode ajudar. Pergunta sem dizer o que é oferecido não serve. A abertura é genérica: não diga que a empresa abriu há pouco tempo, que é nova ou recém-aberta, não cite CNPJ, Receita Federal, cadastro ou de onde veio o contato, não diga que encontrou ou procurou a empresa em algum lugar e não fale do site da empresa (se tem ou não tem). Não ofereça nada que o perfil não inclua.'

/** O texto cita a abertura recente da empresa ("recém-aberta", "abriu há pouco", "empresa nova"). */
export function citaAberturaRecente(texto: string): boolean {
  return /\b(?:rec[ée]m[- ]?(?:abert\w*|inaugurad\w*|criad\w*|aberto\w*)|acab(?:ou|aram) de (?:abrir|inaugurar|come[çc]ar)|abri(?:u|ram) (?:h[áa] pouco|recentemente|agora)|(?:empresa|neg[óo]cio|loja)(?: [ée])? (?:nov[oa]|rec[ée]m)|nov[oa] (?:empresa|neg[óo]cio|cnpj)|inaugura[çc][ãa]o|in[íi]cio (?:da|de sua|do seu) (?:empresa|neg[óo]cio)|abertura (?:da|de sua|do seu|recente))/i.test(
    texto,
  )
}

/** O texto cita a Receita, o CNPJ ou o cadastro público como fonte. */
export function citaAReceita(texto: string): boolean {
  // "Receita" só com maiúscula: "receita" de bolo é conversa normal de confeitaria.
  return (
    /\b(?:receita federal|cnpj|cadastro p[úu]blico|dados p[úu]blicos)\b/i.test(texto) ||
    /\bReceita\b/.test(texto)
  )
}

/** O texto fala do site da empresa (que tem, que não tem, o site dela). */
export function falaDoSiteDaEmpresa(texto: string): boolean {
  return /\b(?:(?:seu|sua|o|um|nenhum) site (?:d[aeo]s? (?:voc[êe]s?|empresa|neg[óo]cio|loja))|site de voc[êe]s|(?:seu|teu) site|(?:n[ãa]o|sem)\b[^.!?\n]{0,40}\bsites?|(?:tem|t[êe]m|possui|possuem) (?:um )?site)\b/i.test(
    texto,
  )
}

/** O lead perguntou de onde veio o número ou o contato. */
export function perguntaAOrigemDoContato(texto: string): boolean {
  return /\b(?:de onde|onde (?:voc[êe]s?|vc|vcs) (?:pegou|pegaram|conseguiu|conseguiram|achou|acharam|encontrou|encontraram|viu|viram)|como (?:voc[êe]s?|vc|vcs) (?:pegou|pegaram|conseguiu|conseguiram|achou|acharam|encontrou|encontraram|chegou|chegaram|tem|t[êe]m|teve)|quem (?:te |lhe )?(?:passou|deu|indicou)|(?:pegou|conseguiu|achou) (?:meu|o meu|esse|este|nosso) (?:n[úu]mero|contato|telefone|whats\w*|zap))/i.test(
    texto,
  )
}

/**
 * Problemas de um texto da abertura ou da retomada para o lead da Receita: abertura recente,
 * Receita ou CNPJ, encontrar a empresa em algum lugar, site da empresa e a marca "(MEI)" ou o nome
 * completo do titular. Lista vazia para o lead do Google.
 */
export function problemasDoTextoParaLeadDaReceita(texto: string, lead: LeadParaOAgente): string[] {
  if (!leadDaReceita(lead)) return []
  const problemas: string[] = []
  if (citaAberturaRecente(texto)) problemas.push('cita a abertura recente da empresa')
  if (citaAReceita(texto)) problemas.push('cita a Receita, o CNPJ ou o cadastro')
  if (dizQueProcurouAEmpresa(texto)) problemas.push('diz que encontrou a empresa em algum lugar')
  // A falta de site é conferida em `problemasDeSite` (`oferta.ts`), com a mesma regra da retomada.
  if (falaDoSiteDaEmpresa(texto) && !mencionaFaltaDeSite(texto))
    problemas.push('fala do site da empresa')
  problemas.push(...problemasDeNome(texto, lead))
  return problemas
}

/** "(MEI)" no texto ou, no MEI sem nome fantasia, o nome completo do titular. */
export function problemasDeNome(texto: string, lead: LeadParaOAgente): string[] {
  if (!leadDaReceita(lead)) return []
  const problemas: string[] = []
  if (/\(\s*MEI\s*\)/i.test(texto)) problemas.push('usa a marca "(MEI)" no nome')
  const nome = nomeNaConversa(lead)
  if (
    nomeEhDoTitular(lead) &&
    nome.split(/\s+/).length > 1 &&
    semAcento(texto).includes(semAcento(nome))
  )
    problemas.push('usa o nome completo do titular')
  return problemas
}

function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}
