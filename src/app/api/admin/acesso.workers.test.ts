// Acesso ao painel administrativo, com a guarda de verdade (`src/lib/sessao.ts`) e o banco em
// memória. Só o login é simulado. As rotas são descobertas pela pasta: rota nova em `/api/admin`
// entra aqui sozinha, e sem a guarda este teste falha.
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { CONEXOES_CONTRATADAS, INSTANCIAS_DE_OUTROS_PROJETOS } from '@shared/assinatura'
import type { IdConta } from '@shared/contratos/conta'
import { daConta, global } from '@shared/db/dono'
import {
  acoesAdministrativas,
  assinaturas,
  avisosRecebidos,
  bloqueios as tabelaDeBloqueios,
  configuracoes,
  contas,
  estadosDeEnvioDosVendedores,
} from '@shared/db/esquema'
import { repositorioAdmin } from '@shared/db/repos/admin/admin'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { repositorioDeAceites } from '@shared/db/repos/aceites/aceites'
import { receitaLigada } from '@shared/db/repos/receita/chave'
import { repositorioDeSuporte } from '@shared/db/repos/suporte/suporte'
import { CHAVE_RECEITA_LIGADA } from '@shared/contratos/receita'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { EXIGENCIAS_DOS_TERMOS } from '@/content/legal/versoes'

const simulado = vi.hoisted(() => ({
  usuario: null as string | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NAO_ENCONTRADO')
  },
  redirect: (destino: string) => {
    throw new Error(`REDIRECIONADO:${destino}`)
  },
}))
vi.mock('@/lib/ambiente', async () => {
  const { env } = await import('cloudflare:workers')
  return { ambiente: () => env }
})
vi.mock('@/lib/auth', () => ({
  obterAuth: () => ({
    api: {
      getSession: async () =>
        simulado.usuario
          ? {
              user: {
                id: simulado.usuario,
                name: 'Pessoa de teste',
                email: `${simulado.usuario}@teste.invalid`,
                image: null,
              },
            }
          : null,
    },
  }),
}))

import { comFundador, exigirFundador } from '@/lib/sessao'

type Tratador = (requisicao: Request, contexto: unknown) => Promise<Response>
const modulos = import.meta.glob<Record<string, Tratador>>('./**/route.ts')
const METODOS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

async function rotas(): Promise<{ nome: string; chamar: (alvo: string) => Promise<Response> }[]> {
  const lista = []
  for (const [caminho, carregar] of Object.entries(modulos)) {
    const modulo = await carregar()
    for (const metodo of METODOS) {
      const tratar = modulo[metodo]
      if (!tratar) continue
      const rota = caminho.replace(/^\./, '/api/admin').replace(/\/route\.ts$/, '')
      lista.push({
        nome: `${metodo} ${rota}`,
        chamar: (alvo: string) =>
          tratar(
            new Request(`https://pj-closer.teste${rota.replace('[id]', alvo)}`, {
              method: metodo,
              ...(metodo === 'GET' ? {} : { body: '{}' }),
            }),
            { params: Promise.resolve({ id: alvo }) },
          ),
      })
    }
  }
  return lista
}

/** Chama um método de uma rota do painel com o corpo dado, como a tela faz. */
async function pedir(
  pasta: string,
  metodo: (typeof METODOS)[number],
  corpo: unknown,
  id = '',
  consulta = '',
): Promise<Response> {
  const tratar = (await modulos[`./${pasta}/route.ts`]?.())?.[metodo]
  if (!tratar) throw new Error(`Rota não encontrada: ${metodo} ${pasta}`)
  return tratar(
    new Request(`https://pj-closer.teste/api/admin/${pasta.replace('[id]', id)}${consulta}`, {
      method: metodo,
      ...(metodo === 'GET' ? {} : { body: JSON.stringify(corpo) }),
    }),
    { params: Promise.resolve({ id }) },
  )
}

