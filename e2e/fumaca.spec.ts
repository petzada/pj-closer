// Teste de fumaça do PJ Closer. Os três primeiros conferem o básico sem login; o último é o caminho
// feliz do marco A, de ponta a ponta, sem rede externa:
//
//   Entrar com Google -> CNPJ, site e perfil gerado (fase A) -> começo em conversa com a assistente -> Assinar (a conta do fundador é isenta) ->
//   número conectado -> onde avisar e dias e horário -> Início -> busca -> campanha ->
//   o motor aborda -> o lead responde -> o bot responde -> o lead quer proposta ->
//   passagem em "precisa de você" -> o usuário assume pela plataforma -> marca fechado.
//
// A interface roda de verdade (o build de produção no `next start`, com a rede simulada de
// `e2e/simulador/rede.mjs`). O motor não tem como rodar sozinho aqui (o agendador é o gatilho de um
// minuto da Cloudflare e os avisos do WhatsApp chegam pela internet): este teste chama as funções
// dele direto, no mesmo D1 local que a interface usa, com provedor de WhatsApp e modelo de IA
// simulados. É o que fica fora da interface: o agendador (`processarConta` no lugar do gatilho), a
// rota de avisos (chamada sem o segredo do caminho) e a fila (`FILA_AVISOS` em memória, sem o atraso
// de 15 a 45 s).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { eq } from 'drizzle-orm'
import { getPlatformProxy } from 'wrangler'
import type { ExecutionContext } from '@cloudflare/workers-types'

import { criarModuloDeAvisos } from '../motor/src/avisos'
import type { DependenciasDosAvisos } from '../motor/src/avisos/dependencias'
import { receberAvisoDoWhatsApp } from '../motor/src/avisos/entrada'
import type { Ambiente } from '../motor/src/ambiente'
import { processarConta } from '../motor/src/campanha/conta'
import type { ContextoDoMotor } from '../motor/src/modulo'
import { tratarPassagemPedida } from '../motor/src/passagem/passagem'
import { gerarAvisoDePassagem } from '../shared/agente/aviso-de-passagem'
import { lerCnpj } from '../shared/conta/cnpj'
import { idConta, type IdConta } from '../shared/contratos/conta'
import type { EventoDoMotor } from '../shared/contratos/eventos'
import type { ModeloDeIA, PedidoDeGeracao, RespostaDoModelo } from '../shared/contratos/ia'
import type { DestinoDoEnvio, ProvedorWhatsApp } from '../shared/contratos/whatsapp'
import { daConta, global } from '../shared/db/dono'
import { assinaturas, conexoes, estadosDeEnvioDosVendedores, usuarios } from '../shared/db/esquema'
import { repositorioDeConexoes } from '../shared/db/repos/conexoes/conexoes'
import {
  aprovacaoInicialLigada,
  repositorioDeAprovacao,
} from '../shared/db/repos/aprovacao/aprovacao'
import { repositorioDeContas } from '../shared/db/repos/contas/contas'
import { repositorioDaConfiguracaoDoAgente } from '../shared/db/repos/perfil/configuracao-do-agente'
import { DIA_MS, HORA_MS, type Instante } from '../shared/contratos/tempo'
import { ATRASO_MAXIMO_NA_ABERTURA_MS } from '../shared/regras/agenda'
import { horarioDeBrasilia, meiaNoiteSeguinte } from '../shared/regras/brasilia'
import { CARENCIA_DA_CONEXAO_NOVA_MS } from '../shared/regras/inicio'
import { normalizarAviso } from '../shared/whatsapp/avisos'
import { vendedorPrincipalDa } from '../shared/contratos/vendedor'

// A política de conteúdo bloqueia (#393): nenhuma página do caminho pode ter recurso barrado por ela.
const violacoesDeCsp = new WeakMap<Page, string[]>()
test.beforeEach(({ page }) => {
  const violacoes: string[] = []
  violacoesDeCsp.set(page, violacoes)
  page.on('console', (mensagem) => {
    if (mensagem.type() === 'error' && /Content Security Policy/i.test(mensagem.text())) {
      violacoes.push(`${page.url()}: ${mensagem.text()}`)
    }
  })
})
test.afterEach(({ page }) => {
  expect(violacoesDeCsp.get(page) ?? []).toEqual([])
})

