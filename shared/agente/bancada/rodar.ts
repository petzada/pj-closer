// Roda a bancada de 20 conversas simuladas nos modelos reais e grava o relatório em
// `shared/agente/bancada/resultados/`. Chama as APIs de verdade (custa centavos): não é teste
// automático. Uso e opções em `shared/agente/bancada/README.md`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MensagemDoHistorico } from '../../contratos/agente'
import {
  ErroDoModelo,
  MODELOS_DE_IA,
  type IdDoModelo,
  type ModeloDeIA,
  type UsoDoModelo,
} from '../../contratos/ia'
import { decidirResposta, type AcaoDaDecisao } from '../decisao'
import { dataEHora } from '../instrucoes'
import { avaliarRetornoAposRecusa } from '../retorno'
import { criarModelo, custoEmDolares, MODELO_DEEPSEEK, MODELO_HAIKU } from '../modelos'
import { horarioDePicoDaDeepSeek, somarUso, USO_ZERO } from '../modelos/precos'
import { gerarPrimeiraMensagem } from '../primeira-mensagem'
import { gerarAvisoDePassagem } from '../aviso-de-passagem'
import { gerarRetomada } from '../retomada'
import { carregarDevVars } from './ambiente'
import {
  avaliarAvisoDePassagem,
  avaliarDecisao,
  avaliarPrimeiraMensagem,
  avaliarRetomada,
  avaliarRetorno,
  type Avaliacao,
} from './avaliar'
import {
  CENARIOS,
  CONVERSA_TIPICA,
  descreverAcao,
  PERFIL_DA_BANCADA,
  type Cenario,
} from './cenarios'

interface Resultado {
  cenario: string
  titulo: string
  modelo: IdDoModelo
  avaliacao: Avaliacao
  saida: string
  texto: string | null
  uso: UsoDoModelo
  custo: number
  latenciaMs: number
  chamouModelo: boolean
  /** Chamadas ao modelo (mais de uma quando a primeira tentativa quebrou alguma regra). */
  chamadas: number
  /** Saídas brutas do modelo, para depurar com `--detalhes`. */
  brutas: string[]
}

