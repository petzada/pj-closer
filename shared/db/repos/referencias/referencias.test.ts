// A conta B não grava linha que aponte para id da conta A (a chave estrangeira não sabe de conta),
// e responsável removido não recebe nada.
import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { gestorPrincipalDa } from '../../../contratos/usuarios-da-conta'
import { criarConversaDeTeste } from '../../testes/conversa-de-teste'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelDeTeste,
  retratoDaConta,
} from '../../testes/isolamento'
import { repositorioDeAgendas } from '../agendas/agendas'
import { repositorioDeAprovacao } from '../aprovacao/aprovacao'
import { repositorioDeCadencia } from '../cadencia/cadencia'
import { repositorioDeUsuariosDaConta } from '../conta/usuarios'
import { repositorioDeDesfechos } from '../desfechos/desfechos'
import { repositorioDeInbound } from '../inbound/inbound'
import { repositorioDaRoleta } from '../roleta/roleta'
import { repositorioDeSimulacoes } from '../simulacoes/simulacoes'
import { ReferenciaForaDaConta } from './referencias'

async function contarLinhas(d1: D1Database, contaId: IdConta): Promise<number> {
  const retrato = await retratoDaConta(d1, contaId)
  return Object.values(retrato).reduce((soma, linhas) => soma + linhas.length, 0)
}

async function cenario() {
  const d1 = bancoDeTeste()
  const contaA = await criarContaDeTeste(d1, 'a')
  const contaB = await criarContaDeTeste(d1, 'b')
  const agenda = await repositorioDeAgendas(d1, contaA, { gestor: true }).conectar(
    {
      responsavelId: gestorPrincipalDa(contaA),
      provedor: 'google',
      email: null,
      calendarioId: null,
      tokenCifrado: 'cifrado-de-teste',
      escopos: null,
    },
    1,
  )
  const conversaA = await criarConversaDeTeste(d1, contaA)
  const desfechoA = await repositorioDeDesfechos(d1, contaA, { gestor: true }).criar(
    { vendedorId: vendedorPrincipalDa(contaA), conversaId: conversaA },
    1,
  )
  return { d1, contaA, contaB, agendaA: agenda.id, conversaA, desfechoA: desfechoA.id }
}

describe('referências entre contas', () => {
  it('a conta B não grava linha apontando para ids de A', async () => {
    const { d1, contaA, contaB, agendaA, conversaA, desfechoA } = await cenario()
    const agenteA = vendedorPrincipalDa(contaA)
    const agenteB = vendedorPrincipalDa(contaB)
    const gestorA = gestorPrincipalDa(contaA)
    const gestorB = gestorPrincipalDa(contaB)
    const desfechosB = repositorioDeDesfechos(d1, contaB, { gestor: true })
    const antesA = await retratoDaConta(d1, contaA)
    const linhasB = await contarLinhas(d1, contaB)

    const tentativas: Promise<unknown>[] = [
      // O caso crítico: a agenda de A num desfecho de B.
      desfechosB.criar({ vendedorId: agenteB, agendaId: agendaA }, 2),
      desfechosB.criar({ vendedorId: agenteA }, 2),
      desfechosB.criar({ vendedorId: agenteB, conversaId: conversaA }, 2),
      desfechosB.criar({ vendedorId: agenteB, remarcadoDe: desfechoA }, 2),
      desfechosB.criar({ vendedorId: agenteB, responsavelId: gestorA }, 2),
      desfechosB.criar({ vendedorId: agenteB, resultadoPor: gestorA }, 2),
      repositorioDeAprovacao(d1, contaB).propor(agenteB, conversaA, 'Oi', 2),
      repositorioDeAprovacao(d1, contaB).propor(agenteA, conversaA, 'Oi', 2),
      repositorioDeCadencia(d1, contaB).definir(agenteA, [], 2),
      repositorioDeSimulacoes(d1, contaB).gravar(
        { vendedorId: agenteA, cnpj: null, nomeDaEmpresa: 'X', falas: [], variacao: 1 },
        2,
      ),
      repositorioDeInbound(d1, contaB).registrar(
        {
          vendedorId: agenteB,
          canal: 'whatsapp',
          conversaId: conversaA,
          leadId: null,
          telefone: null,
          recebidaEm: 2,
        },
        2,
      ),
      repositorioDaRoleta(d1, contaB).definir(
        gestorA,
        { ativa: true, regioes: [], segmentos: [] },
        2,
      ),
    ]
    for (const tentativa of tentativas) {
      await expect(tentativa).rejects.toThrow(ReferenciaForaDaConta)
    }
    // Quem decide ou marca também precisa ser da conta.
    const conversaB = await criarConversaDeTeste(d1, contaB)
    const proposta = await repositorioDeAprovacao(d1, contaB).propor(agenteB, conversaB, 'Oi', 3)
    await expect(
      repositorioDeAprovacao(d1, contaB).decidir(proposta.id, { estado: 'aprovada' }, gestorA, 4),
    ).rejects.toThrow(ReferenciaForaDaConta)
    const desfechoB = await desfechosB.criar({ vendedorId: agenteB, responsavelId: gestorB }, 4)
    await expect(
      desfechosB.marcarResultado(desfechoB.id, { resultado: 'fechou' }, gestorA, 5),
    ).rejects.toThrow(ReferenciaForaDaConta)

    expect(await retratoDaConta(d1, contaA)).toEqual(antesA)
    // Em B, só entraram a conversa, a proposta e o desfecho válidos.
    expect(await contarLinhas(d1, contaB)).toBe(linhasB + 3)
  })

  it('responsável removido não recebe desfecho, agenda nem lugar na roleta', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const responsavel = await criarResponsavelDeTeste(d1, contaId)
    await repositorioDeUsuariosDaConta(d1, contaId).remover(responsavel, 1)
    await expect(
      repositorioDeDesfechos(d1, contaId, { gestor: true }).criar(
        { vendedorId: vendedorPrincipalDa(contaId), responsavelId: responsavel },
        2,
      ),
    ).rejects.toThrow(ReferenciaForaDaConta)
    await expect(
      repositorioDeAgendas(d1, contaId, { gestor: true }).conectar(
        {
          responsavelId: responsavel,
          provedor: 'google',
          email: null,
          calendarioId: null,
          tokenCifrado: 'cifrado-de-teste',
          escopos: null,
        },
        2,
      ),
    ).rejects.toThrow(ReferenciaForaDaConta)
    await expect(
      repositorioDaRoleta(d1, contaId).definir(
        responsavel,
        { ativa: true, regioes: [], segmentos: [] },
        2,
      ),
    ).rejects.toThrow(ReferenciaForaDaConta)
  })
})
