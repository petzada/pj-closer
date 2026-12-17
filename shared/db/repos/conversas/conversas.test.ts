import { DURACAO_DA_RESERVA_FECHADA_MS } from '../../../regras/reserva'
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { daConta, global } from '../../dono'
import {
  cnpjsSuprimidos,
  conexoes,
  conversas,
  eventosDeSaude,
  leads,
  mensagens,
  reservas,
} from '../../esquema'
import { testarIsolamento } from '../../testes/isolamento'
import {
  repositorioDeBloqueios,
  repositorioDeReservas,
  telefoneDeComparacao,
} from '../protecao/protecao'
import {
  botPodeResponder,
  cursorDaCaixa,
  encerradaPorRecusa,
  ErroDasAnotacoes,
  estaNoFunil,
  postaNoFluxo,
  previaDaMensagem,
  repositorioDeConversas,
  TAMANHO_MAXIMO_DAS_ANOTACOES,
} from './conversas'
import { enviarMensagemDoUsuario, ErroDoEnvioDoUsuario } from './envio'
import {
  abordar,
  celularNovo,
  prepararCenario,
  provedorSimulado,
  T0,
  TEXTO_DA_ABORDAGEM,
} from './testes/apoio'

const reservaDe = async (d1: D1Database, telefone: string) =>
  global(d1).primeiro(reservas, eq(reservas.telefone, telefoneDeComparacao(telefone)))

describe('abordagem (usada pela campanha)', () => {
  it('a observação da planilha importada vira a anotação da conversa que nasce', async () => {
    const cenario = await prepararCenario()
    await daConta(cenario.d1, cenario.contaId).atualizar(
      leads,
      { observacaoDaPlanilha: '  Cliente antigo, prefere falar de manhã. ' },
      eq(leads.id, cenario.lead.id),
    )
    const aberta = await repositorioDeConversas(cenario.d1, cenario.contaId).abrirConversaDoBot(
      { leadId: cenario.lead.id, campanhaId: null, telefone: cenario.lead.telefone },
      T0,
    )
    expect(aberta.anotacoes).toBe('Cliente antigo, prefere falar de manhã.')
  })

  it('abre a conversa em "na fila" e a abordagem confirmada passa a "abordado"', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const dados = {
      leadId: cenario.lead.id,
      campanhaId: null,
      telefone: cenario.lead.telefone,
      nomeDoContato: cenario.lead.nome,
    }
    const aberta = await repo.abrirConversaDoBot(dados, T0)
    expect(aberta).toMatchObject({ origem: 'bot', estagio: 'na_fila', falando: 'bot' })
    // idempotente
    expect((await repo.abrirConversaDoBot(dados, T0 + 1)).id).toBe(aberta.id)
    // ainda não aparece na caixa de entrada
    expect(await repo.listar()).toEqual([])
    expect(aberta.anotacoes).toBe('')

    const { mensagem } = await repo.prepararEnvio(
      aberta.id,
      { autor: 'bot', texto: TEXTO_DA_ABORDAGEM, iniciadaPeloBot: true },
      T0,
    )
    expect(mensagem.estado).toBe('pendente')
    await repo.confirmarEnvio(mensagem.id, 'ID-1', T0 + 5)
    await repo.confirmarEnvio(mensagem.id, 'ID-1', T0 + 6) // repetir não conta duas vezes

    const depois = await repo.obter(aberta.id)
    expect(depois).toMatchObject({
      estagio: 'abordado',
      abordadoEm: T0 + 5,
      mensagensDoBot: 1,
      // horário do envio no segundo, a precisão do WhatsApp
      ultimaMensagemEm: T0,
    })
    expect(botPodeResponder(depois!)).toBe(true)
    expect(await repo.mensagemPeloIdProvedor('ID-1')).toMatchObject({
      estado: 'enviada',
      iniciadaPeloBot: true,
    })
    const [lead] = await daConta(cenario.d1, cenario.contaId).selecionar(
      leads,
      eq(leads.id, cenario.lead.id),
    )
    expect(lead.abordadoEm).toBe(T0 + 5)
  })

  it('conversa externa do mesmo telefone vira conversa do bot ao abordar', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const externa = await repo.abrirConversaExterna(
      { telefone: cenario.lead.telefone, jid: null, nome: 'Zé' },
      T0,
    )
    expect(externa).toMatchObject({ origem: 'externa', estagio: null, falando: 'usuario' })
    const daBot = await abordar(cenario)
    expect(daBot.id).toBe(externa.id)
    expect(daBot).toMatchObject({ origem: 'bot', estagio: 'abordado', falando: 'bot' })
  })
})