async function criarFundador(): Promise<IdConta> {
  const conta = await criarContaDeTeste(bancoDeTeste(), 'fundador')
  // `comFundador` exige a conta pronta: onboarding concluído e termos em vigor aceitos.
  await daConta(bancoDeTeste(), conta).atualizar(contas, {
    papel: 'fundador',
    onboardingEtapa: 'concluido',
  })
  const aceites = repositorioDeAceites(bancoDeTeste(), conta)
  for (const { tipo, versao } of EXIGENCIAS_DOS_TERMOS) {
    await aceites.registrar(tipo, versao, Date.now())
  }
  return conta
}

// Carrega todas as rotas uma vez, antes dos testes: a primeira carga é a parte lenta do arquivo e
// cabe no tempo limite padrão do gancho (10 s), sem tempo limite próprio (#126).
beforeAll(async () => {
  await rotas()
})

describe('acesso às rotas de /api/admin', () => {
  it('existem as rotas do painel', async () => {
    const nomes = (await rotas()).map((r) => r.nome)
    expect(nomes).toEqual(
      expect.arrayContaining([
        'GET /api/admin/visao-geral',
        'GET /api/admin/alertas',
        'GET /api/admin/contas',
        'GET /api/admin/contas/[id]',
        'GET /api/admin/bloqueios',
        'GET /api/admin/motor',
        'GET /api/admin/acoes',
        'GET /api/admin/motivos-de-saida',
        'POST /api/admin/contas/[id]/envios',
        'POST /api/admin/contas/[id]/isencao',
        'POST /api/admin/contas/[id]/teste',
        'POST /api/admin/receita',
        'DELETE /api/admin/bloqueios',
        'GET /api/admin/suporte',
        'POST /api/admin/suporte/[id]/abrir',
        'POST /api/admin/suporte/[id]/leitura',
        'POST /api/admin/suporte/[id]/mensagens',
        'POST /api/admin/suporte/[id]/devolver',
        'POST /api/admin/suporte/[id]/encerrar',
        'GET /api/admin/contas/[id]/ficha-de-suporte',
        'POST /api/admin/apagamento',
      ]),
    )
  })

  it('sem login, todas respondem 401', async () => {
    simulado.usuario = null
    for (const rota of await rotas()) {
      const resposta = await rota.chamar('qualquer')
      expect(resposta.status, rota.nome).toBe(401)
    }
  })

  it('conta comum recebe "não encontrado" em todas, sem nenhum dado', async () => {
    const alvo = await criarContaDeTeste(bancoDeTeste(), 'alvo')
    simulado.usuario = await criarContaDeTeste(bancoDeTeste(), 'comum')
    for (const rota of await rotas()) {
      const resposta = await rota.chamar(alvo)
      expect(resposta.status, rota.nome).toBe(404)
      expect(await resposta.json(), rota.nome).toEqual({ erro: 'Não encontrado.' })
    }
  })

  it('a conta comum não vê nem a própria conta pelo painel', async () => {
    const comum = await criarContaDeTeste(bancoDeTeste(), 'comum')
    simulado.usuario = comum
    const detalhe = (await rotas()).find((r) => r.nome === 'GET /api/admin/contas/[id]')
    expect((await detalhe?.chamar(comum))?.status).toBe(404)
  })

  it('conta comum não pausa, não retoma e não remove bloqueio: nada muda no banco', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'alvo')
    const telefone = '5511912340099'
    await global(d1)
      .inserir(tabelaDeBloqueios, { telefone, motivo: 'pedido', origemConta: alvo, criadoEm: 1 })
      .onConflictDoNothing()
    const antes = await global(d1).contar(acoesAdministrativas)

    for (const usuario of [await criarContaDeTeste(d1, 'comum'), null]) {
      simulado.usuario = usuario
      const esperado = usuario ? 404 : 401
      for (const acao of ['pausar', 'retomar']) {
        const resposta = await pedir('contas/[id]/envios', 'POST', { acao }, alvo)
        expect(resposta.status).toBe(esperado)
      }
      expect((await pedir('bloqueios', 'DELETE', { telefone })).status).toBe(esperado)
    }

    expect(await daConta(d1, alvo).primeiro(estadosDeEnvioDosVendedores)).toBeNull()
    expect(
      await global(d1).primeiro(tabelaDeBloqueios, eq(tabelaDeBloqueios.telefone, telefone)),
    ).not.toBeNull()
    expect(await global(d1).contar(acoesAdministrativas)).toBe(antes)
  })

  it('conta comum não lê nem responde o suporte pelo painel: 404 e nada muda', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'alvo')
    const repo = repositorioDeSuporte(d1, alvo)
    const { conversa } = await repo.registrarDoCliente({ texto: 'oi', pagina: null }, Date.now())
    await repo.abrirCaso(
      conversa.id,
      { codigo: `G-${alvo.slice(-6)}`, motivo: 'nao_sabe', pergunta: 'P' },
      Date.now(),
    )
    const antes = await repo.obter(conversa.id)

    for (const usuario of [await criarContaDeTeste(d1, 'comum'), null]) {
      simulado.usuario = usuario
      const esperado = usuario ? 404 : 401
      expect((await pedir('suporte', 'GET', null)).status).toBe(esperado)
      for (const [pasta, corpo] of [
        ['suporte/[id]/abrir', {}],
        ['suporte/[id]/mensagens', { texto: 'invasão' }],
        ['suporte/[id]/leitura', { lida: true }],
        ['suporte/[id]/devolver', {}],
        ['suporte/[id]/encerrar', {}],
      ] as const) {
        expect((await pedir(pasta, 'POST', corpo, conversa.id)).status, pasta).toBe(esperado)
      }
    }

    expect(await repo.obter(conversa.id)).toEqual(antes)
    expect((await repo.mensagens(conversa.id)).map((m) => m.autor)).toEqual(['cliente'])
  })

  it('o fundador lê e responde o suporte pelo painel', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'alvo')
    const repo = repositorioDeSuporte(d1, alvo)
    const { conversa } = await repo.registrarDoCliente({ texto: 'oi', pagina: null }, Date.now())
    simulado.usuario = await criarFundador()

    const lista = await pedir('suporte', 'GET', null)
    expect(lista.status).toBe(200)
    expect(JSON.stringify(await lista.json())).toContain(conversa.id)
    const aberta = await pedir('suporte/[id]/abrir', 'POST', {}, conversa.id)
    expect(await aberta.json()).toMatchObject({ conversa: { id: conversa.id, naoLida: false } })
    const resposta = await pedir('suporte/[id]/mensagens', 'POST', { texto: 'Oi!' }, conversa.id)
    expect(resposta.status).toBe(200)
    expect((await repo.mensagens(conversa.id)).at(-1)).toMatchObject({
      autor: 'fundador',
      texto: 'Oi!',
    })
    expect((await pedir('suporte/[id]/abrir', 'POST', {}, 'nao-existe')).status).toBe(404)
  })

  it('o fundador recebe os dados em todas as rotas de leitura', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'alvo')
    simulado.usuario = await criarFundador()
    for (const rota of (await rotas()).filter((r) => r.nome.startsWith('GET '))) {
      const resposta = await rota.chamar(alvo)
      expect(resposta.status, rota.nome).toBe(200)
    }
  })

  it('o fundador que não concluiu o onboarding não age pelo painel', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'alvo')
    const fundador = await criarContaDeTeste(d1, 'fundador')
    await daConta(d1, fundador).atualizar(contas, { papel: 'fundador' })
    simulado.usuario = fundador
    const resposta = await pedir('contas/[id]/envios', 'POST', { acao: 'pausar' }, alvo)
    expect(resposta.status).toBe(403)
    expect(await daConta(d1, alvo).primeiro(estadosDeEnvioDosVendedores)).toBeNull()
  })
})