test('a raiz mostra a página de venda e leva ao login', async ({ page }) => {
  await page.goto('/')
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Acha as empresas, chama no WhatsApp e põe a reunião na sua agenda.',
    }),
  ).toBeVisible()
  await page.getByRole('link', { name: 'Entrar', exact: true }).click()
  await expect(page).toHaveURL(/\/entrar$/)
  await expect(page.getByRole('button', { name: 'Entrar com Google' })).toBeVisible()
})

test('a área logada exige login', async ({ page }) => {
  for (const rota of ['/inicio', '/conversas', '/comecar', '/admin']) {
    await page.goto(rota)
    await expect(page, rota).toHaveURL(/\/entrar$/)
  }
})

test('a API de sessão responde sem login', async ({ request }) => {
  const resposta = await request.get('/api/auth/get-session')
  expect(resposta.ok()).toBe(true)
})

// ---------------------------------------------------------------------------------------------
// Caminho feliz
// ---------------------------------------------------------------------------------------------

const PASTA = process.env.PJ_CLOSER_E2E_DIR ?? '.wrangler/e2e'
const SEGUNDO = 1_000

/** Os mesmos telefones que o simulador da rede monta a partir da semente. */
const telefone = (semente: string, final: number) => `55119${semente}${final}`

function escreverEstadoDoSimulador(estado: { semente: string; conexao: 'fechada' | 'aberta' }) {
  mkdirSync(PASTA, { recursive: true })
  writeFileSync(join(PASTA, 'estado.json'), JSON.stringify(estado))
}

