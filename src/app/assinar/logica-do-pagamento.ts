'use client'

// A lógica dos formulários do Pix Automático e do cartão, sem a aparência: os esquemas, a busca do
// endereço pelo CEP e a troca do cartão por um token. Servem às duas caras do pagamento: a da área
// logada (`DadosDoPix` e `DadosDoCartao`, também no vendedor adicional e no complemento de sites) e
// a das telas de entrada do `/assinar` (`tela-do-pagamento.tsx`). Nenhuma regra de cobrança mora
// aqui: o valor é sempre o do servidor.
import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'

import { avisar } from '@/components/base/aviso'
import { useFormulario } from '@/components/base/formulario'
import { cpfValido } from '@shared/agente/mascarar'
import { formatarReais } from '@shared/agente/regras'
import { PRECO_ANUAL_CENTAVOS, type ParcelasDoAnual } from '@shared/assinatura/anual'
import { formatarData, textoDasParcelas } from '@/app/api/assinatura/_lib/visao'
import {
  codigoDoErroDoCartao,
  ehErroConhecidoDoCartao,
  mensagemDoErroDoCartao,
  type ControleDoCartao,
  type FaltaNoCartao,
} from './cartao-seguro'
import type { EnderecoDoCep } from './cep'
import type { Medidor } from './medicao'

export const soDigitos = (texto: string) => texto.replace(/\D/g, '')

const cpf = z
  .string()
  .refine((valor) => soDigitos(valor).length === 11, 'Informe o CPF com os 11 números.')
  // Conferido pelos dígitos verificadores ao sair do campo, antes de ir ao servidor.
  .refine((valor) => cpfValido(soDigitos(valor)), 'Este CPF não existe. Confira os números.')

/**
 * Celular com DDD, sem o 55 na frente: quem digita "+55 11 91234-5678" (12 ou 13 números) não é
 * barrado, como no servidor (`celularValido` do cartão e o telefone do Pix aceitam o 55).
 */
export const telefoneNacional = (texto: string) => {
  const digitos = soDigitos(texto)
  return (digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')
    ? digitos.slice(2)
    : digitos
}

const celular = z.string().refine((valor) => {
  const digitos = telefoneNacional(valor)
  return digitos.length === 10 || digitos.length === 11
}, 'Informe o celular com o DDD.')

// ---------------------------------------------------------------------------------------------
// Pix Automático
// ---------------------------------------------------------------------------------------------

export const esquemaDoPix = z.object({
  cpf,
  telefone: celular,
  cep: z.string().refine((valor) => soDigitos(valor).length === 8, 'Informe o CEP com 8 números.'),
  rua: z.string().trim().min(2, 'Informe a rua.'),
  numero: z.string().trim().min(1, 'Informe o número (ou "s/n").'),
  complemento: z.string().trim(),
  bairro: z.string().trim().min(2, 'Informe o bairro.'),
  cidade: z.string().trim().min(2, 'Informe a cidade.'),
  uf: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/, 'Informe a sigla do estado, como SP.'),
})
export type ValoresDoPix = z.output<typeof esquemaDoPix>

/**
 * Formulário curto (#548): só CPF e CEP. O endereço vem do CEP, o número vai "s/n" e o celular e o
 * complemento não são pedidos. Rua e bairro continuam obrigatórios (CEP geral de cidade pequena).
 */
const esquemaDoPixCurto = esquemaDoPix.extend({
  telefone: z.string(),
  numero: z.string(),
  complemento: z.string(),
})

/** Os campos que o formulário curto do Pix não mostra. */
const CAMPOS_FORA_DO_PIX_CURTO: readonly string[] = ['telefone', 'numero', 'complemento']

/** O número do endereço que o formulário curto manda no lugar do que não pergunta. */
export const NUMERO_NAO_INFORMADO = 's/n'

/** Os dados do pagador que o Pix Automático manda ao servidor. */
export interface DadosDoPixParaEnviar {
  cpf: string
  telefone?: string
  endereco: {
    cep: string
    rua: string
    numero: string
    bairro: string
    cidade: string
    uf: string
    complemento?: string
  }
}

