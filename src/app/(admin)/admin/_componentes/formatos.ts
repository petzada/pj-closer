// Textos e formatos do painel administrativo. Aqui o leitor é o fundador: os nomes são os da
// operação, mas sempre em português.
import type { PlanoNoPainel, TipoDeAcaoAdministrativa } from '@shared/contratos/admin'
import type { SituacaoDaVerificacao } from '@shared/contratos/busca'
import type { EstadoDaCampanha, MotivoDeBloqueio, MotivoDePausa } from '@shared/contratos/campanha'
import type { EtapaDoOnboarding, OrigemDaConta } from '@shared/contratos/conta'
import type { NomeDoModulo, ProvedorDeAviso } from '@shared/contratos/eventos'
import type { EstadoDaConexao } from '@shared/contratos/whatsapp'
import type {
  ContaNaLista,
  FiltroDeConta,
  ProblemaDoAviso,
  SituacaoDaRotina,
} from '@shared/db/repos/admin/admin'

export type Tom = 'neutro' | 'ouro' | 'sucesso' | 'atencao' | 'perigo' | 'contorno'

const FUSO = 'America/Sao_Paulo'
const dataEHora = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO,
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})
const soData = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})
const inteiro = new Intl.NumberFormat('pt-BR')

export const numero = (valor: number) => inteiro.format(valor)

const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

/** `9700` vira `R$ 97,00`. */
export function reais(centavos: number | null): string {
  return centavos === null ? '—' : moeda.format(centavos / 100)
}

/** `77600` vira `R$ 776`; com centavos, como em `reais` (`R$ 44,10`). */
function reaisCurtos(centavos: number): string {
  return reais(centavos).replace(/,00$/, '')
}

/**
 * O plano de uma assinatura (seção 17): "Anual · R$ 776 · 3x" (as parcelas só acima de 1x) ou
 * "Mensal · R$ 97". Sem plano, "—".
 */
export function plano(dados: PlanoNoPainel | null): string {
  if (!dados) return '—'
  const partes = [
    dados.ciclo === 'anual' ? 'Anual' : 'Mensal',
    reaisCurtos(dados.precoCentavos),
    ...(dados.parcelas > 1 ? [`${dados.parcelas}x`] : []),
  ]
  return partes.join(' · ')
}

/** Valor de um pagamento, com as parcelas quando passam de 1: "R$ 351,25 (3x)". */
export function valorDoPagamento(p: { valorCentavos: number; parcelas: number }): string {
  return p.parcelas > 1 ? `${reais(p.valorCentavos)} (${p.parcelas}x)` : reais(p.valorCentavos)
}

export function quando(instante: number | null | undefined): string {
  return instante == null ? '—' : dataEHora.format(instante)
}

export function dia(instante: number | null | undefined): string {
  return instante == null ? '—' : soData.format(instante)
}

/** "há 5 min", "há 3 h", "há 2 dias". Para o que acabou de acontecer (ou ainda vai), "agora". */
export function haQuanto(instante: number | null | undefined, agora: number): string {
  if (instante == null) return '—'
  const minutos = Math.floor((agora - instante) / 60_000)
  if (minutos < 1) return 'agora'
  if (minutos < 60) return `há ${minutos} min`
  const horas = Math.floor(minutos / 60)
  if (horas < 24) return `há ${horas} h`
  const dias = Math.floor(horas / 24)
  return dias === 1 ? 'há 1 dia' : `há ${dias} dias`
}

export function duracao(ms: number | null): string {
  if (ms === null) return '—'
  return ms < 1_000
    ? `${ms} ms`
    : `${(ms / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`
}

export function porcentagem(taxa: number | null): string {
  return taxa === null ? '—' : `${Math.round(taxa * 100)}%`
}

/** `5511987654321` vira `+55 11 98765-4321`. O que não for brasileiro sai só com o `+`. */
export function telefone(valor: string | null): string {
  if (!valor) return '—'
  const partes = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(valor)
  return partes ? `+55 ${partes[1]} ${partes[2]}-${partes[3]}` : `+${valor}`
}

