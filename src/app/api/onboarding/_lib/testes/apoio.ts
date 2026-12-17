// Apoio dos testes das rotas do onboarding e do número: dependências com provedor de WhatsApp e
// modelo de IA simulados (nenhum teste chama API real) e o D1 em memória do ambiente de testes.
import type { IdConta } from '@shared/contratos/conta'
import type { ModeloDeIA, PedidoDeGeracao } from '@shared/contratos/ia'
import {
  ErroDoProvedor,
  type EstadoNoProvedor,
  type ProvedorWhatsApp,
} from '@shared/contratos/whatsapp'
import type { ConfiguracaoDoPlano } from '@shared/assinatura'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { bancoDeTeste } from '@shared/db/testes/isolamento'
import type { Dependencias } from '../dependencias'

export const URL_DE_AVISOS_DE_TESTE = 'https://motor.pj-closer.teste/avisos/whatsmiau/segredo'

/** Provedor simulado: guarda o estado de cada conexão em memória e anota as chamadas. */
export function provedorSimulado() {
  const conexoes = new Map<string, { estado: EstadoNoProvedor; numero: string | null }>()
  const chamadas: string[] = []
  let foraDoAr = false

  const conferir = (chamada: string) => {
    chamadas.push(chamada)
    if (foraDoAr) throw new ErroDoProvedor('indisponivel', 'provedor fora do ar', true, 503)
  }
  const naoUsado = () => Promise.reject(new Error('não usado nestes testes'))

  const provedor: ProvedorWhatsApp = {
    nome: 'whatsmiau',
    async criarConexao({ instancia, urlDeAvisos }) {
      conferir(`criar:${instancia}:${urlDeAvisos}`)
      if (!conexoes.has(instancia))
        conexoes.set(instancia, { estado: 'desconectada', numero: null })
    },
    async removerConexao(instancia) {
      conferir(`remover:${instancia}`)
      conexoes.delete(instancia)
    },
    async obterQr(instancia, opcoes) {
      conferir(opcoes?.numero ? `qr:${instancia}:${opcoes.numero}` : `qr:${instancia}`)
      const conexao = conexoes.get(instancia)
      if (conexao?.estado === 'conectada') return null
      if (conexao) conexao.estado = 'aguardando_qr'
      return {
        imagem: `data:image/png;base64,QR-DE-${instancia}`,
        ...(opcoes?.numero ? { codigo: 'ABCD-1234' } : {}),
      }
    },
    async estadoDaConexao(instancia) {
      conferir(`estado:${instancia}`)
      return conexoes.get(instancia) ?? { estado: 'inexistente', numero: null }
    },
    enviarTexto: naoUsado,
    enviarPresenca: naoUsado,
    verificarNumeros: naoUsado,
    baixarMidia: naoUsado,
    normalizarAviso: () => [],
  }

  return {
    provedor,
    chamadas,
    /** O usuário leu o QR code com este número. */
    conectar(instancia: string, numero: string) {
      conexoes.set(instancia, { estado: 'conectada', numero })
    },
    derrubar(instancia: string) {
      conexoes.set(instancia, { estado: 'desconectada', numero: null })
    },
    apagar(instancia: string) {
      conexoes.delete(instancia)
    },
    existe: (instancia: string) => conexoes.has(instancia),
    sairDoAr(fora = true) {
      foraDoAr = fora
    },
  }
}

/** Modelo simulado: devolve `texto` e anota o que recebeu. `falhar` simula o provedor de IA fora. */
export function modeloSimulado(texto: string) {
  const pedidos: PedidoDeGeracao[] = []
  let falhar = false
  const modelo: ModeloDeIA = {
    id: 'haiku',
    async gerar(pedido) {
      pedidos.push(pedido)
      if (falhar) throw new Error('IA fora do ar')
      return {
        texto,
        uso: { tokensEntrada: 1, tokensSaida: 1 },
        modeloExato: 'simulado',
        motivoDeParada: 'fim',
      }
    },
  }
  return {
    modelo,
    pedidos,
    falhar(sim = true) {
      falhar = sim
    },
  }
}

export function dependenciasDeTeste(
  contaId: IdConta,
  extras: Partial<Dependencias> = {},
): Dependencias {
  return {
    d1: bancoDeTeste(),
    contaId,
    agora: Date.UTC(2026, 10, 11, 15, 0, 0),
    provedor: () => {
      throw new Error('este teste não devia falar com o provedor de WhatsApp')
    },
    modelo: () => {
      throw new Error('este teste não devia chamar a IA')
    },
    urlDeAvisos: () => URL_DE_AVISOS_DE_TESTE,
    chaveDoMaps: undefined,
    fetch: () => {
      throw new Error('este teste não devia chamar o Google Maps')
    },
    ...extras,
  }
}

/** Capacidade folgada: o banco de teste junta contas de todos os testes. */
export const PLANO_FOLGADO: ConfiguracaoDoPlano = {
  conexoesContratadas: 1_000_000,
}
/** Nenhuma conexão livre na contagem: a assinatura segue igual (a capacidade não trava nada). */
export const PLANO_LOTADO: ConfiguracaoDoPlano = { conexoesContratadas: 0 }

/** A conta reserva a vaga e tem o primeiro pagamento confirmado em `agora` (assinatura ativa). */
export async function assinarContaDeTeste(
  contaId: IdConta,
  agora: number = dependenciasDeTeste(contaId).agora,
): Promise<void> {
  const repo = repositorioDeAssinaturas(bancoDeTeste(), contaId)
  await repo.reservarVaga({ meio: 'cartao', agora })
  const idNoProvedor = `cobranca-${contaId}`
  await repo.registrarCobrancaCriada({ provedor: 'abacatepay', idNoProvedor, agora })
  await repo.registrarPagamentoConfirmado({
    provedor: 'abacatepay',
    idNoProvedor,
    valorCentavos: 14_700,
    pagoEm: agora,
    agora,
  })
}

export function pedido(corpo?: unknown, metodo = 'POST'): Request {
  return new Request('https://pj-closer.teste/api', {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
}

export async function corpoDe<T = Record<string, unknown>>(resposta: Response): Promise<T> {
  return (await resposta.json()) as T
}
