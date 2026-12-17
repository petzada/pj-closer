// Repositório de passagens: a conversa que o bot passou para o usuário, com o resumo e os horários
// do aviso ao usuário, do aviso ao lead e dos lembretes. Fala com o banco só por `daConta`; a única
// leitura entre contas é a da rotina de lembretes (`passagensComLembretePendente`).
//
// Quem chama o quê:
// - motor (módulo `passagem`): `registrar`, as reservas de aviso e de lembrete,
//   `sincronizarComAConversa`. O aviso ao lead é gravado pelo repositório de conversas.
// - a conversa manda: mensagem humana (`precisaDoUsuario` zerado com `falando = 'usuario'`) conta
//   como assumida; `falando = 'bot'`, como devolvida; conversa encerrada encerra a passagem. A lista
//   já segue a conversa; o estado da passagem é acertado pelo motor. `assumir` e `encerrar` ficam
//   disponíveis para quem quiser acertar na hora (por exemplo, a tela ao abrir a conversa).
// - telas: `listarPendentes` e `contarPendentes` ("precisa de você agora"). A devolução ao bot chega
//   ao motor pelo evento `passagem.devolvida` (`devolver`).
// - ficha e resumo (tema 8): o motor grava o resumo da IA uma vez (`gravarResumoDoLead`); a
//   conversa lê `fichaEResumo` e o funil, `fichasEResumos` (várias conversas de uma vez).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm'
import type { MensagemDoHistorico } from '../../../contratos/agente'
import type { IdConta } from '../../../contratos/conta'
import type { EstadoDaPassagem, MotivoDaPassagem } from '../../../contratos/funil'
import type { Instante } from '../../../contratos/tempo'
import type { IdUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import { daConta, entreContas, global, type Linha } from '../../dono'
import { configuracoes, conversas, leads, mensagens, passagens } from '../../esquema'
import { fichaDoLead, type FichaDaEmpresa } from '../../../aviso-de-interessado/ficha'

export type { FichaDaEmpresa } from '../../../aviso-de-interessado/ficha'

export type Passagem = Linha<typeof passagens>
export type ConversaDaPassagem = Linha<typeof conversas>
export type LeadDaPassagem = Linha<typeof leads>

/** O que o evento `passagem.pedida` traz. */
export interface PedidoDePassagem {
  conversaId: string
  motivo: MotivoDaPassagem
  resumo: string
}

export interface PassagemRegistrada {
  passagem: Passagem
  /** `false`: o mesmo pedido já tinha sido registrado (evento repetido) ou já havia passagem aberta. */
  nova: boolean
}

/** Item de "precisa de você agora". */
export interface PassagemPendente {
  passagemId: string
  conversaId: string
  /** Vendedor da conversa (seção 16); linha antiga sem vendedor é do principal (o id da conta). */
  vendedorId: string
  /** Nome da empresa (lead), ou do contato, ou o telefone. */
  empresa: string
  motivo: MotivoDaPassagem
  resumo: string
  criadoEm: Instante
  /** Há quanto tempo a passagem espera, em milissegundos (use `descreverEspera` para o texto). */
  esperandoHaMs: number
  /** O aviso no WhatsApp pessoal saiu. `false`: sem WhatsApp pessoal, conexão caída ou ainda na fila. */
  avisoEnviado: boolean
}

export type Lembrete = 'lembrete_2h' | 'lembrete_dia_seguinte'

/** Ficha da empresa e resumo da passagem de uma conversa (tema 8), para a conversa e o funil. */
export interface FichaEResumo {
  conversaId: string
  /** Ficha do lead da conversa. `null`: conversa sem lead ou lead sem dado do Maps. */
  ficha: FichaDaEmpresa | null
  /** Resumo da passagem mais recente que tem um. `null`: nenhuma passagem com resumo. */
  resumoDoLead: string | null
}

/** Chave em `configuracoes` que liga e desliga o aviso na conversa "Você" do número conectado. */
export const CHAVE_DO_AVISO_NO_CHAT_VOCE = 'aviso_no_chat_voce'

/**
 * O aviso de passagem vai para a conversa "Você" do próprio número conectado? Sem registro, vai:
 * desligar é decisão do fundador (`valor = 'desligado'` em `configuracoes`), por exemplo se o
 * provedor não entregar a mensagem para o próprio número.
 */
export async function avisoNoChatVoceLigado(d1: D1Database): Promise<boolean> {
  const linha = await global(d1).primeiro(
    configuracoes,
    eq(configuracoes.chave, CHAVE_DO_AVISO_NO_CHAT_VOCE),
  )
  return linha?.valor !== 'desligado'
}

/** Teto da contagem de pendentes (acima disso a tela mostra o teto). */
const LIMITE_DA_CONTAGEM = 500

/** Estados em que a passagem ainda está com o usuário. */
const COM_O_USUARIO: readonly EstadoDaPassagem[] = ['aberta', 'assumida']

/**
 * Identificador da passagem, derivado do pedido. O evento não tem identificador próprio e a fila
 * entrega "pelo menos uma vez": o mesmo pedido (conta, conversa, motivo e resumo) gera sempre o mesmo
 * identificador, e a chave primária impede a segunda linha.
 */
export async function idDaPassagem(contaId: IdConta, pedido: PedidoDePassagem): Promise<string> {
  const chave = JSON.stringify([contaId, pedido.conversaId, pedido.motivo, pedido.resumo])
  const resumo = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(chave))
  const hex = [...new Uint8Array(resumo)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `psg_${hex.slice(0, 32)}`
}

/** Texto curto de há quanto tempo: "5 min", "2 h", "1 dia", "3 dias". */
export function descreverEspera(ms: number): string {
  const minutos = Math.max(0, Math.floor(ms / 60_000))
  if (minutos < 60) return minutos <= 1 ? '1 min' : `${minutos} min`
  const horas = Math.floor(minutos / 60)
  if (horas < 24) return `${horas} h`
  const dias = Math.floor(horas / 24)
  return dias === 1 ? '1 dia' : `${dias} dias`
}

/** Nome que identifica a empresa nos avisos e na lista. */
export function nomeDaEmpresa(
  conversa: Pick<ConversaDaPassagem, 'nomeDoContato' | 'telefone'> | null,
  lead: Pick<LeadDaPassagem, 'nome'> | null,
): string {
  return lead?.nome?.trim() || conversa?.nomeDoContato?.trim() || conversa?.telefone || 'Contato'
}

export function repositorioDePassagens(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const daConversa = (conversaId: string) => eq(passagens.conversaId, conversaId)
  const comOUsuario = inArray(passagens.estado, [...COM_O_USUARIO])

  /** Marca um campo de horário se ainda estiver vazio. `true` só para quem marcou primeiro. */
  async function reservar(
    id: string,
    campo: 'leadAvisadoEm' | 'avisadoEm' | 'lembrete2hEm' | 'lembreteDiaSeguinteEm',
    agora: Instante,
    exigirAberta: boolean,
  ): Promise<boolean> {
    const condicoes: SQL[] = [eq(passagens.id, id), isNull(passagens[campo])]
    if (exigirAberta) condicoes.push(eq(passagens.estado, 'aberta'))
    const marcadas = await escopo
      .atualizar(passagens, { [campo]: agora, atualizadoEm: agora }, and(...condicoes) as SQL)
      .returning({ id: passagens.id })
    return marcadas.length > 0
  }

  /** Desfaz uma reserva que não chegou a enviar (só se ainda for a mesma marcação). */
  async function liberar(
    id: string,
    campo: 'leadAvisadoEm' | 'avisadoEm' | 'lembrete2hEm' | 'lembreteDiaSeguinteEm',
    marcadaEm: Instante,
  ): Promise<void> {
    await escopo.atualizar(
      passagens,
      { [campo]: null },
      and(eq(passagens.id, id), eq(passagens[campo], marcadaEm)) as SQL,
    )
  }

  /** Muda o estado das passagens com o usuário nesta conversa e devolve as que mudaram. */
  async function mudarEstado(
    conversaId: string,
    de: readonly EstadoDaPassagem[],
    para: Partial<Passagem>,
  ): Promise<Passagem[]> {
    const linhas = await escopo
      .atualizar(
        passagens,
        para,
        and(daConversa(conversaId), inArray(passagens.estado, [...de])) as SQL,
      )
      .returning()
    // A porta da camada de dados não carrega o tipo da tabela no `returning()`.
    return linhas as Passagem[]
  }

  const repositorio = {
    obter(id: string): Promise<Passagem | null> {
      return escopo.primeiro(passagens, eq(passagens.id, id))
    },

    /** Passagem aberta ou assumida da conversa (a mais recente), ou `null`. */
    async daConversa(conversaId: string): Promise<Passagem | null> {
      const [linha] = await escopo
        .selecionar(passagens, and(daConversa(conversaId), comOUsuario) as SQL)
        .orderBy(desc(passagens.criadoEm), desc(passagens.id))
        .limit(1)
      return linha ?? null
    },

    /**
     * Registra a passagem pedida pelo agente. A conversa já chega com `precisaDoUsuario = true` e
     * `falando = 'usuario'` (quem publica o evento é o módulo de conversas). Aguenta repetição: o mesmo pedido devolve a passagem já registrada, e uma
     * conversa com passagem aberta ou assumida não ganha outra. `null` se a conversa não é da conta.
     */
    async registrar(pedido: PedidoDePassagem, agora: Instante): Promise<PassagemRegistrada | null> {
      const id = await idDaPassagem(contaId, pedido)
      const repetida = await escopo.primeiro(passagens, eq(passagens.id, id))
      if (repetida) return { passagem: repetida, nova: false }

      const conversa = await escopo.primeiro(conversas, eq(conversas.id, pedido.conversaId))
      if (!conversa) return null

      const [emAndamento] = await escopo
        .selecionar(passagens, and(daConversa(pedido.conversaId), comOUsuario) as SQL)
        .orderBy(desc(passagens.criadoEm))
        .limit(1)
      if (emAndamento) return { passagem: emAndamento, nova: false }

      const inseridas = await escopo
        .inserir(passagens, {
          id,
          conversaId: pedido.conversaId,
          motivo: pedido.motivo,
          resumo: pedido.resumo.trim() || 'Sem resumo.',
          estado: 'aberta',
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      if (!inseridas.length) {
        // Outra entrega do mesmo evento gravou no meio do caminho.
        const outra = await escopo.primeiro(passagens, eq(passagens.id, id))
        return outra ? { passagem: outra, nova: false } : null
      }
      return { passagem: inseridas[0], nova: true }
    },

    /**
     * Grava o resumo da IA na passagem (tema 8, item 3), só se ainda não houver: uma vez por
     * passagem, mesmo com o evento repetido. `true` só para quem gravou.
     */
    async gravarResumoDoLead(id: string, resumo: string, agora: Instante): Promise<boolean> {
      const texto = resumo.trim()
      if (!texto) return false
      const gravadas = await escopo
        .atualizar(
          passagens,
          { resumoDoLead: texto, atualizadoEm: agora },
          and(eq(passagens.id, id), isNull(passagens.resumoDoLead)) as SQL,
        )
        .returning({ id: passagens.id })
      return gravadas.length > 0
    },

    /** Ficha e resumo de uma conversa da conta (painel da conversa). `null`: conversa de outra conta. */
    async fichaEResumo(conversaId: string): Promise<FichaEResumo | null> {
      const [item] = await repositorio.fichasEResumos([conversaId])
      return item ?? null
    },

    /**
     * Ficha e resumo de várias conversas da conta (cartões do funil), na ordem pedida. Conversa que
     * não é da conta fica de fora.
     */
    async fichasEResumos(conversaIds: readonly string[]): Promise<FichaEResumo[]> {
      const ids = [...new Set(conversaIds)]
      if (!ids.length) return []
      const listaDeConversas = await escopo.selecionar(conversas, inArray(conversas.id, ids))
      if (!listaDeConversas.length) return []
      const idsDosLeads = [
        ...new Set(listaDeConversas.map((c) => c.leadId).filter((id): id is string => !!id)),
      ]
      const listaDeLeads = idsDosLeads.length
        ? await escopo.selecionar(leads, inArray(leads.id, idsDosLeads))
        : []
      const porLead = new Map(listaDeLeads.map((l) => [l.id, l]))
      const comResumo = await escopo
        .selecionar(
          passagens,
          and(
            inArray(
              passagens.conversaId,
              listaDeConversas.map((c) => c.id),
            ),
            isNotNull(passagens.resumoDoLead),
          ) as SQL,
        )
        .orderBy(desc(passagens.criadoEm), desc(passagens.id))
      const resumoPorConversa = new Map<string, string>()
      for (const p of comResumo) {
        if (p.resumoDoLead && !resumoPorConversa.has(p.conversaId))
          resumoPorConversa.set(p.conversaId, p.resumoDoLead)
      }
      const porConversa = new Map(listaDeConversas.map((c) => [c.id, c]))
      return ids.flatMap((id) => {
        const conversa = porConversa.get(id)
        if (!conversa) return []
        const lead = conversa.leadId ? (porLead.get(conversa.leadId) ?? null) : null
        return [
          {
            conversaId: id,
            ficha: fichaDoLead(lead),
            resumoDoLead: resumoPorConversa.get(id) ?? null,
          },
        ]
      })
    },

    /** Conversa e lead da passagem, para montar os avisos. */
    async conversaELead(
      conversaId: string,
    ): Promise<{ conversa: ConversaDaPassagem; lead: LeadDaPassagem | null } | null> {
      const conversa = await escopo.primeiro(conversas, eq(conversas.id, conversaId))
      if (!conversa) return null
      const lead = conversa.leadId
        ? await escopo.primeiro(leads, eq(leads.id, conversa.leadId))
        : null
      return { conversa, lead }
    },

    /** A última mensagem de texto do lead na conversa (ou a transcrição do áudio), ou `null`. */
    async ultimaMensagemDoLead(conversaId: string): Promise<string | null> {
      const [linha] = await escopo
        .selecionar(
          mensagens,
          and(eq(mensagens.conversaId, conversaId), eq(mensagens.autor, 'lead')),
        )
        .orderBy(desc(mensagens.criadoEm), desc(mensagens.id))
        .limit(1)
      return linha ? (linha.transcricao ?? linha.texto ?? null) : null
    },

    /** Últimas mensagens da conversa, da mais antiga para a mais nova, como o agente lê. */
    async historico(conversaId: string, limite = 20): Promise<MensagemDoHistorico[]> {
      const linhas = await escopo
        .selecionar(mensagens, eq(mensagens.conversaId, conversaId))
        .orderBy(desc(mensagens.criadoEm), desc(mensagens.id))
        .limit(limite)
      return linhas.reverse().map((m) => ({
        id: m.id,
        autor: m.autor,
        tipo: m.tipo,
        texto: m.transcricao ?? m.texto,
        criadoEm: m.criadoEm,
      }))
    },

    /** Reserva o aviso ao lead (só um envio por passagem). `false`: já foi reservado ou enviado. */
    reservarAvisoAoLead: (id: string, agora: Instante) =>
      reservar(id, 'leadAvisadoEm', agora, true),
    liberarAvisoAoLead: (id: string, marcadaEm: Instante) =>
      liberar(id, 'leadAvisadoEm', marcadaEm),

    /** Reserva o aviso ao WhatsApp pessoal do usuário. `false`: já foi reservado ou enviado. */
    reservarAvisoAoUsuario: (id: string, agora: Instante) => reservar(id, 'avisadoEm', agora, true),
    liberarAvisoAoUsuario: (id: string, marcadaEm: Instante) => liberar(id, 'avisadoEm', marcadaEm),

    /**
     * Reserva um lembrete (só para passagem ainda aberta). O lembrete do dia seguinte também fecha o
     * de 2 horas, se ele não tiver saído: depois do lembrete do dia seguinte não há mais nenhum.
     */
    async reservarLembrete(id: string, lembrete: Lembrete, agora: Instante): Promise<boolean> {
      if (lembrete === 'lembrete_2h') return reservar(id, 'lembrete2hEm', agora, true)
      const reservado = await reservar(id, 'lembreteDiaSeguinteEm', agora, true)
      if (reservado) {
        await escopo.atualizar(
          passagens,
          { lembrete2hEm: agora },
          and(eq(passagens.id, id), isNull(passagens.lembrete2hEm)) as SQL,
        )
      }
      return reservado
    },
    liberarLembrete(id: string, lembrete: Lembrete, marcadaEm: Instante): Promise<void> {
      return liberar(
        id,
        lembrete === 'lembrete_2h' ? 'lembrete2hEm' : 'lembreteDiaSeguinteEm',
        marcadaEm,
      )
    },

    /**
     * Acerta a passagem com o estado da conversa, que é do módulo de conversas (T21): mensagem
     * humana zera `precisaDoUsuario` com `falando = 'usuario'` (assumida); o botão "devolver" põe
     * `falando = 'bot'` (devolvida); conversa encerrada (fechado, perdido, recusa) encerra a
     * passagem. Devolve a passagem como ficou (ou `null` se ela não existe).
     */
    async sincronizarComAConversa(passagemId: string, agora: Instante): Promise<Passagem | null> {
      const passagem = await escopo.primeiro(passagens, eq(passagens.id, passagemId))
      if (!passagem || !COM_O_USUARIO.includes(passagem.estado)) return passagem
      const conversa = await escopo.primeiro(conversas, eq(conversas.id, passagem.conversaId))
      const doId = eq(passagens.id, passagemId)
      let alteracao: Partial<Passagem> | null = null
      if (!conversa || conversa.encerradaEm !== null) {
        alteracao = { estado: 'encerrada', atualizadoEm: agora }
      } else if (conversa.falando === 'bot') {
        alteracao = { estado: 'devolvida', devolvidaEm: agora, atualizadoEm: agora }
      } else if (!conversa.precisaDoUsuario && passagem.estado === 'aberta') {
        alteracao = { estado: 'assumida', assumidaEm: agora, atualizadoEm: agora }
      }
      if (!alteracao) return passagem
      await escopo.atualizar(passagens, alteracao, doId)
      return escopo.primeiro(passagens, doId)
    },

    /**
     * O usuário assumiu a conversa (respondeu pela plataforma ou pelo aparelho, ou abriu a conversa).
     * A passagem aberta vira `assumida`, sai de "precisa de você agora" e não gera mais lembretes. O
     * bot continua calado. Devolve a passagem assumida, ou `null` se não havia passagem aberta.
     */
    async assumir(conversaId: string, agora: Instante): Promise<Passagem | null> {
      const [assumida] = await mudarEstado(conversaId, ['aberta'], {
        estado: 'assumida',
        assumidaEm: agora,
        atualizadoEm: agora,
      })
      await escopo.atualizar(
        conversas,
        { precisaDoUsuario: false, atualizadoEm: agora },
        and(eq(conversas.id, conversaId), eq(conversas.precisaDoUsuario, true)) as SQL,
      )
      return assumida ?? null
    },

    /**
     * O usuário devolveu a conversa ao bot (evento `passagem.devolvida`, publicado depois do
     * `devolverAoBot` das conversas, que põe o bot de volta). Encerra a passagem aberta ou assumida
     * como `devolvida`; não mexe na conversa. Aguenta repetição. Devolve a passagem devolvida, ou
     * `null` se não havia passagem com o usuário.
     */
    async devolver(conversaId: string, agora: Instante): Promise<Passagem | null> {
      const [devolvida] = await mudarEstado(conversaId, COM_O_USUARIO, {
        estado: 'devolvida',
        devolvidaEm: agora,
        atualizadoEm: agora,
      })
      return devolvida ?? null
    },

    /**
     * A conversa terminou (fechado, perdido ou recusa) com a passagem ainda com o usuário: a
     * passagem vira `encerrada` e sai da lista. Não mexe em quem fala nem no estágio da conversa.
     */
    async encerrar(conversaId: string, agora: Instante): Promise<Passagem | null> {
      const [encerrada] = await mudarEstado(conversaId, COM_O_USUARIO, {
        estado: 'encerrada',
        atualizadoEm: agora,
      })
      await escopo.atualizar(
        conversas,
        { precisaDoUsuario: false, atualizadoEm: agora },
        and(eq(conversas.id, conversaId), eq(conversas.precisaDoUsuario, true)) as SQL,
      )
      return encerrada ?? null
    },

    /**
     * "Precisa de você agora": passagens abertas da conta cuja conversa ainda espera o usuário
     * (`precisaDoUsuario` e `falando = 'usuario'`), a mais antiga primeiro. Com `responsavelId`,
     * só as das conversas dele (RF2), filtradas antes do limite.
     */
    async listarPendentes(
      agora: Instante,
      limite = 50,
      responsavelId?: IdUsuarioDaConta,
    ): Promise<PassagemPendente[]> {
      const abertas = await escopo
        .selecionar(
          passagens,
          and(
            eq(passagens.estado, 'aberta'),
            responsavelId
              ? inArray(
                  passagens.conversaId,
                  escopo.selecionarCampos(
                    { id: conversas.id },
                    conversas,
                    eq(conversas.responsavelId, responsavelId),
                  ),
                )
              : undefined,
          ) as SQL,
        )
        .orderBy(asc(passagens.criadoEm), asc(passagens.id))
        .limit(limite)
      if (!abertas.length) return []

      const idsDasConversas = [...new Set(abertas.map((p) => p.conversaId))]
      const listaDeConversas = await escopo.selecionar(
        conversas,
        inArray(conversas.id, idsDasConversas),
      )
      const porConversa = new Map(listaDeConversas.map((c) => [c.id, c]))
      const idsDosLeads = [
        ...new Set(listaDeConversas.map((c) => c.leadId).filter((id): id is string => !!id)),
      ]
      const listaDeLeads = idsDosLeads.length
        ? await escopo.selecionar(leads, inArray(leads.id, idsDosLeads))
        : []
      const porLead = new Map(listaDeLeads.map((l) => [l.id, l]))

      // A conversa manda: mensagem humana, devolução ou encerramento já tiram da lista, mesmo antes
      // de a rotina acertar o estado da passagem.
      const comOUsuarioAgora = abertas.filter((p) => {
        const conversa = porConversa.get(p.conversaId)
        return (
          !!conversa &&
          conversa.precisaDoUsuario &&
          conversa.falando === 'usuario' &&
          conversa.encerradaEm === null
        )
      })
      return comOUsuarioAgora.map((p) => {
        const conversa = porConversa.get(p.conversaId) ?? null
        const lead = conversa?.leadId ? (porLead.get(conversa.leadId) ?? null) : null
        return {
          passagemId: p.id,
          conversaId: p.conversaId,
          vendedorId: conversa?.vendedorId ?? contaId,
          empresa: nomeDaEmpresa(conversa, lead),
          motivo: p.motivo,
          resumo: p.resumo,
          criadoEm: p.criadoEm,
          esperandoHaMs: Math.max(0, agora - p.criadoEm),
          avisoEnviado: p.avisadoEm !== null,
        }
      })
    },

    /** Quantas passagens a conta tem em "precisa de você agora" (mesmo critério da lista). */
    async contarPendentes(): Promise<number> {
      return (await repositorio.listarPendentes(0, LIMITE_DA_CONTAGEM)).length
    },
  }
  return repositorio
}

export type RepositorioDePassagens = ReturnType<typeof repositorioDePassagens>

/**
 * Passagens abertas, de todas as contas, com algum lembrete ainda por enviar. Só para a rotina de
 * lembretes do motor. A mais antiga primeiro.
 */
export async function passagensComLembretePendente(
  d1: D1Database,
  limite = 200,
): Promise<Passagem[]> {
  return entreContas(d1, 'rotina de lembretes de passagem: passagens abertas de todas as contas')
    .selecionar(
      passagens,
      and(
        eq(passagens.estado, 'aberta'),
        or(isNull(passagens.lembrete2hEm), isNull(passagens.lembreteDiaSeguinteEm)),
      ) as SQL,
    )
    .orderBy(asc(passagens.criadoEm), asc(passagens.id))
    .limit(limite)
}