export const ETAPA: Record<EtapaDoOnboarding, { rotulo: string; tom: Tom }> = {
  aceite: { rotulo: 'Aceite', tom: 'neutro' },
  entrevista: { rotulo: 'Entrevista', tom: 'neutro' },
  // `conexao`: o contato foi salvo e falta só concluir (não é o WhatsApp conectado).
  conexao: { rotulo: 'Contato salvo', tom: 'neutro' },
  // `busca`: etapa antiga, ninguém grava mais.
  busca: { rotulo: 'Primeira busca (antiga)', tom: 'neutro' },
  // Os 7 quadros do onboarding da fase A (E2).
  cnpj: { rotulo: 'CNPJ', tom: 'neutro' },
  site: { rotulo: 'Site', tom: 'neutro' },
  perfil: { rotulo: 'Perfil gerado', tom: 'neutro' },
  amostra: { rotulo: 'Amostra', tom: 'neutro' },
  simulacao: { rotulo: 'Conversa simulada', tom: 'neutro' },
  conexoes: { rotulo: 'Conexões', tom: 'neutro' },
  pagamento: { rotulo: 'Pagamento', tom: 'neutro' },
  concluido: { rotulo: 'Concluído', tom: 'sucesso' },
}

export const ASSINATURA: Record<ContaNaLista['assinatura'], { rotulo: string; tom: Tom }> = {
  isenta: { rotulo: 'Isenta', tom: 'ouro' },
  sem_assinatura: { rotulo: 'Sem assinatura', tom: 'contorno' },
  aguardando_pagamento: { rotulo: 'Aguardando pagamento', tom: 'neutro' },
  ativa: { rotulo: 'Ativa', tom: 'sucesso' },
  em_tentativa: { rotulo: 'Cobrança falhou', tom: 'atencao' },
  vencida_leitura: { rotulo: 'Vencida', tom: 'atencao' },
  encerrada: { rotulo: 'Encerrada', tom: 'perigo' },
  desistiu: { rotulo: 'Desistiu do pagamento', tom: 'contorno' },
  trial: { rotulo: 'Trial', tom: 'ouro' },
}

/** Os filtros da lista de contas, na ordem dos botões. */
export const FILTRO_DE_CONTA: Record<FiltroDeConta, string> = {
  todas: 'Todas',
  pagantes: 'Pagantes',
  aguardando_pagamento: 'Aguardando pagamento',
  desistiu: 'Desistiram do pagamento',
  sem_assinatura: 'Sem assinatura',
  sairam: 'Venceram ou saíram',
  canceladas: 'Canceladas',
  isentas: 'Isentas',
  trial: 'Em trial',
  teste: 'Teste',
}

/** Estado de um pagamento no histórico do detalhe da conta. */
export const PAGAMENTO: Record<string, { rotulo: string; tom: Tom }> = {
  pago: { rotulo: 'Pago', tom: 'sucesso' },
  pendente: { rotulo: 'Aguardando', tom: 'neutro' },
  falhou: { rotulo: 'Não aprovado', tom: 'perigo' },
  reembolsado: { rotulo: 'Devolvido', tom: 'atencao' },
}

/** Meio de pagamento, para o detalhe da conta. */
export const MEIO: Record<string, string> = {
  cartao: 'Cartão',
  pix_automatico: 'Pix Automático',
  isenta: 'Isenta',
}

/**
 * A origem resumida, para a lista: "fonte / meio", embaixo "campanha · conteúdo · termo" e a página
 * de entrada (`null` nas origens gravadas antes de ela existir).
 * `null`: conta sem origem (criada sem UTM ou antes de a origem ser gravada).
 */
export function origemResumida(
  origem: OrigemDaConta | null,
): { canal: string; detalhe: string | null; pagina: string | null } | null {
  if (!origem) return null
  const canal = [origem.fonte, origem.meio].filter(Boolean).join(' / ')
  const detalhe = [origem.campanha, origem.conteudo, origem.termo].filter(Boolean).join(' · ')
  return {
    canal: canal || '(sem fonte)',
    detalhe: detalhe || null,
    pagina: origem.paginaDeEntrada ?? null,
  }
}