/** Mostra no campo certo os erros que a rota apontou; o que sobrar vira aviso. */
export function mostrarErros<Campo extends string>(
  campos: Record<string, string>,
  conhecidos: readonly Campo[],
  marcar: (campo: Campo, mensagem: string) => void,
) {
  const soltos: string[] = []
  for (const [campo, mensagem] of Object.entries(campos)) {
    const nome = campo.replace(/^endereco\./, '') as Campo
    if (conhecidos.includes(nome)) marcar(nome, mensagem)
    else soltos.push(mensagem)
  }
  if (soltos.length) avisar.erro('Confira os dados.', soltos[0])
}

/**
 * O formulário do Pix Automático: os campos, a busca do endereço pelo CEP e o envio. `curto`: só
 * CPF e CEP (#548).
 */
export function useFormularioDoPix({
  curto,
  buscarEndereco,
  aoEnviar,
}: {
  curto: boolean
  buscarEndereco?: (cep: string) => Promise<EnderecoDoCep | null>
  aoEnviar: (dados: DadosDoPixParaEnviar) => Promise<Record<string, string>>
}) {
  const formulario = useFormulario(curto ? esquemaDoPixCurto : esquemaDoPix, {
    cpf: '',
    telefone: '',
    cep: '',
    rua: '',
    numero: '',
    complemento: '',
    bairro: '',
    cidade: '',
    uf: '',
  })
  const cep = soDigitos(formulario.watch('cep') ?? '')
  const [buscandoCep, setBuscandoCep] = useState(false)
  const [cepNaoAchado, setCepNaoAchado] = useState(false)
  /** O CEP trouxe o endereço inteiro: a tela mostra o endereço numa linha e pede só o número. */
  const [enderecoCompleto, setEnderecoCompleto] = useState(false)
  /** CEP geral da cidade (sem rua): cidade e estado preenchidos, o resto à mão. */
  const [enderecoParcial, setEnderecoParcial] = useState(false)
  const [corrigindoEndereco, setCorrigindoEndereco] = useState(false)
  const cepBuscado = useRef('')

  useEffect(() => {
    if (!buscarEndereco || cep.length !== 8 || cep === cepBuscado.current) return
    cepBuscado.current = cep
    let ativo = true
    let concluida = false
    setBuscandoCep(true)
    setCepNaoAchado(false)
    setEnderecoCompleto(false)
    setEnderecoParcial(false)
    buscarEndereco(cep)
      .catch(() => null)
      .then((endereco) => {
        concluida = true
        // O CEP mudou enquanto a consulta rodava: vale a consulta do CEP novo.
        if (!ativo) return
        if (!endereco) {
          setCepNaoAchado(true)
          return
        }
        const opcoes = { shouldValidate: true, shouldDirty: true }
        // CEP geral da cidade vem sem rua e bairro: só cidade e estado, e o resto fica à mão.
        if (endereco.rua) formulario.setValue('rua', endereco.rua, opcoes)
        if (endereco.bairro) formulario.setValue('bairro', endereco.bairro, opcoes)
        formulario.setValue('cidade', endereco.cidade, opcoes)
        formulario.setValue('uf', endereco.uf, opcoes)
        if (endereco.rua && endereco.bairro) {
          setEnderecoCompleto(true)
          setCorrigindoEndereco(false)
          if (!curto) formulario.setFocus('numero')
        } else {
          setEnderecoParcial(true)
          // Os campos do endereço aparecem na próxima pintura: o foco vai depois dela.
          const falta = endereco.rua ? 'bairro' : 'rua'
          setTimeout(() => ativo && formulario.setFocus(falta), 0)
        }
      })
      .finally(() => {
        if (ativo) setBuscandoCep(false)
      })
    return () => {
      ativo = false
      setBuscandoCep(false)
      // Consulta abandonada no meio: o mesmo CEP digitado de novo consulta outra vez.
      if (!concluida) cepBuscado.current = ''
    }
  }, [buscarEndereco, cep, curto, formulario])

  // Os campos do endereço só aparecem quando o CEP não resolve sozinho: sem consulta, CEP não
  // achado ou incompleto, erro num deles (do envio ou do servidor) ou a pessoa pediu para corrigir.
  const errosDoFormulario = formulario.formState.errors
  const enderecoAMao =
    !buscarEndereco ||
    cepNaoAchado ||
    enderecoParcial ||
    corrigindoEndereco ||
    Boolean(
      errosDoFormulario.rua ||
      errosDoFormulario.bairro ||
      errosDoFormulario.cidade ||
      errosDoFormulario.uf,
    )
  const [rua, bairro, cidade, uf] = formulario.watch(['rua', 'bairro', 'cidade', 'uf'])
  /** O endereço que o CEP trouxe, numa linha (só quando ele veio inteiro). */
  const enderecoDoCep =
    !enderecoAMao && enderecoCompleto && cep.length === 8
      ? [rua, bairro, cidade, uf].filter(Boolean).join(', ')
      : null
  /** A frase de apoio do campo do CEP. */
  const ajudaDoCep = buscandoCep
    ? 'Buscando o endereço…'
    : cepNaoAchado
      ? 'Não achamos este CEP. Preencha o endereço abaixo.'
      : buscarEndereco && !enderecoCompleto
        ? 'Com o CEP, o endereço se preenche sozinho.'
        : undefined

  async function enviar(v: ValoresDoPix) {
    const erros = await aoEnviar({
      cpf: soDigitos(v.cpf),
      ...(curto ? {} : { telefone: telefoneNacional(v.telefone) }),
      endereco: {
        cep: soDigitos(v.cep),
        rua: v.rua,
        numero: curto ? NUMERO_NAO_INFORMADO : v.numero,
        bairro: v.bairro,
        cidade: v.cidade,
        uf: v.uf.toUpperCase(),
        ...(!curto && v.complemento ? { complemento: v.complemento } : {}),
      },
    })
    const naTela = (Object.keys(esquemaDoPix.shape) as (keyof ValoresDoPix)[]).filter(
      (campo) => !curto || !CAMPOS_FORA_DO_PIX_CURTO.includes(campo),
    )
    mostrarErros(erros, naTela, (campo, m) => formulario.setError(campo, { message: m }))
  }

  return {
    formulario,
    enviar,
    enderecoAMao,
    enderecoDoCep,
    ajudaDoCep,
    corrigirEndereco: () => setCorrigindoEndereco(true),
  }
}