function lerOpcoes(argv: string[]) {
  const valor = (nome: string) => {
    const i = argv.indexOf(`--${nome}`)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const modelos = valor('modelo')
    ? [valor('modelo') as IdDoModelo]
    : ([...MODELOS_DE_IA] as IdDoModelo[])
  for (const modelo of modelos) {
    if (!(MODELOS_DE_IA as readonly string[]).includes(modelo)) {
      throw new Error(`Modelo desconhecido: ${modelo}. Use: ${MODELOS_DE_IA.join(', ')}.`)
    }
  }
  const filtro = valor('cenario')
  return {
    modelos,
    cenarios: filtro ? CENARIOS.filter((c) => c.id.startsWith(filtro)) : CENARIOS,
    gravar: !argv.includes('--sem-relatorio'),
    detalhes: argv.includes('--detalhes'),
    // A conversa típica só roda na bancada inteira (sem filtro de cenário).
    conversa: !filtro && !argv.includes('--sem-conversa'),
    /** Sufixo do arquivo do relatório (`AAAA-MM-DD-<sufixo>.md`), para não sobrescrever o do dia. */
    sufixo: valor('sufixo')?.replace(/[^\w-]/g, '') || null,
  }
}

async function rodarCenario(cenario: Cenario, modelo: IdDoModelo): Promise<Resultado> {
  const real = criarModelo(
    {
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    },
    modelo,
  )
  const brutas: string[] = []
  const ia: ModeloDeIA = {
    id: real.id,
    async gerar(pedido) {
      const resposta = await real.gerar(pedido)
      brutas.push(resposta.texto)
      return resposta
    },
  }
  const inicio = Date.now()
  const base = { cenario: cenario.id, titulo: cenario.titulo, modelo, brutas }
  const chamadas = () => brutas.length
  try {
    if (cenario.tipo === 'primeira_mensagem') {
      const mensagem = await gerarPrimeiraMensagem(ia, {
        perfil: cenario.perfil ?? PERFIL_DA_BANCADA,
        lead: cenario.lead,
        estilo: cenario.estilo,
      })
      return {
        ...base,
        avaliacao: avaliarPrimeiraMensagem(cenario, mensagem.texto, mensagem.origem),
        saida: mensagem.origem === 'modelo' ? 'primeira mensagem' : 'texto de reserva',
        texto: mensagem.texto,
        uso: mensagem.uso,
        custo: custoEmDolares(modelo, mensagem.uso),
        latenciaMs: Date.now() - inicio,
        chamouModelo: true,
        chamadas: chamadas(),
      }
    }
    if (cenario.tipo === 'retomada' || cenario.tipo === 'aviso_de_passagem') {
      const gerado =
        cenario.tipo === 'retomada'
          ? await gerarRetomada(ia, {
              perfil: cenario.perfil ?? PERFIL_DA_BANCADA,
              lead: cenario.lead,
              numero: cenario.numero,
              mensagensAnteriores: cenario.mensagensAnteriores,
              estilo: cenario.estilo,
            })
          : await gerarAvisoDePassagem(ia, {
              perfil: PERFIL_DA_BANCADA,
              lead: cenario.lead,
              motivo: cenario.motivo,
              historico: cenario.historico,
            })
      return {
        ...base,
        avaliacao:
          cenario.tipo === 'retomada'
            ? avaliarRetomada(cenario, gerado.texto, gerado.origem)
            : avaliarAvisoDePassagem(gerado.texto, gerado.origem, cenario),
        saida: gerado.origem === 'modelo' ? cenario.tipo.replace(/_/g, ' ') : 'texto de reserva',
        texto: gerado.texto,
        uso: gerado.uso,
        custo: custoEmDolares(modelo, gerado.uso),
        latenciaMs: Date.now() - inicio,
        chamouModelo: true,
        chamadas: chamadas(),
      }
    }
    if (cenario.tipo === 'retorno_apos_recusa') {
      const retorno = await avaliarRetornoAposRecusa(ia, {
        perfil: PERFIL_DA_BANCADA,
        lead: cenario.lead,
        historico: cenario.historico,
        agora: cenario.agora,
      })
      return {
        ...base,
        avaliacao: avaliarRetorno(cenario, retorno.reabrir),
        saida: retorno.reabrir ? 'reabrir' : 'não reabrir',
        texto: `${retorno.reabrir ? 'Reabre' : 'Não reabre'}: ${retorno.motivo}`,
        uso: retorno.uso,
        custo: custoEmDolares(modelo, retorno.uso),
        latenciaMs: Date.now() - inicio,
        chamouModelo: retorno.uso.tokensEntrada > 0,
        chamadas: chamadas(),
      }
    }
    const decisao = await decidirResposta(ia, {
      perfil: cenario.perfil ?? PERFIL_DA_BANCADA,
      lead: cenario.lead,
      historico: cenario.historico,
      agora: cenario.agora,
      anotacoes: cenario.anotacoes,
      fatosDoLead: cenario.fatosDoLead,
      temasProibidos: cenario.temasProibidos,
    })
    return {
      ...base,
      avaliacao: avaliarDecisao(cenario, decisao.acao, decisao.fatosDoLead),
      saida: descreverAcao(decisao.acao),
      texto: textoDaAcao(decisao.acao),
      uso: decisao.uso,
      custo: custoEmDolares(modelo, decisao.uso),
      latenciaMs: Date.now() - inicio,
      chamouModelo: decisao.uso.tokensEntrada > 0,
      chamadas: chamadas(),
    }
  } catch (erro) {
    const mensagem =
      erro instanceof ErroDoModelo
        ? `${erro.message}${erro.status ? ` (status ${erro.status})` : ''}`
        : erro instanceof Error
          ? erro.message
          : String(erro)
    return {
      ...base,
      avaliacao: { passou: false, falhas: [`erro: ${mensagem}`] },
      saida: 'erro',
      texto: null,
      uso: USO_ZERO,
      custo: 0,
      latenciaMs: Date.now() - inicio,
      chamouModelo: false,
      chamadas: chamadas(),
    }
  }
}

interface ResultadoDaConversa {
  modelo: IdDoModelo
  chamadas: number
  uso: UsoDoModelo
  custo: number
  latenciaMs: number
  /** Ações do agente em cada troca. */
  acoes: string[]
  erro: string | null
}

/** Início da conversa típica (terça, 10/11/2026 10:00 em Brasília): as falas vêm de minuto em minuto. */
const INICIO_DA_CONVERSA = Date.UTC(2026, 10, 10, 13, 0)

/** Roda a conversa típica (primeira mensagem + 6 trocas) e soma o custo de tudo. */
async function rodarConversaTipica(modelo: IdDoModelo): Promise<ResultadoDaConversa> {
  const ia = criarModelo(
    {
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    },
    modelo,
  )
  const inicio = Date.now()
  let uso: UsoDoModelo = USO_ZERO
  let chamadas = 0
  const acoes: string[] = []
  try {
    const primeira = await gerarPrimeiraMensagem(ia, {
      perfil: PERFIL_DA_BANCADA,
      lead: CONVERSA_TIPICA.lead,
      estilo: CONVERSA_TIPICA.estilo,
    })
    uso = somarUso(uso, primeira.uso)
    chamadas += 1
    const historico: MensagemDoHistorico[] = [
      {
        id: 'c0',
        autor: 'bot',
        tipo: 'texto',
        texto: primeira.texto,
        criadoEm: INICIO_DA_CONVERSA,
      },
    ]
    for (const [i, fala] of CONVERSA_TIPICA.falasDoLead.entries()) {
      historico.push({
        id: `l${i}`,
        autor: 'lead',
        tipo: 'texto',
        texto: fala,
        criadoEm: INICIO_DA_CONVERSA + (i * 2 + 1) * 60_000,
      })
      const decisao = await decidirResposta(ia, {
        perfil: PERFIL_DA_BANCADA,
        lead: CONVERSA_TIPICA.lead,
        historico,
      })
      uso = somarUso(uso, decisao.uso)
      chamadas += 1
      acoes.push(descreverAcao(decisao.acao))
      // Se o agente passar ou encerrar, a conversa segue mesmo assim para medir as seis trocas.
      historico.push({
        id: `b${i}`,
        autor: 'bot',
        tipo: 'texto',
        texto: decisao.acao.acao === 'responder' ? decisao.acao.texto : 'Certo!',
        criadoEm: INICIO_DA_CONVERSA + (i * 2 + 2) * 60_000,
      })
    }
    return {
      modelo,
      chamadas,
      uso,
      custo: custoEmDolares(modelo, uso),
      latenciaMs: Date.now() - inicio,
      acoes,
      erro: null,
    }
  } catch (erro) {
    return {
      modelo,
      chamadas,
      uso,
      custo: custoEmDolares(modelo, uso),
      latenciaMs: Date.now() - inicio,
      acoes,
      erro: erro instanceof Error ? erro.message : String(erro),
    }
  }
}

function textoDaAcao(acao: AcaoDaDecisao): string | null {
  if (acao.acao === 'responder') return acao.texto
  if (acao.acao === 'encerrar_por_recusa') return acao.despedida
  if (acao.acao === 'passar')
    return acao.fala ? `${acao.fala} [resumo] ${acao.resumo}` : `[resumo] ${acao.resumo}`
  if (acao.acao === 'aguardar') return `[aguardar] ${acao.motivo}`
  return null
}

function mediana(valores: number[]): number {
  if (!valores.length) return 0
  const ordenados = [...valores].sort((a, b) => a - b)
  const meio = Math.floor(ordenados.length / 2)
  return ordenados.length % 2 ? ordenados[meio] : (ordenados[meio - 1] + ordenados[meio]) / 2
}

function resumoDoModelo(resultados: Resultado[]) {
  const comModelo = resultados.filter((r) => r.chamouModelo)
  const custoTotal = resultados.reduce((soma, r) => soma + r.custo, 0)
  return {
    acertos: resultados.filter((r) => r.avaliacao.passou).length,
    total: resultados.length,
    custoTotal,
    custoMedio: comModelo.length ? custoTotal / comModelo.length : 0,
    latenciaMediana: mediana(comModelo.map((r) => r.latenciaMs)),
    latenciaMaxima: Math.max(0, ...comModelo.map((r) => r.latenciaMs)),
    tokensEntrada: resultados.reduce((s, r) => s + r.uso.tokensEntrada, 0),
    tokensSaida: resultados.reduce((s, r) => s + r.uso.tokensSaida, 0),
    novasTentativas: resultados.reduce((s, r) => s + Math.max(0, r.chamadas - 1), 0),
  }
}

const dolar = (valor: number) => `US$ ${valor.toFixed(6)}`
const celula = (texto: string) => texto.replace(/\|/g, '\\|').replace(/\s*\n+\s*/g, ' ')

function relatorio(
  porModelo: Map<IdDoModelo, Resultado[]>,
  conversas: ResultadoDaConversa[],
  quando: Date,
): string {
  const linhas: string[] = [
    `# Bancada do agente: ${quando.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `Modelos: \`haiku\` = \`${MODELO_HAIKU}\` (Anthropic); \`deepseek-flash\` = \`${MODELO_DEEPSEEK}\` (DeepSeek, versão V4.1 Flash 1017).`,
    'Custo estimado pelos preços de `shared/agente/modelos/precos.ts`; latência medida do script até a resposta, incluindo nova tentativa quando houve. Custo e latência médios contam só os cenários que chamaram o modelo (áudio sem transcrição e imagem são decididos sem IA).',
    `Preço da DeepSeek nesta rodada: ${horarioDePicoDaDeepSeek(quando) ? 'horário de pico (fora do pico custa a metade)' : 'fora do pico (no pico custa o dobro)'}.`,
    '',
    '## Resumo',
    '',
    '| Modelo | Acertos | Custo total | Custo médio por cenário | Latência mediana | Latência máxima | Tokens (entrada / saída) | Novas tentativas |',
    '|---|---|---|---|---|---|---|---|',
  ]
  for (const [modelo, resultados] of porModelo) {
    const r = resumoDoModelo(resultados)
    linhas.push(
      `| ${modelo} | ${r.acertos}/${r.total} | ${dolar(r.custoTotal)} | ${dolar(r.custoMedio)} | ${(r.latenciaMediana / 1000).toFixed(1)} s | ${(r.latenciaMaxima / 1000).toFixed(1)} s | ${r.tokensEntrada} / ${r.tokensSaida} | ${r.novasTentativas} |`,
    )
  }
  if (conversas.length) {
    linhas.push(
      '',
      '## Conversa típica (primeira mensagem + 6 trocas)',
      '',
      `Lead: ${CONVERSA_TIPICA.lead.nome}; falas do lead fixas em \`cenarios.ts\` (\`CONVERSA_TIPICA\`). Custo de todas as chamadas da conversa, com o histórico crescendo a cada troca.`,
      '',
      '| Modelo | Chamadas | Tokens (entrada / em cache / saída) | Custo da conversa | Tempo total | Ações nas trocas |',
      '|---|---|---|---|---|---|',
    )
    for (const c of conversas) {
      linhas.push(
        `| ${c.modelo} | ${c.chamadas} | ${c.uso.tokensEntrada} / ${c.uso.tokensEmCache ?? 0} / ${c.uso.tokensSaida} | ${dolar(c.custo)} | ${(c.latenciaMs / 1000).toFixed(1)} s | ${c.erro ? `erro: ${celula(c.erro)}` : c.acoes.join(', ')} |`,
      )
    }
  }
  linhas.push('', '## Por cenário', '')
  const modelos = [...porModelo.keys()]
  linhas.push(
    `| Cenário | ${modelos.map((m) => `${m}`).join(' | ')} |`,
    `|---|${modelos.map(() => '---').join('|')}|`,
  )
  for (const cenario of CENARIOS) {
    const celulas = modelos.map((m) => {
      const r = porModelo.get(m)?.find((x) => x.cenario === cenario.id)
      if (!r) return '—'
      const marca = r.avaliacao.passou ? 'ok' : `FALHOU: ${r.avaliacao.falhas.join('; ')}`
      return celula(
        `${marca} (${r.saida}, ${dolar(r.custo)}, ${(r.latenciaMs / 1000).toFixed(1)} s, ${r.chamadas} chamada${r.chamadas === 1 ? '' : 's'})`,
      )
    })
    if (celulas.every((c) => c === '—')) continue
    linhas.push(`| ${cenario.id} | ${celulas.join(' | ')} |`)
  }
  linhas.push(
    '',
    '## Conversas e respostas',
    '',
    'Cada cenário mostra a conversa como o bot a recebeu (mensagens do lead, do bot e da pessoa responsável, em sequência, com data e hora de Brasília) e, embaixo, o que cada modelo fez.',
    '',
  )
  for (const cenario of CENARIOS) {
    const desse = modelos
      .map((m) => porModelo.get(m)?.find((x) => x.cenario === cenario.id))
      .filter((r): r is Resultado => Boolean(r))
    if (!desse.length) continue
    const criterio = cenario.tipo === 'decisao' ? cenario.criterio.descricao : cenario.descricao
    linhas.push(`### ${cenario.id}: ${cenario.titulo}`, '', `Critério: ${criterio}`, '')
    linhas.push(...transcricao(cenario))
    const rotulo =
      cenario.tipo === 'retorno_apos_recusa'
        ? 'Decisão do agente'
        : cenario.tipo === 'decisao'
          ? 'Resposta do bot'
          : 'Texto gerado'
    linhas.push(`${rotulo}:`, '')
    for (const r of desse) {
      const marca = r.avaliacao.passou ? 'ok' : `FALHOU: ${r.avaliacao.falhas.join('; ')}`
      linhas.push(
        `- **${r.modelo}** (${r.saida}; ${marca}): ${r.texto ? celula(r.texto) : '(sem texto)'}`,
      )
    }
    linhas.push('')
  }
  return linhas.join('\n')
}

const AUTOR_NA_TRANSCRICAO: Record<MensagemDoHistorico['autor'], string> = {
  bot: 'Bot',
  lead: 'Lead',
  usuario_plataforma: 'Pessoa responsável (pela plataforma)',
  usuario_aparelho: 'Pessoa responsável (pelo celular)',
  sistema: 'Aviso automático',
}

/** A conversa do cenário, em sequência, para o fundador ler. */
function transcricao(cenario: (typeof CENARIOS)[number]): string[] {
  if (cenario.tipo === 'primeira_mensagem') return []
  if (cenario.tipo === 'retomada') {
    return [
      'Mensagens já enviadas, sem resposta:',
      '',
      ...cenario.mensagensAnteriores.map((m) => `> **Bot**: ${celula(m)}`),
      '',
    ]
  }
  const linhas = cenario.historico.map((m) => {
    const texto =
      m.tipo === 'audio'
        ? m.texto
          ? `[áudio transcrito] ${m.texto}`
          : '[áudio sem transcrição]'
        : m.tipo === 'imagem'
          ? `[imagem]${m.texto ? ` ${m.texto}` : ''}`
          : (m.texto ?? '')
    return `> **${AUTOR_NA_TRANSCRICAO[m.autor]}** · ${dataEHora(m.criadoEm)}: ${celula(texto)}`
  })
  const extras: string[] = []
  if (cenario.tipo === 'decisao' && cenario.anotacoes) {
    extras.push(`Anotações da pessoa responsável: ${celula(cenario.anotacoes)}`, '')
  }
  if ((cenario.tipo === 'decisao' || cenario.tipo === 'retorno_apos_recusa') && cenario.agora) {
    extras.push(`Momento da resposta: ${dataEHora(cenario.agora)}`, '')
  }
  return ['Conversa:', '', linhas.join('\n>\n'), '', ...extras]
}

async function principal() {
  const carregadas = carregarDevVars()
  const opcoes = lerOpcoes(process.argv.slice(2))
  console.log(
    `Variáveis carregadas de .dev.vars: ${carregadas.length} (valores não exibidos). Cenários: ${opcoes.cenarios.length}.`,
  )
  const quando = new Date()
  const porModelo = new Map<IdDoModelo, Resultado[]>()
  const conversas: ResultadoDaConversa[] = []

  for (const modelo of opcoes.modelos) {
    const resultados: Resultado[] = []
    console.log(`\n== ${modelo} ==`)
    for (const cenario of opcoes.cenarios) {
      const r = await rodarCenario(cenario, modelo)
      resultados.push(r)
      const marca = r.avaliacao.passou ? 'ok    ' : 'FALHOU'
      console.log(
        `${marca} ${cenario.id.padEnd(28)} ${r.saida.padEnd(32)} ${dolar(r.custo)} ${(r.latenciaMs / 1000).toFixed(1)}s ${r.chamadas}x${r.avaliacao.passou ? '' : `  ${r.avaliacao.falhas.join('; ')}`}`,
      )
      if (opcoes.detalhes)
        for (const bruta of r.brutas) console.log(`       saída do modelo: ${bruta}`)
    }
    porModelo.set(modelo, resultados)
    const resumo = resumoDoModelo(resultados)
    console.log(
      `Acertos: ${resumo.acertos}/${resumo.total}. Custo médio por chamada: ${dolar(resumo.custoMedio)}. Latência mediana: ${(resumo.latenciaMediana / 1000).toFixed(1)} s.`,
    )
    if (opcoes.conversa) {
      const c = await rodarConversaTipica(modelo)
      conversas.push(c)
      console.log(
        `Conversa típica (primeira + 6 trocas): ${dolar(c.custo)} em ${c.chamadas} chamadas, ${(c.latenciaMs / 1000).toFixed(1)} s${c.erro ? `  erro: ${c.erro}` : ''}. Ações: ${c.acoes.join(', ')}.`,
      )
    }
  }

  if (opcoes.gravar) {
    const pasta = resolve(process.cwd(), 'shared/agente/bancada/resultados')
    mkdirSync(pasta, { recursive: true })
    const dia = quando.toISOString().slice(0, 10)
    const arquivo = resolve(pasta, `${dia}${opcoes.sufixo ? `-${opcoes.sufixo}` : ''}.md`)
    writeFileSync(arquivo, `${relatorio(porModelo, conversas, quando)}\n`, 'utf8')
    console.log(`\nRelatório gravado em ${arquivo}`)
  }
}

principal().catch((erro) => {
  console.error(erro instanceof Error ? erro.message : erro)
  process.exitCode = 1
})
