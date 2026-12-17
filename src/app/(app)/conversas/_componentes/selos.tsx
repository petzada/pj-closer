import { NOME_DO_ESTAGIO, type EstagioDoFunil, type QuemFala } from '@shared/contratos/funil'

import { Badge } from '@/components/ui/badge'

const TOM_DO_ESTAGIO = {
  na_fila: 'contorno',
  abordado: 'contorno',
  respondeu: 'neutro',
  interessado: 'neutro',
  fechado: 'sucesso',
  perdido: 'perigo',
} as const satisfies Record<EstagioDoFunil, string>

/** Em que ponto do funil a empresa está. */
export function SeloDoEstagio({ estagio }: { estagio: EstagioDoFunil }) {
  return <Badge variant={TOM_DO_ESTAGIO[estagio]}>{NOME_DO_ESTAGIO[estagio]}</Badge>
}

/** Quem está respondendo a conversa agora: o PJ Closer ou o usuário. */
export function SeloDeQuemFala({ falando }: { falando: QuemFala }) {
  return <Badge variant="neutro">{falando === 'bot' ? 'Com o PJ Closer' : 'Com você'}</Badge>
}

/** O usuário respondeu pelo celular: o PJ Closer fica quieto nesta conversa até `quando`. */
export function SeloDaPausa({ quando }: { quando: string }) {
  return (
    // O texto é longo: no celular quebra a linha em vez de estourar a largura.
    <Badge
      variant="atencao"
      className="h-auto min-h-7 max-w-full shrink py-1 text-left whitespace-normal"
    >
      PJ Closer pausado até {quando}
    </Badge>
  )
}

/** Marca discreta de quem o PJ Closer não abordou: o contato escreveu por conta própria. */
export function SeloChamouVoce() {
  return <Badge variant="contorno">Chamou você</Badge>
}

/**
 * A conversa espera a resposta do usuário. Só fora da lista de Conversas (lá a seção "Esperam
 * você" já diz isso): no funil e nos detalhes, o ouro vem junto da palavra.
 */
export function SeloEsperaVoce() {
  return <Badge variant="ouro">Espera você</Badge>
}

/**
 * De qual vendedor é a conversa, na conta com mais de um (seção 16). O nome é do usuário e pode ser
 * longo: corta com reticências em vez de estourar a largura.
 */
export function SeloDoVendedor({ nome }: { nome: string }) {
  return (
    <Badge variant="neutro" className="max-w-full min-w-0 shrink">
      <span className="sr-only">Vendedor: </span>
      <span className="truncate">{nome}</span>
    </Badge>
  )
}
