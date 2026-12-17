// Chave da exigência do CNPJ nas guardas de conta pronta (RF1, "sem CNPJ válido não há conta"; S2,
// #105). Desligada até a E2.1 (#16) trazer a tela que pede o CNPJ (quadro 01) e o caminho da conta
// que já concluiu o onboarding sem ele: ligada antes disso, essa conta iria a `/comecar`, que a
// devolve ao Início, num laço. Ligada, a conta de cliente sem CNPJ conta como onboarding por
// concluir (páginas vão a `/comecar`; rotas respondem 403 com o mesmo destino). A conta do fundador
// fica isenta (não é cliente e não é cobrada).
export const EXIGIR_CNPJ_NA_CONTA_PRONTA: boolean = false
