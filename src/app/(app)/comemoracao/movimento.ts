// O movimento da comemoração (DESIGN.md, 05/12/2026): o símbolo cai, quica duas vezes amassando no
// chão, solta faíscas no primeiro impacto, assenta e fica só respirando; depois entram os textos.
// Fica aqui, e não no `globals.css`, porque só esta tela usa. Com "reduzir movimento" nada se
// mexe: tudo aparece parado no estado final (as faíscas, que terminam invisíveis, nem aparecem).

/** Para onde cada faísca voa a partir do ponto de impacto (px). */
export const FAISCAS: [number, number][] = [
  [-90, -70],
  [92, -76],
  [-120, -10],
  [118, -14],
  [-60, -120],
  [64, -124],
  [0, -140],
  [-30, -40],
  [34, -44],
]

export const CSS_DO_MOVIMENTO = `
.comemoracao-simbolo {
  transform-origin: 50% 100%;
  animation: comemoracao-pula 1.5s both, comemoracao-respira 2.6s 1.6s ease-in-out infinite;
}
.comemoracao-chao { animation: comemoracao-sombra 1.5s cubic-bezier(.3,0,.5,1) both; }
.comemoracao-brilho { animation: comemoracao-acende .6s .3s ease-out both; }
.comemoracao-faisca { opacity: 0; animation: comemoracao-voa .7s ease-out both; }
.comemoracao-entra { animation: comemoracao-entra .5s 1.1s ease both; }
.comemoracao-entra-2 { animation-delay: 1.25s; }
.comemoracao-entra-3 { animation-delay: 1.4s; }
@keyframes comemoracao-pula {
  0% { transform: translateY(-260px) rotate(-25deg) scale(1); animation-timing-function: cubic-bezier(.5,0,.9,.6); }
  28% { transform: translateY(0) rotate(0) scale(1.18,.78); animation-timing-function: cubic-bezier(.1,.6,.4,1); }
  46% { transform: translateY(-78px) rotate(8deg) scale(.95,1.06); animation-timing-function: cubic-bezier(.5,0,.9,.6); }
  64% { transform: translateY(0) rotate(0) scale(1.1,.88); animation-timing-function: cubic-bezier(.1,.6,.4,1); }
  78% { transform: translateY(-26px) rotate(-3deg) scale(.98,1.03); animation-timing-function: cubic-bezier(.5,0,.9,.6); }
  90% { transform: translateY(0) scale(1.04,.95); }
  100% { transform: none; }
}
@keyframes comemoracao-respira {
  0%, 100% { transform: none; }
  50% { transform: translateY(-6px) rotate(2deg); }
}
@keyframes comemoracao-sombra {
  0% { transform: scale(.3); opacity: 0; }
  28% { transform: scale(1.15); opacity: 1; }
  46% { transform: scale(.7); opacity: .6; }
  64% { transform: scale(1.08); opacity: 1; }
  78% { transform: scale(.9); opacity: .8; }
  100% { transform: none; opacity: 1; }
}
@keyframes comemoracao-acende { from { opacity: 0; transform: scale(.6); } }
@keyframes comemoracao-voa {
  0% { transform: translate(0,0) scale(.3); opacity: 0; }
  25% { opacity: 1; }
  100% { transform: translate(var(--x), var(--y)) scale(1); opacity: 0; }
}
@keyframes comemoracao-entra { from { opacity: 0; transform: translateY(10px); } }
@media (prefers-reduced-motion: reduce) {
  .comemoracao-simbolo, .comemoracao-chao, .comemoracao-brilho, .comemoracao-faisca, .comemoracao-entra {
    animation: none !important;
  }
}
`
