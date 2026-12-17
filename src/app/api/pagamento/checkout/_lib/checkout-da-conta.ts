// Monta o checkout da fase A preso à conta da sessão: o registro no D1 (`registroDoCheckout`), os
// provedores do ambiente (Woovi e AbacatePay), o pagador e os avisos ao fundador.
//
// Quem paga é a empresa da conta (cobrança no CNPJ, RF52): CNPJ e razão social gravados na conta
// (E1.1), e-mail de quem assina (sessão). O celular do cartão sai do WhatsApp pessoal da conta ou,
// sem ele, do corpo do pedido; o endereço que a Woovi exige no Pix vem do corpo (o banco da Receita
// não guarda endereço). Sem CNPJ, sem celular no cartão ou sem endereço no Pix, nada é aberto nem
// cobrado: `DadosDoPagadorIncompletos`.
import type { AlertaAoFundador } from '@shared/pagamento/checkout-alertas'
import type { Ambiente } from '@/lib/ambiente'
import type { Checkout } from '@shared/contratos/checkout'
import type { IdConta } from '@shared/contratos/conta'
import { registroDoCheckout } from '@shared/db/repos/checkout/checkout'
import { repositorioDoCnpjDaConta } from '@shared/db/repos/conta/cnpj'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { avisarFundador } from '@shared/db/repos/fundador/avisos'
import {
  apiDoAmbiente,
  celularValido,
  type ApiDaAbacatePay,
  type DadosDoPagador,
} from '@shared/pagamento/abacatepay'
import { criarCheckout, type CobrancaNoPix } from '@shared/pagamento/checkout'
import {
  conferirCobrandoDaConta,
  type DependenciasDoCartaoDoCheckout,
} from '@shared/pagamento/checkout-cartao'
import { cobrancaNoPixDaWoovi } from '@shared/pagamento/checkout-woovi'
import { WooviNaoConfigurada, clienteDoAmbiente } from '@shared/pagamento/woovi'
import type { ClienteWoovi, EnderecoDoPagador } from '@shared/pagamento/woovi/cliente'
import { garantirAceitesDoPagamento } from '../../_lib/aceites'
import type { ContextoDaRota } from './tratadores'

/** Falta um dado de quem paga. Nada foi aberto nem cobrado; a mensagem vai para a tela. */
export class DadosDoPagadorIncompletos extends Error {
  constructor(mensagem: string) {
    super(mensagem)
    this.name = 'DadosDoPagadorIncompletos'
  }
}

/** Os provedores; os testes trocam por simulações. Ausente: os do ambiente. */
export interface Provedores {
  woovi?: ClienteWoovi | null
  abacatepay?: ApiDaAbacatePay
  /** Para os testes: troca o aviso ao fundador (padrão: `avisarFundador` no D1). */
  alertar?: (alerta: AlertaAoFundador) => Promise<void>
}

export interface QuemAssina {
  contaId: IdConta
  usuario: { nome: string; email: string }
}

interface EmpresaPagadora {
  nome: string
  email: string
  cnpj: string
  whatsapp: string | null
}

async function empresaPagadora(ambiente: Ambiente, quem: QuemAssina): Promise<EmpresaPagadora> {
  const [cnpj, conta] = await Promise.all([
    repositorioDoCnpjDaConta(ambiente.DB, quem.contaId).obter(),
    repositorioDeContas(ambiente.DB, quem.contaId).obter(),
  ])
  if (!cnpj) throw new DadosDoPagadorIncompletos('Informe o CNPJ da empresa antes de pagar.')
  // Razão social nula: a Receita estava fora no cadastro (#105). A nota sai no nome da empresa,
  // nunca no da pessoa: espera a conferência.
  if (!cnpj.razaoSocial) {
    throw new DadosDoPagadorIncompletos(
      'Ainda estamos conferindo o CNPJ da empresa na Receita. Tente de novo em alguns minutos.',
    )
  }
  return {
    nome: cnpj.razaoSocial,
    email: quem.usuario.email,
    cnpj: cnpj.cnpj,
    whatsapp: conta?.whatsappPessoal ?? null,
  }
}

