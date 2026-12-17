// Mostra um texto legal (`src/content/legal`): título, versão e data, resumo, índice e seções.
// Coluna de leitura simples: resumo em bloco de pedra, índice num cartão, texto de 16 px.
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { cardVariants } from '@/components/ui/card'
import type { DocumentoLegal } from '@/content/legal/documento'

export function Documento({ documento }: { documento: DocumentoLegal }) {
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina
        titulo={documento.titulo}
        descricao={`Versão ${documento.versao}, em vigor desde ${documento.vigencia}.`}
      />

      <div className="bg-pedra grid gap-3 rounded-xl p-4 sm:p-5">
        {documento.resumo.map((paragrafo) => (
          <p key={paragrafo} className="leading-[1.6]">
            {paragrafo}
          </p>
        ))}
      </div>

      <nav aria-label="Nesta página" className={cardVariants({ className: 'mt-4' })}>
        <h2 className="text-base">Nesta página</h2>
        <ol className="mt-1 grid">
          {documento.secoes.map((secao) => (
            <li key={secao.id}>
              <a
                href={`#${secao.id}`}
                className="focus-visible:ring-ring inline-flex min-h-11 items-center rounded-md underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2"
              >
                {secao.titulo}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {documento.secoes.map((secao) => (
        <section key={secao.id} id={secao.id} className="mt-8 scroll-mt-6">
          <h2>{secao.titulo}</h2>
          <div className="mt-2 grid gap-3 leading-[1.6]">
            {secao.blocos.map((bloco, i) =>
              typeof bloco === 'string' ? (
                <p key={i}>{bloco}</p>
              ) : (
                <ul key={i} className="marker:text-muted-foreground grid list-disc gap-2 pl-6">
                  {bloco.lista.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ),
            )}
          </div>
        </section>
      ))}
    </Pagina>
  )
}
