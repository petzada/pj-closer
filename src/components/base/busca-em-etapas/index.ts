// Peças das buscas: as etapas das empresas recém-abertas (RF4) e o campo de cidade, que também
// serve ao formulário do Google (RF10) e à prévia do onboarding (RF5). São controladas e não sabem
// de onde vêm os números; só o campo de cidade fala com o servidor (`/api/cidades/**`).
export { CampoDeCidade, type BuscarNaApi } from './campo-de-cidade'
export { CartaoDeGanho, type PassoDoCaminho } from './cartao-de-ganho'
export { formatarCep, formatarNumero, nomeDaCidade } from './formatar'
export { IndicadorDeEtapas, ResumoDasEscolhas } from './indicador-de-etapas'
export { RodapeDasEtapas } from './rodape-das-etapas'