describe('trial e avisos revisados', () => {
  it('dá trial (um por conta), libera o acesso, confirma o segundo e encerra', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'trial')
    simulado.usuario = await criarFundador()

    expect(
      (await pedir('contas/[id]/trial', 'POST', { acao: 'conceder', dias: 0 }, alvo)).status,
    ).toBe(400)
    const dado = await pedir('contas/[id]/trial', 'POST', { acao: 'conceder', dias: 3 }, alvo)
    expect(dado.status).toBe(200)
    const trialAte = (await daConta(d1, alvo).primeiro(contas))?.trialAte ?? 0
    expect(trialAte).toBeGreaterThan(Date.now() + 2 * 24 * 60 * 60 * 1000)
    const resumo = await repositorioDeAssinaturas(d1, alvo).resumo(Date.now())
    expect(resumo.permissoes.podeIniciarEnvios).toBe(true)
    expect(resumo.trial).toMatchObject({ vigente: true })

    // Um trial por conta: o segundo só com confirmação.
    expect(
      (await pedir('contas/[id]/trial', 'POST', { acao: 'conceder', dias: 3 }, alvo)).status,
    ).toBe(409)
    expect(
      (await pedir('contas/[id]/trial', 'POST', { acao: 'conceder', dias: 5, repetir: true }, alvo))
        .status,
    ).toBe(200)

    expect((await pedir('contas/[id]/trial', 'POST', { acao: 'encerrar' }, alvo)).status).toBe(200)
    const depois = await repositorioDeAssinaturas(d1, alvo).resumo(Date.now() + 1000)
    expect(depois.permissoes.podeIniciarEnvios).toBe(false)
    // Trial encerrado não tem carência: nada fica liberado e a conexão sai na rotina.
    expect(depois.permissoes.podeLerEResponder).toBe(false)
    expect(depois.permissoes.manterConexao).toBe(false)
  })

  it('marca os avisos do provedor como revisados e eles saem dos alertas', async () => {
    const d1 = bancoDeTeste()
    await global(d1).inserir(avisosRecebidos, {
      id: crypto.randomUUID(),
      provedor: 'whatsmiau',
      idNoProvedor: `aviso-${crypto.randomUUID()}`,
      instancia: 'pj-closer-desconhecida',
      tipo: 'conexao',
      corpo: {},
      estado: 'ignorado',
      erro: 'instância desconhecida',
      recebidoEm: Date.now() - 60_000,
    })
    simulado.usuario = await criarFundador()
    const antes = await repositorioAdmin(d1).alertas(Date.now())
    expect(antes.avisos.deInstanciaDesconhecida).toBeGreaterThan(0)
    expect((await pedir('avisos/revisados', 'POST', {})).status).toBe(200)
    const depois = await repositorioAdmin(d1).alertas(Date.now())
    expect(depois.avisos.deInstanciaDesconhecida).toBe(0)
  })
})

