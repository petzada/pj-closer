'use client'

// Trocar o cartão da assinatura ativa (decisões, seção 20): a tela do cartão de `/assinar`, com a
// cobrança de validação de R$ 1,00 no lugar da mensalidade. O cartão novo só passa a valer quando a
// validação passa; recusado (ou sem resposta), fica o de antes. A troca não muda preço, plano nem a
// data da próxima cobrança.
import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { avisar } from '@/components/base/aviso'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { formatarDia } from '@/app/api/assinatura/_lib/visao'
import { FormularioDoCartaoDeEntrada } from '../formularios-de-entrada'
import { TelaClaraDoAssinar } from '../tela-clara'
import { TelaEscura } from '../telas-escuras'

export const ROTA_DA_TROCA_DE_CARTAO = '/api/pagamento/cartao/troca'
const CONTA = '/conta#assinatura'
/** A Conta lê este parâmetro e mostra "Cartão trocado." (`src/app/(app)/conta/assinatura.tsx`). */
export const CONTA_COM_CARTAO_TROCADO = '/conta?cartao=trocado#assinatura'
const TITULO = 'Trocar o cartão'

type Fim =
  | { tipo: 'confirmando' }
  /** Outra troca da conta ainda espera a confirmação: este cartão não foi cobrado. */
  | { tipo: 'outra' }
  | { tipo: 'limite'; mensagem: string }
  | { tipo: 'fora'; mensagem: string }

/** Título do recado da recusa quando o servidor não manda o dele. */
const RECUSA_PADRAO = 'O cartão recusou a confirmação'

export type DadosDaTroca = { token: string; cpf: string; celular: string }

