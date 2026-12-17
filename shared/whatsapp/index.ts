// Ponto de entrada do provedor de WhatsApp. O resto do código usa a interface `ProvedorWhatsApp`
// (shared/contratos/whatsapp.ts) e pega a implementação por `provedorDoAmbiente(env)`.
export { normalizarAviso } from './avisos'
export { ehLid, mesmoNumero, numeroCompleto, paraEnvio, soDigitos, telefoneDoJid } from './numero'
export {
  EVENTOS_DE_AVISO,
  ProvedorWhatsmiau,
  criarProvedorWhatsmiau,
  nomeDeInstancia,
  provedorDoAmbiente,
  urlDeAvisos,
  type ConfigDoWhatsmiau,
} from './whatsmiau'