// ---------------------------------------------------------------------------------------------
// Cartão
// ---------------------------------------------------------------------------------------------

const esquemaDoCartao = z.object({ cpf, celular })
type ValoresDoCartao = z.output<typeof esquemaDoCartao>

/** O problema do pagamento que fica na tela até a próxima tentativa (recado fixo). */
export interface ProblemaNoCartao {
  titulo: string
  texto: string
}

/** Os dados que o cartão manda a quem cobra: o token de uso único, nunca o número. */
export interface DadosDoCartaoParaEnviar {
  token: string
  cpf: string
  celular: string
  /** Os 4 últimos números do cartão, se o formulário seguro informou. */
  final: string | null
}

/**
 * O formulário do cartão: CPF e celular, o quadro seguro da AbacatePay e a troca do cartão pelo
 * token. Devolve o `problema` (recusa ou cartão não aceito) com o texto e a saída que couber.
 */
export function useFormularioDoCartao({
  pagador,
  medir,
  anual,
  recusa,
  notaDaRecusa,
  comSaidaNasParcelas,
  comSaidaPeloPix,
  aoEnviar,
}: {
  pagador: { nome: string; email: string }
  medir: Medidor
  /** Plano anual: as saídas falam das parcelas, nunca do Pix. */
  anual: boolean
  /**
   * O cartão foi recusado (nada foi cobrado). Em texto, é o título do recado (na troca de cartão,
   * o do servidor).
   */
  recusa: boolean | string | null
  /** Completa o recado da recusa (na renovação, a tentativa automática que segue marcada). */
  notaDaRecusa: string
  /** No anual, dá para escolher menos parcelas. */
  comSaidaNasParcelas: boolean
  /** No mensal, dá para pagar com o Pix Automático. */
  comSaidaPeloPix: boolean
  aoEnviar: (dados: DadosDoCartaoParaEnviar) => Promise<Record<string, string>>
}) {
  const formulario = useFormulario(esquemaDoCartao, { cpf: '', celular: '' })
  const controle = useRef<ControleDoCartao | null>(null)
  const [cartaoPronto, setCartaoPronto] = useState(false)
  /** O que falta no quadro do cartão, mostrado só depois de tentar enviar. */
  const [faltaNoQuadro, setFaltaNoQuadro] = useState<string | null>(null)
  const aoMudarCartao = useCallback((falta: FaltaNoCartao | null) => {
    // Some quando o cartão fica completo; enquanto falta, só troca o texto se já estava à vista.
    setFaltaNoQuadro((atual) => (falta === null ? null : atual === null ? null : falta.mensagem))
  }, [])
  /** O cartão não virou token (o banco não confirmou, cartão inválido): recado fixo, como a recusa. */
  const [falhaNoToken, setFalhaNoToken] = useState<ProblemaNoCartao | null>(null)
  const saidas = anual
    ? comSaidaNasParcelas
      ? 'Confira os dados, use outro cartão ou escolha menos parcelas.'
      : 'Confira os dados ou use outro cartão.'
    : comSaidaPeloPix
      ? 'Confira os dados, use outro cartão ou pague com o Pix Automático.'
      : 'Confira os dados ou use outro cartão.'
  const problema: ProblemaNoCartao | null =
    falhaNoToken ??
    (recusa
      ? {
          titulo: typeof recusa === 'string' ? recusa : 'O cartão recusou o pagamento',
          texto: `Nada foi cobrado. ${saidas}${notaDaRecusa}`,
        }
      : null)

  // Começou a preencher (#676): o primeiro foco num campo do formulário (CPF, celular ou o quadro
  // do cartão) marca uma vez por formulário aberto. Separa quem só olhou de quem digitou.
  const comecou = useRef(false)
  const aoComecar = useCallback(() => {
    if (comecou.current) return
    comecou.current = true
    medir.passo('cartao_digitou')
  }, [medir])
  /** Só campo conta: botão de parcelas, link dos termos e botão de envio também recebem foco. */
  const aoFocarNoFormulario = useCallback(
    (evento: { target: EventTarget }) => {
      if (evento.target instanceof HTMLInputElement) aoComecar()
    },
    [aoComecar],
  )

  const aoMudarPronto = useCallback(
    (pronto: boolean) => {
      setCartaoPronto(pronto)
      if (pronto) medir.passo('cartao_quadro_pronto')
    },
    [medir],
  )
  const aoFalharQuadro = useCallback(
    (motivo: string, falha?: unknown) => {
      medir.passo('cartao_quadro_falhou', motivo)
      medir.erro(falha ?? new Error(`Formulário seguro do cartão: ${motivo}`), {
        etapa: 'dados_cartao',
        motivo,
      })
    },
    [medir],
  )

  async function enviar(v: ValoresDoCartao) {
    const cpfDigitado = soDigitos(v.cpf)
    const celularDigitado = telefoneNacional(v.celular)
    if (!cartaoPronto || !controle.current) {
      avisar.erro('O formulário do cartão ainda está carregando.', 'Espere um instante.')
      return
    }
    // O quadro já disse o que falta (onCardChange): avisa no lugar, sem ir à AbacatePay.
    const falta = controle.current.falta()
    if (falta) {
      medir.passo('cartao_campos_invalidos', `cartao: ${falta.campos.join(', ') || 'incompleto'}`)
      setFaltaNoQuadro(falta.mensagem)
      return
    }
    setFaltaNoQuadro(null)
    setFalhaNoToken(null)
    // A tentativa sai antes do token (e da verificação do banco): é o par do `pix_enviou`. Sem
    // detalhe: nada do cartão nem de quem paga vai para a medição.
    medir.passo('cartao_tentou')
    let token: string
    try {
      // O cartão vai direto do navegador para a AbacatePay; daqui só sai o token de uso único.
      token = await controle.current.tokenizar({
        name: pagador.nome,
        email: pagador.email,
        taxId: cpfDigitado,
        cellphone: celularDigitado,
      })
    } catch (falha) {
      const codigo = codigoDoErroDoCartao(falha)
      medir.passo('cartao_token_falhou', codigo || 'sem código')
      // Código conhecido é dado errado de quem paga; o resto é falha a investigar.
      if (!ehErroConhecidoDoCartao(falha)) medir.erro(falha, { etapa: 'dados_cartao' })
      setFalhaNoToken(
        codigo === 'THREE_DS_FAILED'
          ? {
              titulo: 'O seu banco não confirmou a compra',
              texto: `Nada foi cobrado. Ao tentar de novo, abra o aplicativo do banco e aprove a compra quando ele pedir.${
                !anual && comSaidaPeloPix
                  ? ' Se não aparecer nada, pague com o Pix Automático.'
                  : ''
              }`,
            }
          : {
              titulo: 'O cartão não foi aceito',
              texto: `${mensagemDoErroDoCartao(falha)} Nada foi cobrado.`,
            },
      )
      return
    }
    const erros = await aoEnviar({
      token,
      cpf: cpfDigitado,
      celular: celularDigitado,
      final: controle.current?.final?.() ?? null,
    })
    mostrarErros(erros, ['cpf', 'celular'] as const, (campo, m) =>
      formulario.setError(campo, { message: m }),
    )
  }

  return {
    formulario,
    enviar,
    controle,
    cartaoPronto,
    faltaNoQuadro,
    problema,
    aoMudarCartao,
    aoMudarPronto,
    aoFalharQuadro,
    aoComecar,
    aoFocarNoFormulario,
  }
}

