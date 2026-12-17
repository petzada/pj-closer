'use client'

// Os formulários do pagamento nas telas de entrada (`design/telas/assinar.html`, quadros 04 a 07 e
// 11): o Pix Automático e o cartão. A lógica é a mesma da área logada (`logica-do-pagamento.ts`);
// aqui muda só a cara.
import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowRightIcon, CreditCardIcon, LockIcon } from 'lucide-react'

import { Bloco } from '@/components/entrada/blocos'
import { Botao } from '@/components/entrada/botoes'
import { Campo } from '@/components/entrada/campos'
import { cn } from '@/lib/utils'
import { formatarReais } from '@shared/agente/regras'
import { AceiteAoPagar } from './aceite'
import { CartaoSeguro } from './cartao-seguro'
import type { EnderecoDoCep } from './cep'
import {
  textosDoCartao,
  useFormularioDoCartao,
  useFormularioDoPix,
  type AnualNoCartao,
  type DadosDoCartaoParaEnviar,
  type DadosDoPixParaEnviar,
} from './logica-do-pagamento'
import { MEDIDOR_DESLIGADO, type Medidor } from './medicao'

/** A nota do aceite, pequena e centralizada (`.note2`). */
const NOTA_DO_ACEITE = 'text-sm text-(--entrada-apoio)'

/** A frase de apoio ou de erro colada embaixo de um campo. */
function Apoio({ erro = false, children }: { erro?: boolean; children: ReactNode }) {
  return (
    <p
      role={erro ? 'alert' : undefined}
      className={cn(
        'px-1.5 text-sm',
        erro ? 'text-(--entrada-vermelho)' : 'text-(--entrada-apoio)',
      )}
    >
      {children}
    </p>
  )
}

// ---------------------------------------------------------------------------------------------
// Pix Automático
// ---------------------------------------------------------------------------------------------

/**
 * A aba do Pix Automático: o bloco, o CPF e o CEP de quem paga (o banco pede para autorizar) e o
 * botão com o valor.
 */
