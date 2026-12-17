'use client'

import { useActionState, useState } from 'react'
import Link from 'next/link'

import { fraseDaConfirmacao, REMOCAO, ROTA_DE_COMO_TRATAMOS } from '@/content/remocao'
import { pedirRemocao, type EstadoDaRemocao } from './acoes'

const INICIO: EstadoDaRemocao = { fase: 'inicio' }

/** O pedido de remoção. Um pedido novo (depois do CNPJ, o WhatsApp) recomeça o formulário. */
export function FormularioDeRemocao() {
  const [vez, setVez] = useState(0)
  return <Pedido key={vez} aoPedirOutro={() => setVez((atual) => atual + 1)} />
}

/** Formulário, erro de campo, falha no envio, carregando e confirmação. */
function Pedido({ aoPedirOutro }: { aoPedirOutro: () => void }) {
  const [estado, enviar, enviando] = useActionState(pedirRemocao, INICIO)

  if (estado.fase === 'pronto') {
    const protocolo = (
      <div className="linha">
        <p>
          Protocolo <span className="protocolo">{estado.protocolo}</span>, em {estado.recebidoEm}.
        </p>
        <BotaoDeCopiar texto={estado.protocolo} />
      </div>
    )
    // CNPJ: aviso de atenção, não de sucesso. O pedido não bloqueia mensagens.
    if (estado.tipo === 'cnpj') {
      return (
        <div className="pilha pilha--g">
          <div className="aviso" role="status">
            <div className="pilha">
              <p>
                <strong>{REMOCAO.cnpjNaoBloqueia}.</strong>{' '}
                {fraseDaConfirmacao('cnpj', estado.formatado)}
              </p>
              {protocolo}
            </div>
          </div>
          <div className="linha">
            <button className="bt" type="button" onClick={aoPedirOutro}>
              {REMOCAO.informarWhatsapp}
            </button>
            <Link href={ROTA_DE_COMO_TRATAMOS} prefetch={false} className="bt bt--fantasma">
              {REMOCAO.comoTratamos}
            </Link>
          </div>
        </div>
      )
    }
    return (
      <div className="pilha pilha--g">
        <div className="aviso aviso--ok" role="status">
          <div className="pilha">
            <p>
              <strong>{REMOCAO.pedidoRecebido}</strong>
            </p>
            {protocolo}
          </div>
        </div>
        <div>
          <h1 className="t-2">{REMOCAO.pronto}</h1>
          <p className="suave">{fraseDaConfirmacao('telefone', estado.formatado)}</p>
        </div>
        <div>
          <Link href={ROTA_DE_COMO_TRATAMOS} prefetch={false} className="bt bt--fantasma">
            {REMOCAO.comoTratamos}
          </Link>
        </div>
      </div>
    )
  }

  const digitado = estado.fase === 'inicio' ? '' : estado.contato
  const erroDoContato = estado.fase === 'invalido' ? estado.erroDoContato : undefined

  return (
    <form action={enviar} className="pilha pilha--g" noValidate aria-busy={enviando}>
      <div>
        <h1 className="t-2">{REMOCAO.titulo}</h1>
        <p className="suave">{REMOCAO.descricao}</p>
      </div>

      <div className={erroDoContato ? 'campo is-erro' : 'campo'}>
        <label htmlFor="contato">{REMOCAO.rotuloDoContato}</label>
        <input
          className="entrada"
          id="contato"
          name="contato"
          inputMode="tel"
          autoComplete="tel-national"
          maxLength={40}
          required
          defaultValue={digitado}
          disabled={enviando}
          aria-invalid={erroDoContato ? true : undefined}
          aria-describedby={erroDoContato ? 'contato-erro contato-ajuda' : 'contato-ajuda'}
        />
        {erroDoContato ? (
          <p className="campo-erro" id="contato-erro">
            {erroDoContato}
          </p>
        ) : null}
        <p className="campo-ajuda" id="contato-ajuda">
          {REMOCAO.ajudaDoContato}
        </p>
      </div>

      {/* Anti-abuso (issue serial #114): o widget do Turnstile entra aqui, dentro do formulário,
          e a conferência fica em `pedidoPermitido` (`acoes.ts`). */}

      {estado.fase === 'falha' && !enviando ? (
        <div className="aviso aviso--erro" role="alert">
          <div className="pilha">
            <p>
              <strong>{REMOCAO.naoEnviado}</strong> {estado.mensagem ?? REMOCAO.tenteDeNovo}
            </p>
            <div>
              <button className="bt bt--p" type="submit">
                {REMOCAO.botaoTentarDeNovo}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div>
          <button
            className={enviando ? 'bt is-carregando' : 'bt'}
            type="submit"
            aria-disabled={enviando || undefined}
          >
            {enviando ? REMOCAO.botaoEnviando : REMOCAO.botao}
          </button>
        </div>
      )}

      <p className="p suave">{REMOCAO.prazo}</p>
    </form>
  )
}

/** Copia o protocolo; o texto do botão confirma. */
function BotaoDeCopiar({ texto }: { texto: string }) {
  const [copiado, setCopiado] = useState(false)
  return (
    <button
      className="bt bt--fantasma bt--p"
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(texto).then(
          () => setCopiado(true),
          () => setCopiado(false),
        )
      }}
    >
      <span aria-live="polite">{copiado ? REMOCAO.copiado : REMOCAO.copiar}</span>
    </button>
  )
}
