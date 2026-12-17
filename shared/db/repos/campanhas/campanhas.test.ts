import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { daConta } from '../../dono'
import { conversas, filaDeEnvio, leads } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeLeads } from '../leads/leads'
import { suprimirCnpj } from '../protecao/cnpjs-suprimidos'
import { repositorioDeBloqueios } from '../protecao/protecao'
import { ErroDeCampanha, repositorioDeCampanhas } from './campanhas'
import { vendedoresComEnvioVencido, repositorioDeEnvio } from './envio'
import { criarLeads } from './testes/apoio'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'

const T0 = Date.UTC(2026, 10, 9, 13, 0, 0)
const MINUTO = 60_000

async function contaComLeads(quantos: number) {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'campanhas')
  const leads = await criarLeads(d1, contaId, quantos)
  return { d1, contaId, leads, repo: repositorioDeCampanhas(d1, contaId) }
}

describe('repositorioDeCampanhas', () => {
  it('cria a campanha com estilo e leads, e chama o agendador', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(3)
    const criada = await repo.criar(
      {
        nome: '  Salões de Campinas ',
        estilo: 'consultivo',
        nicho: 'salão',
        cidade: 'Campinas',
        leadIds: [...leads.map((lead) => lead.id), leads[0].id, 'lead-que-nao-existe'],
      },
      T0,
    )
    expect(criada.campanha).toMatchObject({
      nome: 'Salões de Campinas',
      estilo: 'consultivo',
      estado: 'ativa',
      prioridade: 0,
    })
    expect(criada).toMatchObject({ adicionados: 3, ignorados: 1 })

    const estado = await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).obterEstado()
    expect(estado).toMatchObject({ proximoEnvioEm: T0, pausado: false, faseDaRampa: 1 })
    expect((await vendedoresComEnvioVencido(d1, T0, 100)).map((v) => v.contaId)).toContain(contaId)

    const segunda = await repo
      .criar({ nome: 'Outra', estilo: 'direto', leadIds: [] }, T0)
      .catch((erro) => erro)
    expect(segunda).toBeInstanceOf(ErroDeCampanha)
  })

  it('criada pausada: fora de foco, sem acordar o envio; o "Retomar" a põe para andar', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(2)
    const { campanha } = await repo.criar(
      { nome: 'Depois', estilo: 'direto', leadIds: leads.map((l) => l.id), inicio: 'pausada' },
      T0,
    )
    expect(campanha).toMatchObject({ estado: 'pausada', pausadaEm: T0, emFoco: false })
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    expect(await envio.obterEstado()).toBeNull()

    expect(await repo.retomar(campanha.id, T0 + MINUTO)).toBe(true)
    expect(await repo.obter(campanha.id)).toMatchObject({
      estado: 'ativa',
      pausadaEm: null,
      emFoco: true,
    })
    expect(await envio.obterEstado()).toMatchObject({ proximoEnvioEm: T0 + MINUTO })
  })

  it('recusa nome vazio, estilo desconhecido e leads que não podem entrar', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(2)
    const ids = leads.map((lead) => lead.id)
    await expect(repo.criar({ nome: ' ', estilo: 'direto', leadIds: ids }, T0)).rejects.toThrow(
      /nome/,
    )
    await expect(repo.criar({ nome: 'A', estilo: 'agressivo', leadIds: ids }, T0)).rejects.toThrow(
      /Estilo/,
    )

    // lead já abordado e lead já em outra campanha ficam de fora
    await repositorioDeLeads(d1, contaId).marcarAbordado(ids[0], T0)
    const primeira = await repo.criar({ nome: 'A', estilo: 'direto', leadIds: ids }, T0)
    expect(primeira).toMatchObject({ adicionados: 1, ignorados: 1 })
    await expect(repo.criar({ nome: 'B', estilo: 'direto', leadIds: ids }, T0)).rejects.toThrow(
      ErroDeCampanha,
    )
    expect(await repo.listar()).toHaveLength(1)
  })

  it('deixa de fora quem está na lista de contato manual (sem WhatsApp), na criação e ao adicionar', async () => {
    const { d1, contaId, leads: criados, repo } = await contaComLeads(3)
    const ids = criados.map((lead) => lead.id)
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(leads, { whatsapp: 'sem_whatsapp' }, eq(leads.id, ids[0]))
    // "WhatsApp não confirmado" ainda entra: o motor confere antes de abordar.
    await escopo.atualizar(leads, { whatsapp: 'nao_confirmado' }, eq(leads.id, ids[1]))

    const criada = await repo.criar({ nome: 'A', estilo: 'direto', leadIds: ids.slice(1) }, T0)
    expect(criada).toMatchObject({ adicionados: 2, ignorados: 0 })
    await expect(
      repo.criar({ nome: 'B', estilo: 'direto', leadIds: [ids[0]] }, T0),
    ).rejects.toThrow(ErroDeCampanha)
    expect(await repo.adicionarLeads(criada.campanha.id, [ids[0]], T0)).toEqual({
      adicionados: 0,
      ignorados: 1,
    })
    const naFila = await escopo.selecionarCampos({ leadId: filaDeEnvio.leadId }, filaDeEnvio)
    expect(naFila.map((item) => item.leadId).sort()).toEqual(ids.slice(1).sort())
  })

  it('deixa de fora o contador, a validação reprovada e a empresa suprimida', async () => {
    const { d1, contaId, leads: criados, repo } = await contaComLeads(7)
    const ids = criados.map((lead) => lead.id)
    const escopo = daConta(d1, contaId)
    await escopo.atualizar(leads, { contadorMarcadoEm: T0 }, eq(leads.id, ids[0]))
    await escopo.atualizar(leads, { validacao: 'invalida' }, eq(leads.id, ids[1]))
    await escopo.atualizar(leads, { validacao: 'inativa' }, eq(leads.id, ids[2]))
    // Telefone na lista de bloqueio (vale para todas as contas).
    await repositorioDeBloqueios(d1).bloquear(criados[3]!.telefone, 'recusa', null, T0)
    // CNPJ suprimido (pedido de parar dado por outro telefone da mesma empresa).
    await escopo.atualizar(leads, { cnpj: '66000000000199' }, eq(leads.id, ids[4]))
    await suprimirCnpj(d1, '66000000000199', 'pedido_de_parar', T0)
    // Pendente (o envio confere de novo) e válida entram.
    await escopo.atualizar(leads, { validacao: 'valida' }, eq(leads.id, ids[6]))

    const criada = await repo.criar({ nome: 'A', estilo: 'direto', leadIds: ids }, T0)
    expect(criada).toMatchObject({ adicionados: 2, ignorados: 5 })
    const naFila = await escopo.selecionarCampos({ leadId: filaDeEnvio.leadId }, filaDeEnvio)
    expect(naFila.map((item) => item.leadId).sort()).toEqual([ids[5], ids[6]].sort())
  })

  it('lista na ordem da prioridade, com o andamento de cada campanha', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(5)
    const escopo = daConta(d1, contaId)
    const a = await repo.criar(
      { nome: 'A', estilo: 'direto', leadIds: leads.slice(0, 3).map((l) => l.id) },
      T0,
    )
    const b = await repo.criar(
      { nome: 'B', estilo: 'formal', leadIds: leads.slice(3).map((l) => l.id) },
      T0 + 1,
    )
    expect(b.campanha.prioridade).toBe(1)

    // dois abordados em A: um respondeu e está interessado
    for (const lead of leads.slice(0, 2)) {
      await escopo.atualizar(
        filaDeEnvio,
        { estado: 'enviado', enviadoEm: T0 },
        eq(filaDeEnvio.leadId, lead.id),
      )
    }
    await escopo.inserir(conversas, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: crypto.randomUUID(),
      leadId: leads[0].id,
      campanhaId: a.campanha.id,
      telefone: leads[0].telefone,
      estagio: 'interessado',
      respondeuEm: T0,
      criadoEm: T0,
      atualizadoEm: T0,
    })
    // o outro não respondeu e foi marcado como perdido: entra nas perdidas, não nas respostas
    await escopo.inserir(conversas, {
      vendedorId: vendedorPrincipalDa(escopo.contaId),
      id: crypto.randomUUID(),
      leadId: leads[1].id,
      campanhaId: a.campanha.id,
      telefone: leads[1].telefone,
      estagio: 'perdido',
      criadoEm: T0,
      atualizadoEm: T0,
    })

    expect(await repo.definirPrioridade([b.campanha.id, 'de-outra-conta'], T0 + 2)).toBe(1)
    const lista = await repo.listar()
    expect(lista.map((c) => [c.nome, c.prioridade, c.andamento])).toEqual([
      [
        'B',
        0,
        { naFila: 2, abordados: 0, responderam: 0, interessadas: 0, fechadas: 0, perdidas: 0 },
      ],
      [
        'A',
        1,
        { naFila: 1, abordados: 2, responderam: 1, interessadas: 1, fechadas: 0, perdidas: 1 },
      ],
    ])

    const doA = await repo.listarLeads(a.campanha.id)
    expect(doA.map((l) => [l.nome, l.estado, l.estagio])).toEqual([
      [leads[0].nome, 'enviado', 'interessado'],
      [leads[1].nome, 'enviado', 'perdido'],
      [leads[2].nome, 'pendente', null],
    ])
  })

  it('pausa, retoma e arquiva; campanha pausada não acorda o agendador sozinha', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(2)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    const { campanha } = await repo.criar(
      { nome: 'A', estilo: 'direto', leadIds: leads.map((l) => l.id) },
      T0,
    )
    expect(await repo.pausar(campanha.id, T0 + 1)).toBe(true)
    expect(await repo.pausar(campanha.id, T0 + 2)).toBe(false)
    expect(await repo.obter(campanha.id)).toMatchObject({ estado: 'pausada', pausadaEm: T0 + 1 })
    expect(await envio.proximoDaFila(T0 + 3)).toBeNull()
    expect(await envio.proximoHorarioPendente()).toBeNull()

    await envio.agendar(null, T0 + 3)
    expect(await repo.retomar(campanha.id, T0 + 4)).toBe(true)
    expect(await repo.retomar(campanha.id, T0 + 5)).toBe(false)
    expect(await repo.obter(campanha.id)).toMatchObject({ estado: 'ativa', pausadaEm: null })
    expect((await envio.obterEstado())?.proximoEnvioEm).toBe(T0 + 4)
    expect((await envio.proximoDaFila(T0 + 5))?.lead.id).toBe(leads[0].id)

    expect(await repo.arquivar(campanha.id, T0 + 6)).toBe(true)
    expect(await repo.listar()).toEqual([])
    expect(await repo.listar({ incluirArquivadas: true })).toHaveLength(1)
    const itens = await daConta(d1, contaId).selecionar(filaDeEnvio)
    expect(itens.map((item) => [item.estado, item.motivoDoCancelamento])).toEqual([
      ['cancelado', 'campanha_arquivada'],
      ['cancelado', 'campanha_arquivada'],
    ])
  })

  it('intercala retomada e abordagem e respeita o teto de retomadas do dia', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(4)
    const escopo = daConta(d1, contaId)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    const { campanha } = await repo.criar(
      { nome: 'A', estilo: 'direto', leadIds: leads.map((l) => l.id) },
      T0,
    )
    // Os dois primeiros já foram abordados e têm a retomada vencida.
    for (const lead of leads.slice(0, 2)) {
      await escopo.atualizar(
        filaDeEnvio,
        { estado: 'enviado', pegoEm: T0, enviadoEm: T0 },
        eq(filaDeEnvio.leadId, lead.id),
      )
      await escopo.inserir(filaDeEnvio, {
        vendedorId: vendedorPrincipalDa(escopo.contaId),
        id: crypto.randomUUID(),
        campanhaId: campanha.id,
        leadId: lead.id,
        tipo: 'retomada_1',
        naoAntesDe: T0,
        criadoEm: T0,
      })
    }
    const enviar = (id: string, em: number) =>
      escopo.atualizar(
        filaDeEnvio,
        { estado: 'enviado', pegoEm: em, enviadoEm: em },
        eq(filaDeEnvio.id, id),
      )

    // A última iniciada foi abordagem: a vez é da retomada.
    const primeira = (await envio.proximoDaFila(T0 + MINUTO))!
    expect([primeira.item.tipo, primeira.lead.id]).toEqual(['retomada_1', leads[0].id])
    await enviar(primeira.item.id, T0 + MINUTO)

    // Depois de uma retomada, a vez é da abordagem, mesmo com retomada vencida na fila.
    const segunda = (await envio.proximoDaFila(T0 + 2 * MINUTO))!
    expect([segunda.item.tipo, segunda.lead.id]).toEqual(['abordagem', leads[2].id])
    await enviar(segunda.item.id, T0 + 2 * MINUTO)

    const terceira = (await envio.proximoDaFila(T0 + 3 * MINUTO))!
    expect([terceira.item.tipo, terceira.lead.id]).toEqual(['retomada_1', leads[1].id])

    // Teto do dia cheio: a retomada fica para depois e a abordagem sai.
    expect(await envio.retomadasDesde(T0)).toBe(1)
    const semRetomadas = (await envio.proximoDaFila(T0 + 3 * MINUTO, { semRetomadas: true }))!
    expect([semRetomadas.item.tipo, semRetomadas.lead.id]).toEqual(['abordagem', leads[3].id])
    expect(
      await envio.proximoDaFila(T0 + 3 * MINUTO, { soRetomadas: true, semRetomadas: true }),
    ).toBeNull()
    expect(await envio.proximoHorarioPendente({ semRetomadas: true })).toBe(0)
  })

  it('campanha arquivada solta quem não foi abordado: volta a ser livre e entra em outra campanha', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(5)
    const ids = leads.map((l) => l.id)
    const escopo = daConta(d1, contaId)
    const repoDeLeads = repositorioDeLeads(d1, contaId)
    const { campanha } = await repo.criar({ nome: 'A', estilo: 'direto', leadIds: ids }, T0)
    // O primeiro já recebeu a mensagem; o segundo foi descartado pelo motor por outro motivo.
    await escopo.atualizar(
      filaDeEnvio,
      { estado: 'enviado', enviadoEm: T0 },
      eq(filaDeEnvio.leadId, ids[0]),
    )
    await repoDeLeads.marcarAbordado(ids[0], T0)
    await escopo.atualizar(
      filaDeEnvio,
      { estado: 'cancelado', motivoDoCancelamento: 'bloqueado' },
      eq(filaDeEnvio.leadId, ids[1]),
    )
    expect(await repoDeLeads.livresEntre(ids)).toEqual(new Set())

    expect(await repo.arquivar(campanha.id, T0 + 1)).toBe(true)
    // Só os três que esperavam a vez voltam: o abordado e o bloqueado continuam fora.
    expect(await repoDeLeads.livresEntre(ids)).toEqual(new Set(ids.slice(2)))
    // Voltam a ser livres, mas não contam no estoque da trava de busca: arquivar libera a busca.
    expect(await repoDeLeads.contarLivresDeBuscasDesde(0)).toBe(0)
    expect(await repo.contarNaFila()).toBe(0)

    // Entram em outra campanha, pela criação e pelo "adicionar", reaproveitando a linha da fila.
    const outra = await repo.criar({ nome: 'B', estilo: 'consultivo', leadIds: ids }, T0 + 2)
    expect(outra).toMatchObject({ adicionados: 3, ignorados: 2 })
    expect(await repo.contarNaFila()).toBe(3)
    expect(await repoDeLeads.livresEntre(ids)).toEqual(new Set())
    expect(await escopo.contar(filaDeEnvio)).toBe(5)
    const reativado = await escopo.primeiro(filaDeEnvio, eq(filaDeEnvio.leadId, ids[2]))
    expect(reativado).toMatchObject({
      campanhaId: outra.campanha.id,
      estado: 'pendente',
      motivoDoCancelamento: null,
      tentativas: 0,
      criadoEm: T0 + 2,
    })
    expect(
      (await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).proximoDaFila(T0 + 3))
        ?.lead.id,
    ).toBe(ids[2])

    expect(await repo.arquivar(outra.campanha.id, T0 + 4)).toBe(true)
    const terceira = await repo.criar({ nome: 'C', estilo: 'direto', leadIds: [ids[2]] }, T0 + 5)
    expect(await repo.adicionarLeads(terceira.campanha.id, ids, T0 + 6)).toEqual({
      adicionados: 2,
      ignorados: 3,
    })
    expect(await repo.contarNaFila()).toBe(3)
    // A campanha arquivada fica só com o que saiu dela de fato.
    expect((await repo.listarLeads(campanha.id)).map((l) => [l.leadId, l.estado])).toEqual([
      [ids[0], 'enviado'],
      [ids[1], 'cancelado'],
    ])
  })

  it('remove da fila só o lead que ainda não foi abordado, e ele pode entrar em outra campanha', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(2)
    const { campanha } = await repo.criar(
      { nome: 'A', estilo: 'direto', leadIds: leads.map((l) => l.id) },
      T0,
    )
    await daConta(d1, contaId).atualizar(
      filaDeEnvio,
      { estado: 'enviado', enviadoEm: T0 },
      eq(filaDeEnvio.leadId, leads[0].id),
    )
    expect(await repo.removerLeadDaFila(campanha.id, leads[0].id)).toBe(false)
    expect(await repo.removerLeadDaFila(campanha.id, leads[1].id)).toBe(true)
    expect(await repo.removerLeadDaFila(campanha.id, leads[1].id)).toBe(false)

    const outra = await repo.criar({ nome: 'B', estilo: 'direto', leadIds: [leads[1].id] }, T0)
    expect(outra.adicionados).toBe(1)
    expect(await repo.adicionarLeads(outra.campanha.id, [leads[0].id, leads[1].id], T0)).toEqual({
      adicionados: 0,
      ignorados: 2,
    })
  })

  it('lista a fila como itens: ativas antes das pausadas, sem enviados nem arquivadas', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(6)
    const a = await repo.criar(
      { nome: 'A', estilo: 'direto', leadIds: leads.slice(0, 2).map((l) => l.id) },
      T0,
    )
    const b = await repo.criar(
      { nome: 'B', estilo: 'formal', leadIds: leads.slice(2, 4).map((l) => l.id) },
      T0 + 1,
    )
    const c = await repo.criar(
      { nome: 'C', estilo: 'direto', leadIds: leads.slice(4).map((l) => l.id) },
      T0 + 2,
    )
    // A pausada (vai para o fim), um lead de B já abordado e C arquivada (sai da fila)
    await repo.pausar(a.campanha.id, T0 + 3)
    await daConta(d1, contaId).atualizar(
      filaDeEnvio,
      { estado: 'enviado', enviadoEm: T0 },
      eq(filaDeEnvio.leadId, leads[2].id),
    )
    await repo.arquivar(c.campanha.id, T0 + 4)

    const itens = await repo.listarNaFila(10)
    expect(itens.map((i) => [i.empresa, i.campanha, i.campanhaPausada])).toEqual([
      [leads[3].nome, 'B', false],
      [leads[0].nome, 'A', true],
      [leads[1].nome, 'A', true],
    ])
    expect(itens[0]).toMatchObject({
      leadId: leads[3].id,
      cidade: 'Campinas',
      categoria: 'Salão de beleza',
      campanhaId: b.campanha.id,
    })
    expect(await repo.listarNaFila(2)).toHaveLength(2)
    expect(await repo.listarNaFila(0)).toEqual([])
    expect(await repo.contarNaFila()).toBe(3)
  })
})

