// Repositório dos vendedores da conta (decisões, seção 16). Fala com o banco só por `daConta`.
//
// Toda conta tem o vendedor principal, com o mesmo id da conta (`vendedorPrincipalDa`). A janela de
// envio, o contato confirmado, a comemoração e o aceite da oferta são de cada vendedor.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, isNull, sql, type SQL } from 'drizzle-orm'
import { JANELA_PADRAO, type IdConta, type JanelaDeEnvio } from '../../../contratos/conta'
import {
  NOME_DO_VENDEDOR_PADRAO,
  vendedorPrincipalDa,
  type IdVendedor,
} from '../../../contratos/vendedor'
import { daConta, type Linha } from '../../dono'
import { vendedores } from '../../esquema'

export type Vendedor = Linha<typeof vendedores>

/** A janela de envio do vendedor, no formato das regras (`shared/regras/janela.ts`). */
export function janelaDoVendedor(
  vendedor: Pick<Vendedor, 'janelaDias' | 'janelaInicioMinutos' | 'janelaFimMinutos'> | null,
): JanelaDeEnvio {
  if (!vendedor) return { ...JANELA_PADRAO, dias: [...JANELA_PADRAO.dias] }
  return {
    dias: vendedor.janelaDias,
    inicioMinutos: vendedor.janelaInicioMinutos,
    fimMinutos: vendedor.janelaFimMinutos,
  }
}

