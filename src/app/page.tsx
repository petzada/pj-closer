import { redirect } from 'next/navigation'

// Página raiz provisória: sem landing até a M0.5 (design) e a issue da página pública. Quem chega
// em `/` vai para o login; quem já entrou segue de lá para a área logada.
// TODO(M0.5): landing do PJ Closer, com mockup aprovado em `design/telas/`.
export default function Raiz() {
  redirect('/entrar')
}