export function TrocarCartao({
  valorCentavos,
  chavePublica,
  pagador,
  proximaCobrancaEm,
  outrosNoCartao,
  trocar = (dados) =>
    pedir<{ resultado: 'trocado' | 'processando' }>(ROTA_DA_TROCA_DE_CARTAO, 'POST', {
      ...dados,
      consentimento: true,
    }),
}: {
  /** O valor da cobrança de validação (o servidor cobra sempre o dele). */
  valorCentavos: number
  /** Sem a chave pública da AbacatePay o formulário seguro não monta. */
  chavePublica: string | null
  pagador: { nome: string; email: string }
  /** A próxima cobrança da assinatura, que já sai do cartão novo. */
  proximaCobrancaEm: number | null
  /** Há vendedor adicional ou complemento de sites com cartão próprio (não muda aqui). */
  outrosNoCartao: boolean
  /** Só os testes passam outra; o padrão chama a rota do servidor. */
  trocar?: (dados: DadosDaTroca) => Promise<{ resultado: 'trocado' | 'processando' }>
}) {
  const router = useRouter()
  // O título do recado da recusa, do servidor ("O cartão recusou a confirmação").
  const [recusa, setRecusa] = useState<string | null>(null)
  const [fim, setFim] = useState<Fim | null>(
    chavePublica ? null : { tipo: 'fora', mensagem: 'Nada foi cobrado.' },
  )
  // Com os centavos ("R$ 1,00"): sem eles, "R$ 1" parece arredondado.
  const valor = `R$ ${(valorCentavos / 100).toFixed(2).replace('.', ',')}`

  if (fim) {
    const recado =
      fim.tipo === 'confirmando'
        ? {
            titulo: 'Estamos confirmando o cartão novo',
            texto: `Pode levar alguns minutos. Não precisa tentar de novo: até a confirmação, as cobranças seguem no cartão de antes. Se a cobrança de ${valor} tiver saído, ela é devolvida.`,
          }
        : fim.tipo === 'outra'
          ? {
              titulo: 'Já existe uma troca de cartão em confirmação',
              texto:
                'Este cartão não foi cobrado. Aguarde a confirmação da troca anterior; até lá, as cobranças seguem no cartão de antes.',
            }
          : fim.tipo === 'limite'
            ? { titulo: 'Muitas tentativas com cartão', texto: fim.mensagem }
            : {
                titulo: 'Não deu para trocar o cartão agora',
                texto: `${fim.mensagem} O seu cartão de antes continua valendo.`,
              }
    return (
      <TelaEscura
        pose={fim.tipo === 'confirmando' || fim.tipo === 'outra' ? 'esperando' : 'preocupada'}
        titulo={recado.titulo}
        texto={recado.texto}
        acoes={[{ rotulo: 'Voltar para a Conta', href: CONTA, tom: 'branco' }]}
      />
    )
  }

  return (
    <TelaClaraDoAssinar
      titulo="Pagamento"
      apoio={TITULO}
      voltar={{ aoVoltar: () => router.push(CONTA) }}
    >
      <FormularioDoCartaoDeEntrada
        valorCentavos={valorCentavos}
        chavePublica={chavePublica!}
        pagador={pagador}
        rotuloDoEnvio={TITULO}
        rotuloEnviando="Confirmando o cartão…"
        rotuloDeNovo="Tentar de novo"
        tomDoEnvio="escuro"
        recusa={recusa}
        notaDaRecusa=" O seu cartão de antes continua valendo."
        antesDoEnvio={
          <div className="grid gap-1 px-1.5 text-sm text-(--entrada-apoio)">
            <p>
              O cartão novo passa a ser o da sua assinatura. O preço, o plano e a data da cobrança
              não mudam.
            </p>
            {proximaCobrancaEm ? (
              <p>A próxima cobrança, em {formatarDia(proximaCobrancaEm)}, já sai dele.</p>
            ) : null}
            {outrosNoCartao ? (
              <p>
                Este é o cartão da assinatura. Vendedores adicionais e o complemento de sites
                continuam no cartão deles.
              </p>
            ) : null}
          </div>
        }
        depoisDoEnvio={
          <p
            className="text-center text-sm text-(--entrada-apoio)"
            data-testid="aviso-da-validacao"
          >
            Cobramos {valor} para validar o cartão e pedimos a devolução na hora. O banco pode levar
            alguns dias para mostrar a devolução na fatura.
          </p>
        }
        autorizacaoNaTela={`Ao trocar, você autoriza a cobrança de ${valor} para confirmar o cartão, com a devolução pedida na hora, e as próximas cobranças da assinatura neste cartão, até cancelar, e aceita`}
        aoEnviar={async ({ token, cpf, celular }) => {
          setRecusa(null)
          try {
            const r = await trocar({ token, cpf, celular })
            if (r.resultado === 'trocado') router.push(CONTA_COM_CARTAO_TROCADO)
            else setFim({ tipo: 'confirmando' })
          } catch (falha) {
            const corpo = falha instanceof ErroDoPedido ? falha.corpo : {}
            const status = falha instanceof ErroDoPedido ? falha.status : 0
            if (corpo.resultado === 'recusado') {
              // O título é o texto do servidor, sem a frase "Nada foi cobrado." (o recado já diz).
              const doServidor = typeof corpo.erro === 'string' ? corpo.erro.split('.')[0] : ''
              setRecusa(doServidor || RECUSA_PADRAO)
            } else if (corpo.resultado === 'em_andamento') {
              setFim({ tipo: 'outra' })
            } else if (corpo.resultado === 'limite') {
              setFim({ tipo: 'limite', mensagem: mensagemDoErro(falha) })
            } else if (corpo.resultado === 'indisponivel') {
              // A assinatura mudou (cancelou, venceu): a Conta mostra a situação certa.
              router.push(CONTA)
            } else if (status === 400) {
              // Dados recusados antes de qualquer cobrança (CPF, celular, autorização).
              avisar.erro('Não foi possível trocar o cartão agora.', mensagemDoErro(falha))
            } else if (status === 503) {
              // A AbacatePay não está configurada: nada chegou a ser cobrado.
              setFim({ tipo: 'fora', mensagem: 'Nada foi cobrado.' })
            } else {
              // O erro pode ter vindo depois da cobrança de validação.
              setFim({
                tipo: 'fora',
                mensagem: `Não conseguimos concluir. Se a cobrança de ${valor} saiu, ela será devolvida.`,
              })
            }
          }
          return {}
        }}
      />
    </TelaClaraDoAssinar>
  )
}
