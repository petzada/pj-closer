'use client'
// Comemoração da primeira resposta (DESIGN.md, 05/12/2026; mockup em
// `docs/telas/redesign/comemoracao-e-faixa.html`; a assistente no lugar do símbolo, em
// `design/telas/ilustracao-no-app.html`, quadro 10): tela cheia de ouro com a assistente comemorando caindo,
// o nome da empresa, o que ela escreveu, o botão que leva à conversa e "Agora não". Aparece uma
// vez só, em qualquer tela da área logada, na primeira visita depois da primeira resposta de uma
// empresa abordada pelo PJ Closer. Sair por qualquer um dos caminhos grava na conta e ela some. Os
// dados chegam prontos do servidor (`shared/db/repos/comemoracao`).
import { useState, type CSSProperties } from 'react'
import Link from 'next/link'

import { Ilustracao } from '@/components/base/ilustracao'
import { buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import type { ComemoracaoDaPrimeiraResposta } from '@shared/db/repos/comemoracao/comemoracao'
import { CSS_DO_MOVIMENTO, FAISCAS } from './movimento'

function marcarComoVista(vendedorId?: string) {
  // `keepalive`: o pedido sai mesmo que a pessoa vá para a conversa logo em seguida. A marca é do
  // vendedor da comemoração (o servidor confere que ele é desta conta).
  void fetch('/api/conta/comemoracao', {
    method: 'POST',
    keepalive: true,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(vendedorId ? { vendedorId } : {}),
  }).catch(() => {})
}

/** "hoje, 14:02", "ontem, 16:20" ou "23/11, 09:10", no horário de Brasília. */
export function quandoRespondeu(instante: number, agora: number): string {
  const fuso = 'America/Sao_Paulo'
  const dia = (t: number) => new Date(t).toLocaleDateString('pt-BR', { timeZone: fuso })
  const hora = new Date(instante).toLocaleTimeString('pt-BR', {
    timeZone: fuso,
    hour: '2-digit',
    minute: '2-digit',
  })
  if (dia(instante) === dia(agora)) return `hoje, ${hora}`
  if (dia(instante) === dia(agora - 24 * 60 * 60 * 1000)) return `ontem, ${hora}`
  const data = new Date(instante).toLocaleDateString('pt-BR', {
    timeZone: fuso,
    day: '2-digit',
    month: '2-digit',
  })
  return `${data}, ${hora}`
}

function lista(nomes: string[]): string {
  return nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}`
}

/** Os textos da comemoração: uma resposta, uma com interesse ou várias. Função pura. */
export function textosDaComemoracao(c: ComemoracaoDaPrimeiraResposta) {
  const empresas = c.abordadas === 1 ? '1 empresa abordada' : `${c.abordadas} empresas abordadas`
  const dias = c.dias === 1 ? '1 dia' : `${c.dias} dias`
  if (c.responderam > 1) {
    const maisNomes = c.responderam - 1 - c.outras.length
    const outras =
      maisNomes > 0
        ? `${c.outras.join(', ')} e mais ${maisNomes === 1 ? '1 empresa' : `${maisNomes} empresas`}`
        : lista(c.outras)
    return {
      chapeu: 'Primeiras respostas',
      titulo: `${c.responderam} empresas responderam!`,
      esforco: {
        antes: 'A primeira foi a ',
        destaque: c.empresa,
        depois: `, depois de ${empresas} em ${dias}.`,
      },
      tambem: c.outras.length
        ? `${outras} também ${c.responderam === 2 ? 'respondeu' : 'responderam'}.`
        : null,
      botao: c.precisaDeVoce ? 'Responder agora' : 'Abrir a conversa',
      secundario: 'Ver todas as conversas',
    }
  }
  return {
    chapeu: 'Primeira resposta',
    titulo: c.comInteresse ? `${c.empresa} quer um orçamento!` : `${c.empresa} respondeu!`,
    // Uma linha só, para o botão não sair da tela no celular: de quem é a vez agora.
    esforco: {
      antes: c.precisaDeVoce
        ? 'A conversa agora é sua.'
        : 'O PJ Closer já respondeu e segue a conversa.',
      destaque: '',
      depois: '',
    },
    tambem: null,
    botao: c.precisaDeVoce ? 'Responder agora' : 'Abrir a conversa',
    secundario: null,
  }
}

/** Link sublinhado sobre o ouro: a saída que não é a ação da tela. */
const SAIDA = cn(
  buttonVariants({ variant: 'link' }),
  'text-ouro-tinta w-full active:bg-transparent active:opacity-70',
)

/** A assistente comemorando sobre um brilho claro que se desfaz, com a sombra no chão e as faíscas. */
function Palco() {
  return (
    <div aria-hidden="true" className="relative mt-2 h-[230px] w-60 shrink-0">
      <span
        className="comemoracao-brilho absolute bottom-[-40px] left-1/2 -ml-[120px] size-60 rounded-full"
        style={{
          background:
            'radial-gradient(closest-side, rgb(255 253 246 / .95), rgb(255 253 246 / .6) 46%, rgb(255 253 246 / 0))',
        }}
      />
      <span
        className="comemoracao-chao absolute bottom-[20px] left-1/2 -ml-[64px] h-4 w-32 rounded-full"
        style={{
          background: 'radial-gradient(closest-side, rgb(42 28 5 / .34), rgb(42 28 5 / 0))',
        }}
      />
      {/* O pulinho e a respiração são os do símbolo (`movimento.ts`): a assistente entra parada aqui dentro. */}
      <span className="comemoracao-simbolo absolute bottom-[26px] left-1/2 -ml-[90px] block">
        <Ilustracao pose="comemorando" tamanho={180} movimento="nenhum" sombra prioridade />
      </span>
      {FAISCAS.map(([x, y], i) => (
        <i
          key={i}
          className={cn(
            'comemoracao-faisca absolute bottom-10 left-1/2 rounded-full',
            i % 2 === 0 ? 'bg-petroleo -ml-[3.5px] size-[7px]' : '-ml-[5px] size-2.5 bg-white',
          )}
          style={
            {
              '--x': `${x}px`,
              '--y': `${y}px`,
              animationDelay: `${(0.42 + i * 0.02).toFixed(2)}s`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  )
}

export function Comemoracao({
  comemoracao,
  agora,
}: {
  comemoracao: ComemoracaoDaPrimeiraResposta
  agora: number
}) {
  const [aberta, setAberta] = useState(true)
  const textos = textosDaComemoracao(comemoracao)
  const varias = comemoracao.responderam > 1

  const fechar = () => {
    if (!aberta) return
    setAberta(false)
    marcarComoVista(comemoracao.vendedorId)
  }

  return (
    <Dialog open={aberta} onOpenChange={(abrir) => (abrir ? setAberta(true) : fechar())}>
      {/* Tela cheia de ouro, também no computador (lá o conteúdo fica numa coluna no centro). */}
      <DialogContent
        showCloseButton={false}
        className="bg-ouro text-ouro-tinta inset-0 max-h-none gap-0 rounded-none p-0 sm:inset-0 sm:max-w-none sm:translate-x-0 sm:translate-y-0 sm:rounded-none sm:pb-0"
      >
        <style>{CSS_DO_MOVIMENTO}</style>
        <div className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col items-center gap-3.5 overflow-x-clip px-4.5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.375rem,env(safe-area-inset-bottom))] text-center sm:justify-center">
          <Palco />
          <p className="comemoracao-entra text-sm font-bold tracking-[.05em] uppercase">
            {textos.chapeu}
          </p>
          <DialogTitle className="comemoracao-entra comemoracao-entra-2 text-[2rem] leading-[1.1] font-extrabold tracking-[-0.03em] text-balance wrap-anywhere">
            {textos.titulo}
          </DialogTitle>
          <DialogDescription className="comemoracao-entra comemoracao-entra-2 text-ouro-tinta -mt-1.5">
            {textos.esforco.antes}
            <b>{textos.esforco.destaque}</b>
            {textos.esforco.depois}
          </DialogDescription>

          <figure className="comemoracao-entra comemoracao-entra-3 text-foreground max-w-full rounded-[1.25rem] rounded-bl-md bg-white px-3.5 py-2.5 text-left">
            {comemoracao.resposta ? (
              <blockquote className="line-clamp-4 wrap-anywhere whitespace-pre-wrap">
                {comemoracao.resposta}
              </blockquote>
            ) : (
              <p>Respondeu com uma imagem ou um áudio.</p>
            )}
            <figcaption className="text-muted-foreground mt-1 text-sm">
              {varias ? `${comemoracao.empresa} · ` : null}
              {quandoRespondeu(comemoracao.respondeuEm, agora)}
            </figcaption>
          </figure>
          {textos.tambem ? (
            <p className="comemoracao-entra comemoracao-entra-3">{textos.tambem}</p>
          ) : null}

          {/* As ações não entram com atraso: botão invisível que já aceita toque engana. */}
          <div className="mt-auto grid w-full gap-2 pt-2 sm:mt-4">
            <Link
              href={`/conversas?conversa=${encodeURIComponent(comemoracao.conversaId)}`}
              onClick={fechar}
              className={buttonVariants({ className: 'w-full' })}
            >
              {textos.botao}
            </Link>
            {varias ? (
              <Link href="/conversas" onClick={fechar} className={SAIDA}>
                {textos.secundario}
              </Link>
            ) : null}
            {/* Sempre há uma saída que só fecha e deixa a pessoa onde estava. */}
            <button type="button" onClick={fechar} className={SAIDA}>
              Agora não
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
