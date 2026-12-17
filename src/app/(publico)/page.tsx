// Página de venda (RF62), na raiz do site. Estática: todo o texto vem de `src/content/venda.ts`.
// Desenho: `design/telas/pagina-de-venda.html` (quadros 01 a 06 e o botão carregando do 09).
import type { Metadata } from 'next'
import Link from 'next/link'

import {
  COMO_FUNCIONA,
  COMPARACAO,
  DESCRICAO_DA_PAGINA,
  EXEMPLO_DO_PAINEL,
  FRASE_CENTRAL,
  PLANO_B,
  PLANOS,
  PRECOS,
  PROMESSAS_DO_HERO,
  RODAPE,
  ROTA_DAS_CONDICOES,
  ROTA_DE_ENTRAR,
  ROTA_DE_REMOCAO,
  ROTA_DE_SEGURANCA,
  TAGS_DO_HERO,
  VITRINE,
} from '@/content/venda'
import { BotaoDoCadastro } from './botao-do-cadastro'

export const metadata: Metadata = {
  title: { absolute: 'PJ Closer: reunião na sua agenda, pelo WhatsApp' },
  description: DESCRICAO_DA_PAGINA,
  // O resto do site não é indexado (layout da raiz); a página de venda é.
  robots: { index: true, follow: true },
}

function Marca() {
  return (
    <span className="marca">
      <b>PJ</b>Closer
    </span>
  )
}

