// "Quando começar?": o último passo da criação da campanha (melhorias do feedback, tema 6, item 2).
// "Começar agora" é o padrão e mantém o que sempre foi; "Deixar pausada" cria a campanha pausada,
// que começa pelo "Retomar" de Campanhas.
import type { InicioDaCampanha } from '@shared/contratos/campanha'
import { cardVariants } from '@/components/ui/card'

const OPCOES: { valor: InicioDaCampanha; titulo: string; apoio: string }[] = [
  {
    valor: 'agora',
    titulo: 'Começar agora',
    apoio:
      'O PJ Closer já põe na fila e manda a primeira mensagem na próxima hora livre do seu dia.',
  },
  {
    valor: 'pausada',
    titulo: 'Deixar pausada',
    apoio: 'Nada é enviado. Ela começa quando você tocar em "Retomar", em Campanhas.',
  },
]

/** O que o botão principal da folha diz, conforme a escolha. */
export function rotuloDeCriar(inicio: InicioDaCampanha, trabalhando: boolean): string {
  if (inicio === 'pausada') return trabalhando ? 'Criando…' : 'Criar pausada'
  return trabalhando ? 'Pondo para rodar…' : 'Pôr para rodar'
}

export function EscolhaDoInicio({
  valor,
  aoMudar,
  desligada = false,
}: {
  valor: InicioDaCampanha
  aoMudar: (inicio: InicioDaCampanha) => void
  desligada?: boolean
}) {
  return (
    <fieldset className="grid gap-2" disabled={desligada}>
      <legend className="mb-2 font-semibold">Quando começar?</legend>
      {OPCOES.map((opcao) => (
        <label
          key={opcao.valor}
          className={cardVariants({
            variante: 'selecionavel',
            espaco: 'compacto',
            className: 'flex items-start gap-3',
          })}
        >
          <span className="min-w-0 flex-1">
            <span className="block leading-snug font-semibold">{opcao.titulo}</span>
            <span className="text-muted-foreground block leading-snug">{opcao.apoio}</span>
          </span>
          <input
            type="radio"
            name="inicio-da-campanha"
            className="accent-petroleo mt-0.5 size-5 shrink-0"
            checked={valor === opcao.valor}
            onChange={() => aoMudar(opcao.valor)}
          />
        </label>
      ))}
    </fieldset>
  )
}
