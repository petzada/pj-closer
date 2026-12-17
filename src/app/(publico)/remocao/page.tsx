// Página pública de remoção (RF60), sem login. Desenho: `design/telas/remocao.html` (quadros 01,
// 02, 04 e 05), sem o e-mail e sem a promessa de confirmação (decisão do fundador). O quadro 03 ("não achamos esse número") não existe aqui de propósito: a página
// nunca diz se o número ou a empresa estava na base (critério de aceite da issue).
import type { Metadata } from 'next'

import { ENDERECO_DO_PRODUTO } from '@/content/legal/empresa'
import { REMOCAO } from '@/content/remocao'
import { Marca } from '../marca'
import { FormularioDeRemocao } from './formulario'
import { InformacoesDaRemocao } from './informacoes'

export const metadata: Metadata = {
  title: REMOCAO.titulo,
  description: REMOCAO.descricaoDaPagina,
  robots: { index: true, follow: true },
}

export default function PaginaDeRemocao() {
  return (
    <>
      <header className="barra-app barra-app--estreita">
        <div className="entre">
          <Marca />
          <span className="rotulo">{ENDERECO_DO_PRODUTO}</span>
        </div>
      </header>
      <main id="conteudo" className="pagina pagina--estreita">
        <FormularioDeRemocao />
        <InformacoesDaRemocao />
      </main>
    </>
  )
}
