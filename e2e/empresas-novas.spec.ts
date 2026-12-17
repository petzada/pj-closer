// Teste de fumaça das empresas novas (RF4): a chave `receita_ligada` esconde e mostra a tela e a
// escolha da fonte em "Buscar", e as 3 etapas mostram o ganho e guardam as escolhas no endereço ("Voltar" do
// navegador e recarga). Para na etapa 3, sem rodar a busca de verdade (essa verifica o WhatsApp
// pela conexão da conta, coberta pelos testes da RF3).
//
// Não passa pelo login com Google nem pelo onboarding: o caminho feliz (`fumaca.spec.ts`) conta
// com que a conta dele seja a mais antiga do banco (a do fundador), e o login simulado
// usa o arquivo de estado do simulador, que é dele. Aqui a conta nasce direto no D1 local, com a
// sessão assinada como a biblioteca de login assina, e com data de criação no futuro, para nunca
// passar na frente da conta do caminho feliz.
import { expect, test } from '@playwright/test'
import { eq } from 'drizzle-orm'
import { getPlatformProxy } from 'wrangler'
import type { D1Database } from '@cloudflare/workers-types'

import { idConta } from '../shared/contratos/conta'
import { daConta } from '../shared/db/dono'
import { assinaturas, contas } from '../shared/db/esquema'
import { repositorioDeAceites } from '../shared/db/repos/aceites/aceites'
import { garantirConta } from '../shared/db/repos/contas/contas'
import { mudarChaveDaReceita } from '../shared/db/repos/receita/chave'
import { DIA_MS } from '../shared/contratos/tempo'
import { EXIGENCIAS_DOS_TERMOS } from '../src/content/legal/versoes'

/** O mesmo `AUTH_SECRET` de teste que o `playwright.config.ts` passa ao servidor. */
const SEGREDO_DO_LOGIN = 'segredo-de-teste-do-e2e-com-mais-de-32-caracteres'
const COOKIE_DA_SESSAO = 'better-auth.session_token'
const BASE = 'http://localhost:3000'

/** Assina o token da sessão como o login assina o cookie (HMAC SHA-256 em base64). */
async function cookieAssinado(token: string): Promise<string> {
  const chave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SEGREDO_DO_LOGIN),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const assinatura = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(token))
  return encodeURIComponent(`${token}.${Buffer.from(assinatura).toString('base64')}`)
}

/** Usuário e sessão do login, gravados como a biblioteca grava (datas em texto ISO). */
async function criarSessao(d1: D1Database, semente: string) {
  const usuarioId = `e2e-empresas-novas-${semente}`
  const token = `token-${semente}-${crypto.randomUUID()}`
  // No futuro: a conta do caminho feliz, criada agora, continua sendo a mais antiga.
  const criadoEm = '2099-01-01T00:00:00.000Z'
  const expira = new Date(Date.now() + DIA_MS).toISOString()
  await d1
    .prepare(
      'insert into "user" (id, name, email, emailVerified, image, createdAt, updatedAt) values (?, ?, ?, 1, null, ?, ?)',
    )
    .bind(
      usuarioId,
      'Teste Empresas Novas',
      `empresas-novas.e2e.${semente}@pj-closer.test`,
      criadoEm,
      criadoEm,
    )
    .run()
  await d1
    .prepare(
      'insert into "session" (id, expiresAt, token, createdAt, updatedAt, userId) values (?, ?, ?, ?, ?, ?)',
    )
    .bind(crypto.randomUUID(), expira, token, criadoEm, criadoEm, usuarioId)
    .run()
  return { usuarioId, cookie: await cookieAssinado(token) }
}

/** A conta pronta: onboarding concluído, termos aceitos e assinatura ativa (se não for a do fundador). */
async function prepararConta(d1: D1Database, usuarioId: string) {
  const agora = Date.now()
  const contaId = idConta(usuarioId)
  const conta = await garantirConta(d1, usuarioId, agora)
  await daConta(d1, contaId).atualizar(
    contas,
    { onboardingEtapa: 'concluido' },
    eq(contas.contaId, contaId),
  )
  for (const exigencia of EXIGENCIAS_DOS_TERMOS) {
    await repositorioDeAceites(d1, contaId).registrar(exigencia.tipo, exigencia.versao, agora)
  }
  if (conta.papel !== 'fundador') {
    await daConta(d1, contaId).inserir(assinaturas, {
      id: crypto.randomUUID(),
      estado: 'ativa',
      meio: 'cartao',
      precoCentavos: 9_700,
      criadoEm: agora,
      atualizadoEm: agora,
    })
  }
  return contaId
}

const SANTO_ANDRE = { codigo: '7075', nome: 'Santo André', uf: 'SP', normalizado: 'santo andre' }
const ESTETICA = {
  codigo: '9602502',
  descricao: 'Estética e outros serviços de cuidados com a beleza',
}

/**
 * Um recorte mínimo no banco local da Receita: o município, a atividade e 5 empresas abertas há
 * 10 a 200 dias. Repetir não duplica (`or replace`); os CNPJs são só do teste.
 */
async function semearReceita(receita: D1Database) {
  await receita
    .prepare(
      'insert or replace into municipios (codigo, nome, uf, nome_normalizado) values (?, ?, ?, ?)',
    )
    .bind(SANTO_ANDRE.codigo, SANTO_ANDRE.nome, SANTO_ANDRE.uf, SANTO_ANDRE.normalizado)
    .run()
  await receita
    .prepare('insert or replace into cnaes (codigo, descricao) values (?, ?)')
    .bind(ESTETICA.codigo, ESTETICA.descricao)
    .run()
  const dias = [10, 40, 70, 150, 200]
  for (const [i, dia] of dias.entries()) {
    await receita
      .prepare(
        `insert or replace into empresas (cnpj, nome_fantasia, razao_social, cnae, municipio, bairro,
          aberta_em, telefone_1, tem_celular, porte, natureza, mei)
         values (?, ?, ?, ?, ?, 'Centro', ?, ?, 1, 'micro', '2062', 0)`,
      )
      .bind(
        `E2E0000000000${i}`,
        `Estética E2E ${i}`,
        `ESTETICA E2E ${i} LTDA`,
        ESTETICA.codigo,
        SANTO_ANDRE.codigo,
        Date.now() - dia * DIA_MS,
        `551199900000${i}`,
      )
      .run()
  }
}