/** O anual como a pessoa escolheu: as parcelas e o dia em que o ano pago acaba (e renova). */
export interface AnualNoCartao {
  parcelas: ParcelasDoAnual
  valeAte: number
  /** O preço da renovação, em 1x (o do plano escolhido). Sem ele, o do plano único. */
  renovaCentavos?: number
}

/**
 * Os textos do cartão que dependem do valor: o valor, as parcelas, o verbo do botão e a autorização
 * da cobrança que vai junto do aceite ("Ao assinar, você autoriza a cobrança de…").
 */
export function textosDoCartao({
  valorCentavos,
  precoMensalCentavos,
  anual,
  rotuloDoEnvio,
}: {
  valorCentavos: number
  precoMensalCentavos: number
  anual?: AnualNoCartao
  rotuloDoEnvio?: string
}) {
  const comPresente = !anual && valorCentavos < precoMensalCentavos
  const nasParcelas = anual ? textoDasParcelas(anual.parcelas, valorCentavos) : ''
  const valor = formatarReais(valorCentavos)
  // O verbo do botão vale também para a autorização ("Ao contratar, você autoriza…").
  const verbo = /^contratar/i.test(rotuloDoEnvio ?? '')
    ? 'contratar'
    : anual || /^pagar/i.test(rotuloDoEnvio ?? '')
      ? 'pagar'
      : 'assinar'
  const autorizacao = anual
    ? `a cobrança de ${anual.parcelas === 1 ? valor : nasParcelas} neste cartão e a renovação de ${formatarReais(anual.renovaCentavos ?? PRECO_ANUAL_CENTAVOS)} em ${formatarData(anual.valeAte)}, à vista, se não cancelar`
    : comPresente
      ? `a cobrança de ${valor} hoje e de ${formatarReais(precoMensalCentavos)} todo mês neste cartão, até cancelar`
      : `a cobrança de ${valor} todo mês neste cartão, até cancelar`
  return { comPresente, nasParcelas, valor, verbo, autorizacao }
}
