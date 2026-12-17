// Ficha da conta para o atendente de suporte: o que ele pode saber do cliente, já resumido e só
// da conta da conversa. É a única porta do atendente para os dados: ele nunca consulta o banco, não
// escolhe a conta e não vê dado de outra conta (tudo aqui sai de repositórios com `daConta`).
//
// Fica de fora de propósito: telefones e nomes de leads, texto das conversas com leads, e-mail,
// documentos, valores de outras contas e qualquer segredo. O número conectado aparece só com os 4
// últimos dígitos.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import type { IdConta } from '../contratos/conta'
import { repositorioDeAssinaturas } from '../db/repos/assinaturas/assinaturas'
import { planoAnualLigado } from '../db/repos/assinaturas/plano-anual'
import { planosLigados } from '../db/repos/assinaturas/planos'
import { planoEm } from '../assinatura/planos'
import { repositorioDeCampanhas } from '../db/repos/campanhas/campanhas'
import { repositorioDeEnvio } from '../db/repos/campanhas/envio'
import { repositorioDeConexoes } from '../db/repos/conexoes/conexoes'
import { repositorioDeContas } from '../db/repos/contas/contas'
import { repositorioDePerfil } from '../db/repos/perfil/perfil'
import { resumoDeSaude } from '../db/repos/saude/saude'
import { iniciadasNoDia } from '../regras/rampa'
import { daConta, global } from '../db/dono'
import { conversas, usuarios } from '../db/esquema'
import { vendedorPrincipalDa } from '../contratos/vendedor'
import { CONHECIMENTO_DOS_DOIS_PLANOS, conhecimentoDoPlanoAnual } from './conhecimento'

const FUSO = 'America/Sao_Paulo'