describe('isenção e conta de teste', () => {
  it('isenta, tira a isenção e marca a conta de teste, com auditoria', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'alvo')
    simulado.usuario = await criarFundador()

    expect((await pedir('contas/[id]/isencao', 'POST', { acao: 'isentar' }, alvo)).status).toBe(200)
    expect((await daConta(d1, alvo).primeiro(assinaturas))?.meio).toBe('isenta')
    expect((await pedir('contas/[id]/isencao', 'POST', { acao: 'isentar' }, alvo)).status).toBe(409)
    expect((await pedir('contas/[id]/isencao', 'POST', { acao: 'remover' }, alvo)).status).toBe(200)
    expect(await daConta(d1, alvo).primeiro(assinaturas)).toBeNull()

    expect((await pedir('contas/[id]/teste', 'POST', { teste: true }, alvo)).status).toBe(200)
    expect((await daConta(d1, alvo).primeiro(contas))?.teste).toBe(true)
    expect((await pedir('contas/[id]/teste', 'POST', { teste: true }, alvo)).status).toBe(409)

    const tipos = (
      await global(d1).selecionar(acoesAdministrativas, eq(acoesAdministrativas.contaAlvo, alvo))
    ).map((a) => a.tipo)
    expect(tipos).toEqual(
      expect.arrayContaining(['isentar_conta', 'remover_isencao', 'marcar_teste']),
    )
  })

  it('não isenta quem tem assinatura paga em andamento', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'pagante')
    await daConta(d1, alvo).inserir(assinaturas, {
      id: crypto.randomUUID(),
      estado: 'ativa',
      meio: 'cartao',
      precoCentavos: 14_700,
      iniciadaEm: Date.now() - 1000,
      periodoAte: Date.now() + 1_000_000,
      criadoEm: Date.now(),
      atualizadoEm: Date.now(),
    })
    simulado.usuario = await criarFundador()
    const resposta = await pedir('contas/[id]/isencao', 'POST', { acao: 'isentar' }, alvo)
    expect(resposta.status).toBe(409)
    expect((await daConta(d1, alvo).primeiro(assinaturas))?.meio).toBe('cartao')
  })
})

