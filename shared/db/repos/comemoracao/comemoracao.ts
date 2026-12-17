// Comemoração da primeira resposta (decisão do fundador, 25/11/2026; mockups aprovados em
// `docs/telas/ativacao/`). Só dentro do app: na próxima vez que a pessoa abre o PJ Closer depois da
// primeira resposta de uma empresa abordada pelo bot, aparece uma vez só. Daqui sai o que a tela
// mostra; quem marca como vista é `repositorioDeContas(...).marcarComemoracaoVista`.
//
// O esforço ("depois de N empresas abordadas em D dias") conta da PRIMEIRA ABORDAGEM da conta até
// a primeira resposta (decisão do fundador na aprovação).
//
// Por vendedor (decisões, seção 16): cada vendedor tem a primeira resposta dele, contada só nas
// conversas dele, e a marca de vista é dele. A linha antiga de conversa sem vendedor é do principal.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, isNotNull, isNull, lte, min, sql } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { EstagioDoFunil } from '../../../contratos/funil'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { vendedorPrincipalDa, type IdVendedor } from '../../../contratos/vendedor'
import { daConta } from '../../dono'
import { conversas, leads, mensagens, vendedores } from '../../esquema'

/** Tamanho máximo do que a empresa respondeu, como a tela mostra. */
export const TAMANHO_DA_RESPOSTA = 220

export interface ComemoracaoDaPrimeiraResposta {
  /** De qual vendedor é a comemoração (a marca de vista é dele). */
  vendedorId?: IdVendedor
  /** O nome do vendedor, só quando a conta tem mais de um. */
  vendedor?: string | null
  conversaId: string
  empresa: string
  /** "Manicure · Campinas"; vazio se a busca não trouxe nenhum dos dois. */
  onde: string
  /** O que a empresa respondeu, em uma linha; `null` se foi só imagem ou áudio sem transcrição. */
  resposta: string | null
  respondeuEm: Instante
  /** Abordadas até a primeira resposta, contadas desde a primeira abordagem da conta. */
  abordadas: number
  /** Dias da primeira abordagem à primeira resposta (no mínimo 1). */
  dias: number
  /** A conversa está com você: passagem aberta (interesse, pergunta, imagem...). */
  precisaDeVoce: boolean
  /** A primeira resposta já é interesse (estágio interessado, ou fechado depois). */
  comInteresse: boolean
  /** Quantas empresas já responderam (1 ou mais). */
  responderam: number
  /** As próximas que responderam (até 2), para a linha "também responderam". */
  outras: string[]
}

/** Uma linha só, sem espaços repetidos e com tamanho limitado. */
export function emUmaLinha(texto: string, maximo = TAMANHO_DA_RESPOSTA): string {
  const limpo = texto.replace(/\s+/g, ' ').trim()
  return limpo.length > maximo ? `${limpo.slice(0, maximo - 1).trimEnd()}…` : limpo
}

/** Dias da primeira abordagem à primeira resposta, arredondados para cima, no mínimo 1. */
export function diasDeEsforco(primeiraAbordagemEm: Instante | null, respondeuEm: Instante): number {
  if (primeiraAbordagemEm === null || respondeuEm <= primeiraAbordagemEm) return 1
  return Math.max(1, Math.ceil((respondeuEm - primeiraAbordagemEm) / DIA_MS))
}

const DO_BOT_COM_RESPOSTA = and(eq(conversas.origem, 'bot'), isNotNull(conversas.respondeuEm))

