// Woovi simulada para os testes: guarda recorrências e parcelas em memória, assina avisos com um
// par de chaves gerado na hora e monta os corpos no formato da documentação. Nenhum teste chama a
// API real.
import type { ClienteWoovi, NovaRecorrencia, Parcela, Recorrencia } from '../cliente'
import { ErroDaWoovi, corpoDaRecorrencia } from '../cliente'

export class WooviSimulada implements ClienteWoovi {
  recorrencias = new Map<string, Recorrencia & { corpo: Record<string, unknown> }>()
  parcelas = new Map<string, Parcela>()
  canceladas: string[] = []
  criadas = 0
  /** Faz a próxima chamada falhar como a Woovi fora do ar. */
  falharProxima = false
  /** Faz a próxima chamada voltar 400, como a Woovi recusando os dados de quem paga. */
  recusarProxima = false
  /** Faz as próximas chamadas falharem com estes erros, na ordem (um por chamada). */
  errosDasProximas: ErroDaWoovi[] = []

  private conferirFalha(operacao: string) {
    const erro = this.errosDasProximas.shift()
    if (erro) throw erro
    if (this.falharProxima) {
      this.falharProxima = false
      throw new ErroDaWoovi(operacao, 503, true)
    }
    if (this.recusarProxima) {
      this.recusarProxima = false
      throw new ErroDaWoovi(operacao, 400, false, 'taxID inválido')
    }
  }

  async criarRecorrencia(dados: NovaRecorrencia): Promise<Recorrencia> {
    this.conferirFalha('criar recorrência')
    // Mesma validação do cliente real: recusa o que a Woovi recusaria.
    const corpo = corpoDaRecorrencia(dados)
    this.criadas += 1
    const id = `rec-${crypto.randomUUID()}`
    const recorrencia = {
      id,
      identificador: dados.identificador,
      valorCentavos: dados.valorCentavos,
      status: 'ACTIVE',
      autorizacao: 'CREATED',
      copiaECola: `00020101021226${id}`,
      linkDePagamento: `https://woovi.dev/pay/${id}`,
      // A Woovi devolve o cliente da recorrência na consulta (o Pix novo da migração lê daqui).
      pagador: {
        documento: dados.pagador.documento.replace(/\D/g, ''),
        ...(dados.pagador.telefone ? { telefone: dados.pagador.telefone } : {}),
        endereco: dados.pagador.endereco,
      },
      corpo,
    }
    this.recorrencias.set(id, recorrencia)
    return recorrencia
  }

  async obterRecorrencia(id: string): Promise<Recorrencia | null> {
    this.conferirFalha('consultar recorrência')
    return this.recorrencias.get(id) ?? null
  }

  async cancelarRecorrencia(id: string): Promise<void> {
    this.conferirFalha('cancelar recorrência')
    const r = this.recorrencias.get(id)
    if (!r) throw new ErroDaWoovi('cancelar recorrência', 404, false)
    this.canceladas.push(id)
    r.status = 'INACTIVE'
    r.autorizacao = 'CANCELED'
  }

  devolucoes: { endToEndId: string; identificador: string; valorCentavos: number }[] = []

  async devolverPix(entrada: {
    endToEndId: string
    identificador: string
    valorCentavos: number
    comentario: string
  }): Promise<void> {
    this.conferirFalha('devolver Pix')
    this.devolucoes.push(entrada)
  }

  async obterParcela(id: string): Promise<Parcela | null> {
    this.conferirFalha('consultar parcela')
    return this.parcelas.get(id) ?? null
  }

  /** Quantas vezes as parcelas de uma recorrência foram listadas. */
  listagens = 0

  async listarParcelas(idRecorrencia: string): Promise<Parcela[]> {
    this.conferirFalha('listar parcelas')
    this.listagens += 1
    return [...this.parcelas.values()].filter((p) => p.idDaRecorrencia === idRecorrencia)
  }