describe('chave das empresas novas (receita_ligada)', () => {
  it('conta comum e visitante sem login não mudam a chave: nada muda no banco', async () => {
    const d1 = bancoDeTeste()
    const antes = await global(d1).contar(acoesAdministrativas)
    for (const usuario of [await criarContaDeTeste(d1, 'comum'), null]) {
      simulado.usuario = usuario
      const resposta = await pedir('receita', 'POST', { ligada: true })
      expect(resposta.status).toBe(usuario ? 404 : 401)
    }
    expect(await receitaLigada(d1)).toBe(false)
    expect(await global(d1).contar(acoesAdministrativas)).toBe(antes)
  })

  it('o fundador liga e desliga, com a auditoria no nome dele', async () => {
    const d1 = bancoDeTeste()
    const fundador = await criarFundador()
    simulado.usuario = fundador

    expect((await pedir('receita', 'POST', { ligada: 'sim' })).status).toBe(400)
    expect(await receitaLigada(d1)).toBe(false)

    const ligar = await pedir('receita', 'POST', { ligada: true, justificativa: 'lançamento' })
    expect(ligar.status).toBe(200)
    expect(await ligar.json()).toEqual({ ok: true, ligada: true })
    expect(await receitaLigada(d1)).toBe(true)

    expect((await pedir('receita', 'POST', { ligada: false })).status).toBe(200)
    expect(await receitaLigada(d1)).toBe(false)

    const auditoria = await global(d1).selecionar(
      acoesAdministrativas,
      eq(acoesAdministrativas.autor, fundador),
    )
    expect(auditoria.map((a) => ({ tipo: a.tipo, detalhe: a.detalhe }))).toEqual(
      expect.arrayContaining([
        { tipo: 'ligar_receita', detalhe: { justificativa: 'lançamento' } },
        { tipo: 'desligar_receita', detalhe: null },
      ]),
    )
    await global(d1).apagar(configuracoes, eq(configuracoes.chave, CHAVE_RECEITA_LIGADA))
  })
})