describe('conversa com o próprio número conectado', () => {
  it('não aparece em "Outras conversas", na caixa nem na contagem (gravada antes da correção)', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const [conexao] = await daConta(cenario.d1, cenario.contaId).selecionar(conexoes)
    // conta antiga: o número conectado veio sem o nono dígito e a conversa grava com ele
    const semNono = `${conexao.numero!.slice(0, 4)}${conexao.numero!.slice(5)}`
    await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { numero: semNono })
    const propria = await repo.abrirConversaExterna(
      { telefone: conexao.numero, jid: `${semNono}@s.whatsapp.net`, nome: null },
      T0,
    )
    await repo.registrarHumanaDoAparelho(
      propria.id,
      { idProvedor: 'SYNC-1', tipo: 'outro', texto: '[unknown]', midia: null, horarioProvedor: T0 },
      T0,
    )
    await daConta(cenario.d1, cenario.contaId).atualizar(
      conversas,
      { precisaDoUsuario: true },
      eq(conversas.id, propria.id),
    )
    const externa = await repo.abrirConversaExterna(
      { telefone: celularNovo(), jid: null, nome: 'Fulano' },
      T0,
    )
    await repo.registrarRecebida(
      externa.id,
      { idProvedor: 'EXT-1', tipo: 'texto', texto: 'oi', midia: null, horarioProvedor: T0 + 1 },
      T0 + 1,
    )

    expect((await repo.naoAbordados()).map((c) => c.id)).toEqual([externa.id])
    expect((await repo.listar()).map((c) => c.id)).toEqual([externa.id])
    expect(await repo.contarPrecisaDeVoce()).toBe(0)
    // sem número conectado, nada é escondido
    await daConta(cenario.d1, cenario.contaId).atualizar(conexoes, { numero: null })
    expect((await repo.naoAbordados()).map((c) => c.id).sort()).toEqual(
      [externa.id, propria.id].sort(),
    )
  })
})

describe('caixa de entrada e funil', () => {
  it('lista pela última mensagem, filtra por estágio e origem e conta "precisa de você"', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const doBot = await abordar(cenario)
    const externa = await repo.abrirConversaExterna(
      { telefone: celularNovo(), jid: null, nome: 'Fulano' },
      T0,
    )
    await repo.registrarRecebida(
      externa.id,
      {
        idProvedor: 'EXT-1',
        tipo: 'texto',
        texto: 'quem é?',
        midia: null,
        horarioProvedor: T0 + 60_000,
      },
      T0 + 60_000,
    )

    expect((await repo.listar()).map((c) => c.id)).toEqual([externa.id, doBot.id])
    expect((await repo.listar({ estagio: 'abordado' })).map((c) => c.id)).toEqual([doBot.id])
    expect((await repo.naoAbordados()).map((c) => c.id)).toEqual([externa.id])
    expect((await repo.listar({ antesDe: T0 + 60_000 })).map((c) => c.id)).toEqual([doBot.id])
    expect(await repo.contarPorEstagio()).toEqual({ abordado: 1 })

    const lida = (await repo.listar({ origem: 'externa' }))[0]
    expect(lida).toMatchObject({ naoLidas: 1, ultimaMensagemPrevia: 'quem é?' })
    await repo.marcarLida(externa.id)
    expect((await repo.obter(externa.id))?.naoLidas).toBe(0)

    expect(await repo.contarPrecisaDeVoce()).toBe(0)
    expect(await repo.passarAoUsuario(doBot.id, 'interesse', T0 + 2)).toBe(true)
    expect(await repo.passarAoUsuario(doBot.id, 'interesse', T0 + 3)).toBe(false)
    expect(await repo.contarPrecisaDeVoce()).toBe(1)
    expect(await repo.obter(doBot.id)).toMatchObject({
      estagio: 'interessado',
      interessadoEm: T0 + 2,
      falando: 'usuario',
    })
    expect((await repo.listar({ precisaDoUsuario: true })).map((c) => c.id)).toEqual([doBot.id])

    // devolver ao bot só vale para conversa do bot
    expect(await repo.devolverAoBot(externa.id, T0 + 4)).toBeNull()
    expect(await repo.devolverAoBot(doBot.id, T0 + 4)).toMatchObject({
      falando: 'bot',
      precisaDoUsuario: false,
    })
  })

  it('fechado guarda o valor e tira o lead da busca de todos por 30 dias; perdido mantém a reserva até o 7º dia', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    await expect(repo.marcarFechado(conversa.id, -5, T0)).rejects.toThrow()
    expect(await repo.marcarFechado(conversa.id, 150_000, T0 + 1)).toMatchObject({
      estagio: 'fechado',
      valorDaVendaCentavos: 150_000,
      motivoDoEncerramento: 'fechado',
      encerradaEm: T0 + 1,
    })
    expect(await reservaDe(cenario.d1, cenario.lead.telefone)).toMatchObject({
      estado: 'fechada',
      expiraEm: T0 + 1 + DURACAO_DA_RESERVA_FECHADA_MS,
    })

    const outro = await prepararCenario()
    const conversaPerdida = await abordar(outro)
    expect(
      await repositorioDeConversas(outro.d1, outro.contaId).marcarPerdido(conversaPerdida.id, T0),
    ).toMatchObject({ estagio: 'perdido', motivoDoEncerramento: 'perdido' })
    // A reserva vale os 7 dias completos da abordagem, mesmo com o lead perdido.
    expect(await reservaDe(outro.d1, outro.lead.telefone)).toMatchObject({
      estado: 'ativa',
      expiraEm: T0 + 7 * 24 * 60 * 60 * 1000,
    })
  })

  it('recusa encerra, bloqueia o número no formato de comparação, registra uma recusa e mantém a reserva até o 7º dia', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    await repo.encerrarPorRecusa(conversa.id, null, T0 + 1, { bloquearParaTodos: true })
    await repo.encerrarPorRecusa(conversa.id, null, T0 + 2, { bloquearParaTodos: true })
    expect(await repo.obter(conversa.id)).toMatchObject({
      encerradaEm: T0 + 1,
      motivoDoEncerramento: 'recusa',
    })
    // sem o nono dígito, como o WhatsApp às vezes manda
    const semNono = cenario.lead.telefone.slice(0, 4) + cenario.lead.telefone.slice(5)
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(semNono)).toBe(true)
    // A reserva vale os 7 dias completos da abordagem, mesmo com a recusa.
    expect(await reservaDe(cenario.d1, cenario.lead.telefone)).toMatchObject({
      estado: 'ativa',
      expiraEm: T0 + 7 * 24 * 60 * 60 * 1000,
    })
  })

  it('qualificação: grava as respostas e só a primeira data em que o lead passou', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    const parcial = [
      { resposta: 'Sim, temos 12 pessoas', veredito: 'passou' as const },
      { resposta: null, veredito: 'pendente' as const },
    ]
    expect(await repo.registrarQualificacao(conversa.id, parcial, false, T0 + 1)).toBe(true)
    expect(await repo.obter(conversa.id)).toMatchObject({
      qualificacao: parcial,
      qualificadoEm: null,
    })
    const completa = [parcial[0]!, { resposta: 'Em março', veredito: 'passou' as const }]
    await repo.registrarQualificacao(conversa.id, completa, true, T0 + 2)
    // O mesmo aviso de novo (entrega repetida) não move a data.
    await repo.registrarQualificacao(conversa.id, completa, true, T0 + 3)
    // O aviso antigo, reentregue depois, não apaga a resposta mais nova.
    expect(await repo.registrarQualificacao(conversa.id, parcial, false, T0 + 4)).toBe(false)
    expect(await repo.obter(conversa.id)).toMatchObject({
      qualificacao: completa,
      qualificadoEm: T0 + 2,
    })
  })

  it('fora do critério encerra com motivo próprio, sem bloqueio nem recusa na saúde, e solta a reserva no fim dos 7 dias', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    expect(await repo.encerrarForaDoCriterio(conversa.id, T0 + 1)).toBe(true)
    expect(await repo.encerrarForaDoCriterio(conversa.id, T0 + 2)).toBe(false)
    const encerrada = await repo.obter(conversa.id)
    expect(encerrada).toMatchObject({
      encerradaEm: T0 + 1,
      motivoDoEncerramento: 'fora_do_criterio',
      precisaDoUsuario: false,
    })
    expect(encerradaPorRecusa(encerrada!)).toBe(false)
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
      false,
    )
    const saude = await daConta(cenario.d1, cenario.contaId).selecionar(
      eventosDeSaude,
      eq(eventosDeSaude.conversaId, conversa.id),
    )
    expect(saude.filter((evento) => evento.tipo === 'recusa')).toEqual([])
    // A reserva sai como na recusa: vale até o fim dos 7 dias da abordagem.
    expect(await reservaDe(cenario.d1, cenario.lead.telefone)).toMatchObject({
      estado: 'ativa',
      expiraEm: T0 + 7 * 24 * 60 * 60 * 1000,
    })
    // A empresa excluída depois também leva a conversa fora do critério para `excluida`.
    const excluidas = await repo.encerrarPorExclusao(
      { telefone: cenario.lead.telefone, leadIds: [cenario.lead.id] },
      T0 + 3,
    )
    expect(excluidas.map((c) => [c.id, c.motivoDoEncerramento, c.encerradaEm])).toEqual([
      [conversa.id, 'excluida', T0 + 1],
    ])
  })

  it('a prévia marca áudio e imagem e corta textos longos', () => {
    expect(previaDaMensagem('audio', null)).toBe('[áudio]')
    expect(previaDaMensagem('imagem', 'olha')).toBe('[imagem] olha')
    expect(previaDaMensagem('texto', 'a'.repeat(500))).toHaveLength(140)
  })
})