export function FormularioDoPixDeEntrada({
  precoCentavos,
  buscarEndereco,
  aoInvalido,
  aoEnviar,
  curto = true,
  saidaPeloCartao,
}: {
  /** O preço de todo mês (o que o banco vai mostrar). */
  precoCentavos: number
  buscarEndereco?: (cep: string) => Promise<EnderecoDoCep | null>
  aoInvalido?: (campos: string[]) => void
  aoEnviar: (dados: DadosDoPixParaEnviar) => Promise<Record<string, string>>
  /** Só CPF e CEP (#548). */
  curto?: boolean
  /** O Pix falhou seguidas vezes: a saída pelo cartão, acima dos campos. */
  saidaPeloCartao?: ReactNode
}) {
  const { formulario, enviar, enderecoAMao, enderecoDoCep, ajudaDoCep, corrigirEndereco } =
    useFormularioDoPix({ curto, buscarEndereco, aoEnviar })
  const erros = formulario.formState.errors
  const enviando = formulario.formState.isSubmitting

  return (
    <form
      noValidate
      onSubmit={formulario.handleSubmit(
        enviar,
        aoInvalido ? (e) => aoInvalido(Object.keys(e)) : undefined,
      )}
      className="flex flex-1 flex-col gap-3"
    >
      <Bloco
        titulo="Pix Automático"
        frase="Autoriza uma vez"
        legenda="e o banco paga sozinho todo mês"
        className="mb-2.5"
      />
      {saidaPeloCartao}
      <Campo
        rotulo="CPF"
        placeholder="CPF de quem paga"
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="next"
        erro={erros.cpf?.message}
        {...formulario.register('cpf')}
      />
      {curto ? null : (
        <Campo
          rotulo="Celular com DDD"
          placeholder="Celular com DDD"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          enterKeyHint="next"
          erro={erros.telefone?.message}
          {...formulario.register('telefone')}
        />
      )}
      <div className="grid gap-0.5">
        <Campo
          rotulo="CEP"
          placeholder="CEP"
          inputMode="numeric"
          autoComplete="postal-code"
          erro={erros.cep?.message}
          {...formulario.register('cep')}
        />
        {ajudaDoCep && !erros.cep ? <Apoio>{ajudaDoCep}</Apoio> : null}
      </div>
      {enderecoAMao ? (
        <>
          <Campo
            rotulo="Rua"
            placeholder="Rua"
            autoComplete="address-line1"
            erro={erros.rua?.message}
            {...formulario.register('rua')}
          />
          <Campo
            rotulo="Bairro"
            placeholder="Bairro"
            autoComplete="address-level3"
            erro={erros.bairro?.message}
            {...formulario.register('bairro')}
          />
          <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-start gap-3">
            <Campo
              rotulo="Cidade"
              placeholder="Cidade"
              autoComplete="address-level2"
              erro={erros.cidade?.message}
              {...formulario.register('cidade')}
            />
            <Campo
              rotulo="Estado"
              placeholder="UF"
              autoComplete="address-level1"
              autoCapitalize="characters"
              erro={erros.uf?.message}
              {...formulario.register('uf')}
            />
          </div>
        </>
      ) : enderecoDoCep ? (
        // O endereço que o CEP trouxe, numa linha.
        <div className="flex flex-wrap items-center gap-x-3 px-1.5" data-testid="endereco-do-cep">
          <p className="min-w-0 text-(--entrada-apoio)">{enderecoDoCep}</p>
          <button
            type="button"
            onClick={corrigirEndereco}
            className="min-h-11 cursor-pointer font-medium underline underline-offset-4"
          >
            Corrigir o endereço
          </button>
        </div>
      ) : null}
      {curto ? null : (
        <div className="grid grid-cols-2 items-start gap-3">
          <Campo
            rotulo="Número"
            placeholder="Número"
            enterKeyHint="next"
            erro={erros.numero?.message}
            {...formulario.register('numero')}
          />
          <Campo
            rotulo="Complemento"
            placeholder="Complemento"
            autoComplete="address-line2"
            erro={erros.complemento?.message}
            {...formulario.register('complemento')}
          />
        </div>
      )}
      <div className="mt-auto grid gap-3 pt-2.5">
        <Botao type="submit" tom="ouro" largura="cheia" esperando={enviando && 'Gerando o Pix…'}>
          Gerar Pix · {formatarReais(precoCentavos)}
          <ArrowRightIcon aria-hidden="true" />
        </Botao>
        <AceiteAoPagar className={NOTA_DO_ACEITE} />
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------------------------
// Cartão
// ---------------------------------------------------------------------------------------------

/**
 * A aba do cartão: o quadro seguro da AbacatePay (número, validade, código e nome), o CPF e o
 * celular de quem paga, o que vier em `antesDoEnvio` (as parcelas do anual, o aviso da validação) e
 * o botão com o valor. Recusado, o quadro ganha o contorno vermelho e a frase embaixo.
 */
export function FormularioDoCartaoDeEntrada({
  valorCentavos,
  precoMensalCentavos = valorCentavos,
  chavePublica,
  pagador,
  aoEnviar,
  medir = MEDIDOR_DESLIGADO,
  anual,
  recusa = null,
  notaDaRecusa = '',
  comSaidaNasParcelas = false,
  aoPagarComPix,
  trocandoParaOPix = false,
  rotuloDoEnvio,
  rotuloEnviando,
  rotuloDeNovo = 'Tentar de novo',
  tomDoEnvio = 'ouro',
  autorizacaoNaTela,
  antesDoEnvio,
  depoisDoEnvio,
}: {
  /** O valor que o servidor vai cobrar (resposta de `prepararCartao`). */
  valorCentavos: number
  /** O preço de todo mês; difere de `valorCentavos` com o presente de indicação no primeiro mês. */
  precoMensalCentavos?: number
  chavePublica: string
  pagador: { nome: string; email: string }
  aoEnviar: (dados: DadosDoCartaoParaEnviar) => Promise<Record<string, string>>
  medir?: Medidor
  /** Plano anual: as parcelas e a renovação entram na autorização. */
  anual?: AnualNoCartao
  /** O cartão foi recusado (nada foi cobrado). Em texto, o título do recado. */
  recusa?: boolean | string | null
  notaDaRecusa?: string
  /** No anual, as parcelas estão na tela: a recusa sugere menos parcelas. */
  comSaidaNasParcelas?: boolean
  /** Saída da recusa: pagar com o Pix Automático. Sem ela, a recusa não cita o Pix. */
  aoPagarComPix?: () => void
  trocandoParaOPix?: boolean
  /** O botão que cobra. Sem ele, "Assinar · <valor>". */
  rotuloDoEnvio?: string
  rotuloEnviando?: string
  /** O botão depois de uma recusa. */
  rotuloDeNovo?: string
  /** Ouro quando é a ação principal da tela; escuro na troca de cartão (quadro 11). */
  tomDoEnvio?: 'ouro' | 'escuro'
  /** O começo do aceite, no lugar da autorização da cobrança. */
  autorizacaoNaTela?: string
  antesDoEnvio?: ReactNode
  depoisDoEnvio?: ReactNode
}) {
  const {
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
  } = useFormularioDoCartao({
    pagador,
    medir,
    anual: Boolean(anual),
    recusa,
    notaDaRecusa,
    comSaidaNasParcelas,
    comSaidaPeloPix: Boolean(aoPagarComPix),
    aoEnviar,
  })
  const { comPresente, nasParcelas, valor, verbo, autorizacao } = textosDoCartao({
    valorCentavos,
    precoMensalCentavos,
    anual,
    rotuloDoEnvio,
  })
  // O botão daqui diz "Assinar" também no anual (`design/telas/assinar.html`): a autorização e a
  // espera usam o mesmo verbo do botão.
  const verboDoBotao = rotuloDoEnvio ? verbo : 'assinar'
  const rotulo =
    rotuloDoEnvio ??
    `Assinar · ${anual && anual.parcelas > 1 ? nasParcelas : valor}${comPresente ? ' hoje' : ''}`
  const erros = formulario.formState.errors
  const enviando = formulario.formState.isSubmitting

  // O recado nasce no alto do formulário: a tela vai até ele.
  const recado = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (problema) recado.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }, [problema?.titulo, problema?.texto]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <form
      noValidate
      onSubmit={formulario.handleSubmit(enviar, (e) =>
        medir.passo('cartao_campos_invalidos', Object.keys(e).join(', ')),
      )}
      onFocusCapture={aoFocarNoFormulario}
      className="flex flex-1 flex-col gap-3"
    >
      {/* Só o cartão, em moldura própria: é o formulário seguro da empresa de pagamentos. */}
      <CartaoSeguro
        chavePublica={chavePublica}
        valorCentavos={valorCentavos}
        controleRef={controle}
        aoMudarPronto={aoMudarPronto}
        aoFalhar={aoFalharQuadro}
        aviso={faltaNoQuadro}
        aoMudarCartao={aoMudarCartao}
        aoComecar={aoComecar}
        semPix={Boolean(anual) || !aoPagarComPix}
        classeDoQuadro={cn(
          'min-h-40 rounded-[22px] bg-white p-2.5',
          problema && 'shadow-[inset_0_0_0_1.5px_var(--entrada-vermelho)]',
        )}
        classeDosAvisos="px-1.5 text-sm text-(--entrada-vermelho)"
      />
      {problema ? (
        <div ref={recado} className="-mt-2.5 grid gap-2" data-testid="problema-no-cartao">
          <p role="alert" className="px-1.5 text-sm text-(--entrada-vermelho)">
            <strong className="font-medium">{problema.titulo}.</strong> {problema.texto}
          </p>
          {!anual && aoPagarComPix ? (
            <Botao
              tom="contorno"
              tamanho="pequeno"
              onClick={aoPagarComPix}
              esperando={trocandoParaOPix && 'Abrindo…'}
              className="justify-self-start"
            >
              Pagar com Pix Automático
            </Botao>
          ) : null}
        </div>
      ) : null}
      <Campo
        rotulo="CPF do titular"
        placeholder="CPF do titular"
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="next"
        erro={erros.cpf?.message}
        {...formulario.register('cpf')}
      />
      <Campo
        rotulo="Celular com DDD"
        placeholder="Celular com DDD"
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        enterKeyHint="next"
        erro={erros.celular?.message}
        {...formulario.register('celular')}
      />
      {antesDoEnvio}
      <div className="mt-auto grid gap-3 pt-2.5">
        {/* As bandeiras que a AbacatePay aceita, em texto, logo acima do botão (#676). */}
        <p className="px-1.5 text-sm text-(--entrada-apoio)" data-testid="bandeiras">
          Aceitamos Visa e Mastercard
        </p>
        <Botao
          type="submit"
          tom={tomDoEnvio}
          largura="cheia"
          disabled={!cartaoPronto}
          esperando={enviando && (rotuloEnviando ?? 'Assinando…')}
        >
          {problema ? rotuloDeNovo : rotulo}
          <ArrowRightIcon aria-hidden="true" />
        </Botao>
        {depoisDoEnvio}
        <AceiteAoPagar
          className={NOTA_DO_ACEITE}
          inicio={autorizacaoNaTela ?? `Ao ${verboDoBotao}, você autoriza ${autorizacao}, e aceita`}
        />
        <p className="flex items-start justify-center gap-1.5 text-center text-sm text-(--entrada-apoio)">
          <LockIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          Pagamento criptografado. O PJ Closer não vê o número do cartão.
        </p>
      </div>
    </form>
  )
}

/** A saída pelo cartão depois de o Pix falhar seguidas vezes (Pix fora do ar na Woovi). */
export function SaidaPeloCartao({
  trocando,
  aoTrocar,
}: {
  trocando: boolean
  aoTrocar: () => void
}) {
  return (
    <div className="grid gap-2 rounded-[22px] bg-white px-[22px] py-4">
      <p className="flex items-center gap-2 font-medium">
        <CreditCardIcon aria-hidden="true" className="size-5 shrink-0" />O Pix não está passando
        agora
      </p>
      <p className="text-(--entrada-apoio)">
        Nada foi cobrado no Pix. Se preferir, assine agora com o cartão de crédito.
      </p>
      <Botao
        tom="escuro"
        tamanho="pequeno"
        onClick={aoTrocar}
        esperando={trocando && 'Abrindo…'}
        className="justify-self-start"
      >
        Assinar com o cartão de crédito
      </Botao>
    </div>
  )
}