describe('ações do fundador', () => {
  it('pausa e retoma os envios da conta da URL, com o autor da sessão na auditoria', async () => {
    const d1 = bancoDeTeste()
    const alvo = await criarContaDeTeste(d1, 'alvo')
    const fundador = await criarFundador()
    simulado.usuario = fundador

    const pausa = await pedir(
      'contas/[id]/envios',
      'POST',
      // `autor` e `contaAlvo` no corpo são ignorados: valem a sessão e a URL.
      { acao: 'pausar', justificativa: 'teste', autor: alvo, contaAlvo: fundador },
      alvo,
    )
    expect(pausa.status).toBe(200)
    expect(await pausa.json()).toMatchObject({
      ok: true,
      registro: {
        tipo: 'pausar_envios',
        contaAlvo: alvo,
        autor: fundador,
        detalhe: { justificativa: 'teste', pausaAnterior: null },
      },
    })
    expect(await daConta(d1, alvo).primeiro(estadosDeEnvioDosVendedores)).toMatchObject({
      pausado: true,
      motivoDaPausa: 'administracao',
    })
    expect(await daConta(d1, fundador).primeiro(estadosDeEnvioDosVendedores)).toBeNull()

    const repetida = await pedir('contas/[id]/envios', 'POST', { acao: 'pausar' }, alvo)
    expect(repetida.status).toBe(409)
    expect(await repetida.json()).toMatchObject({
      motivo: 'ja_pausada',
      pausaAtual: 'administracao',
    })

    const retomada = await pedir('contas/[id]/envios', 'POST', { acao: 'retomar' }, alvo)
    expect(retomada.status).toBe(200)
    expect(await daConta(d1, alvo).primeiro(estadosDeEnvioDosVendedores)).toMatchObject({
      pausado: false,
    })

    const historico = await pedir('acoes', 'GET', null, '', `?conta=${alvo}`)
    const { itens } = (await historico.json()) as { itens: { tipo: string }[] }
    expect(itens.map((i) => i.tipo)).toEqual(['retomar_envios', 'pausar_envios'])
  })

  it('recusa pedido malformado, conta inexistente e justificativa longa demais', async () => {
    const alvo = await criarContaDeTeste(bancoDeTeste(), 'alvo')
    simulado.usuario = await criarFundador()
    const envios = (corpo: unknown, id = alvo as string) =>
      pedir('contas/[id]/envios', 'POST', corpo, id)

    expect((await envios({})).status).toBe(400)
    expect((await envios({ acao: 'apagar' })).status).toBe(400)
    expect((await envios({ acao: 'pausar', justificativa: 'x'.repeat(501) })).status).toBe(400)
    expect((await envios({ acao: 'pausar' }, 'conta-que-nao-existe')).status).toBe(404)
    expect((await envios({ acao: 'retomar' })).status).toBe(409)
    expect((await pedir('bloqueios', 'DELETE', {})).status).toBe(400)
    expect(await daConta(bancoDeTeste(), alvo).primeiro(estadosDeEnvioDosVendedores)).toBeNull()
  })

  it('remove um número da lista de bloqueio e a segunda tentativa avisa que ele já saiu', async () => {
    const d1 = bancoDeTeste()
    const origem = await criarContaDeTeste(d1, 'origem')
    const fundador = await criarFundador()
    simulado.usuario = fundador
    const telefone = '5511912340077'
    await global(d1)
      .inserir(tabelaDeBloqueios, { telefone, motivo: 'recusa', origemConta: origem, criadoEm: 5 })
      .onConflictDoNothing()

    const remocao = await pedir('bloqueios', 'DELETE', {
      telefone: '(11) 91234-0077',
      justificativa: 'engano',
    })
    expect(remocao.status).toBe(200)
    expect(await remocao.json()).toMatchObject({
      registro: { tipo: 'remover_bloqueio', telefone, autor: fundador },
    })
    expect(
      await global(d1).primeiro(tabelaDeBloqueios, eq(tabelaDeBloqueios.telefone, telefone)),
    ).toBeNull()

    const repetida = await pedir('bloqueios', 'DELETE', { telefone })
    expect(repetida.status).toBe(409)
    expect(await repetida.json()).toMatchObject({ motivo: 'nao_bloqueado' })

    // O histórico não entrega a conta que gerou o bloqueio.
    const historico = await pedir('acoes', 'GET', null, '', '?tipo=remover_bloqueio&limite=50')
    const texto = JSON.stringify(await historico.json())
    expect(texto).toContain(telefone)
    expect(texto).not.toContain(origem)
  })
})

describe('pedido de apagamento de uma empresa (#396)', () => {
  it('só o fundador apaga: a conta comum recebe 404 e o número fica onde estava', async () => {
    const d1 = bancoDeTeste()
    const telefone = '5511912340077'
    const corpo = { alvo: telefone, confirmacao: telefone, justificativa: 'Pedido do titular' }
    const antes = await global(d1).contar(acoesAdministrativas)

    for (const usuario of [await criarContaDeTeste(d1, 'comum'), null]) {
      simulado.usuario = usuario
      const esperado = usuario ? 404 : 401
      expect((await pedir('apagamento', 'POST', corpo)).status).toBe(esperado)
    }
    expect(await global(d1).contar(acoesAdministrativas)).toBe(antes)
    expect(
      await global(d1).primeiro(tabelaDeBloqueios, eq(tabelaDeBloqueios.telefone, telefone)),
    ).toBeNull()

    const fundador = await criarFundador()
    simulado.usuario = fundador
    const errada = await pedir('apagamento', 'POST', { ...corpo, confirmacao: '5511912340078' })
    expect(errada.status).toBe(400)
    const feita = await pedir('apagamento', 'POST', corpo)
    expect(feita.status).toBe(200)
    expect(await feita.json()).toMatchObject({
      jaAtendido: false,
      registro: { tipo: 'apagar_empresa', telefone, autor: fundador },
    })
    expect(
      await global(d1).primeiro(tabelaDeBloqueios, eq(tabelaDeBloqueios.telefone, telefone)),
    ).toMatchObject({ motivo: 'pedido', origemConta: null })
  })
})