  /** O pagador autoriza e paga (ou o banco recusa) uma parcela. Devolve o corpo do aviso. */
  parcela(
    idRecorrencia: string,
    dados: { pago: boolean; valorCentavos?: number; motivo?: string },
  ): Record<string, unknown> {
    const recorrencia = this.recorrencias.get(idRecorrencia)
    if (!recorrencia) throw new Error('recorrência desconhecida')
    if (dados.pago) recorrencia.autorizacao = 'APPROVED'
    const id = `parcela-${crypto.randomUUID()}`
    const valor = dados.valorCentavos ?? recorrencia.valorCentavos ?? 0
    this.parcelas.set(id, {
      id,
      idDaRecorrencia: idRecorrencia,
      valorCentavos: valor,
      status: dados.pago ? 'COMPLETED' : 'CANCELED',
      statusDaCobranca: dados.pago ? 'COMPLETED' : 'REJECTED',
      motivoDaRecusa: dados.pago ? null : (dados.motivo ?? 'FBRD'),
      dataDaCobranca: new Date().toISOString(),
      endToEndId: dados.pago ? `E2E${id}` : null,
    })
    return {
      event: dados.pago ? 'PIX_AUTOMATIC_COBR_COMPLETED' : 'PIX_AUTOMATIC_COBR_REJECTED',
      dateGenerateCharge: new Date().toISOString(),
      installmentNumber: 1,
      value: valor,
      status: dados.pago ? 'COMPLETED' : 'CANCELED',
      cobr: dados.pago
        ? { status: 'COMPLETED', endToEndId: `E2E${id}` }
        : { status: 'REJECTED', rejectCode: dados.motivo ?? 'FBRD' },
      correlationID: `parcela-${id}`,
      paymentSubscriptionGlobalID: idRecorrencia,
      globalID: id,
    }
  }

  /** O cliente revoga a autorização no app do banco. Devolve o corpo do aviso. */
  revogar(idRecorrencia: string): Record<string, unknown> {
    const recorrencia = this.recorrencias.get(idRecorrencia)
    if (!recorrencia) throw new Error('recorrência desconhecida')
    recorrencia.autorizacao = 'REJECTED'
    return {
      event: 'PIX_AUTOMATIC_REJECTED',
      customer: {
        name: 'Pagador',
        email: 'pagador@teste.invalid',
        taxID: { taxID: '52998224725' },
      },
      value: recorrencia.valorCentavos,
      status: 'ACTIVE',
      correlationID: recorrencia.identificador,
      pixRecurring: { recurrencyId: 'RN1', journey: 'PAYMENT_ON_APPROVAL', status: 'REJECTED' },
      globalID: idRecorrencia,
    }
  }
}

function paraBase64(bytes: ArrayBuffer): string {
  let binario = ''
  for (const byte of new Uint8Array(bytes)) binario += String.fromCharCode(byte)
  return btoa(binario)
}

/** Par de chaves RSA como o da Woovi: assina o corpo bruto com SHA-256, em Base64. */
export async function chavesDeTeste() {
  const par = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const spki = paraBase64((await crypto.subtle.exportKey('spki', par.publicKey)) as ArrayBuffer)
  const pem = `-----BEGIN PUBLIC KEY-----\n${spki.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----\n`
  return {
    /** Corpo Base64 do SPKI. */
    spki,
    pem,
    /** O PEM inteiro em Base64, como a Woovi publica. */
    pemEmBase64: btoa(pem),
    async assinar(corpoBruto: string): Promise<string> {
      const assinatura = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        par.privateKey,
        new TextEncoder().encode(corpoBruto),
      )
      return paraBase64(assinatura as ArrayBuffer)
    },
  }
}

/** Fila de avisos simulada. */
export function filaDeTeste() {
  const enviados: { tipo: string; avisoId: string }[] = []
  return {
    enviados,
    async send(evento: { tipo: string; avisoId?: string }) {
      enviados.push({ tipo: evento.tipo, avisoId: evento.avisoId ?? '' })
    },
  }
}
