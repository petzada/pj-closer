import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'

import { EsqueletoDoQuadro } from './_componentes/esqueleto'

export default function CarregandoQuadro() {
  return (
    <Pagina largura="larga">
      <CabecalhoDePagina
        titulo="Funil"
        descricao="Em que ponto cada empresa está, da primeira mensagem do PJ Closer até a venda."
        voltar={{ href: '/conversas', rotulo: 'Conversas' }}
      />
      <EsqueletoDoQuadro />
    </Pagina>
  )
}
