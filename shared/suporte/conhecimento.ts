// Base de conhecimento do atendente de suporte (shared/suporte/atendente.ts). Fatos do produto para
// responder o cliente; fonte: `docs/prd.md` (vale ele em conflito). Mudou a regra de produto, mude
// aqui também.
//
// TODO(E11.2): dublê. A base com os textos do PJ Closer (planos, agentes, desfechos, garantia) vem
// do E11.2, depois do E9.1 (planos e preços). Até lá, o atendente sabe só o essencial e chama o
// fundador para o resto. Regra herdada: o atendente nunca oferece nem sugere cancelamento, desconto
// ou descida de plano por iniciativa própria; nada aqui convida a isso.

export interface OpcoesDoConhecimento {
  /** A chave `vendedores_adicionais` está diferente de `desligado`. */
  vendedoresAdicionais: boolean
  /** A chave `planos` está ligada. */
  planos?: boolean
}

export function conhecimentoDoSuporte(opcoes: OpcoesDoConhecimento): string {
  void opcoes
  return `
## O que é o PJ Closer

- O SDR que prospecta sozinho: acha as empresas certas (Receita Federal e Google Maps), aborda no WhatsApp, atende quem chega sozinho, qualifica e põe a reunião na agenda do responsável.
- Só Brasil, só português.
- Não garante vendas, clientes, respostas nem faturamento.

## Planos e preços

- Os planos e os preços ainda não estão nesta base. Se a pessoa perguntar de preço, plano, cobrança, reembolso ou garantia, chame o fundador.
`
}

/** A parte do plano anual na base (entra pela ficha da conta). Vazia até o E11.2. */
export const CONHECIMENTO_DO_PLANO_ANUAL = ''

export function conhecimentoDoPlanoAnual(planos: boolean): string {
  void planos
  return CONHECIMENTO_DO_PLANO_ANUAL
}

/** A parte dos planos na base (entra pela ficha da conta). Vazia até o E11.2. */
export const CONHECIMENTO_DOS_DOIS_PLANOS = ''