describe('recusa com CNPJ: supressão (R5.4)', () => {
  /** CNPJ novo a cada chamada (a lista de supressão é global entre os testes). */
  const cnpjNovo = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

  async function comLead(
    cenario: Awaited<ReturnType<typeof prepararCenario>>,
    dados: { origem: 'google' | 'receita'; cnpj: string | null },
  ) {
    await daConta(cenario.d1, cenario.contaId).atualizar(
      leads,
      dados,
      eq(leads.id, cenario.lead.id),
    )
  }

  const supressaoDe = (d1: D1Database, cnpj: string) =>
    global(d1).primeiro(cnpjsSuprimidos, eq(cnpjsSuprimidos.cnpj, cnpj))
  const totalDeSuprimidos = (d1: D1Database) => global(d1).contar(cnpjsSuprimidos)

  it('lead da Receita que recusa: bloqueia o telefone e suprime o CNPJ; repetir não duplica', async () => {
    const cenario = await prepararCenario()
    const cnpj = cnpjNovo()
    await comLead(cenario, { origem: 'receita', cnpj })
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)

    await repo.encerrarPorRecusa(conversa.id, null, T0 + 1, { bloquearParaTodos: true })
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(true)
    expect(await supressaoDe(cenario.d1, cnpj)).toEqual({
      cnpj,
      motivo: 'pedido_de_parar',
      criadoEm: T0 + 1,
    })

    // O aviso repetido (entrega "pelo menos uma vez") não falha nem muda a primeira supressão.
    const total = await totalDeSuprimidos(cenario.d1)
    await repo.encerrarPorRecusa(conversa.id, null, T0 + 2, { bloquearParaTodos: true })
    expect(await totalDeSuprimidos(cenario.d1)).toBe(total)
    expect((await supressaoDe(cenario.d1, cnpj))?.criadoEm).toBe(T0 + 1)
  })

  it('lead do Google sem CNPJ: bloqueia o telefone e não suprime nada', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    const antes = await totalDeSuprimidos(cenario.d1)

    await repo.encerrarPorRecusa(conversa.id, null, T0 + 1, { bloquearParaTodos: true })
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(true)
    expect(await totalDeSuprimidos(cenario.d1)).toBe(antes)
  })

  it('lead do Google enriquecido com CNPJ também suprime o CNPJ', async () => {
    const cenario = await prepararCenario()
    const cnpj = cnpjNovo()
    await comLead(cenario, { origem: 'google', cnpj })
    const conversa = await abordar(cenario)
    await repositorioDeConversas(cenario.d1, cenario.contaId).encerrarPorRecusa(
      conversa.id,
      null,
      T0 + 1,
      { bloquearParaTodos: true },
    )
    expect((await supressaoDe(cenario.d1, cnpj))?.motivo).toBe('pedido_de_parar')
  })

  it('telefone já bloqueado por outra conta: o CNPJ é suprimido do mesmo jeito', async () => {
    const cenario = await prepararCenario()
    const cnpj = cnpjNovo()
    await comLead(cenario, { origem: 'receita', cnpj })
    await repositorioDeBloqueios(cenario.d1).bloquear(cenario.lead.telefone, 'recusa', null, T0)
    const conversa = await abordar(cenario)
    await repositorioDeConversas(cenario.d1, cenario.contaId).encerrarPorRecusa(
      conversa.id,
      null,
      T0 + 1,
      { bloquearParaTodos: true },
    )
    expect(await supressaoDe(cenario.d1, cnpj)).not.toBeNull()
  })

  it('pedido de parar sem bloqueio global (regra fixa): o telefone fica só na conta, o CNPJ é suprimido', async () => {
    const cenario = await prepararCenario()
    const cnpj = cnpjNovo()
    await comLead(cenario, { origem: 'receita', cnpj })
    const conversa = await abordar(cenario)
    await repositorioDeConversas(cenario.d1, cenario.contaId).encerrarPorRecusa(
      conversa.id,
      null,
      T0 + 1,
      { bloquearParaTodos: false, explicita: true },
    )
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
      false,
    )
    expect((await supressaoDe(cenario.d1, cnpj))?.motivo).toBe('pedido_de_parar')
  })

  it('recusa sem bloqueio e não explícita ("já temos fornecedor") não suprime o CNPJ', async () => {
    const cenario = await prepararCenario()
    const cnpj = cnpjNovo()
    await comLead(cenario, { origem: 'receita', cnpj })
    const conversa = await abordar(cenario)
    await repositorioDeConversas(cenario.d1, cenario.contaId).encerrarPorRecusa(
      conversa.id,
      null,
      T0 + 1,
      { bloquearParaTodos: false, explicita: false },
    )
    expect(await supressaoDe(cenario.d1, cnpj)).toBeNull()
  })
})