export const NUMERO: Record<EstadoDaConexao, { rotulo: string; tom: Tom }> = {
  criada: { rotulo: 'Criada', tom: 'neutro' },
  aguardando_qr: { rotulo: 'Aguardando QR', tom: 'neutro' },
  conectada: { rotulo: 'Conectado', tom: 'sucesso' },
  desconectada: { rotulo: 'Caiu', tom: 'perigo' },
  banida: { rotulo: 'Banido', tom: 'perigo' },
  removida: { rotulo: 'Removido', tom: 'neutro' },
}

export const PAUSA: Record<MotivoDePausa, string> = {
  recusas: 'Proteção: recusas',
  silencio: 'Proteção: silêncio',
  conexao_caiu: 'Número caiu',
  assinatura: 'Assinatura',
  usuario: 'Pelo usuário',
  restricao_do_whatsapp: 'Restrição do WhatsApp (463)',
  administracao: 'Pela administração',
  vendedor_fora_de_vigor: 'Vendedor adicional fora de vigor',
}

export const CAMPANHA: Record<EstadoDaCampanha, { rotulo: string; tom: Tom }> = {
  ativa: { rotulo: 'Ativa', tom: 'sucesso' },
  pausada: { rotulo: 'Pausada', tom: 'atencao' },
  concluida: { rotulo: 'Concluída', tom: 'neutro' },
  arquivada: { rotulo: 'Arquivada', tom: 'contorno' },
}

export const BLOQUEIO: Record<MotivoDeBloqueio, string> = {
  recusa: 'Recusou a abordagem',
  pedido: 'Pediu para parar',
  administrativo: 'Administrativo',
}

export const VERIFICACAO: Record<SituacaoDaVerificacao, { rotulo: string; tom: Tom }> = {
  ok: { rotulo: 'Certo', tom: 'sucesso' },
  anomalia: { rotulo: 'Anomalia', tom: 'atencao' },
  falhou: { rotulo: 'Falhou', tom: 'perigo' },
}

export const MODULO: Record<NomeDoModulo, string> = {
  campanha: 'Campanhas (envios)',
  avisos: 'Avisos do provedor',
  passagem: 'Passagem e lembretes',
  saude: 'Saúde do número',
  manutencao: 'Manutenção (reserva e expurgo)',
  cobranca: 'Cobrança',
  email: 'E-mails',
  recuperacao: 'Recuperação (ofertas)',
  alertas: 'Avisos ao fundador (Telegram)',
  suporte: 'Suporte ao vivo (agentes.chat)',
  triagem: 'Nomes das empresas da fila (IA)',
  conversa: 'Conversa (aprovação e assumir)',
  agenda: 'Agenda (lembretes e no-show)',
  desfechos: 'Desfechos (roleta e ficha)',
  webhooks: 'Webhooks das contas',
  garantia: 'Garantia do 1º mês',
}

export const ROTINA: Record<SituacaoDaRotina, { rotulo: string; tom: Tom }> = {
  ok: { rotulo: 'Em dia', tom: 'sucesso' },
  erro: { rotulo: 'Última execução falhou', tom: 'perigo' },
  erro_recente: { rotulo: 'Falhou nas últimas 24 h', tom: 'atencao' },
  atrasada: { rotulo: 'Atrasada', tom: 'perigo' },
  nunca_rodou: { rotulo: 'Nunca rodou', tom: 'perigo' },
}

export const AVISO: Record<ProblemaDoAviso, { rotulo: string; tom: Tom }> = {
  parado: { rotulo: 'Parado na fila', tom: 'atencao' },
  falhou: { rotulo: 'Falhou', tom: 'perigo' },
  instancia_desconhecida: { rotulo: 'Instância desconhecida', tom: 'perigo' },
}

