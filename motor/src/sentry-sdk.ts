// Só o que o motor usa do SDK do Sentry. `sentry.ts` carrega este arquivo sob demanda; a lista
// explícita deixa o empacotador descartar o resto do SDK (importar o pacote inteiro com `import()`
// engordava o Worker em quase 1 MB).
export { captureException, withScope, withSentry } from '@sentry/cloudflare'