describe('envio pela caixa de entrada', () => {
  it('assume a conversa, envia pelo número e grava o identificador', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    const provedor = provedorSimulado()

    const enviada = await enviarMensagemDoUsuario(
      cenario.d1,
      provedor,
      cenario.contaId,
      { conversaId: conversa.id, texto: 'Oi, aqui é o Marcio!' },
      T0 + 10,
    )
    expect(enviada).toMatchObject({ autor: 'usuario_plataforma', estado: 'enviada' })
    expect(provedor.textos).toEqual([
      {
        instancia: cenario.instancia,
        para: { telefone: conversa.telefone },
        texto: 'Oi, aqui é o Marcio!',
      },
    ])
    expect(await repo.obter(conversa.id)).toMatchObject({ falando: 'usuario', mensagensDoBot: 1 })

    provedor.falharEnvios(1)
    await expect(
      enviarMensagemDoUsuario(
        cenario.d1,
        provedor,
        cenario.contaId,
        { conversaId: conversa.id, texto: 'de novo' },
        T0 + 20,
      ),
    ).rejects.toBeInstanceOf(ErroDoEnvioDoUsuario)
    const falhas = (await repo.mensagensDaConversa(conversa.id)).filter(
      (m) => m.estado === 'falhou',
    )
    expect(falhas).toHaveLength(1)
  })
})

