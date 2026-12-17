import Link from 'next/link'

import { cn } from '@/lib/utils'

/**
 * Como o número de WhatsApp do usuário está agora, do jeito que a casca mostra:
 * - `conectado`: tudo certo, o PJ Closer pode enviar;
 * - `conectando`: a conexão começou e falta ler o código;
 * - `pausado`: conectado, mas os envios estão parados (pausa do usuário ou de proteção);
 * - `desconectado`: o WhatsApp saiu, precisa conectar de novo;
 * - `bloqueado`: o WhatsApp restringiu o número;
 * - `null`: a conta ainda não conectou nenhum número.
 */
export type EstadoDoNumero = 'conectado' | 'conectando' | 'pausado' | 'desconectado' | 'bloqueado'

const APARENCIA = {
  conectado: { rotulo: 'Número conectado', palavra: 'Conectado', ponto: 'bg-sinal-verde' },
  conectando: { rotulo: 'Conectando o número', palavra: 'Conectando…', ponto: 'bg-sinal-ambar' },
  pausado: { rotulo: 'Envios pausados', palavra: 'Pausado', ponto: 'bg-sinal-ambar' },
  desconectado: {
    rotulo: 'Número desconectado',
    palavra: 'Desconectado',
    ponto: 'bg-sinal-vermelho',
  },
  bloqueado: { rotulo: 'Número bloqueado', palavra: 'Bloqueado', ponto: 'bg-sinal-vermelho' },
  nenhum: { rotulo: 'Conecte seu número', palavra: 'Sem número', ponto: 'bg-sinal-cinza' },
} as const

/** A palavra e a frase de cada situação do número. */
export function aparenciaDoNumero(estado: EstadoDoNumero | null) {
  return APARENCIA[estado ?? 'nenhum']
}

/**
 * A situação do número em bolinha e palavra, nunca só a cor. É o miolo da pílula do cabeçalho e o
 * estado da linha "Número" na folha "Mais".
 */
export function SituacaoDoNumero({
  estado,
  prefixo,
  className,
}: {
  estado: EstadoDoNumero | null
  /** Texto só para o leitor de tela, antes da palavra (": "), quando ela vem colada num nome. */
  prefixo?: string
  className?: string
}) {
  const aparencia = aparenciaDoNumero(estado)
  return (
    <span
      data-slot="situacao-do-numero"
      className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}
    >
      {prefixo ? <span className="sr-only">{prefixo}</span> : null}
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', aparencia.ponto)} />
      {aparencia.palavra}
    </span>
  )
}

/** Pílula do cabeçalho com o estado do número. Tocar leva à tela Número. */
export function IndicadorDoNumero({
  estado,
  className,
}: {
  estado: EstadoDoNumero | null
  className?: string
}) {
  return (
    <Link
      href="/numero"
      data-estado={estado ?? 'nenhum'}
      aria-label={`WhatsApp: ${aparenciaDoNumero(estado).rotulo}. Abrir a tela Número.`}
      className={cn(
        'bg-card text-foreground focus-visible:ring-ring active:bg-muted inline-flex h-11 shrink-0 items-center rounded-full border px-3 text-sm outline-none focus-visible:ring-2',
        className,
      )}
    >
      <SituacaoDoNumero estado={estado} />
    </Link>
  )
}
