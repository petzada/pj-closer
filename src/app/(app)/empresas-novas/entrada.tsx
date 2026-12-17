'use client'

// A entrada das empresas recém-abertas: o mesmo topo de Buscar (título e seletor de fonte, aqui em
// "Recém-abertas"), "Começar nova busca", a linha da cota e as buscas anteriores, com "Ver
// empresas" e "Buscar as próximas 60" (direto ao resultado, R7.3). No lugar do botão, o recado da
// cota esgotada ou da trava de estoque.
import Link from 'next/link'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { CabecalhoDePagina } from '@/components/base/pagina'
import { BarraDeProgresso } from '@/components/base/pecas'
import { AvisoDoEstoque } from '@/app/(app)/buscar/estoque'
import { FonteDaBusca } from '@/app/(app)/buscar/fonte-da-busca'
import { TITULO_DA_BUSCA } from '@/app/(app)/buscar/textos'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import type { SituacaoDoEstoque } from '@shared/cotas/estoque'
import type { BuscaAnteriorDaReceita, CotaDaReceita } from '@shared/contratos/receita'
import { cotaEsgotada, detalheDaBuscaAnterior, tituloDaBusca } from './textos'

function LinhaDaCota({ cota, renovaEm }: { cota: CotaDaReceita; renovaEm: string }) {
  if (cota.ilimitada) {
    return (
      <p className="text-muted-foreground text-center">
        Buscas de empresas recém-abertas do mês: <b className="text-foreground">{cota.usadas}</b>.
        Sua conta não tem limite.
      </p>
    )
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p>
          Buscas de empresas recém-abertas do mês:{' '}
          <b>
            {cota.usadas} de {cota.limite}
          </b>
        </p>
        <p className="text-muted-foreground">
          Renova em {renovaEm} · Busca sem resultado não conta
        </p>
      </div>
      <BarraDeProgresso
        valor={cota.usadas}
        maximo={cota.limite}
        rotulo="Uso das buscas de empresas recém-abertas do mês"
      />
    </div>
  )
}

export function Entrada({
  cota,
  renovaEm,
  anteriores,
  estoque,
  conectado,
  repetindo,
  aoComecar,
  aoVerEmpresas,
  aoBuscarProximas,
}: {
  cota: CotaDaReceita
  /** "01/12". */
  renovaEm: string
  anteriores: BuscaAnteriorDaReceita[]
  estoque: SituacaoDoEstoque
  conectado: boolean
  /** Id da busca anterior cujas "próximas 60" estão rodando. */
  repetindo: string | null
  aoComecar: () => void
  aoVerEmpresas: (busca: BuscaAnteriorDaReceita) => void
  aoBuscarProximas: (busca: BuscaAnteriorDaReceita) => void
}) {
  const esgotada = cotaEsgotada(cota)
  const podeBuscar = !esgotada && !estoque.travada

  return (
    <div className="grid gap-4">
      <CabecalhoDePagina titulo={TITULO_DA_BUSCA} className="mb-0 lg:mb-0" />
      <FonteDaBusca atual="receita" />

      {!conectado ? (
        <AvisoFixo
          tom="atencao"
          titulo="Conecte o seu número antes de buscar"
          acao={
            <Link href="/numero" className={buttonVariants({ variant: 'branco' })}>
              Conectar meu número
            </Link>
          }
        >
          É por ele que o PJ Closer confere quais empresas têm WhatsApp. Você pode ver as etapas e
          os números antes de conectar.
        </AvisoFixo>
      ) : null}

      {esgotada ? (
        <AvisoFixo
          tom="atencao"
          titulo={`Você usou as ${cota.limite} buscas de empresas recém-abertas deste mês`}
          acao={
            <>
              {anteriores.length > 0 ? (
                <a href="#buscas-anteriores" className={buttonVariants({ variant: 'branco' })}>
                  Ver buscas anteriores
                </a>
              ) : null}
              <Link href="/buscar" className={buttonVariants({ variant: 'branco' })}>
                Buscar no Google Maps
              </Link>
            </>
          }
        >
          Elas renovam em {renovaEm}. Enquanto isso, use as empresas das buscas anteriores ou busque
          no Google Maps.
        </AvisoFixo>
      ) : estoque.travada ? (
        <AvisoDoEstoque estoque={estoque} />
      ) : (
        <>
          <p className="text-muted-foreground">
            Empresas que abriram CNPJ há pouco. Veja quantas existem do tipo que você procura, na
            sua cidade, antes de gastar uma busca.
          </p>
          <Button className="w-full" onClick={aoComecar}>
            Começar nova busca
          </Button>
        </>
      )}
      <LinhaDaCota cota={cota} renovaEm={renovaEm} />

      {anteriores.length > 0 ? (
        <section id="buscas-anteriores" className="mt-2 grid scroll-mt-20 gap-2">
          <h2>Buscas anteriores</h2>
          <p className="text-muted-foreground -mt-1 mb-1">
            Repita uma busca para trazer as próximas empresas, sem passar pelas etapas de novo.
          </p>
          <ul className="grid gap-2">
            {anteriores.map((busca) => (
              <li key={busca.id} className={cardVariants({ className: 'grid gap-3' })}>
                <div className="min-w-0">
                  <p className="font-semibold wrap-anywhere">
                    {tituloDaBusca(busca.nicho, busca.cidade)}
                  </p>
                  <p className="text-muted-foreground">{detalheDaBuscaAnterior(busca)}</p>
                </div>
                {/* No celular, um botão por linha, na largura toda: um toque não pega o vizinho. */}
                <div className="grid gap-2 sm:grid-cols-2">
                  {busca.empresas > 0 ? (
                    <Button type="button" variant="secondary" onClick={() => aoVerEmpresas(busca)}>
                      Ver empresas
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!podeBuscar || repetindo !== null}
                    carregando={repetindo === busca.id && 'Buscando…'}
                    onClick={() => aoBuscarProximas(busca)}
                  >
                    Buscar as próximas 60
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