function pixDoAmbiente(
  ambiente: Ambiente,
  quem: QuemAssina,
  endereco: EnderecoDoPagador | null,
  agora: () => number,
  provedores: Provedores,
): CobrancaNoPix {
  const woovi = provedores.woovi !== undefined ? provedores.woovi : clienteDoAmbiente(ambiente)
  if (!woovi) {
    const falhar = async (): Promise<never> => {
      throw new WooviNaoConfigurada()
    }
    return { abrir: falhar, consultar: falhar, cancelar: falhar }
  }
  return cobrancaNoPixDaWoovi({
    woovi,
    agora,
    pagadorDaConta: async () => {
      if (!endereco) throw new DadosDoPagadorIncompletos('Informe o endereço da empresa.')
      const empresa = await empresaPagadora(ambiente, quem)
      const telefone = empresa.whatsapp ? celularValido(empresa.whatsapp) : null
      return {
        nome: empresa.nome,
        email: empresa.email,
        documento: empresa.cnpj,
        ...(telefone ? { telefone: `55${telefone}` } : {}),
        endereco,
      }
    },
  })
}

export function checkoutDaConta(
  ambiente: Ambiente,
  quem: QuemAssina,
  endereco: EnderecoDoPagador | null = null,
  provedores: Provedores = {},
): Checkout {
  const agora = () => Date.now()
  return criarCheckout({
    contaId: quem.contaId,
    registro: registroDoCheckout(ambiente.DB, quem.contaId),
    pix: pixDoAmbiente(ambiente, quem, endereco, agora, provedores),
    agora,
  })
}

/** `null` sem `ABACATEPAY_API_KEY` (a rota responde 503). */
export function cartaoDoCheckoutDaConta(
  ambiente: Ambiente,
  quem: QuemAssina,
  celularDaTela: string | null,
  provedores: Provedores = {},
): DependenciasDoCartaoDoCheckout | null {
  if (!provedores.abacatepay && !ambiente.ABACATEPAY_API_KEY?.trim()) return null
  const agora = () => Date.now()
  return {
    contaId: quem.contaId,
    registro: registroDoCheckout(ambiente.DB, quem.contaId),
    pix: pixDoAmbiente(ambiente, quem, null, agora, provedores),
    agora,
    api: provedores.abacatepay ?? apiDoAmbiente(ambiente),
    pagadorDaConta: async (): Promise<DadosDoPagador> => {
      const empresa = await empresaPagadora(ambiente, quem)
      const celular =
        (empresa.whatsapp ? celularValido(empresa.whatsapp) : null) ??
        (celularDaTela ? celularValido(celularDaTela) : null)
      if (!celular) throw new DadosDoPagadorIncompletos('Informe um celular válido, com DDD.')
      return { name: empresa.nome, email: empresa.email, taxId: empresa.cnpj, cellphone: celular }
    },
    alertar: async (alerta) => {
      await avisarFundador(ambiente.DB, alerta, agora())
    },
  }
}

/**
 * O checkout da fase A está liberado neste ambiente? Só no dev até o fundador liberar a produção
 * (chaves do PJ Closer na AbacatePay e na Woovi, D25.2, e os termos revisados). A `/assinar` usa o
 * mesmo critério para escolher entre a tela nova e a herdada.
 */
export function checkoutLiberado(ambiente: Pick<Ambiente, 'AMBIENTE'>): boolean {
  return ambiente.AMBIENTE === 'dev'
}

/**
 * O contexto das rotas do checkout preso à conta da sessão. `bloqueado` fora do dev: o fundador
 * libera a produção num PR que tira esta trava, com as chaves do PJ Closer na AbacatePay e na Woovi
 * (D25.2) e os termos revisados.
 */
export function contextoDaRota(
  ambiente: Ambiente,
  quem: QuemAssina,
  provedores: Provedores = {},
): ContextoDaRota {
  const agora = () => Date.now()
  return {
    bloqueado: !checkoutLiberado(ambiente),
    garantirAceites: (aceitouOsTermos) =>
      garantirAceitesDoPagamento(ambiente.DB, quem.contaId, aceitouOsTermos, agora()),
    async assinaturaEmDia() {
      const { situacao } = await repositorioDeAssinaturas(ambiente.DB, quem.contaId).resumo(agora())
      return situacao === 'ativa' || situacao === 'em_tentativa' || situacao === 'isenta'
    },
    conferirCobrando: (opcoes) =>
      conferirCobrandoDaConta(
        {
          contaId: quem.contaId,
          registro: registroDoCheckout(ambiente.DB, quem.contaId),
          pix: pixDoAmbiente(ambiente, quem, null, agora, provedores),
          agora,
          api:
            provedores.abacatepay ??
            (ambiente.ABACATEPAY_API_KEY?.trim() ? apiDoAmbiente(ambiente) : null),
          alertar:
            provedores.alertar ??
            (async (alerta) => {
              await avisarFundador(ambiente.DB, alerta, agora())
            }),
        },
        opcoes,
      ),
    checkout: (endereco) => checkoutDaConta(ambiente, quem, endereco, provedores),
    cartao: (celular) => cartaoDoCheckoutDaConta(ambiente, quem, celular, provedores),
  }
}