describe('contexto das conversas (TS3)', () => {
  it('o histórico do agente vai inteiro, sem o limite da tela, e só com o que saiu ou chegou', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    const escopo = daConta(cenario.d1, cenario.contaId)
    const [primeira, ...demais] = Array.from({ length: 505 }, (_, i) =>
      escopo.inserir(mensagens, {
        id: `H-${i}`,
        conversaId: conversa.id,
        autor: 'lead',
        tipo: 'texto',
        estado: 'recebida',
        texto: `m${i}`,
        idProvedor: `H-${i}`,
        horarioProvedor: T0 + i + 1,
        criadoEm: T0 + i + 1,
      }),
    )
    await escopo.lote([primeira, ...demais])
    await repo.prepararEnvio(conversa.id, { autor: 'bot', texto: 'pendente' }, T0 + 999)
    const historico = await repo.historico(conversa.id)
    expect(historico).toHaveLength(506)
    expect(historico[0].texto).toBe(TEXTO_DA_ABORDAGEM)
    expect(historico.at(-1)?.texto).toBe('m504')
    expect(await repo.mensagensDaConversa(conversa.id)).toHaveLength(500)
  })

  it('retomada e encerramento por silêncio pelo repositório', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    await repo.registrarRetomada(conversa.id, T0 + 1)
    await repo.registrarRetomada(conversa.id, T0 + 2)
    expect((await repo.obter(conversa.id))?.retomadas).toBe(2)
    expect(await repo.encerrarSemResposta(conversa.id, T0 + 3)).toBe(true)
    expect(await repo.encerrarSemResposta(conversa.id, T0 + 4)).toBe(false)
    expect(await repo.obter(conversa.id)).toMatchObject({
      encerradaEm: T0 + 3,
      motivoDoEncerramento: 'sem_resposta',
    })
  })

  it('não encerra por silêncio quem respondeu', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    await repo.registrarRespostaDoLead(conversa, T0 + 1, null, T0 + 1)
    expect(await repo.encerrarSemResposta(conversa.id, T0 + 2)).toBe(false)
  })

  it('lead volta depois do silêncio: reabre e a reserva volta a segurar', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    await repo.encerrarSemResposta(conversa.id, T0 + 1)
    await repositorioDeReservas(cenario.d1).liberar(cenario.lead.telefone, cenario.contaId)

    const reaberta = await repo.reabrirAposSilencio(conversa.id, T0 + 2)
    expect(reaberta).toMatchObject({ encerradaEm: null, motivoDoEncerramento: null })
    expect(botPodeResponder(reaberta!)).toBe(true)
    expect(await reservaDe(cenario.d1, cenario.lead.telefone)).toMatchObject({
      reservadaPor: cenario.contaId,
      estado: 'em_conversa',
    })
    // idempotente; recusa não é reaberta por aqui
    expect(await repo.reabrirAposSilencio(conversa.id, T0 + 3)).toBeNull()
  })

  it('lead que recusou volta: desbloqueia só o bloqueio desta conta e reabre', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    await repo.encerrarPorRecusa(conversa.id, null, T0 + 1, { bloquearParaTodos: true })
    expect(await repo.reabrirAposSilencio(conversa.id, T0 + 2)).toBeNull()

    const reaberta = await repo.reabrirAposRecusa(conversa.id, T0 + 3)
    expect(reaberta).toMatchObject({ encerradaEm: null, motivoDoEncerramento: null })
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(
      false,
    )
    expect(await reservaDe(cenario.d1, cenario.lead.telefone)).toMatchObject({
      reservadaPor: cenario.contaId,
      estado: 'em_conversa',
    })
  })

  it('bloqueio gerado por outra conta não é desfeito: a conversa segue encerrada', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    await repositorioDeBloqueios(cenario.d1).bloquear(cenario.lead.telefone, 'recusa', null, T0)
    await repo.encerrarPorRecusa(conversa.id, null, T0 + 1, { bloquearParaTodos: true })
    expect(await repo.reabrirAposRecusa(conversa.id, T0 + 2)).toBeNull()
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(cenario.lead.telefone)).toBe(true)
    expect((await repo.obter(conversa.id))?.motivoDoEncerramento).toBe('recusa')
  })

  it('uma conversa por empresa: só conta quem foi abordado, tem mensagem ou foi encerrado', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    expect(await repo.jaTemConversa(cenario.lead.telefone)).toBe(false)
    await repo.abrirConversaDoBot(
      { leadId: cenario.lead.id, campanhaId: null, telefone: cenario.lead.telefone },
      T0,
    )
    // aberta para uma abordagem que ainda não saiu
    expect(await repo.jaTemConversa(cenario.lead.telefone)).toBe(false)
    await abordar(cenario)
    expect(await repo.jaTemConversa(cenario.lead.telefone)).toBe(true)

    const escreveu = celularNovo()
    await repo.abrirConversaExterna({ telefone: escreveu, jid: null }, T0)
    expect(await repo.jaTemConversa(escreveu)).toBe(false)
    const externa = await repo.obterPorContato({ telefone: escreveu, jid: null })
    await repo.registrarRecebida(
      externa!.id,
      { idProvedor: 'EXT-1', tipo: 'texto', texto: 'oi', midia: null, horarioProvedor: T0 },
      T0,
    )
    expect(await repo.jaTemConversa(escreveu)).toBe(true)
  })

  it('contarMarcos conta pelos horários, sem as conversas fora do fluxo, com e sem "desde"', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario) // abordado em T0
    await repo.registrarRespostaDoLead(conversa, T0 + 10, null, T0 + 10)
    await repo.passarAoUsuario(conversa.id, 'interesse', T0 + 20)
    await repo.marcarFechado(conversa.id, 90_000, T0 + 30)
    // conversa externa não conta
    await repo.abrirConversaExterna({ telefone: celularNovo(), jid: null }, T0)

    expect(await repo.contarMarcos(null)).toEqual({
      abordados: 1,
      responderam: 1,
      interessados: 1,
      fechados: 1,
    })
    expect(await repo.contarMarcos(T0 + 15)).toEqual({
      abordados: 0,
      responderam: 0,
      interessados: 1,
      fechados: 1,
    })
    expect(await repo.contarMarcos(T0 + 100)).toEqual({
      abordados: 0,
      responderam: 0,
      interessados: 0,
      fechados: 0,
    })
  })

  it('contarMarcos não conta as conversas de outra conta', async () => {
    const a = await prepararCenario()
    const b = await prepararCenario()
    await abordar(a)
    expect(await repositorioDeConversas(b.d1, b.contaId).contarMarcos(null)).toEqual({
      abordados: 0,
      responderam: 0,
      interessados: 0,
      fechados: 0,
    })
    expect((await repositorioDeConversas(a.d1, a.contaId).contarMarcos(null)).abordados).toBe(1)
  })

  it('anotações: lê, salva, apaga e recusa texto longo demais', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await abordar(cenario)
    expect(await repo.lerAnotacoes(conversa.id)).toBe('')
    expect(
      await repo.salvarAnotacoes(conversa.id, '  Combinei R$ 750.\r\nPrefere manhã. ', T0),
    ).toBe(true)
    expect(await repo.lerAnotacoes(conversa.id)).toBe('Combinei R$ 750.\nPrefere manhã.')
    await expect(
      repo.salvarAnotacoes(conversa.id, 'a'.repeat(TAMANHO_MAXIMO_DAS_ANOTACOES + 1), T0),
    ).rejects.toBeInstanceOf(ErroDasAnotacoes)
    expect(await repo.salvarAnotacoes(conversa.id, '', T0)).toBe(true)
    expect(await repo.lerAnotacoes(conversa.id)).toBe('')
    expect(await repo.lerAnotacoes('nao-existe')).toBeNull()
    expect(await repo.salvarAnotacoes('nao-existe', 'x', T0)).toBe(false)
  })
})

