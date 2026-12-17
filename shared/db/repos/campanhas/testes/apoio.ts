// Apoio dos testes de campanhas e do motor de envios: conta pronta para enviar e leads novos.
import type { D1Database } from '@cloudflare/workers-types'
import type { ClassificacaoDeSite } from '../../../../contratos/busca'
import type { IdConta } from '../../../../contratos/conta'
import { daConta } from '../../../dono'
import { assinaturas, contas, vendedores } from '../../../esquema'
import { bancoDeTeste, criarContaDeTeste } from '../../../testes/isolamento'
import { repositorioDeConexoes } from '../../conexoes/conexoes'
import { repositorioDeLeads, type Lead } from '../../leads/leads'
import { repositorioDePerfil } from '../../perfil/perfil'
import { vendedorPrincipalDa } from '../../../../contratos/vendedor'

// Ponto de partida aleatório e depois sequencial: o sorteio a cada chamada repetia número de vez em
// quando (500 sorteios em 10^8 colidem cerca de uma vez em mil execuções).
let proximoCelular = Math.floor(Math.random() * 9e7)

/** Celular brasileiro novo a cada chamada (bloqueio e reserva são globais entre os testes). */
export function celularNovo(): string {
  const oito = String(proximoCelular++ % 1e8).padStart(8, '0')
  return `55119${oito}`
}

export interface ContaPronta {
  d1: D1Database
  contaId: IdConta
  instancia: string
}

/**
 * Conta com número conectado, contato confirmado e perfil revisado. `fundador` (padrão) não depende de assinatura;
 * `cliente` começa sem assinatura.
 */
export async function contaPronta(
  opcoes: { papel?: 'fundador' | 'cliente'; agora?: number } = {},
): Promise<ContaPronta> {
  const d1 = bancoDeTeste()
  const agora = opcoes.agora ?? Date.now()
  const contaId = await criarContaDeTeste(d1, 'campanha')
  if ((opcoes.papel ?? 'fundador') === 'fundador') {
    await daConta(d1, contaId).atualizar(contas, { papel: 'fundador' })
  }
  // Onde avisar e os dias e o horário já escolhidos: sem eles o motor não envia (#595).
  await daConta(d1, contaId).atualizar(vendedores, { contatoConfirmadoEm: agora })
  const instancia = `pj-closer-${contaId}`
  const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
  await conexoes.registrar({ instancia }, agora)
  await conexoes.registrarEstado({ estado: 'conectada', numero: celularNovo() }, agora)
  await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).salvarRevisado(
    {
      nomeDeApresentacao: 'Ana, da Ana Sites',
      texto: 'Ana cria sites e sistemas de agendamento para negócios locais.',
      precoAPartirDeCentavos: 90_000,
      portfolioUrl: null,
    },
    agora,
  )
  return { d1, contaId, instancia }
}

export async function assinar(
  d1: D1Database,
  contaId: IdConta,
  estado: 'ativa' | 'em_tentativa' | 'vencida_leitura' | 'encerrada' = 'ativa',
): Promise<void> {
  const agora = Date.now()
  await daConta(d1, contaId).inserir(assinaturas, {
    id: crypto.randomUUID(),
    estado,
    meio: 'cartao',
    precoCentavos: 9_700,
    criadoEm: agora,
    atualizadoEm: agora,
  })
}

/**
 * Cria `quantos` leads novos na conta. O primeiro tem a maior prioridade (sai primeiro da fila), e
 * assim por diante.
 */
export async function criarLeads(
  d1: D1Database,
  contaId: IdConta,
  quantos: number,
  dados: { classificacaoDeSite?: ClassificacaoDeSite; prefixo?: string } = {},
): Promise<Lead[]> {
  const repo = repositorioDeLeads(d1, contaId)
  const agora = Date.now()
  const buscaId = await repo.registrarBusca(
    { nicho: 'salão', cidade: 'Campinas', semSite: true },
    agora,
  )
  const classificacaoDeSite = dados.classificacaoDeSite ?? 'sem_site'
  const novos = Array.from({ length: quantos }, (_, i) => ({
    lugarId: `lugar-${crypto.randomUUID()}`,
    nome: `${dados.prefixo ?? 'Salão'} ${i + 1}`,
    telefone: celularNovo(),
    categoria: 'Salão de beleza',
    cidade: 'Campinas',
    temSite: classificacaoDeSite !== 'sem_site',
    classificacaoDeSite,
    avaliacoes: 10,
    prioridade: 1000 - i,
  }))
  const gravados = await repo.concluirBusca(
    buscaId,
    { resultadosBrutos: quantos, resultadosAproveitaveis: quantos, numerosVerificados: quantos },
    novos,
    agora,
  )
  return gravados.sort((a, b) => b.prioridade - a.prioridade)
}
