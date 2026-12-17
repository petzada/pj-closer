// As abas da tela do agente (`design/telas/agente.html`). A aba "Identidade" entra com o E4.3
// (`shared/agentes/identidade.ts`), quando ele estiver na main.
export const ABAS_DO_AGENTE = [
  { id: 'perguntas', rotulo: 'Perguntas' },
  { id: 'base', rotulo: 'Base aprovada' },
  { id: 'temas', rotulo: 'Temas proibidos' },
  { id: 'aprovacao', rotulo: 'Aprovação' },
] as const

export type AbaDoAgente = (typeof ABAS_DO_AGENTE)[number]['id']

export function ehAbaDoAgente(valor: string): valor is AbaDoAgente {
  return ABAS_DO_AGENTE.some((aba) => aba.id === valor)
}