function data(ms: number | null | undefined): string {
  if (!ms) return 'sem data'
  return new Date(ms).toLocaleString('pt-BR', {
    timeZone: FUSO,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function reais(centavos: number | null | undefined): string {
  if (centavos == null) return 'sem valor'
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** Primeiro nome, para o atendente chamar o cliente. */
export function primeiroNome(nome: string | null | undefined): string {
  return (nome ?? '').trim().split(/\s+/)[0] ?? ''
}

export interface FichaDaConta {
  primeiroNome: string
  /** A ficha em texto, pronta para o prompt do atendente. */
  texto: string
}

/** Lê a ficha da conta. Cada parte que falhar vira "indisponível", sem derrubar o atendimento. */
export async function fichaDaConta(
  d1: D1Database,
  contaId: IdConta,
  agora: number,
  pagina: string | null,
): Promise<FichaDaConta> {
  const escopo = daConta(d1, contaId)
  const seguro = async <T>(ler: () => Promise<T>): Promise<T | null> => {
    try {
      return await ler()
    } catch (erro) {
      console.error('Ficha do suporte: parte indisponível', erro)
      return null
    }
  }

  const [
    usuario,
    conta,
    perfil,
    assinatura,
    conexao,
    saude,
    campanhas,
    precisam,
    envio,
    anual,
    planos,
    gravada,
  ] = await Promise.all([
    seguro(() => global(d1).primeiro(usuarios, eq(usuarios.id, contaId))),
    seguro(() => repositorioDeContas(d1, contaId).obter()),
    seguro(() => repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).obter()),
    seguro(() => repositorioDeAssinaturas(d1, contaId).resumo(agora)),
    seguro(() => repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId)).obterAtiva()),
    seguro(() => resumoDeSaude(d1, contaId, vendedorPrincipalDa(contaId), agora)),
    seguro(() => repositorioDeCampanhas(d1, contaId).listar()),
    seguro(() => escopo.contar(conversas, eq(conversas.precisaDoUsuario, true))),
    seguro(() => repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).obterEstado()),
    seguro(() => planoAnualLigado(d1)),
    seguro(() => planosLigados(d1)),
    // A linha inteira: o resumo não traz a descida marcada.
    seguro(() => repositorioDeAssinaturas(d1, contaId).obter()),
  ])
  // O plano que vale agora (com a descida já vencida, o Essencial). Seção 20: com a chave `planos`
  // desligada, o plano só aparece para quem está no Completo (o resto da base fala do plano único).
  const plano = gravada ? planoEm(gravada, agora) : null

  const nome = primeiroNome(usuario?.nome)
  const linhas: string[] = []
  const indisponivel = 'indisponível agora'

  linhas.push(`- Data e hora agora (Brasília): ${data(agora)}`)
  linhas.push(`- Tela aberta quando chamou o suporte: ${pagina ?? 'não informada'}`)
  linhas.push(`- Primeiro nome: ${nome || 'não informado'}`)
  if (conta) {
    linhas.push(`- Cliente desde: ${data(conta.criadoEm)}`)
    linhas.push(
      `- Cadastro inicial: ${conta.onboardingEtapa === 'concluido' ? 'concluído' : `parado na etapa "${conta.onboardingEtapa}"`}`,
    )
  }
  if (perfil) {
    const oferta = [perfil.nomeDeApresentacao, perfil.trilha ? `trilha ${perfil.trilha}` : null]
      .filter(Boolean)
      .join(', ')
    if (oferta) linhas.push(`- Oferta cadastrada: ${oferta}`)
  }

  if (!assinatura) {
    linhas.push(`- Assinatura: ${indisponivel}`)
  } else {
    const a = assinatura.assinatura
    const partes = [`situação "${assinatura.situacao}"`]
    if (a) {
      if (plano && (planos === true || plano === 'crescimento')) {
        partes.push(`plano ${plano === 'crescimento' ? 'Completo' : 'Essencial'}`)
        if (plano === 'crescimento' && gravada?.descidaDoPlanoEm != null) {
          partes.push(`descida para o Essencial marcada para ${data(gravada.descidaDoPlanoEm)}`)
        }
      }
      partes.push(
        `meio ${a.meio}`,
        // O preço gravado é o do ciclo (decisões, seção 17): no anual, o do ano inteiro.
        a.ciclo === 'anual'
          ? `plano anual, ${reais(a.precoCentavos)} por ano`
          : `preço ${reais(a.precoCentavos)}/mês`,
      )
      if (a.fundador) partes.push('preço de fundador antigo')
      if (a.iniciadaEm) partes.push(`assinante desde ${data(a.iniciadaEm)}`)
      if (a.periodoAte) partes.push(`período pago até ${data(a.periodoAte)}`)
      if (a.proximaCobrancaEm) partes.push(`próxima cobrança em ${data(a.proximaCobrancaEm)}`)
      if (a.novaTentativaEm) partes.push(`nova tentativa de cobrança em ${data(a.novaTentativaEm)}`)
      if (a.canceladaEm) partes.push(`cancelada em ${data(a.canceladaEm)}`)
      if (a.vencidaEm) partes.push(`vencida em ${data(a.vencidaEm)}`)
    }
    if (assinatura.garantia) {
      partes.push(
        assinatura.garantia.vigente
          ? `garantia de 7 dias valendo até ${data(assinatura.garantia.prazoAte)}`
          : 'garantia de 7 dias já acabou',
      )
    }
    if (assinatura.trial?.vigente) partes.push(`teste liberado até ${data(assinatura.trial.ate)}`)
    linhas.push(`- Assinatura: ${partes.join('; ')}`)
  }

  if (!conexao) {
    linhas.push('- Número de WhatsApp: nenhum conectado')
  } else {
    const final = conexao.numero ? `final ${conexao.numero.slice(-4)}` : 'número não informado'
    const partes = [`estado "${conexao.estado}"`, final]
    if (conexao.conectadaEm) partes.push(`conectado em ${data(conexao.conectadaEm)}`)
    if (conexao.estado === 'conectada') {
      // Queda antiga de um número que já voltou: não é a situação de agora.
      if (conexao.desconectadaEm) {
        partes.push(
          `conectado agora; já tinha caído em ${data(conexao.desconectadaEm)} e voltou${conexao.reconectadaEm ? ` (visto conectado em ${data(conexao.reconectadaEm)})` : ''}`,
        )
      }
    } else {
      if (conexao.desconectadaEm) partes.push(`caiu em ${data(conexao.desconectadaEm)}`)
      if (conexao.motivoDaQueda) partes.push(`motivo da queda: ${conexao.motivoDaQueda}`)
    }
    linhas.push(`- Número de WhatsApp: ${partes.join('; ')}`)
  }

  if (!saude) {
    linhas.push(`- Envios e proteção do número: ${indisponivel}`)
  } else {
    // O mesmo limite que o motor aplica e a tela Início mostra: o da rampa (menor só depois de
    // uma pausa de proteção). O começo da conexão não mexe no limite, só no intervalo.
    const limiteDeHoje = saude.limiteAtual
    const feitasHoje = envio ? iniciadasNoDia(envio, agora) : null
    const partes = [
      `limite por saúde e recuperação: ${saude.limiteAtual} por dia`,
      `LIMITE DE HOJE, o que vale de fato e a tela Início mostra: ${limiteDeHoje} abordagens`,
    ]
    if (feitasHoje !== null) {
      partes.push(
        `abordagens iniciadas hoje: ${feitasHoje}${feitasHoje >= limiteDeHoje ? ' (limite de hoje já usado)' : ''}`,
      )
    }
    if (envio?.proximoEnvioEm) partes.push(`próximo envio previsto: ${data(envio.proximoEnvioEm)}`)
    partes.push(
      `últimos 7 dias: ${saude.semana.abordagens} abordagens, ${saude.semana.respostas} respostas, ${saude.semana.recusas} recusas`,
    )
    if (saude.emRecuperacao) partes.push('em recuperação (limite reduzido)')
    if (saude.pausa) {
      partes.push(
        `ENVIOS PAUSADOS, motivo "${saude.pausa.motivo}" desde ${data(saude.pausa.desde)}${saude.pausa.fimPrevisto ? `, volta prevista ${data(saude.pausa.fimPrevisto)}` : ''}`,
      )
    }
    linhas.push(`- Envios e proteção do número: ${partes.join('; ')}`)
  }

  if (!campanhas) {
    linhas.push(`- Campanhas: ${indisponivel}`)
  } else if (campanhas.length === 0) {
    linhas.push('- Campanhas: nenhuma')
  } else {
    linhas.push(`- Campanhas (${campanhas.length}):`)
    for (const c of campanhas.slice(0, 8)) {
      linhas.push(
        `  - "${c.nome}" (${c.estado}): ${c.andamento.naFila} na fila, ${c.andamento.abordados} abordados, ${c.andamento.responderam} responderam`,
      )
    }
  }
  if (precisam !== null) {
    linhas.push(`- Conversas com leads esperando o cliente assumir: ${precisam}`)
  }

  // O plano anual só entra com a chave `plano_anual` ligada (decisões, seção 17: desligada, a base
  // do atendente fica sem o anual) ou para quem já assina o anual, que precisa das regras dele.
  if (anual === true || assinatura?.assinatura?.ciclo === 'anual') {
    linhas.push(
      '',
      'PLANO ANUAL (vale para esta conta):',
      conhecimentoDoPlanoAnual(planos === true).trim(),
    )
  }
  // No Completo com a chave `planos` desligada, a base fala do plano único: as regras dos dois
  // planos entram aqui, como o anual para quem já assina o anual.
  if (planos !== true && plano === 'crescimento') {
    linhas.push(
      '',
      'PLANOS ESSENCIAL E COMPLETO (esta conta está no Completo; vale para ela):',
      CONHECIMENTO_DOS_DOIS_PLANOS.trim(),
    )
  }

  return { primeiroNome: nome, texto: linhas.join('\n') }
}
