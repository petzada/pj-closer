import {
  existsSync,
  globSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  statfsSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const raiz = (caminho: string) => fileURLToPath(new URL(caminho, import.meta.url))
const alias = { '@shared': raiz('./shared'), '@': raiz('./src') }

// O D1 dos testes não é em memória: o Miniflare grava o SQLite numa pasta temporária no disco, e
// cada escrita fecha uma transação no disco. Um teste do motor faz de 20 a 60 escritas; onde o disco
// é lento a confirmar a gravação, quase todo o tempo do teste é essa espera (no Windows, ~8 a 10 ms
// por escrita contra ~2 ms de uma leitura, com escritas isoladas de 1 a 2 s). Na VPS do CI os
// arquivos do motor levavam 5 vezes o tempo do runner do GitHub, e o teste que pegava algumas
// escritas lentas estourava os 5 s (#386). No Linux a pasta temporária vai para o `/dev/shm`
// (memória), onde a escrita não espera o disco (medido no CI: escrita de ~5 ms no disco da VPS, de
// 0,4 ms no `/dev/shm`). O pico das pastas do Miniflare na suíte inteira foi de 34 a 42 MB; o mínimo
// fica em 48 MB (o `/dev/shm` padrão do Docker tem 64 MB; o dos runners da VPS tem 2 GB desde
// 12/2026). Com menos que isso livre, fica no disco como antes.
const ESPACO_MINIMO_EM_MEMORIA = 48 * 1024 * 1024
function pastaTemporariaEmMemoria(): string | null {
  if (process.platform !== 'linux') return null
  // O arquivo é avaliado mais de uma vez no mesmo processo: a segunda avaliação usa a mesma pasta.
  const herdada = process.env.TMPDIR
  if (herdada?.startsWith('/dev/shm/pj-closer-testes-') && existsSync(herdada)) return herdada
  try {
    // A limpeza no `exit` não roda se o processo morrer à força (SIGKILL, timeout do job); a sobra
    // de uma execução de mais de 2 h atrás sai aqui, senão ocuparia o espaço da próxima.
    for (const nome of readdirSync('/dev/shm')) {
      if (!nome.startsWith('pj-closer-testes-')) continue
      const antiga = `/dev/shm/${nome}`
      if (Date.now() - statSync(antiga).mtimeMs > 2 * 60 * 60 * 1000) {
        rmSync(antiga, { recursive: true, force: true })
      }
    }
    const { bavail, bsize } = statfsSync('/dev/shm')
    const livre = bavail * bsize
    const mb = Math.round(livre / 1024 / 1024)
    if (livre < ESPACO_MINIMO_EM_MEMORIA) {
      console.info(`[testes] D1 no disco: só ${mb} MB livres no /dev/shm (mínimo 48 MB).`)
      return null
    }
    const pasta = mkdtempSync('/dev/shm/pj-closer-testes-')
    process.on('exit', () => rmSync(pasta, { recursive: true, force: true }))
    console.info(`[testes] D1 no /dev/shm (${mb} MB livres).`)
    return pasta
  } catch {
    return null
  }
}
const emMemoria = pastaTemporariaEmMemoria()
// O Miniflare escolhe a pasta pelo `os.tmpdir()`, que lê o TMPDIR na hora de subir o workerd. O TMPDIR
// vale para todo o processo do vitest: teste que grava arquivo temporário divide o mesmo espaço.
if (emMemoria) process.env.TMPDIR = emMemoria

// Testes que carregam o SDK do Sentry de verdade. Ficam num projeto à parte: o SDK tem centenas de
// módulos e, no projeto `workers`, entrava no pacote de módulos já carregados que o runner manda a
// cada processo de teste novo; a mensagem chegava perto do limite do workerd ("Message is too large",
// que derrubava os processos quando a suíte rodava com coverage). Pelo mesmo motivo este projeto tem UM arquivo só: um segundo
// receberia, na mesma mensagem, tudo o que o primeiro carregou.
const TESTES_COM_O_SDK_DO_SENTRY = ['motor/**/*.sdk.test.ts']

const TESTES_DO_RUNTIME = ['shared/**/*.test.ts', 'motor/**/*.test.ts', 'src/**/*.workers.test.ts']
// O projeto `workers` reaproveita o processo do workerd entre arquivos (`isolate: false`, #139): subir
// um por arquivo era a maior parte do tempo da suíte na VPS. O banco continua limpo por arquivo
// (`reset()` em `shared/db/testes/preparar.ts`), mas o cache de módulos é compartilhado, e aí um
// `vi.mock` não pega se outro arquivo já carregou o módulo. Arquivos com `vi.mock` vão para o
// projeto `workers-isolado`, que sobe um processo por arquivo como antes. A lista sai do conteúdo:
// teste novo com `vi.mock` cai lá sozinho.
const TESTES_COM_VI_MOCK = globSync(TESTES_DO_RUNTIME, { cwd: raiz('.') })
  .map((arquivo) => arquivo.replaceAll('\\', '/'))
  .filter((arquivo) => /\bvi\.(mock|doMock)\(/.test(readFileSync(raiz(`./${arquivo}`), 'utf8')))
  // O Vitest lê cada caminho como glob: `(publico)` e `[id]` precisam de escape para casar.
  .map((arquivo) => arquivo.replace(/[()[\]{}*?!+@]/g, '\\$&'))

// Cinco projetos:
// - `workers`: roda dentro do runtime dos Workers, com o D1 em memória (sem banco local, sem
//   Docker) e as migrations de `shared/db/migrations` aplicadas. Cobre `shared/`, `motor/` e os
//   testes de `src/` que precisam de banco (`*.workers.test.ts`), num processo reaproveitado.
// - `workers-isolado`: o mesmo runtime, um processo por arquivo, para os testes com `vi.mock`.
// - `sentry`: o mesmo runtime dos Workers, só para os testes com o SDK do Sentry (ver acima).
// - `interface`: componentes e funções de `src/` em jsdom.
// - `scripts`: scripts do repositório (`scripts/*.mjs`, como o filtro de escopo do CI) no Node.
// - `simulador`: o simulador do WhatsMiau e da Woovi do ambiente de dev (`simulador/`), no Node.
export default defineConfig(async () => {
  const migrations = await readD1Migrations(raiz('./shared/db/migrations'))
  const migrationsDaReceita = await readD1Migrations(raiz('./shared/db/receita/migrations'))
  const runtimeDosWorkers = () =>
    cloudflareTest({
      main: raiz('./motor/src/index.ts'),
      remoteBindings: false,
      miniflare: {
        compatibilityDate: '2026-10-01',
        compatibilityFlags: ['nodejs_compat'],
        // `RECEITA`: o banco da Receita (só leitura nos Workers), com as próprias migrations.
        d1Databases: ['DB', 'RECEITA'],
        queueProducers: { FILA_AVISOS: { queueName: 'pj-closer-avisos' } },
        bindings: {
          MIGRATIONS_DE_TESTE: migrations,
          MIGRATIONS_DA_RECEITA_DE_TESTE: migrationsDaReceita,
          SITE_URL: 'https://pj-closer.teste',
          MOTOR_URL: 'https://motor.pj-closer.teste',
          WHATSMIAU_BASE_URL: 'https://whatsmiau.teste',
          MODELO_DE_IA: 'haiku',
          WHATSMIAU_API_KEY: 'chave-de-teste',
          WHATSMIAU_WEBHOOK_SECRET: 'segredo-de-teste',
          EMAIL_WEBHOOK_SECRET: 'email-de-teste',
        },
      },
    })

  return {
    test: {
      projects: [
        {
          plugins: [runtimeDosWorkers()],
          resolve: { alias },
          test: {
            name: 'workers',
            include: TESTES_DO_RUNTIME,
            exclude: [...TESTES_COM_O_SDK_DO_SENTRY, ...TESTES_COM_VI_MOCK],
            isolate: false,
            // Rede de segurança do processo compartilhado: espiões e globais voltam ao original
            // antes de cada teste, mesmo que o arquivo esqueça o `afterEach`.
            restoreMocks: true,
            unstubGlobals: true,
            setupFiles: ['shared/db/testes/preparar.ts'],
          },
        },
        {
          plugins: [runtimeDosWorkers()],
          resolve: { alias },
          test: {
            name: 'workers-isolado',
            include: TESTES_COM_VI_MOCK,
            exclude: TESTES_COM_O_SDK_DO_SENTRY,
            setupFiles: ['shared/db/testes/preparar.ts'],
          },
        },
        {
          plugins: [runtimeDosWorkers()],
          resolve: { alias },
          test: {
            name: 'sentry',
            include: TESTES_COM_O_SDK_DO_SENTRY,
            // Roda depois dos outros projetos, para a carga do SDK (alguns segundos de máquina
            // ocupada) não disputar com os testes pesados de banco.
            sequence: { groupOrder: 1 },
            // O SDK entra pré-empacotado num módulo só (#126): módulo a módulo pelo runner, a primeira
            // carga levava ~20 s na VPS e o teste precisava de tempo limite próprio.
            // Os módulos do Node e do runtime ficam de fora do pacote: o workerd já os fornece.
            deps: {
              optimizer: {
                ssr: {
                  enabled: true,
                  include: ['@sentry/cloudflare'],
                  rolldownOptions: { external: [/^node:/, /^cloudflare:/] },
                },
              },
            },
            setupFiles: ['shared/db/testes/preparar.ts'],
          },
        },
        {
          plugins: [react()],
          resolve: { alias },
          test: {
            name: 'interface',
            environment: 'jsdom',
            // Os testes de tela com vários passos (assinar, busca) ficam perto de 5 s no runner
            // do CI quando há execuções em paralelo e estouravam o limite padrão sem defeito.
            testTimeout: 15_000,
            include: ['src/**/*.test.{ts,tsx}'],
            exclude: ['src/**/*.workers.test.ts'],
            setupFiles: ['src/testes/preparar.ts'],
          },
        },
        {
          test: {
            name: 'scripts',
            environment: 'node',
            include: ['scripts/**/*.test.mjs'],
          },
        },
        {
          // Simulador do dev (`simulador/`): lógica pura com o KV e os service bindings simulados.
          test: {
            name: 'simulador',
            environment: 'node',
            include: ['simulador/**/*.test.ts'],
          },
        },
      ],
    },
  }
})