export function repositorioDeComemoracao(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor = vendedorPrincipalDa(contaId),
) {
  const escopo = daConta(d1, contaId)
  const doVendedor = eq(conversas.vendedorId, vendedorId)
  const doBotComResposta = and(DO_BOT_COM_RESPOSTA, doVendedor)

  async function nomeDaEmpresa(conversa: { leadId: string | null; nomeDoContato: string | null }) {
    const lead = conversa.leadId
      ? await escopo.primeiro(leads, eq(leads.id, conversa.leadId))
      : null
    return {
      empresa: emUmaLinha(lead?.nome || conversa.nomeDoContato || 'Uma empresa', 80),
      onde: [lead?.categoria, lead?.cidade]
        .filter((parte): parte is string => Boolean(parte && parte.trim()))
        .map((parte) => emUmaLinha(parte, 40))
        .join(' · '),
    }
  }

  return {
    /**
     * A comemoração que a conta ainda não viu, ou `null`: já viu, ou nenhuma empresa abordada pelo
     * bot respondeu ainda.
     */
    async pendente(): Promise<ComemoracaoDaPrimeiraResposta | null> {
      // A marca de vista é do vendedor (seção 16).
      const vendedor = await escopo.primeiro(vendedores, eq(vendedores.id, vendedorId))
      if (!vendedor || vendedor.comemoracaoVistaEm !== null || vendedor.apagadoEm !== null)
        return null

      const respondidas = await escopo
        .selecionar(conversas, doBotComResposta)
        .orderBy(asc(conversas.respondeuEm), asc(conversas.id))
        .limit(3)
      const primeira = respondidas[0]
      if (!primeira || primeira.respondeuEm === null) return null
      const respondeuEm = primeira.respondeuEm

      const [[esforco], responderam, [mensagem], nome, outras] = await Promise.all([
        escopo.selecionarCampos(
          {
            primeiraAbordagemEm: min(conversas.abordadoEm),
            abordadas: sql<number>`count(*)`,
          },
          conversas,
          and(
            eq(conversas.origem, 'bot'),
            isNotNull(conversas.abordadoEm),
            lte(conversas.abordadoEm, respondeuEm),
            doVendedor,
          ),
        ),
        escopo.contar(conversas, doBotComResposta),
        escopo
          .selecionar(
            mensagens,
            and(eq(mensagens.conversaId, primeira.id), eq(mensagens.autor, 'lead')),
          )
          .orderBy(asc(mensagens.criadoEm), asc(mensagens.id))
          .limit(1),
        nomeDaEmpresa(primeira),
        Promise.all(respondidas.slice(1).map((c) => nomeDaEmpresa(c).then((n) => n.empresa))),
      ])

      const bruto =
        mensagem?.tipo === 'texto'
          ? mensagem.texto
          : mensagem?.tipo === 'audio'
            ? mensagem.transcricao
            : null
      const estagio: EstagioDoFunil | null = primeira.estagio
      const daConta = await escopo.contar(vendedores, isNull(vendedores.apagadoEm))
      return {
        vendedorId,
        vendedor: daConta > 1 ? vendedor.nome : null,
        conversaId: primeira.id,
        empresa: nome.empresa,
        onde: nome.onde,
        resposta: bruto && bruto.trim() ? emUmaLinha(bruto) : null,
        respondeuEm,
        abordadas: Math.max(1, Number(esforco?.abordadas ?? 0)),
        dias: diasDeEsforco(
          esforco?.primeiraAbordagemEm == null ? null : Number(esforco.primeiraAbordagemEm),
          respondeuEm,
        ),
        precisaDeVoce: primeira.precisaDoUsuario,
        comInteresse:
          primeira.interessadoEm !== null || estagio === 'interessado' || estagio === 'fechado',
        responderam,
        outras,
      }
    },
  }
}

/**
 * A primeira comemoração que a pessoa ainda não viu, de qualquer vendedor da conta (o principal
 * primeiro), ou `null`.
 */
export async function comemoracaoPendenteDaConta(
  d1: D1Database,
  contaId: IdConta,
): Promise<ComemoracaoDaPrimeiraResposta | null> {
  const ids = (
    await daConta(d1, contaId)
      .selecionarCampos({ id: vendedores.id }, vendedores, isNull(vendedores.apagadoEm))
      .orderBy(
        sql`case when ${vendedores.papel} = 'principal' then 0 else 1 end`,
        asc(vendedores.criadoEm),
      )
  ).map((v) => v.id)
  for (const id of ids) {
    const pendente = await repositorioDeComemoracao(d1, contaId, id).pendente()
    if (pendente) return pendente
  }
  return null
}