describe('repositorioDeEnvio', () => {
  it('pausa manual tira a conta do agendador; retomar com motivo só desfaz a pausa daquele motivo', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(1)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    await repo.criar({ nome: 'A', estilo: 'direto', leadIds: [leads[0].id] }, T0)

    expect(await envio.pausar('usuario', T0 + 1)).toBe(true)
    expect(await envio.pausar('recusas', T0 + 2)).toBe(false)
    expect(await envio.obterEstado()).toMatchObject({ pausado: true, motivoDaPausa: 'usuario' })
    expect((await vendedoresComEnvioVencido(d1, T0 + 5, 100)).map((v) => v.contaId)).not.toContain(
      contaId,
    )
    expect(await envio.tomarAVez(T0 + 5, T0 + 10)).toBeNull()

    expect(await envio.retomar(T0 + 6, ['recusas'])).toBe(false)
    expect(await envio.retomar(T0 + 6, ['usuario'])).toBe(true)
    expect(await envio.obterEstado()).toMatchObject({
      pausado: false,
      motivoDaPausa: null,
      proximoEnvioEm: T0 + 6,
    })
  })

  it('a conexão voltou: tira só a pausa da queda e puxa o ciclo, sem soltar a trava de um ciclo em andamento', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(1)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    await repo.criar({ nome: 'A', estilo: 'direto', leadIds: [leads[0].id] }, T0)

    // Revisão da pausa daqui a 10 minutos: sai a pausa e o ciclo vem para agora.
    await envio.pausarPeloAgendador('conexao_caiu', T0, T0 + 10 * MINUTO)
    await envio.tirarPausaDaQueda(T0 + 1)
    expect(await envio.obterEstado()).toMatchObject({ pausado: false, proximoEnvioEm: T0 + 1 })

    // Um ciclo já tomou a vez (trava de 5 minutos): a pausa sai, a trava fica.
    await envio.pausarPeloAgendador('conexao_caiu', T0 + 2, T0 + 2)
    expect(await envio.tomarAVez(T0 + 2, T0 + 2 + 5 * MINUTO)).not.toBeNull()
    await envio.tirarPausaDaQueda(T0 + 3)
    expect(await envio.obterEstado()).toMatchObject({
      pausado: false,
      proximoEnvioEm: T0 + 2 + 5 * MINUTO,
    })

    // Outra pausa não é da queda: fica, e a agenda não muda.
    await envio.pausar('usuario', T0 + 4)
    await envio.tirarPausaDaQueda(T0 + 5)
    expect(await envio.obterEstado()).toMatchObject({ pausado: true, motivoDaPausa: 'usuario' })
  })

  it('só um ciclo toma a vez da conta e só um toma cada item', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(1)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    await repo.criar({ nome: 'A', estilo: 'direto', leadIds: [leads[0].id] }, T0)

    const vezes = await Promise.all([
      envio.tomarAVez(T0, T0 + 5 * MINUTO),
      envio.tomarAVez(T0, T0 + 5 * MINUTO),
    ])
    expect(vezes.filter(Boolean)).toHaveLength(1)

    const item = (await envio.proximoDaFila(T0))!.item
    const tomadas = await Promise.all([envio.tomarItem(item.id, T0), envio.tomarItem(item.id, T0)])
    expect(tomadas.filter(Boolean)).toHaveLength(1)
    expect(await envio.proximoDaFila(T0)).toBeNull()
  })

  it('acordar não adianta quem está só esperando o intervalo entre mensagens', async () => {
    const { d1, contaId, leads, repo } = await contaComLeads(2)
    const envio = repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId))
    await repo.criar({ nome: 'A', estilo: 'direto', leadIds: [leads[0].id] }, T0)
    await envio.agendar(T0 + 7 * MINUTO, T0)
    await repo.criar({ nome: 'B', estilo: 'direto', leadIds: [leads[1].id] }, T0 + MINUTO)
    expect((await envio.obterEstado())?.proximoEnvioEm).toBe(T0 + 7 * MINUTO)

    // agendado para longe (outro dia): a campanha nova puxa para agora
    await envio.agendar(T0 + 600 * MINUTO, T0)
    await repo.pausar((await repo.listar())[0].id, T0 + 2 * MINUTO)
    await repo.retomar((await repo.listar())[0].id, T0 + 2 * MINUTO)
    expect((await envio.obterEstado())?.proximoEnvioEm).toBe(T0 + 2 * MINUTO)
  })
})