describe('respostas ao fundador', () => {
  const chamar = async (pasta: string, consulta = '') => {
    simulado.usuario = await criarFundador()
    const modulo = await modulos[`./${pasta}/route.ts`]?.()
    if (!modulo?.GET) throw new Error(`Rota não encontrada: ${pasta}`)
    const id = pasta.split('/').pop() ?? ''
    const resposta = await modulo.GET(
      new Request(`https://pj-closer.teste/api/admin/${pasta}${consulta}`),
      { params: Promise.resolve({ id }) },
    )
    return { status: resposta.status, corpo: (await resposta.json()) as Record<string, unknown> }
  }

  it('a visão geral traz clientes, pagantes, conexões e alertas', async () => {
    const { corpo } = await chamar('visao-geral')
    expect(corpo).toMatchObject({
      contas: { total: expect.any(Number) },
      pagantes: { quantidade: expect.any(Number), mrrCentavos: expect.any(Number) },
      conexoes: { contratadas: CONEXOES_CONTRATADAS - INSTANCIAS_DE_OUTROS_PROJETOS },
      hoje: { abordagens: expect.any(Number) },
      seteDias: { recusas: expect.any(Number) },
      alertasAbertos: expect.any(Number),
    })
  })

  it('a lista de contas respeita o limite pedido e o teto', async () => {
    await criarContaDeTeste(bancoDeTeste(), 'extra')
    const pequeno = await chamar('contas', '?limite=1')
    expect(pequeno.corpo).toMatchObject({ limite: 1, pagina: 1 })
    expect(pequeno.corpo.itens).toHaveLength(1)
    const enorme = await chamar('contas', '?limite=100000')
    expect(enorme.corpo.limite).toBe(50)
  })

  it('conta que não existe responde 404 também ao fundador', async () => {
    const { status } = await chamar('contas/[id]')
    expect(status).toBe(404)
  })

  it('a consulta de bloqueio diz se o número está na lista, sem a conta de origem', async () => {
    const origem = await criarContaDeTeste(bancoDeTeste(), 'origem')
    await global(bancoDeTeste())
      .inserir(tabelaDeBloqueios, {
        telefone: '5511912340001',
        motivo: 'pedido',
        origemConta: origem,
        criadoEm: 1_000,
      })
      .onConflictDoNothing()

    const achado = await chamar('bloqueios', '?telefone=(11)%2091234-0001')
    expect(achado.corpo).toEqual({
      bloqueado: true,
      bloqueio: { telefone: '5511912340001', motivo: 'pedido', criadoEm: 1_000 },
    })
    const livre = await chamar('bloqueios', '?telefone=11912340002')
    expect(livre.corpo).toEqual({ bloqueado: false, bloqueio: null })
    const lista = await chamar('bloqueios')
    expect(JSON.stringify(lista.corpo)).not.toContain(origem)
  })
})

describe('guarda das páginas', () => {
  it('exigirFundador: conta comum cai em "não encontrado"; sem login vai para a entrada', async () => {
    simulado.usuario = await criarContaDeTeste(bancoDeTeste(), 'comum')
    await expect(exigirFundador()).rejects.toThrow('NAO_ENCONTRADO')
    simulado.usuario = null
    await expect(exigirFundador()).rejects.toThrow('REDIRECIONADO:/entrar')
  })

  it('exigirFundador: o fundador passa', async () => {
    const fundador = await criarFundador()
    simulado.usuario = fundador
    expect((await exigirFundador()).contaId).toBe(fundador)
  })

  it('comFundador responde 404 à conta comum mesmo em rota que escreve', async () => {
    simulado.usuario = await criarContaDeTeste(bancoDeTeste(), 'comum')
    const tratar = vi.fn(async () => Response.json({ ok: true }))
    const resposta = await comFundador(tratar)(new Request('https://pj-closer.teste/x'), {})
    expect(resposta.status).toBe(404)
    expect(tratar).not.toHaveBeenCalled()
  })
})