/** A tela do produto ao lado do hero: o que ilustra a página é o painel, com dados fictícios. */
function ExemploDoPainel() {
  const { garantia } = EXEMPLO_DO_PAINEL
  return (
    <div className="print pilha" role="img" aria-label={EXEMPLO_DO_PAINEL.descricao}>
      <div className="cartao pilha">
        <div className="linha entre">
          <p className="t-4">Hoje</p>
          <span className="rotulo">{EXEMPLO_DO_PAINEL.dia}</span>
        </div>
        <div className="grade grade--3">
          {EXEMPLO_DO_PAINEL.numeros.map((numero) => (
            <div key={numero.legenda}>
              <p className="numero">{numero.valor}</p>
              <p className="legenda">{numero.legenda}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="cartao pilha">
        <div className="linha entre">
          <p className="t-4">{garantia.titulo}</p>
          <span className="selo selo--andamento">{garantia.selo}</span>
        </div>
        <ul className="checks p">
          {garantia.feitas.map((condicao) => (
            <li key={condicao}>
              <span>{condicao}</span>
            </li>
          ))}
          <li className="is-pendente">
            <div className="pilha pilha--p">
              <span>
                {garantia.pendente.texto}{' '}
                <span className="suave">· {garantia.pendente.andamento}</span>
              </span>
              <div className="barra">
                <span style={{ width: `${garantia.pendente.porcentagem}%` }} />
              </div>
            </div>
          </li>
        </ul>
        <p className="p suave">{garantia.nota}</p>
      </div>
    </div>
  )
}

export default function PaginaDeVenda() {
  return (
    <>
      <header className="barra-app">
        <div>
          <Marca />
          <nav className="nav" aria-label="Página">
            <a href="#como-funciona">Como funciona</a>
            <a href="#precos">Preços</a>
            <a href="#plano-b">Plano B</a>
          </nav>
          <Link href={ROTA_DE_ENTRAR} prefetch={false} className="bt bt--fantasma bt--p">
            Entrar
          </Link>
        </div>
      </header>

      <main id="conteudo" className="pagina">
        <section className="grade grade--heroi" aria-labelledby="frase-central">
          <div className="pilha pilha--g">
            <h1 id="frase-central" className="t-g">
              {FRASE_CENTRAL}
            </h1>
            <ul className="checks">
              {PROMESSAS_DO_HERO.map((promessa) => (
                <li key={promessa}>
                  <strong>{promessa}</strong>
                </li>
              ))}
            </ul>
            <div className="linha">
              <span className="conica">
                <BotaoDoCadastro texto="Começar agora" />
              </span>
              <a className="bt bt--fantasma" href="#como-funciona">
                Como funciona
              </a>
            </div>
            <div className="linha linha--p">
              {TAGS_DO_HERO.map((tag) => (
                <span key={tag} className="tag tag--p">
                  {tag}
                </span>
              ))}
            </div>
          </div>
          <ExemploDoPainel />
        </section>

        <section aria-label="O que o PJ Closer faz">
          <ol className="grade grade--4 grade--fixa2">
            {VITRINE.map((cartao, i) => (
              <li key={cartao.titulo} className="cartao pilha">
                <span className="rotulo">{i + 1}</span>
                <h2 className="t-3">{cartao.titulo}</h2>
                <p className="p suave">{cartao.texto}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="como-funciona" className="secao pilha pilha--g" aria-labelledby="t-como">
          <h2 id="t-como" className="t-1">
            {COMO_FUNCIONA.titulo}
          </h2>
          <div className="grade grade--3">
            {COMO_FUNCIONA.passos.map((passo) => (
              <div key={passo.titulo} className="cartao cartao--cinza pilha">
                <h3 className="t-3">{passo.titulo}</h3>
                <p className="p suave">{passo.texto}</p>
              </div>
            ))}
          </div>
          <p className="suave">{COMO_FUNCIONA.prazo}</p>
        </section>

        <section id="precos" className="secao pilha pilha--g" aria-labelledby="t-precos">
          <div className="linha entre">
            <h2 id="t-precos" className="t-1">
              {PRECOS.titulo}
            </h2>
            <span className="selo selo--contorno">{PRECOS.selo}</span>
          </div>
          <div className="grade grade--3">
            {PLANOS.map((plano) => (
              <div
                key={plano.nome}
                className={plano.destaque ? 'cartao cartao--destaque pilha' : 'cartao pilha'}
              >
                <h3 className="t-3">{plano.nome}</h3>
                <p>
                  <span className="numero numero--m">{plano.preco}</span>{' '}
                  <span className="suave">{PRECOS.porMes}</span>
                </p>
                <ul className="checks p">
                  {plano.itens.map((item) => (
                    <li key={item}>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <BotaoDoCadastro texto="Começar" fantasma={!plano.destaque} />
              </div>
            ))}
          </div>
          <p className="p suave">{PRECOS.extras}</p>
          <p className="medida">
            {PRECOS.garantia.antes}
            <Link href={ROTA_DAS_CONDICOES} prefetch={false}>
              {PRECOS.garantia.link}
            </Link>
            {PRECOS.garantia.depois}
          </p>
        </section>

        <section aria-labelledby="t-comparacao">
          <div className="cartao cartao--escuro cartao--g pilha pilha--g">
            <h2 id="t-comparacao" className="t-1">
              {COMPARACAO.titulo}
            </h2>
            <div className="grade grade--3">
              {COMPARACAO.colunas.map((coluna) => (
                <div key={coluna.legenda}>
                  <p className="numero numero--m">{coluna.valor}</p>
                  <p className="legenda">{coluna.legenda}</p>
                  {coluna.rotulo ? <p className="rotulo">{coluna.rotulo}</p> : null}
                </div>
              ))}
            </div>
            <p className="p suave">{COMPARACAO.nota}</p>
          </div>
        </section>

        <section id="plano-b" className="secao grade grade--2" aria-labelledby="t-plano-b">
          <div className="pilha">
            <h2 id="t-plano-b" className="t-1">
              {PLANO_B.titulo}
            </h2>
            <p className="suave medida">{PLANO_B.texto}</p>
          </div>
          <ul className="checks">
            {PLANO_B.itens.map((item) => (
              <li key={item.forte}>
                <span>
                  <strong>{item.forte}</strong> <span className="suave">{item.apoio}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <footer className="rodape linha entre p suave">
          <Marca />
          <span>{RODAPE.empresa}</span>
          <span className="linha">
            <Link href={ROTA_DE_SEGURANCA} prefetch={false}>
              {RODAPE.seguranca}
            </Link>
            <Link href={ROTA_DE_REMOCAO} prefetch={false}>
              {RODAPE.remocao}
            </Link>
          </span>
        </footer>
      </main>
    </>
  )
}
