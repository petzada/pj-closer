// O bloco de informações da página de remoção, abaixo do formulário e da confirmação. Os dados de
// quem responde vêm de `src/content/legal/empresa.ts`: campo vazio não aparece, e sem nenhum
// preenchido sobra só o e-mail de privacidade.
import {
  CONTATO_DE_PRIVACIDADE,
  EMAIL_DO_ENCARREGADO,
  linhaDaEmpresa,
  NOME_DO_ENCARREGADO,
} from '@/content/legal/empresa'
import { INFORMACOES_DA_REMOCAO, ROTULOS_DO_CONTATO } from '@/content/remocao'

function Contato() {
  return (
    <p>
      {ROTULOS_DO_CONTATO.privacidade}:{' '}
      <a href={`mailto:${CONTATO_DE_PRIVACIDADE}`}>{CONTATO_DE_PRIVACIDADE}</a>
    </p>
  )
}

/** Quem responde pelo PJ Closer e o encarregado. Campo vazio em `empresa.ts` não aparece. */
function Empresa() {
  const empresa = linhaDaEmpresa()
  const encarregado = NOME_DO_ENCARREGADO.trim()
  return (
    <>
      {empresa ? (
        <p>
          {ROTULOS_DO_CONTATO.responsavel}: {empresa}
        </p>
      ) : null}
      {encarregado ? (
        <p>
          {ROTULOS_DO_CONTATO.encarregado}: {encarregado}
          {EMAIL_DO_ENCARREGADO ? (
            <>
              {', '}
              <a href={`mailto:${EMAIL_DO_ENCARREGADO}`}>{EMAIL_DO_ENCARREGADO}</a>
            </>
          ) : null}
        </p>
      ) : null}
    </>
  )
}

export function InformacoesDaRemocao() {
  return (
    <section className="rodape pilha pilha--g p suave" aria-label="Sobre este pedido">
      {INFORMACOES_DA_REMOCAO.map((bloco) => (
        <div key={bloco.titulo} className="pilha pilha--p">
          <h2 className="t-4">{bloco.titulo}</h2>
          {bloco.paragrafos.map((paragrafo) => (
            <p key={paragrafo}>{paragrafo}</p>
          ))}
          {bloco.comContato ? <Contato /> : null}
          {bloco.comEmpresa ? <Empresa /> : null}
        </div>
      ))}
    </section>
  )
}