describe('conversa de quem o bot não abordou, posta no fluxo (TS4a)', () => {
  async function externaComMensagem(
    cenario: Awaited<ReturnType<typeof prepararCenario>>,
    horario = T0 + 60_000,
  ) {
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const telefone = celularNovo()
    const externa = await repo.abrirConversaExterna({ telefone, jid: null, nome: 'Dona Ana' }, T0)
    await repo.registrarRecebida(
      externa.id,
      {
        idProvedor: `EXT-${crypto.randomUUID()}`,
        tipo: 'texto',
        texto: 'vocês fazem site?',
        midia: null,
        horarioProvedor: horario,
      },
      horario,
    )
    return { repo, telefone, externa: (await repo.obter(externa.id))! }
  }

  it('começa sem automação e fora do funil; no fluxo entra em "respondeu" com o usuário falando', async () => {
    const cenario = await prepararCenario()
    const doBot = await abordar(cenario)
    const { repo, telefone, externa } = await externaComMensagem(cenario)

    expect(externa).toMatchObject({ origem: 'externa', estagio: null, falando: 'usuario' })
    expect(estaNoFunil(externa)).toBe(false)
    expect(botPodeResponder({ ...externa, falando: 'bot' })).toBe(false)
    expect((await repo.listar({ noFunil: true })).map((c) => c.id)).toEqual([doBot.id])
    expect((await repo.listar({ noFunil: false })).map((c) => c.id)).toEqual([externa.id])
    expect(await reservaDe(cenario.d1, telefone)).toBeNull()

    const posta = await repo.colocarNoFluxo(externa.id, T0 + 70_000)
    expect(posta).toMatchObject({
      origem: 'externa',
      estagio: 'respondeu',
      falando: 'usuario',
      abordadoEm: null,
    })
    expect(postaNoFluxo(posta!)).toBe(true)
    expect(estaNoFunil(posta!)).toBe(true)
    // o bot continua calado até a conversa ser devolvida
    expect(botPodeResponder(posta!)).toBe(false)
    // a empresa fica reservada para a conta, como as demais
    expect(await reservaDe(cenario.d1, telefone)).toMatchObject({
      reservadaPor: cenario.contaId,
      estado: 'em_conversa',
    })
    // caixa de entrada e quadro passam a mostrá-la; "Outras conversas", não
    expect((await repo.listar({ noFunil: true })).map((c) => c.id)).toEqual([externa.id, doBot.id])
    expect(await repo.naoAbordados()).toEqual([])
    expect((await repo.listar({ estagio: 'respondeu' })).map((c) => c.id)).toEqual([externa.id])
    expect(await repo.contarPorEstagio()).toEqual({ abordado: 1, respondeu: 1 })

    // repetir, ou tentar em conversa do bot, não faz nada
    expect(await repo.colocarNoFluxo(externa.id, T0 + 71_000)).toBeNull()
    expect(await repo.colocarNoFluxo(doBot.id, T0 + 71_000)).toBeNull()
    expect((await repo.obter(doBot.id))?.estagio).toBe('abordado')
  })

  it('devolvida ao bot, ele passa a atender; fechado e perdido valem como nas demais', async () => {
    const cenario = await prepararCenario()
    const { repo, telefone, externa } = await externaComMensagem(cenario)
    // fora do fluxo não dá para devolver
    expect(await repo.devolverAoBot(externa.id, T0 + 65_000)).toBeNull()

    await repo.colocarNoFluxo(externa.id, T0 + 70_000)
    const devolvida = await repo.devolverAoBot(externa.id, T0 + 80_000)
    expect(devolvida).toMatchObject({ falando: 'bot', origem: 'externa' })
    expect(botPodeResponder(devolvida!)).toBe(true)

    // pedido para parar: lista de bloqueio, do mesmo jeito
    const encerrada = await repo.encerrarPorRecusa(externa.id, null, T0 + 90_000, {
      bloquearParaTodos: true,
    })
    expect(encerradaPorRecusa(encerrada!)).toBe(true)
    expect(botPodeResponder(encerrada!)).toBe(false)
    expect(await repositorioDeBloqueios(cenario.d1).estaBloqueado(telefone)).toBe(true)
    expect(await reservaDe(cenario.d1, telefone)).toBeNull()
    // e volta se o agente vir interesse claro
    expect(await repo.reabrirAposRecusa(externa.id, T0 + 95_000)).toMatchObject({
      encerradaEm: null,
    })

    const fechada = await repo.marcarFechado(externa.id, 150_000, T0 + 100_000)
    expect(fechada).toMatchObject({ estagio: 'fechado', valorDaVendaCentavos: 150_000 })
    expect(await reservaDe(cenario.d1, telefone)).toMatchObject({ estado: 'fechada' })
  })

  it('nos números: não conta em abordados; conta em interessados e fechados', async () => {
    const cenario = await prepararCenario()
    const { repo, externa } = await externaComMensagem(cenario)
    const vazio = { abordados: 0, responderam: 0, interessados: 0, fechados: 0 }
    expect(await repo.contarMarcos(null)).toEqual(vazio)

    await repo.colocarNoFluxo(externa.id, T0 + 70_000)
    expect(await repo.contarMarcos(null)).toEqual(vazio)

    await repo.devolverAoBot(externa.id, T0 + 80_000)
    await repo.passarAoUsuario(externa.id, 'interesse', T0 + 90_000)
    expect(await repo.contarMarcos(null)).toEqual({ ...vazio, interessados: 1 })

    await repo.marcarFechado(externa.id, null, T0 + 100_000)
    expect(await repo.contarMarcos(null)).toEqual({ ...vazio, interessados: 1, fechados: 1 })
    expect(await repo.contarMarcos(T0 + 95_000)).toEqual({ ...vazio, fechados: 1 })
  })

  it('venda fechada sem passagem por interesse também conta como interessado', async () => {
    const cenario = await prepararCenario()
    const { repo, externa } = await externaComMensagem(cenario)
    await repo.colocarNoFluxo(externa.id, T0 + 70_000)
    await repo.marcarFechado(externa.id, null, T0 + 100_000)
    const esperado = { abordados: 0, responderam: 0, interessados: 1, fechados: 1 }
    expect(await repo.contarMarcos(null)).toEqual(esperado)
    expect(await repo.contarMarcos(T0 + 100_000)).toEqual(esperado)
    expect(await repo.contarMarcos(T0 + 100_001)).toEqual({
      ...esperado,
      interessados: 0,
      fechados: 0,
    })
  })

  it('colocar no fluxo não atravessa contas', async () => {
    const a = await prepararCenario()
    const b = await prepararCenario()
    const { externa } = await externaComMensagem(a)
    expect(
      await repositorioDeConversas(b.d1, b.contaId).colocarNoFluxo(externa.id, T0 + 70_000),
    ).toBeNull()
    expect(await repositorioDeConversas(a.d1, a.contaId).obter(externa.id)).toMatchObject({
      estagio: null,
      falando: 'usuario',
    })
    expect(await repositorioDeConversas(b.d1, b.contaId).listar({ noFunil: true })).toEqual([])
  })
})

