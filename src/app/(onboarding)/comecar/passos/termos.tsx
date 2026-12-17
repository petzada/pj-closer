'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { z } from 'zod'

import { BotaoDeEnviar, CampoDeMarcar, useFormulario } from '@/components/base/formulario'
import { useSair } from '@/components/base/hooks/use-sair'
import { Simbolo } from '@/components/base/logo'
import { Button } from '@/components/ui/button'
import { Form } from '@/components/ui/form'
import { ACEITE_DOS_TERMOS, VERSAO_DA_POLITICA, VERSAO_DOS_TERMOS } from '@/content/legal/versoes'
import { mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { Apoio, Pergunta, RecadoDeFalha, TelaDoOnboarding } from '../tela'

/** Para onde volta quem aceitou a versão nova (a mesma `ROTA_INICIAL` de `src/lib/sessao.ts`). */
const DEPOIS_DO_NOVO_ACEITE = '/inicio'

/** Só para conferir a origem do `voltar`: um endereço que não existe. */
const BASE_DE_CONFERENCIA = 'https://pj-closer.invalid'

/**
 * Para onde vai quem aceitou: o `voltar` da URL (o caminho que a pessoa abriu, como a conversa do
 * aviso de interessado), só se for um caminho deste site; senão, o início. Barra `//`, qualquer
 * barra invertida e qualquer caractere de controle (o navegador apaga TAB, LF e CR ao ler o
 * endereço: `/<TAB>/site` vira `//site`, outro site), confere a origem e barra o próprio `/comecar`.
 */
export function destinoDepoisDoAceite(voltar: string | null | undefined): string {
  if (!voltar || !voltar.startsWith('/')) return DEPOIS_DO_NOVO_ACEITE
  if (voltar.startsWith('//') || voltar.includes('\\')) return DEPOIS_DO_NOVO_ACEITE
  if (/[\u0000-\u001F\u007F]/.test(voltar)) return DEPOIS_DO_NOVO_ACEITE
  try {
    if (new URL(voltar, BASE_DE_CONFERENCIA).origin !== BASE_DE_CONFERENCIA) {
      return DEPOIS_DO_NOVO_ACEITE
    }
  } catch {
    return DEPOIS_DO_NOVO_ACEITE
  }
  const caminho = voltar.split(/[?#]/)[0]!
  if (caminho === '/comecar' || caminho.startsWith('/comecar/')) return DEPOIS_DO_NOVO_ACEITE
  return voltar
}

const esquema = z.object({
  aceito: z.boolean().refine((aceito) => aceito, {
    error: 'Marque que você leu e aceita os termos para continuar.',
  }),
})

/** O essencial dos termos e da política, em poucas linhas. O texto inteiro fica nos links. */
export const PONTOS_DOS_TERMOS = [
  'O PJ Closer conversa com empresas no WhatsApp em seu nome.',
  'Não há garantia de venda nem de resultado.',
  'Você responde pelo que oferece e pelo que combina. Nada ilegal.',
  'Assinatura mensal sem fidelidade, ou anual por 12 meses.',
  'As conversas passam por um provedor de inteligência artificial fora do Brasil, com documentos e dados sensíveis mascarados. Quem pede para parar nunca mais é abordado pelo PJ Closer.',
]

/** O que mudou na versão de 09/12/2026: os dois planos (seção 10 dos termos). */
export const MUDANCAS_DOS_TERMOS = [
  'Agora são dois planos: o Essencial e o Completo, que inclui o criador de sites.',
  'Quem já assina fica no Essencial, com o preço que já tem.',
  'Dá para subir para o Completo pagando a diferença, e voltar ao Essencial no fim do período pago.',
]

function linkExterno(href: string, texto: string) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-foreground inline-block py-2 font-semibold underline underline-offset-4"
    >
      {texto}
    </a>
  )
}

function registrarAceite() {
  return pedir('/api/onboarding/termos', 'POST', {
    aceito: true,
    versaoDosTermos: VERSAO_DOS_TERMOS,
    versaoDaPolitica: VERSAO_DA_POLITICA,
  })
}

/**
 * Os termos mudaram de versão: quem já usa o PJ Closer aceita de novo antes de voltar à área logada.
 * Fora da sequência do onboarding: sem barra de progresso, com o símbolo em cima e "Sair da conta"
 * como segunda saída.
 */
export function NovoAceiteDosTermos({ voltar }: { voltar?: string | null } = {}) {
  const router = useRouter()
  const { sair, saindo } = useSair()
  const formulario = useFormulario(esquema, { aceito: false })
  const [falha, setFalha] = useState<{ titulo: string; texto: string } | null>(null)
  async function aceitar() {
    setFalha(null)
    try {
      await registrarAceite()
      router.replace(destinoDepoisDoAceite(voltar))
      router.refresh()
    } catch (erro) {
      setFalha({ titulo: 'Não foi possível registrar o seu aceite.', texto: mensagemDoErro(erro) })
    }
  }

  return (
    <Form {...formulario}>
      <TelaDoOnboarding
        semSair
        aoEnviar={formulario.handleSubmit(aceitar)}
        recado={falha ? <RecadoDeFalha titulo={falha.titulo}>{falha.texto}</RecadoDeFalha> : null}
        acoes={
          <>
            <CampoDeMarcar nome="aceito" rotulo={ACEITE_DOS_TERMOS} />
            <BotaoDeEnviar enviando="Salvando…">Aceito e quero continuar</BotaoDeEnviar>
            <Button
              type="button"
              variant="secondary"
              onClick={sair}
              carregando={saindo && 'Saindo…'}
            >
              Sair da conta
            </Button>
          </>
        }
      >
        <Simbolo className="size-10" />
        <Pergunta>Os termos do PJ Closer mudaram</Pergunta>
        <Apoio>Para continuar, leia e aceite a versão nova. O que mudou:</Apoio>
        <ul className="grid list-disc gap-2 pl-6">
          {MUDANCAS_DOS_TERMOS.map((mudanca) => (
            <li key={mudanca}>{mudanca}</li>
          ))}
        </ul>
        <Apoio>O essencial dos termos:</Apoio>
        <ul className="grid list-disc gap-2 pl-6">
          {PONTOS_DOS_TERMOS.map((ponto) => (
            <li key={ponto}>{ponto}</li>
          ))}
        </ul>
        <p>
          Leia o texto inteiro dos {linkExterno('/termos', 'Termos de uso')} e da{' '}
          {linkExterno('/privacidade', 'Política de privacidade')}. Eles abrem em outra aba.
        </p>
      </TelaDoOnboarding>
    </Form>
  )
}