export const ACAO: Record<TipoDeAcaoAdministrativa, { rotulo: string; tom: Tom }> = {
  pausar_envios: { rotulo: 'Pausou os envios', tom: 'atencao' },
  retomar_envios: { rotulo: 'Retomou os envios', tom: 'sucesso' },
  remover_bloqueio: { rotulo: 'Removeu um bloqueio', tom: 'perigo' },
  isentar_conta: { rotulo: 'Isentou a conta', tom: 'ouro' },
  remover_isencao: { rotulo: 'Tirou a isenção', tom: 'atencao' },
  marcar_teste: { rotulo: 'Marcou como teste', tom: 'neutro' },
  desmarcar_teste: { rotulo: 'Desmarcou o teste', tom: 'neutro' },
  abrir_vagas_de_fundador: { rotulo: 'Abriu vagas de fundador', tom: 'sucesso' },
  fechar_vagas_de_fundador: { rotulo: 'Fechou as vagas de fundador', tom: 'atencao' },
  reembolsar_conta: { rotulo: 'Fez o reembolso', tom: 'perigo' },
  conceder_trial: { rotulo: 'Deu trial', tom: 'ouro' },
  encerrar_trial: { rotulo: 'Encerrou o trial', tom: 'atencao' },
  revisar_avisos: { rotulo: 'Revisou os avisos', tom: 'neutro' },
  liberar_oferta: { rotulo: 'Liberou a oferta', tom: 'sucesso' },
  recusar_oferta: { rotulo: 'Recusou a oferta', tom: 'perigo' },
  registrar_devolucao_do_desconto: { rotulo: 'Devolveu o desconto do Pix', tom: 'sucesso' },
  registrar_devolucao_de_pix: { rotulo: 'Registrou uma devolução de Pix', tom: 'neutro' },
  ligar_receita: { rotulo: 'Ligou as empresas novas', tom: 'sucesso' },
  desligar_receita: { rotulo: 'Desligou as empresas novas', tom: 'atencao' },
  mudar_vendedores_adicionais: { rotulo: 'Mudou a venda de vendedores adicionais', tom: 'atencao' },
  liberar_vendedor: { rotulo: 'Liberou um vendedor adicional', tom: 'ouro' },
  remover_vendedor: { rotulo: 'Removeu um vendedor adicional', tom: 'perigo' },
  reembolsar_adicional: { rotulo: 'Reembolsou um vendedor adicional', tom: 'perigo' },
  ligar_plano_anual: { rotulo: 'Ligou o plano anual', tom: 'sucesso' },
  desligar_plano_anual: { rotulo: 'Desligou o plano anual', tom: 'atencao' },
  ligar_planos: { rotulo: 'Ligou os planos Essencial e Completo', tom: 'sucesso' },
  desligar_planos: { rotulo: 'Desligou os planos Essencial e Completo', tom: 'atencao' },
  apagar_empresa: { rotulo: 'Apagou uma empresa', tom: 'perigo' },
  excluir_conta: { rotulo: 'Usuário excluiu a conta', tom: 'perigo' },
  conferir_pix_nao_confirmado: { rotulo: 'Conferiu um Pix não confirmado', tom: 'neutro' },
  registrar_devolucao_a_mao: { rotulo: 'Registrou uma devolução à mão', tom: 'neutro' },
}

/**
 * Rótulo de uma ação da auditoria. Tipo que esta versão da tela não conhece (gravado por uma versão
 * mais nova, ou antigo e já tirado do contrato) sai com o nome cru, sem derrubar a tela.
 */
export function rotuloDaAcao(tipo: string): { rotulo: string; tom: Tom } {
  return (
    (ACAO as Record<string, { rotulo: string; tom: Tom } | undefined>)[tipo] ?? {
      rotulo: tipo.replaceAll('_', ' '),
      tom: 'neutro',
    }
  )
}

export const PROVEDOR: Record<ProvedorDeAviso, string> = {
  whatsmiau: 'WhatsMiau',
  abacatepay: 'AbacatePay (cartão)',
  woovi: 'Woovi (Pix)',
  millionsend: 'MillionSend (e-mail)',
}

/** Página pedida na URL (`?pagina=`). O repositório confere os limites. */
export function paginaDaUrl(valor: string | string[] | undefined): number {
  const n = Number(Array.isArray(valor) ? valor[0] : valor)
  return Number.isInteger(n) && n >= 1 ? n : 1
}