test('empresas novas: a chave mostra a tela, e as etapas guardam as escolhas', async ({
  page,
  context,
}) => {
  const semente = String(Math.floor(Math.random() * 1e7)).padStart(7, '0')
  const plataforma = await getPlatformProxy<{ DB: D1Database; RECEITA: D1Database }>({
    configPath: 'wrangler.jsonc',
  })
  try {
    const { DB: d1, RECEITA: receita } = plataforma.env
    const { usuarioId, cookie } = await criarSessao(d1, semente)
    const contaId = await prepararConta(d1, usuarioId)
    await semearReceita(receita)
    await context.addCookies([{ name: COOKIE_DA_SESSAO, value: cookie, url: BASE }])

    // 1. Chave desligada: a tela não existe e "Buscar" não oferece a outra fonte.
    await mudarChaveDaReceita(d1, false, contaId, Date.now())
    await page.goto('/empresas-novas')
    await expect(page.getByText('Não achamos esta página')).toBeVisible()
    await page.goto('/buscar')
    await expect(page.getByRole('heading', { level: 1, name: 'Buscar empresas' })).toBeVisible()
    const menu = page.getByRole('navigation', { name: 'Principal' }).first()
    await expect(menu.getByRole('link', { name: 'Buscar', exact: true })).toBeVisible()
    await expect(menu.getByRole('link', { name: /Empresas/ })).toHaveCount(0)
    const fontes = page.getByRole('tablist', { name: 'Onde buscar' })
    await expect(fontes).toHaveCount(0)

    // 2. Chave ligada: o topo de "Buscar" oferece as duas fontes, e a das recém-abertas leva à
    // entrada. O menu continua sem item próprio, com "Buscar" aceso.
    await mudarChaveDaReceita(d1, true, contaId, Date.now())
    await page.reload()
    await expect(fontes.getByRole('tab', { name: 'Google Maps', selected: true })).toBeVisible()
    await fontes.getByRole('tab', { name: 'Recém-abertas' }).click()
    await expect(page).toHaveURL(/\/empresas-novas$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Buscar empresas' })).toBeVisible()
    await expect(fontes.getByRole('tab', { name: 'Recém-abertas', selected: true })).toBeVisible()
    await expect(menu.getByRole('link', { name: /Empresas/ })).toHaveCount(0)
    await expect(menu.getByRole('link', { name: 'Buscar', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await expect(page.getByText(/Buscas de empresas recém-abertas do mês/)).toBeVisible()

    // 3. Ramo: o nicho e a atividade (sugerida pela IA ou escolhida na lista da Receita).
    await page.getByRole('button', { name: 'Começar nova busca' }).click()
    await expect(
      page.getByRole('heading', { level: 1, name: 'Que tipo de empresa você procura?' }),
    ).toBeVisible()
    await page.getByLabel('Tipo de empresa').fill('clínica de estética')
    const marcada = page.getByRole('checkbox', {
      name: new RegExp(ESTETICA.descricao),
      checked: true,
    })
    const procurar = page.getByLabel('Procurar atividade')
    await expect(marcada.or(procurar)).toBeVisible()
    if (!(await marcada.isVisible())) {
      await procurar.fill('estética')
      await page
        .getByRole('list', { name: 'Atividades encontradas' })
        .getByRole('button', { name: new RegExp(ESTETICA.descricao) })
        .click()
    }
    await expect(marcada).toBeVisible()
    const ganho = page.getByRole('region', { name: 'O que a busca já achou' })
    await expect(ganho).toContainText('empresas desse tipo abriram no último ano no Brasil')
    await page.getByRole('button', { name: 'Continuar' }).click()

    // 4. Lugar: a cidade pelo autocompletar, com o caminho do número.
    await expect(page.getByRole('heading', { level: 1, name: 'Em que cidade?' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Cidade' }).fill('Santo An')
    await page.getByRole('option', { name: /Santo André/ }).click()
    await expect(ganho).toContainText('abriram em Santo André / SP no último ano')
    await expect(ganho).toContainText('Santo André 5')
    await page.getByRole('button', { name: 'Continuar' }).click()

    // 5. Recorte: o número de cada janela e o ganho com celular, sem falar em WhatsApp antes.
    await expect(
      page.getByRole('heading', { level: 1, name: 'Quão novas e de que porte?' }),
    ).toBeVisible()
    await expect(ganho).toContainText('empresas abertas nos últimos 90 dias, 3 com celular')
    await expect(page.getByRole('main')).not.toContainText('com WhatsApp')
    await expect(page).toHaveURL(/etapa=recorte/)
    await expect(page).toHaveURL(/municipio=7075/)

    // 6. O "Voltar" do navegador volta uma etapa, e a recarga não perde a cidade.
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1, name: 'Em que cidade?' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Em que cidade?' })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Cidade' })).toHaveValue('Santo André / SP')
  } finally {
    // A chave volta a desligada: o caminho feliz não depende dela, mas o banco local fica como era.
    await mudarChaveDaReceita(plataforma.env.DB, false, 'e2e', Date.now()).catch(() => {})
    await plataforma.dispose()
  }
})