describe('paginação da caixa de entrada (TS4a)', () => {
  it('cursor de horário e id não pula conversa com o mesmo horário', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const mesmoHorario = T0 + 60_000
    for (let i = 0; i < 5; i += 1) {
      const conversa = await repo.abrirConversaExterna(
        { telefone: celularNovo(), jid: null, nome: `Contato ${i}` },
        T0,
      )
      await repo.registrarRecebida(
        conversa.id,
        {
          idProvedor: `CUR-${crypto.randomUUID()}`,
          tipo: 'texto',
          texto: 'oi',
          midia: null,
          // três conversas no mesmo instante e duas mais antigas
          horarioProvedor: i < 3 ? mesmoHorario : T0 + i,
        },
        mesmoHorario,
      )
    }
    const todas = (await repo.listar()).map((c) => c.id)
    expect(todas).toHaveLength(5)

    // Só pelo horário (`antesDe`), a segunda página pula as que empataram com a última da primeira.
    const primeira = await repo.listar({ limite: 2 })
    const semCursor = await repo.listar({ antesDe: primeira[1].ultimaMensagemEm!, limite: 2 })
    expect([...primeira, ...semCursor].map((c) => c.id)).not.toContain(todas[2])

    // Com o cursor composto, as páginas somam a lista inteira, na mesma ordem.
    const paginadas: string[] = []
    let depoisDe = undefined as ReturnType<typeof cursorDaCaixa> | undefined
    for (let pagina = 0; pagina < 5; pagina += 1) {
      const lote = await repo.listar({ limite: 2, depoisDe: depoisDe ?? undefined })
      paginadas.push(...lote.map((c) => c.id))
      if (lote.length < 2) break
      depoisDe = cursorDaCaixa(lote[lote.length - 1])
    }
    expect(paginadas).toEqual(todas)
  })
})

