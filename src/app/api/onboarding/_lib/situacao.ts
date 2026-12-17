// Onde o usuário está no onboarding. Não há um "passo atual" gravado: o passo sai do que já foi
// preenchido, então fechar a aba e voltar depois (em outro aparelho, inclusive) retoma do ponto
// certo, e nenhum passo é pulado por chamada direta à API.
//
// Ordem (novo onboarding, 26/11/2026): 1 nicho e cidade, 2 empresas (busca grátis e aceite passivo
// dos termos), 3 o que você vende (trilha e perguntas), 4 perfil (texto da IA e responsabilidade),
// 5 estilo (com a primeira mensagem), que monta a campanha e conclui. Depois, fora do modal: o
// pagamento em `/assinar`, o contato (dias e horário de envio) e a conexão do número.
//
// Começo em conversa (#593): depois dos termos, "o que você vende" (`salvarOfertaDoComeco`) grava
// trilha, perfil e estilo com os padrões de `padroes.ts` e leva direto ao passo `estilo` (pronto
// para concluir). Os passos `oferta` e `perfil` continuam valendo para o fluxo de telas.
import type { D1Database } from '@cloudflare/workers-types'
import {
  PERGUNTAS_DA_ENTREVISTA,
  validarRespostas,
  type RespostasDaEntrevista,
} from '@shared/agente/entrevista'
import { ehIdDeEstilo, type IdDoEstilo } from '@shared/agente/estilos'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import type { TipoDeAceite } from '@shared/contratos/assinatura'
import type { IdConta, JanelaDeEnvio } from '@shared/contratos/conta'
import { EXIGENCIA_DA_RESPONSABILIDADE, EXIGENCIAS_DOS_TERMOS } from '@/content/legal/versoes'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { contatoConfirmado, repositorioDeContas } from '@shared/db/repos/contas/contas'
import { janelaDoVendedor, repositorioDeVendedores } from '@shared/db/repos/vendedores/vendedores'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { acessoPelaAssinatura } from '@/lib/acesso'
import { EXIGENCIA_DO_AVISO_DE_RISCO, TIPO_DO_ACEITE_DE_RISCO } from './aviso-de-risco'
import { lerPrevia, previaComResultado, type PreviaDoOnboarding } from './previa'
import { RASCUNHO_DO_PERFIL, semRascunho } from './rascunho'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

export const PASSOS_DO_ONBOARDING = [
  'nicho',
  'empresas',
  'oferta',
  'perfil',
  'estilo',
  'contato',
  'conexao',
] as const
export type PassoDoOnboarding = (typeof PASSOS_DO_ONBOARDING)[number]

export interface SituacaoDoOnboarding {
  /** Onboarding terminado: a pessoa já pode usar a área logada. */
  concluido: boolean
  /** Primeiro passo que ainda falta. Com tudo feito, fica em `conexao`. */
  passo: PassoDoOnboarding
  /** Aceitou a versão em vigor dos termos de uso e da política de privacidade. */
  aceitouOsTermos: boolean
  /**
   * Já aceitou alguma versão dos termos, mesmo antiga. Falso só antes do primeiro aceite, que é o
   * cadastro de fato (o `CompleteRegistration` da Meta sai uma vez só).
   */
  jaAceitouOsTermos: boolean
  /**
   * O passo que falta sem contar os termos: para onde volta quem, no meio do onboarding, aceita uma
   * versão nova (em vez de recomeçar na escolha da trilha).
   */
  passoDepoisDosTermos: PassoDoOnboarding
  aceitouORisco: boolean
  /** Aceitou a versão em vigor da responsabilidade pela oferta (etapa do perfil). */
  aceitouAResponsabilidade: boolean
  respostas: RespostasDaEntrevista
  /** Trilha escolhida no topo do passo das perguntas; `null` enquanto não escolheu. */
  trilha: TrilhaDeOferta | null
  /** Índice da primeira pergunta ainda não vista (igual ao total quando todas foram vistas). */
  perguntaAtual: number
  /** Texto do perfil já revisado pelo usuário, ou `null`. */
  textoDoPerfil: string | null
  nomeDeApresentacao: string | null
  precoAPartirDeCentavos: number | null
  portfolioUrl: string | null
  estilos: IdDoEstilo[]
  /** Só dígitos, com DDI. Opcional desde o número único (17/11/2026). */
  whatsappPessoal: string | null
  /** E-mail do login, para dizer onde chegam os avisos. Vem da sessão (a página preenche). */
  emailDoLogin?: string
  janela: JanelaDeEnvio
  /**
   * Assinatura paga (ativa ou em nova tentativa) ou conta isenta. Quem tem pula o passo de
   * assinatura e segue para o contato; quem não tem sai da prévia para `/assinar`.
   */
  assinaturaPaga: boolean
  /**
   * Pagou de fato (assinatura ativa ou em nova tentativa). Falso para a conta isenta e para o teste
   * grátis, que têm `assinaturaPaga` sem pagamento: a conversa não diz "Pagamento confirmado!".
   */
  pagou: boolean
  numeroConectado: boolean
  /**
   * Último texto que a IA redigiu e o usuário ainda não confirmou. Evita pedir outra redação só
   * porque a página foi recarregada. `null` se não há, ou se o perfil já foi confirmado.
   */
  rascunhoDoPerfil: string | null
  /** A prévia do onboarding (busca curta e primeira mensagem), ou `null` se ainda não foi feita. */
  previa: PreviaDoOnboarding | null
  /**
   * A chave `receita_ligada` (R7.9): ligada, a prévia oferece as empresas recém-abertas. A página
   * preenche; ausente, só o Google.
   */
  receitaLigada?: boolean
}

