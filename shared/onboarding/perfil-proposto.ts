// Onde a proposta do onboarding fica gravada (RF4): o site em `contas.site` e o resto no perfil do
// agente principal (`perfis_dos_vendedores`): a oferta em `texto`, `setor`, `playbook`, `icp`,
// `perguntas_de_qualificacao` e `temas_proibidos`. "Quem abordar", que vira as atividades do ICP e
// não tem coluna, fica nas respostas do perfil (`CHAVE_DE_QUEM_ABORDAR`). Gravar já na leitura do site
// deixa a pessoa recarregar o quadro 03 sem gastar outra leitura. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { eq, sql } from 'drizzle-orm'
import { limparPerguntasDeQualificacao } from '../agente/qualificacao'
import { limparTemasProibidos } from '../agente/temas-proibidos'
import type { IcpDoAgente } from '../contratos/agentes'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import { vendedorPrincipalDa } from '../contratos/vendedor'
import { daConta } from '../db/dono'
import { contas, perfisDosVendedores } from '../db/esquema'
import { alcanceDoIcp } from './icp'
import { ehPlaybook } from './playbooks'
import type { PropostaDoPerfil } from './proposta'

/** Chave de "quem abordar" em `perfis_dos_vendedores.respostas`. */
export const CHAVE_DE_QUEM_ABORDAR = 'quem_abordar'

export interface PerfilGravado {
  /** O site (ou Instagram) que a pessoa colou; `null` se seguiu pelas perguntas curtas. */
  site: string | null
  /** A proposta gravada; `null` antes da primeira leitura. */
  proposta: PropostaDoPerfil | null
  /** O ICP gravado com ela (as atividades e a região não aparecem na proposta). */
  icp: IcpDoAgente | null
}

export function repositorioDoPerfilProposto(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const vendedorId = vendedorPrincipalDa(contaId)
  const doPrincipal = eq(perfisDosVendedores.vendedorId, vendedorId)

  return {
    async obter(): Promise<PerfilGravado> {
      const [conta, perfil] = await Promise.all([
        escopo.selecionarCampos({ site: contas.site }, contas),
        escopo.primeiro(perfisDosVendedores, doPrincipal),
      ])
      const site = conta[0]?.site ?? null
      if (!perfil?.setor || !perfil.icp || !perfil.texto || !ehPlaybook(perfil.playbook)) {
        return { site, proposta: null, icp: null }
      }
      return {
        site,
        icp: perfil.icp,
        proposta: {
          oferta: perfil.texto,
          setor: perfil.setor,
          playbook: perfil.playbook,
          quemAbordar: perfil.respostas[CHAVE_DE_QUEM_ABORDAR] ?? '',
          portes: perfil.icp.portes,
          alcance: alcanceDoIcp(perfil.icp),
          perguntas: limparPerguntasDeQualificacao(perfil.perguntasDeQualificacao),
          temasProibidos: limparTemasProibidos(perfil.temasProibidos),
        },
      }
    },

    /**
     * Grava a proposta (já conferida por quem chama) e o ICP montado dela no agente principal.
     * `site`: grava o site da conta; `undefined` não mexe. Devolve `false` se o agente principal
     * não existe (conta sem a linha de `vendedores`).
     */
    async gravar(
      proposta: PropostaDoPerfil,
      icp: IcpDoAgente,
      agora: Instante,
      site?: string | null,
    ): Promise<boolean> {
      await escopo
        .inserir(perfisDosVendedores, { vendedorId, criadoEm: agora, atualizadoEm: agora })
        .onConflictDoNothing()
      const [gravado] = await escopo
        .atualizar(
          perfisDosVendedores,
          {
            texto: proposta.oferta,
            setor: proposta.setor,
            playbook: proposta.playbook,
            icp,
            perguntasDeQualificacao: proposta.perguntas,
            temasProibidos: proposta.temasProibidos,
            respostas:
              sql`json_set(${perfisDosVendedores.respostas}, ${`$.${CHAVE_DE_QUEM_ABORDAR}`}, ${proposta.quemAbordar})` as never,
            atualizadoEm: agora,
          },
          doPrincipal,
        )
        .returning({ vendedorId: perfisDosVendedores.vendedorId })
      if (!gravado) return false
      if (site !== undefined) await escopo.atualizar(contas, { site, atualizadoEm: agora })
      return true
    },
  }
}