testarIsolamento('conversas', {
  async semear(d1, contaA) {
    const repo = repositorioDeConversas(d1, contaA)
    const conversa = await repo.abrirConversaExterna(
      { telefone: celularNovo(), jid: null, nome: 'Contato de A' },
      T0,
    )
    const { mensagem } = await repo.registrarRecebida(
      conversa.id,
      {
        idProvedor: `A-${crypto.randomUUID()}`,
        tipo: 'texto',
        texto: 'segredo de A',
        midia: null,
        horarioProvedor: T0,
      },
      T0,
    )
    const pendente = await repo.prepararEnvio(conversa.id, { autor: 'sistema', texto: 'aviso' }, T0)
    return {
      conversaId: conversa.id,
      mensagemId: mensagem.id,
      pendenteId: pendente.mensagem.id,
      idProvedor: mensagem.idProvedor!,
    }
  },
  tentativas: {
    'ler a conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).obter(conversaId),
    'ler as mensagens de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).mensagensDaConversa(conversaId),
    'ler a mensagem de A pelo identificador do provedor': (d1, contaB, { idProvedor }) =>
      repositorioDeConversas(d1, contaB).mensagemPeloIdProvedor(idProvedor),
    'listar as conversas de A': (d1, contaB) => repositorioDeConversas(d1, contaB).listar(),
    'contar as conversas de A': async (d1, contaB) => {
      const repo = repositorioDeConversas(d1, contaB)
      return (await repo.contarPrecisaDeVoce()) + Object.keys(await repo.contarPorEstagio()).length
    },
    'gravar mensagem na conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).registrarRecebida(
        conversaId,
        { idProvedor: 'B-1', tipo: 'texto', texto: 'intrusa', midia: null, horarioProvedor: T0 },
        T0,
      ),
    'enviar pela conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).prepararEnvio(
        conversaId,
        { autor: 'bot', texto: 'x' },
        T0,
      ),
    'confirmar o envio pendente de A': (d1, contaB, { pendenteId }) =>
      repositorioDeConversas(d1, contaB).confirmarEnvio(pendenteId, 'B-2', T0),
    'marcar a conversa de A': async (d1, contaB, { conversaId }) => {
      const repo = repositorioDeConversas(d1, contaB)
      await repo.marcarLida(conversaId)
      await repo.assumir(conversaId, T0)
      return (
        (await repo.marcarFechado(conversaId, 100, T0)) ??
        (await repo.marcarPerdido(conversaId, T0)) ??
        (await repo.devolverAoBot(conversaId, T0)) ??
        (await repo.passarAoUsuario(conversaId, 'interesse', T0))
      )
    },
    'colocar a conversa de A no fluxo': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).colocarNoFluxo(conversaId, T0),
    'listar as conversas de A dentro e fora do funil, com cursor': async (d1, contaB) => {
      const repo = repositorioDeConversas(d1, contaB)
      return [
        ...(await repo.listar({ noFunil: true })),
        ...(await repo.listar({ noFunil: false })),
        ...(await repo.naoAbordados()),
        ...(await repo.listar({ depoisDe: { horario: T0 + 1, id: '' } })),
      ]
    },
    'gravar a qualificação da conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).registrarQualificacao(
        conversaId,
        [{ resposta: 'intrusa', veredito: 'passou' }],
        true,
        T0,
      ),
    'encerrar a conversa de A por fora do critério': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).encerrarForaDoCriterio(conversaId, T0),
    'encerrar a conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).encerrarPorRecusa(conversaId, null, T0, {
        bloquearParaTodos: true,
      }),
    'contar os marcos do funil de A': async (d1, contaB) => {
      const marcos = await repositorioDeConversas(d1, contaB).contarMarcos(null)
      return Object.values(marcos).reduce((soma, n) => soma + n, 0)
    },
    'ler o histórico de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).historico(conversaId),
    'ler as anotações de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).lerAnotacoes(conversaId),
    'salvar anotações na conversa de A': (d1, contaB, { conversaId }) =>
      repositorioDeConversas(d1, contaB).salvarAnotacoes(conversaId, 'intrusa', T0),
    'registrar retomada ou encerrar por silêncio a conversa de A': async (
      d1,
      contaB,
      { conversaId },
    ) => {
      const repo = repositorioDeConversas(d1, contaB)
      await repo.registrarRetomada(conversaId, T0)
      return repo.encerrarSemResposta(conversaId, T0)
    },
    'reabrir a conversa de A': async (d1, contaB, { conversaId }) => {
      const repo = repositorioDeConversas(d1, contaB)
      return (
        (await repo.reabrirAposSilencio(conversaId, T0)) ??
        (await repo.reabrirAposRecusa(conversaId, T0))
      )
    },
  },
})

describe('link curto dos avisos', () => {
  it('acha a conversa da conta pelo começo do id, sem hífen; de outra conta, não', async () => {
    const cenario = await prepararCenario()
    const repo = repositorioDeConversas(cenario.d1, cenario.contaId)
    const conversa = await repo.abrirConversaDoBot(
      {
        leadId: cenario.lead.id,
        campanhaId: null,
        telefone: cenario.lead.telefone,
        nomeDoContato: cenario.lead.nome,
      },
      T0,
    )
    const codigo = conversa.id.replace(/-/g, '').slice(0, 10)
    expect(await repo.porCodigoCurto(codigo)).toBe(conversa.id)
    expect(await repo.porCodigoCurto(codigo.toUpperCase())).toBe(conversa.id)
    expect(await repo.porCodigoCurto('abc')).toBeNull()
    expect(await repo.porCodigoCurto("x' or 1=1")).toBeNull()
    const outra = await prepararCenario()
    expect(await repositorioDeConversas(outra.d1, outra.contaId).porCodigoCurto(codigo)).toBeNull()
  })
})