export async function lerSituacaoDoOnboarding(
  d1: D1Database,
  contaId: IdConta,
  agora: number = Date.now(),
): Promise<SituacaoDoOnboarding> {
  const exigencias = [
    ...EXIGENCIAS_DOS_TERMOS,
    EXIGENCIA_DO_AVISO_DE_RISCO,
    EXIGENCIA_DA_RESPONSABILIDADE,
  ]
  const aceites = repositorioDeAceites(d1, contaId)
  const [conta, principal, perfil, pendentes, conexao, assinatura, todosOsAceites] =
    await Promise.all([
      repositorioDeContas(d1, contaId).obter(),
      repositorioDeVendedores(d1, contaId).principal(),
      repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).obter(),
      aceites.pendentes(exigencias),
      repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva(),
      repositorioDeAssinaturas(d1, contaId).resumo(agora),
      aceites.listar(),
    ])
  if (!conta) throw new Error('Conta não encontrada.')
  // A mesma régua da guarda das rotas do número (`comPagante`): decide pelas permissões.
  const assinaturaPaga = acessoPelaAssinatura(assinatura.permissoes, conta.papel) === 'completo'

  const respostas: RespostasDaEntrevista = semRascunho(perfil?.respostas ?? {})
  const vistas = PERGUNTAS_DA_ENTREVISTA.findIndex((pergunta) => !(pergunta.id in respostas))
  const perguntaAtual = vistas === -1 ? PERGUNTAS_DA_ENTREVISTA.length : vistas
  const revisado = Boolean(perfil?.texto && perfil.nomeDeApresentacao && perfil.revisadoEm !== null)
  const estilos = (perfil?.estilos ?? []).filter(ehIdDeEstilo)
  const precoAPartirDeCentavos = perfil?.precoAPartirDeCentavos ?? null
  const falta = (tipo: TipoDeAceite) => pendentes.some((p) => p.tipo === tipo)
  const aceitouORisco = !falta(TIPO_DO_ACEITE_DE_RISCO)
  // O risco de banimento é aceito junto com os termos: quem aceitou os termos antes disso e ainda
  // não aceitou o risco volta aos termos uma vez.
  const aceitouOsTermos = !EXIGENCIAS_DOS_TERMOS.some((e) => falta(e.tipo))
  const aceitouAResponsabilidade = !falta(EXIGENCIA_DA_RESPONSABILIDADE.tipo)

  const previa = lerPrevia(perfil?.respostas)
  // O contato foi informado? O passo grava `contatoConfirmadoEm`; quem informou no fluxo antigo tem
  // o WhatsApp pessoal ou a etapa `conexao`/`busca` (e foi marcado pela migration 0028).
  const contatoInformado = contatoConfirmado(conta, principal)

  const concluido = conta.onboardingEtapa === 'concluido'
  const trilha = perfil?.trilha ?? null

  // O passo que falta contando ou não os termos (`passoDepoisDosTermos`).
  const passoQueFalta = (contarOsTermos: boolean): PassoDoOnboarding => {
    if (!concluido) {
      if (!previaComResultado(previa) && !previa?.pulada) return 'nicho'
      // "Quero falar com essas empresas" é o aceite dos termos (texto passivo, com a versão gravada).
      if (contarOsTermos && !aceitouOsTermos) return 'empresas'
      // As perguntas opcionais não seguram ninguém: basta as obrigatórias certas e a trilha escolhida.
      // O começo em conversa (#593) pula as perguntas: "o que você vende" já grava o perfil com os
      // padrões (`salvarOfertaDoComeco`), sem preço. Perfil confirmado não volta às perguntas.
      if (!revisado && (validarRespostas(respostas).length || trilha === null)) return 'oferta'
      if (!revisado || !aceitouAResponsabilidade) return 'perfil'
      // O estilo (com o preço e a primeira mensagem) só fecha com "Montar minha campanha".
      return 'estilo'
    }
    return assinaturaPaga && !contatoInformado ? 'contato' : 'conexao'
  }
  const passo = passoQueFalta(true)

  return {
    concluido,
    passo,
    aceitouOsTermos,
    jaAceitouOsTermos: todosOsAceites.some((a) => a.tipo === 'termos'),
    passoDepoisDosTermos: passoQueFalta(false),
    aceitouORisco,
    aceitouAResponsabilidade,
    respostas,
    trilha,
    perguntaAtual,
    textoDoPerfil: revisado ? (perfil?.texto ?? null) : null,
    nomeDeApresentacao: perfil?.nomeDeApresentacao ?? null,
    precoAPartirDeCentavos,
    portfolioUrl: perfil?.portfolioUrl ?? null,
    estilos,
    whatsappPessoal: conta.whatsappPessoal,
    janela: janelaDoVendedor(principal),
    assinaturaPaga,
    pagou:
      assinaturaPaga &&
      assinatura.situacao !== 'isenta' &&
      assinatura.situacao !== 'sem_assinatura',
    numeroConectado: conexao?.estado === 'conectada',
    rascunhoDoPerfil: revisado ? null : (perfil?.respostas[RASCUNHO_DO_PERFIL] ?? null),
    previa,
  }
}