testarIsolamento('campanhas', {
  async semear(d1, contaA) {
    const leads = await criarLeads(d1, contaA, 3)
    const repo = repositorioDeCampanhas(d1, contaA)
    const { campanha } = await repo.criar(
      { nome: 'Da conta A', estilo: 'direto', leadIds: leads.slice(0, 2).map((l) => l.id) },
      T0,
    )
    const pausada = await repo.criar(
      { nome: 'Pausada da A', estilo: 'formal', leadIds: [leads[2].id] },
      T0,
    )
    await repo.pausar(pausada.campanha.id, T0)
    const item = (await repositorioDeEnvio(d1, contaA, vendedorPrincipalDa(contaA)).proximoDaFila(
      T0,
    ))!.item
    return {
      campanhaId: campanha.id,
      pausadaId: pausada.campanha.id,
      leadIds: leads.map((l) => l.id),
      itemId: item.id,
    }
  },
  tentativas: {
    'ler uma campanha de A': (d1, b, a) => repositorioDeCampanhas(d1, b).obter(a.campanhaId),
    'listar as campanhas de A': (d1, b) =>
      repositorioDeCampanhas(d1, b).listar({ incluirArquivadas: true }),
    'listar os leads de uma campanha de A': (d1, b, a) =>
      repositorioDeCampanhas(d1, b).listarLeads(a.campanhaId),
    'listar a fila de A como itens': (d1, b) => repositorioDeCampanhas(d1, b).listarNaFila(100),
    'contar a fila de A': (d1, b) => repositorioDeCampanhas(d1, b).contarNaFila(),
    'criar campanha com os leads de A': (d1, b, a) =>
      repositorioDeCampanhas(d1, b).criar({ nome: 'x', estilo: 'direto', leadIds: a.leadIds }, T0),
    'pôr leads numa campanha de A': async (d1, b, a) =>
      (await repositorioDeCampanhas(d1, b).adicionarLeads(a.campanhaId, a.leadIds, T0)).adicionados,
    'reordenar as campanhas de A': (d1, b, a) =>
      repositorioDeCampanhas(d1, b).definirPrioridade([a.pausadaId, a.campanhaId], T0),
    'pausar uma campanha de A': (d1, b, a) =>
      repositorioDeCampanhas(d1, b).pausar(a.campanhaId, T0),
    'retomar uma campanha de A': (d1, b, a) =>
      repositorioDeCampanhas(d1, b).retomar(a.pausadaId, T0),
    'arquivar uma campanha de A': (d1, b, a) =>
      repositorioDeCampanhas(d1, b).arquivar(a.campanhaId, T0),
    'tirar um lead da fila de A': (d1, b, a) =>
      repositorioDeCampanhas(d1, b).removerLeadDaFila(a.campanhaId, a.leadIds[0]),
    'ler o estado de envio de A': (d1, b) =>
      repositorioDeEnvio(d1, b, vendedorPrincipalDa(b)).obterEstado(),
    'pegar o próximo item da fila de A': (d1, b) =>
      repositorioDeEnvio(d1, b, vendedorPrincipalDa(b)).proximoDaFila(T0),
    'tomar um item da fila de A': (d1, b, a) =>
      repositorioDeEnvio(d1, b, vendedorPrincipalDa(b)).tomarItem(a.itemId, T0),
    'tomar a vez da conta A': (d1, b) =>
      repositorioDeEnvio(d1, b, vendedorPrincipalDa(b)).tomarAVez(T0, T0 + MINUTO),
    'cancelar um item da fila de A': async (d1, b, a) => {
      await repositorioDeEnvio(d1, b, vendedorPrincipalDa(b)).cancelarItem(a.itemId, 'bloqueado')
    },
    'ler os envios feitos a um lead de A': (d1, b, a) =>
      repositorioDeEnvio(d1, b, vendedorPrincipalDa(b)).enviadosAoLead(a.leadIds[0]),
  },
})