/** O que a interface mandou pelo WhatsApp (gravado pelo simulador da rede). */
function enviosDaInterface(): { para: string; texto: string }[] {
  try {
    return readFileSync(join(PASTA, 'envios.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((linha) => JSON.parse(linha))
  } catch {
    return []
  }
}

/** Provedor de WhatsApp do motor: guarda o que foi enviado e confirma todos os números. */
function provedorDoMotor() {
  const enviados: { para: DestinoDoEnvio; texto: string }[] = []
  const provedor: ProvedorWhatsApp = {
    nome: 'whatsmiau',
    async criarConexao() {},
    async removerConexao() {},
    async obterQr() {
      return null
    },
    async estadoDaConexao() {
      return { estado: 'conectada', numero: null }
    },
    async enviarTexto(_instancia, envio) {
      enviados.push(envio)
      return { idProvedor: `MOTOR${enviados.length}` }
    },
    async enviarPresenca() {},
    async verificarNumeros(_instancia, numeros) {
      return numeros.map((numero) => ({
        numero,
        temWhatsApp: true,
        jid: `${numero}@s.whatsapp.net`,
      }))
    },
    normalizarAviso,
    async baixarMidia() {
      throw new Error('sem mídia no teste de fumaça')
    },
  }
  return { provedor, enviados }
}

const PRIMEIRA_MENSAGEM =
  'Olá! Aqui é Ana, da Exemplo Web. Crio sites para barbearias aqui de Santo André e pensei em vocês. Posso contar como funciona?'
const RESPOSTA_DO_BOT =
  'Funciona assim: monto um site simples para a barbearia, com endereço, horários, serviços e um botão para chamar no WhatsApp. Quer que eu prepare uma proposta para vocês?'
const AVISO_AO_LEAD = 'Combinado! Vou preparar a proposta e continuo a conversa com você por aqui.'

/**
 * Modelo de IA simulado: a primeira mensagem e o aviso de passagem saem do texto da vez; na decisão
 * (saída estruturada), quem pede proposta é passado para o usuário e o resto recebe a resposta.
 */
function modeloDoMotor(): ModeloDeIA & { textoDaVez: string } {
  return {
    id: 'haiku',
    textoDaVez: PRIMEIRA_MENSAGEM,
    async gerar(pedido: PedidoDeGeracao): Promise<RespostaDoModelo> {
      const base = {
        uso: { tokensEntrada: 100, tokensSaida: 20, tokensEmCache: 0 },
        modeloExato: 'haiku-simulado',
        motivoDeParada: 'fim' as const,
      }
      if (!pedido.esquemaJson) return { ...base, texto: this.textoDaVez }
      const ultima = pedido.mensagens.at(-1)?.texto ?? ''
      const json = /proposta/i.test(ultima)
        ? { acao: 'passar_interesse', texto: '', resumo: 'Quer receber uma proposta de site.' }
        : { acao: 'responder', texto: RESPOSTA_DO_BOT, resumo: '' }
      return { ...base, texto: JSON.stringify(json), json }
    },
  }
}

/** Conta criada pelo login de teste (a semente identifica o e-mail). */
async function contaDoTeste(d1: Ambiente['DB'], semente: string): Promise<IdConta> {
  const usuario = await global(d1).primeiro(
    usuarios,
    eq(usuarios.email, `fundador.e2e.${semente}@pj-closer.test`),
  )
  expect(usuario, 'o login de teste criou o usuário').toBeTruthy()
  return idConta(usuario!.id)
}

const JANELA_DO_TESTE = { dias: [1, 2, 3, 4, 5, 6], inicioMinutos: 8 * 60, fimMinutos: 20 * 60 }

/**
 * Relógio do motor no teste: 10h de Brasília do primeiro dia útil (segunda a sexta) depois de hoje.
 * Dentro da janela, com folga para a carência de 1 h, e sempre no futuro: a interface grava no
 * horário real (conexão, campanha, fila), e o motor só envia o que está agendado até o relógio dele.
 * O horário real escolhe só o dia; a hora é sempre a mesma, e o resultado não depende de quando o
 * teste roda.
 */
function relogioDoMotor(agoraReal: Instante): Instante {
  let meiaNoite = meiaNoiteSeguinte(agoraReal)
  const diasUteis = JANELA_DO_TESTE.dias.filter((dia) => dia >= 1 && dia <= 5)
  while (!diasUteis.includes(horarioDeBrasilia(meiaNoite).diaDaSemana)) meiaNoite += DIA_MS
  return meiaNoite + 10 * HORA_MS
}

async function entrarComGoogle(page: Page) {
  // O Google de verdade fica de fora: a ida ao Google volta direto para o retorno do login, com o
  // mesmo `state`. A troca do código pelo token é respondida pelo simulador da rede.
  await page.route('https://accounts.google.com/**', async (rota) => {
    const pedido = new URL(rota.request().url())
    const retorno = new URL(pedido.searchParams.get('redirect_uri')!)
    retorno.searchParams.set('code', 'codigo-de-teste')
    retorno.searchParams.set('state', pedido.searchParams.get('state')!)
    await rota.fulfill({ status: 302, headers: { location: retorno.toString() } })
  })
  await page.goto('/entrar')
  await page.getByRole('button', { name: 'Entrar com Google' }).click()
  await expect(page).toHaveURL(/\/comecar$/)
}

/** Município do teste, como na tabela `municipios` do banco da Receita. */
const SANTO_ANDRE = { codigo: '7075', nome: 'Santo André', uf: 'SP' }

/** CNPJ fictício com os dígitos verificadores certos, um por execução (o CNPJ é único entre as contas). */
function cnpjDoTeste(semente: string): string {
  const base = `99${semente}000`.slice(0, 12)
  for (let verificadores = 0; verificadores < 100; verificadores++) {
    const cnpj = lerCnpj(base + String(verificadores).padStart(2, '0'))
    if (cnpj) return cnpj
  }
  throw new Error('Nenhum CNPJ válido para a semente.')
}

async function concluirOnboarding(page: Page, semente: string) {
  const enviar = page.getByRole('button', { name: 'Enviar', exact: true })

  // Fase A (E2.1): o CNPJ (a consulta pública fica fora no teste e ele entra pelos dígitos), o site
  // e o perfil gerado. Sem a chave do IP no teste, o site não é lido: "Preencher à mão" leva às
  // perguntas curtas, que viram o perfil sem IA. "Está certo" segue para a conversa.
  // O preenchimento pode cair antes da hidratação e se perder: repete até o botão liberar.
  const continuar = page.getByRole('button', { name: 'Continuar', exact: true })
  await expect(async () => {
    await page.getByLabel('CNPJ').fill(cnpjDoTeste(semente))
    await expect(continuar).toBeEnabled({ timeout: 1_000 })
  }).toPass({ timeout: 30_000 })
  await continuar.click()
  await page.getByLabel('Site ou Instagram').fill('barbearia.exemplo.com.br')
  await page.getByRole('button', { name: 'Montar meu perfil', exact: true }).click()
  await page.getByRole('button', { name: 'Preencher à mão', exact: true }).click()
  await page.getByLabel('O que você vende?').fill('Sites para barbearias')
  await page.getByLabel('Para que tipo de empresa?').fill('Barbearias')
  await page.getByRole('button', { name: 'Montar meu perfil', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Confere?' })).toBeVisible({
    timeout: 30 * SEGUNDO,
  })
  await page.getByRole('button', { name: 'Está certo', exact: true }).click()

  // O começo em conversa com a assistente (#595): o tipo de empresa num toque e a cidade escrita. A cidade
  // é conferida na lista (simulada; o município está no banco local da Receita, semeado no começo
  // do teste) e a busca grátis no Google (simulado) vira as empresas da campanha.
  await page.getByRole('button', { name: 'Barbearia', exact: true }).click()
  await page.route('**/api/cidades?**', (rota) =>
    rota.fulfill({ json: { cidades: [SANTO_ANDRE] } }),
  )
  await page.getByRole('textbox', { name: 'Cidade ou CEP' }).fill('Santo André')
  await enviar.click()

  // Três empresas, menos que o mínimo: a assistente sugere outra cidade, e a conta segue com as três.
  await page.getByRole('button', { name: 'Seguir com 3' }).click({ timeout: 30 * SEGUNDO })
  await expect(page.getByText('Achei', { exact: true })).toBeVisible()

  // O aceite dos termos num toque e o que você vende (a resposta vale como aceite da
  // responsabilidade pela oferta). O nome de apresentação sai do login.
  await page.getByRole('button', { name: 'Aceito', exact: true }).click()
  await page.getByRole('button', { name: 'Sites', exact: true }).click()
  await expect(page.getByText('Pronto. É assim que vou abordar as 3:')).toBeVisible({
    timeout: 30 * SEGUNDO,
  })

  // A conta do fundador é isenta: "Continuar" monta a campanha e a conversa segue sem pagamento.
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await expect(page.getByText(/Falta só conectar o seu WhatsApp\./)).toBeVisible({
    timeout: 30 * SEGUNDO,
  })

  // O Assinar reconhece a conta em dia e devolve à configuração.
  await page.goto('/assinar')
  await page.getByRole('link', { name: 'Continuar a configuração' }).click()
  await expect(page).toHaveURL(/\/comecar$/)

  // Depois de pagar, o número primeiro (quadro 08), na tela Número.
  await page.getByRole('button', { name: 'Conectar agora' }).click()
  await expect(page).toHaveURL(/\/numero$/, { timeout: 30 * SEGUNDO })
  await page.getByRole('button', { name: 'Conectar número' }).click()
  // O QR code abre direto: o risco do número fica só nos Termos (27/11/2026).
  await expect(page.getByAltText('QR code para conectar o WhatsApp')).toBeVisible()
  // O chip leu o QR code: o WhatsMiau simulado passa a dizer que a conexão abriu, e a tela Número
  // devolve a pessoa à conversa para onde avisar e os dias e o horário.
  escreverEstadoDoSimulador({ semente, conexao: 'aberta' })
  await expect(page).toHaveURL(/\/comecar$/, { timeout: 30 * SEGUNDO })
  await expect(page.getByText(/Número conectado! Onde te aviso/)).toBeVisible()
  await page.getByRole('button', { name: 'Só no e-mail' }).click()
  await page.getByRole('button', { name: /^De segunda a sexta/ }).click()
  await page.getByRole('button', { name: 'Ir para o Início' }).click()
  await expect(page).toHaveURL(/\/inicio$/, { timeout: 30 * SEGUNDO })
}

test('caminho feliz: do login à venda fechada', async ({ page }) => {
  const inicioDoTeste = Date.now()
  const semente = String(Math.floor(Math.random() * 1e7)).padStart(7, '0')
  rmSync(join(PASTA, 'envios.jsonl'), { force: true })
  escreverEstadoDoSimulador({ semente, conexao: 'fechada' })

  // O mesmo D1 local do servidor (arquivo em .wrangler/state), para o motor.
  const plataforma = await getPlatformProxy<{ DB: Ambiente['DB']; RECEITA: Ambiente['DB'] }>({
    configPath: 'wrangler.jsonc',
  })
  try {
    const d1 = plataforma.env.DB
    // A cidade da prévia (e da busca do Google) sai da tabela `municipios` da Receita.
    await plataforma.env.RECEITA.prepare(
      'insert or replace into municipios (codigo, nome, uf, nome_normalizado) values (?, ?, ?, ?)',
    )
      .bind(SANTO_ANDRE.codigo, SANTO_ANDRE.nome, SANTO_ANDRE.uf, 'santo andre')
      .run()

    // 1. Login e onboarding, pela interface.
    await entrarComGoogle(page)
    await concluirOnboarding(page, semente)
    const contaId = await contaDoTeste(d1, semente)
    // A janela de envio mais larga possível (segunda a sábado, das 8h às 20h), como o usuário
    // escolheria na tela Conta: o onboarding deixa a janela no padrão.
    await repositorioDeContas(d1, contaId).salvarAvisosEJanela(
      { janela: JANELA_DO_TESTE },
      Date.now(),
    )
    // A aprovação das 20 primeiras vem ligada (RF29). O caminho daqui é o do agente liberado: o
    // gestor libera antes das 20, como pode fazer na tela do agente.
    // O perfil gerado no onboarding (E2.1) traz as perguntas de qualificação (RF27), que seguram a
    // passagem até o lead responder. O roteiro do lead simulado aqui não as responde (a qualificação
    // tem os testes dela, E5.1): sem as perguntas, a conversa segue o caminho de antes.
    expect(
      await repositorioDaConfiguracaoDoAgente(
        d1,
        contaId,
        vendedorPrincipalDa(contaId),
      ).salvarPerguntas([], Date.now()),
    ).toBe(true)
    expect(await aprovacaoInicialLigada(d1)).toBe(true)
    expect(
      await repositorioDeAprovacao(d1, contaId).liberar(vendedorPrincipalDa(contaId), Date.now()),
    ).toBe(true)
    const conta = await repositorioDeContas(d1, contaId).obter()
    // A primeira conta do banco é a do fundador, que envia sem assinatura. Num banco local que já
    // tinha contas, esta é uma conta comum: ganha uma assinatura ativa para o motor enviar.
    if (conta?.papel !== 'fundador') {
      await daConta(d1, contaId).inserir(assinaturas, {
        id: crypto.randomUUID(),
        estado: 'ativa',
        meio: 'cartao',
        precoCentavos: 9_700,
        criadoEm: Date.now(),
        atualizadoEm: Date.now(),
      })
    }

    // A busca do Google numa tela só (RF10): o tipo de empresa, a cidade e o botão, sem tela de
    // entrada nem etapas. Para antes de buscar: a busca de verdade (com o Google simulado) já
    // rodou na prévia do onboarding.
    await page.goto('/buscar')
    await expect(page.getByRole('heading', { level: 1, name: 'Buscar empresas' })).toBeVisible()
    await expect(page.getByText('Só empresas sem site próprio')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Começar nova busca' })).toHaveCount(0)
    await page.getByLabel('Tipo de empresa').fill('Barbearia')
    await expect(page.getByText(/O PJ Closer procura até 60 no Google Maps/)).toBeVisible()
    // Sem cidade escolhida na lista, a busca não sai.
    await expect(page.getByRole('button', { name: 'Buscar empresas' })).toBeDisabled()

    // O motor, com o relógio fixo (`relogioDoMotor`). A interface gravou a abertura da conexão no
    // horário real; ela passa para o relógio do motor, que é de onde conta a carência de 1 h antes
    // da primeira mensagem (#116).
    const conexao = await repositorioDeConexoes(
      d1,
      contaId,
      vendedorPrincipalDa(contaId),
    ).obterAtiva()
    expect(conexao?.estado).toBe('conectada')
    const instancia = conexao!.instancia
    // A interface gravou quando a conexão abriu (âncora da carência em produção).
    expect(conexao!.conectadaEm).not.toBeNull()
    expect(conexao!.conectadaEm!).toBeGreaterThanOrEqual(inicioDoTeste)
    const conectadaEm = relogioDoMotor(Date.now())
    await daConta(d1, contaId).atualizar(conexoes, { conectadaEm }, eq(conexoes.id, conexao!.id))
    const fila: EventoDoMotor[] = []
    const ambiente = {
      DB: d1,
      FILA_AVISOS: {
        async send(evento: EventoDoMotor) {
          fila.push(evento)
        },
        async sendBatch(lote: { body: EventoDoMotor }[]) {
          fila.push(...lote.map((m) => m.body))
        },
      },
      SITE_URL: 'http://localhost:3000',
      MOTOR_URL: 'http://localhost:8787',
      WHATSMIAU_BASE_URL: 'https://api.whatsmiau.dev',
      MODELO_DE_IA: 'haiku',
      WHATSMIAU_API_KEY: 'e2e',
      WHATSMIAU_WEBHOOK_SECRET: 'e2e',
      EMAIL_WEBHOOK_SECRET: 'email-de-teste',
    } as unknown as Ambiente
    // O relógio anda sempre em segundos cheios. O WhatsApp informa o horário das mensagens em
    // segundos; com milissegundos no relógio, a mensagem do lead ficaria com horário anterior ao da
    // mensagem do bot gravada no mesmo segundo e o bot não responderia.
    const segundoCheio = (instante: number) => Math.ceil(instante / SEGUNDO) * SEGUNDO
    let relogio = conectadaEm
    const passo = () => (relogio += 5 * SEGUNDO)
    const contexto = (): ContextoDoMotor => ({
      ambiente,
      execucao: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      agora: passo(),
    })
    const { provedor, enviados } = provedorDoMotor()
    const modelo = modeloDoMotor()
    const depsDosAvisos: DependenciasDosAvisos = {
      provedor: () => provedor,
      modelo: () => modelo,
      transcrever: async () => '',
      aleatorio: () => 0.5,
    }
    const avisos = criarModuloDeAvisos(depsDosAvisos)

    /** Aviso do WhatsMiau na rota do motor, e a fila tratada até esvaziar. */
    async function avisoDoWhatsApp(corpo: unknown) {
      const resposta = await receberAvisoDoWhatsApp(
        new Request('http://localhost:8787/avisos/whatsmiau/e2e', {
          method: 'POST',
          // Como o WhatsMiau manda em produção: o nome da instância com o sufixo da conta dele.
          body: JSON.stringify({ instance: `${instancia}_df138d13`, ...(corpo as object) }),
        }),
        contexto(),
      )
      expect(resposta.status).toBe(200)
      while (fila.length > 0) {
        const evento = fila.shift()!
        if (evento.tipo === 'passagem.pedida') {
          modelo.textoDaVez = AVISO_AO_LEAD
          await tratarPassagemPedida(evento, {
            d1,
            provedor,
            criarModelo: () => modelo,
            gerarAviso: gerarAvisoDePassagem,
            siteUrl: ambiente.SITE_URL,
            agora: passo(),
          })
        } else if (evento.tipo !== 'conexao.mudou') {
          await avisos.evento!(evento, contexto())
        }
      }
    }

    // 2. O número só chega no aviso de conexão. Antes dele, a tela Número diz que está conectado.
    await page.goto('/numero')
    await expect(
      page.getByText('O número aparece aqui na próxima atualização da conexão.'),
    ).toBeVisible()
    const numeroDoBot = telefone(semente, 9)
    await avisoDoWhatsApp({
      event: 'connection.update',
      date_time: new Date(relogio).toISOString(),
      data: { state: 'open', wuid: `${numeroDoBot}@s.whatsapp.net` },
    })
    await page.reload()
    await expect(
      page.getByText(`(11) ${numeroDoBot.slice(4, 9)}-${numeroDoBot.slice(9)}`),
    ).toBeVisible()

    // 3. A campanha montada no onboarding, com as empresas da busca grátis, já está em foco.
    await page.goto('/campanhas')
    await expect(page.getByRole('heading', { name: 'Barbearia · Santo André' })).toBeVisible()
    await expect(page.getByText('1 de 2 vagas')).toBeVisible()

    // 4. O agendador. Logo depois de conectar, a conexão está na carência (#116): o ciclo não envia
    // e agenda a conta para depois de 1 h da conexão, com o atraso sorteado da abertura.
    modelo.textoDaVez = PRIMEIRA_MENSAGEM
    const depsDaCampanha = {
      d1,
      provedor,
      modelo: () => modelo,
      relogio: () => relogio,
      aleatorio: () => 0.5,
    }
    passo()
    const naCarencia = await processarConta(depsDaCampanha, contaId)
    expect(naCarencia).toMatchObject({ resultado: 'fora_de_hora' })
    expect(enviados).toHaveLength(0)
    const agendado =
      (await daConta(d1, contaId).primeiro(estadosDeEnvioDosVendedores))?.proximoEnvioEm ?? null
    expect(agendado).not.toBeNull()
    expect(agendado!).toBeGreaterThanOrEqual(conectadaEm + CARENCIA_DA_CONEXAO_NOVA_MS)
    expect(agendado!).toBeLessThanOrEqual(
      conectadaEm + CARENCIA_DA_CONEXAO_NOVA_MS + ATRASO_MAXIMO_NA_ABERTURA_MS,
    )

    // Passada a carência, no horário agendado, o ciclo aborda a primeira empresa da fila.
    relogio = segundoCheio(agendado!)
    const ciclo = await processarConta(depsDaCampanha, contaId)
    expect(ciclo).toMatchObject({ resultado: 'enviado', tipo: 'abordagem' })
    expect(enviados).toHaveLength(1)
    const abordagem = enviados[0]
    // No começo em conversa, a mensagem pronta vira a mensagem do usuário: sai com o nome da empresa
    // e a cidade, sem passar pela IA (só a abertura varia).
    expect(abordagem.texto).toContain('Barbearia Navalha de Ouro')
    expect(abordagem.texto).toContain('Santo André')
    const telefoneDoLead = 'telefone' in abordagem.para ? abordagem.para.telefone : ''
    expect(telefoneDoLead).toBe(telefone(semente, 1))
    const empresa = 'Barbearia Navalha de Ouro'

    // 5. O lead responde e o bot responde.
    // Cada mensagem do lead sai num passo novo do relógio: sempre depois de tudo que o bot já
    // mandou.
    let idDaMensagem = 0
    const leadEscreve = (texto: string) => {
      const escritaEm = passo()
      return avisoDoWhatsApp({
        event: 'messages.upsert',
        data: {
          key: {
            remoteJid: `${telefoneDoLead}@s.whatsapp.net`,
            fromMe: false,
            id: `LEAD${semente}${++idDaMensagem}`,
          },
          pushName: 'Zé da Navalha',
          message: { conversation: texto },
          messageTimestamp: escritaEm / SEGUNDO,
        },
      })
    }
    await leadEscreve('Oi, como funciona?')
    expect(enviados.at(-1)?.texto).toBe(RESPOSTA_DO_BOT)

    // 6. O lead quer proposta: o bot passa a conversa, avisa o lead e chama o usuário na conversa
    // "Você" do próprio número conectado (sem WhatsApp pessoal cadastrado).
    await leadEscreve('Gostei, quero sim uma proposta')
    const depoisDaPassagem = enviados.slice(-2)
    expect(depoisDaPassagem.map((e) => e.texto)).toEqual([
      AVISO_AO_LEAD,
      expect.stringContaining('🔥 Interessado esperando sua resposta'),
    ])
    // O texto novo (4.4): a empresa, o link curto da conversa e o número do aviso.
    expect(depoisDaPassagem[1].texto).toContain(empresa)
    expect(depoisDaPassagem[1].texto).toMatch(/\/c\/[0-9a-f]{10}/)
    expect(depoisDaPassagem[1].texto).toContain('(lembrete 1 de 3)')
    expect(depoisDaPassagem[1].para).toEqual({ telefone: numeroDoBot })

    // 7. "Esperam você": o usuário abre a conversa pelo Início, assume pela plataforma e fecha a venda.
    await page.goto('/inicio')
    // A primeira resposta de uma empresa abre a comemoração (uma vez só); "Agora não" fecha.
    const comemoracao = page.getByRole('dialog')
    await expect(comemoracao).toContainText(empresa)
    await comemoracao.getByRole('button', { name: 'Agora não' }).click()
    await expect(comemoracao).toBeHidden()
    // O Início mostra quantas esperam (sem a lista); com uma só, o botão abre a conversa dela.
    await expect(page.locator('[data-bloco="esperam-voce"]')).toContainText(empresa)
    const responder = page.getByRole('link', { name: 'Responder agora' })
    // Com uma empresa só, o botão leva direto à conversa dela (e não à lista).
    await expect(responder).toHaveAttribute('href', /conversa=/)
    await responder.click()
    // O resumo do PJ Closer abre pela ficha "Resumo", acima do campo de resposta.
    await page.getByRole('button', { name: 'Resumo' }).click()
    const resumo = page.getByRole('dialog')
    await expect(resumo.getByText('Quer receber uma proposta de site.')).toBeVisible()
    await resumo.getByRole('button', { name: 'Fechar' }).click()
    await expect(resumo).toBeHidden()
    await expect(page.getByText(RESPOSTA_DO_BOT)).toBeVisible()

    const minhaMensagem = 'Oi! Aqui é o Marcio. Vou montar a proposta e te mando por aqui.'
    await page.getByLabel(`Sua resposta para ${empresa}`).fill(minhaMensagem)
    await page.getByRole('button', { name: 'Enviar mensagem' }).click()
    // Depois da resposta, o cabeçalho da conversa diz que ela está com o usuário.
    await expect(
      page.getByRole('region', { name: 'Conversa aberta' }).getByText('Com você', { exact: true }),
    ).toBeVisible()
    await expect
      .poll(() => enviosDaInterface().find((envio) => envio.texto === minhaMensagem)?.para)
      .toBe(telefoneDoLead)

    await page.getByRole('button', { name: 'Fechei a venda' }).click()
    await page.getByLabel('Valor da venda (opcional)').fill('1.500,00')
    await page.getByRole('button', { name: 'Marcar como fechada' }).click()
    await expect(page.getByText('Venda marcada como fechada.')).toBeVisible()

    await page.goto('/funil')
    await expect(page.getByRole('heading', { name: /Fechado/ }).first()).toBeVisible()
    await expect(page.getByText(empresa).first()).toBeVisible()
  } finally {
    await plataforma.dispose()
  }
})