export function repositorioDeVendedores(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const doId = (vendedorId: IdVendedor) => eq(vendedores.id, vendedorId)

  return {
    /** O vendedor da conta com este id, ou `null` (inclusive se for de outra conta). */
    obter(vendedorId: IdVendedor): Promise<Vendedor | null> {
      return escopo.primeiro(vendedores, doId(vendedorId))
    },

    /** O vendedor principal da conta. */
    principal(): Promise<Vendedor | null> {
      return escopo.primeiro(vendedores, doId(vendedorPrincipalDa(contaId)))
    },

    /** Todos os vendedores da conta, o principal primeiro e os adicionais por ordem de criação. */
    async listar(): Promise<Vendedor[]> {
      return escopo
        .selecionar(vendedores)
        .orderBy(
          sql`case when ${vendedores.papel} = 'principal' then 0 else 1 end`,
          asc(vendedores.criadoEm),
          asc(vendedores.id),
        )
    },

    /**
     * Cria o vendedor principal se a conta ainda não tem (a conta nova; a migration 0044 criou o
     * das contas que existiam). Nunca muda o que já existe. Nasce com a janela padrão. Devolve a
     * consulta sem rodar, para entrar no mesmo `lote` da criação da conta.
     */
    garantirPrincipal(agora: number) {
      return escopo
        .inserir(vendedores, {
          id: vendedorPrincipalDa(contaId),
          papel: 'principal',
          nome: NOME_DO_VENDEDOR_PADRAO,
          estado: 'ativo',
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
    },

    /** A janela de envio do vendedor (a padrão se ele não existe). */
    async janela(vendedorId: IdVendedor): Promise<JanelaDeEnvio> {
      return janelaDoVendedor(await escopo.primeiro(vendedores, doId(vendedorId)))
    },

    /**
     * Grava a janela de envio, já conferida por quem chama, e marca o contato como confirmado (só a
     * primeira vez muda a data).
     */
    async salvarJanela(vendedorId: IdVendedor, janela: JanelaDeEnvio, agora: number) {
      await escopo.lote([
        escopo.atualizar(
          vendedores,
          { contatoConfirmadoEm: agora },
          and(doId(vendedorId), isNull(vendedores.contatoConfirmadoEm)) as SQL,
        ),
        escopo.atualizar(
          vendedores,
          {
            janelaDias: [...janela.dias].sort((a, b) => a - b),
            janelaInicioMinutos: janela.inicioMinutos,
            janelaFimMinutos: janela.fimMinutos,
            atualizadoEm: agora,
          },
          doId(vendedorId),
        ),
      ])
    },

    /**
     * Marca a comemoração da primeira resposta do vendedor como vista. Só grava a primeira vez.
     * `true` se gravou agora.
     */
    async marcarComemoracaoVista(vendedorId: IdVendedor, agora: number): Promise<boolean> {
      const gravadas = await escopo
        .atualizar(
          vendedores,
          { comemoracaoVistaEm: agora },
          and(doId(vendedorId), isNull(vendedores.comemoracaoVistaEm)) as SQL,
        )
        .returning({ id: vendedores.id })
      return gravadas.length > 0
    },

    /** Aceite de responsabilidade pela oferta do vendedor. Só a primeira vez muda a data. */
    async registrarAceiteDaOferta(vendedorId: IdVendedor, agora: number): Promise<void> {
      await escopo.atualizar(
        vendedores,
        { ofertaAceitaEm: agora },
        and(doId(vendedorId), isNull(vendedores.ofertaAceitaEm)) as SQL,
      )
    },

    /**
     * Fim da criação do adicional (seção 16): `criando` vira `ativo` e o agendador passa a pegá-lo.
     * Só o adicional em criação muda; repetir não faz nada. `true` se ativou agora.
     */
    async ativar(vendedorId: IdVendedor, agora: number): Promise<boolean> {
      const ativados = await escopo
        .atualizar(
          vendedores,
          { estado: 'ativo', atualizadoEm: agora },
          and(
            doId(vendedorId),
            eq(vendedores.papel, 'adicional'),
            eq(vendedores.estado, 'criando'),
          ) as SQL,
        )
        .returning({ id: vendedores.id })
      return ativados.length > 0
    },

    /**
     * O vendedor de uma vaga adicional, criado junto com a compra (a vaga tem chave estrangeira
     * para ele). Nasce `encerrado` e já marcado como apagado: até o pagamento ele não está em vigor,
     * e nenhuma rotina de limpeza tem o que fazer com ele. O pagamento o ativa (`ativarAdicional`).
     * Nasce com o horário do principal (seção 16). Devolve a inserção, para entrar no lote atômico
     * da compra.
     */
    novoAdicional(dados: { id: IdVendedor; nome: string; janela: JanelaDeEnvio; agora: number }) {
      return escopo.inserir(vendedores, {
        id: dados.id,
        papel: 'adicional',
        nome: dados.nome,
        janelaDias: [...dados.janela.dias],
        janelaInicioMinutos: dados.janela.inicioMinutos,
        janelaFimMinutos: dados.janela.fimMinutos,
        estado: 'encerrado',
        apagadoEm: dados.agora,
        criadoEm: dados.agora,
        atualizadoEm: dados.agora,
      })
    },

    /**
     * Primeiro pagamento da vaga: o vendedor adicional passa a `criando` (a pessoa monta o agente).
     * Só muda o que ainda não foi ativado; repetir não mexe. `true` se ativou agora.
     */
    async ativarAdicional(vendedorId: IdVendedor, agora: number): Promise<boolean> {
      const ativados = await escopo
        .atualizar(
          vendedores,
          { estado: 'criando', encerradoEm: null, apagadoEm: null, atualizadoEm: agora },
          and(
            doId(vendedorId),
            eq(vendedores.papel, 'adicional'),
            eq(vendedores.estado, 'encerrado'),
            isNull(vendedores.ofertaAceitaEm),
          ) as SQL,
        )
        .returning({ id: vendedores.id })
      return ativados.length > 0
    },

    /** Troca o nome que a pessoa vê. Nome vazio é recusado. */
    async renomear(vendedorId: IdVendedor, nome: string, agora: number): Promise<Vendedor | null> {
      const limpo = nome.replace(/\s+/g, ' ').trim()
      if (!limpo) throw new Error('Dê um nome ao vendedor.')
      await escopo.atualizar(vendedores, { nome: limpo, atualizadoEm: agora }, doId(vendedorId))
      return escopo.primeiro(vendedores, doId(vendedorId))
    },
  }
}
