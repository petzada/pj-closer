'use client'

import { useActionState } from 'react'
import Link from 'next/link'

import { fraseDaConfirmacao, REMOCAO } from '@/content/remocao'
import { ROTA_DE_SEGURANCA } from '@/content/venda'
import { pedirRemocao, type EstadoDaRemocao } from './acoes'

const INICIO: EstadoDaRemocao = { fase: 'inicio' }

/** O pedido de remoção: formulário, erro de campo, falha no envio, carregando e confirmação. */
export function FormularioDeRemocao() {
  const [estado, enviar, enviando] = useActionState(pedirRemocao, INICIO)

  if (estado.fase === 'pronto') {
    return (
      <div className="pilha pilha--g">
        <div className="aviso aviso--ok" role="status">
          <p>
            <strong>{REMOCAO.pedidoRecebido}</strong> Protocolo{' '}
            <span className="protocolo">{estado.protocolo}</span>.
          </p>
        </div>
        <div>
          <h1 className="t-2">{REMOCAO.pronto}</h1>
          <p className="suave">{fraseDaConfirmacao(estado.tipo, estado.formatado)}</p>
        </div>
        <div>
          <Link href={ROTA_DE_SEGURANCA} prefetch={false} className="bt bt--fantasma">
            {REMOCAO.comoTratamos}
          </Link>
        </div>
      </div>
    )
  }

  const digitado = estado.fase === 'inicio' ? { contato: '', email: '' } : estado
  const erroDoContato = estado.fase === 'invalido' ? estado.erroDoContato : undefined
  const erroDoEmail = estado.fase === 'invalido' ? estado.erroDoEmail : undefined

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
          defaultValue={digitado.contato}
          disabled={enviando}
          aria-invalid={erroDoContato ? true : undefined}
          aria-describedby={erroDoContato ? 'contato-erro' : undefined}
        />
        {erroDoContato ? (
          <p className="campo-erro" id="contato-erro">
            {erroDoContato}
          </p>
        ) : null}
      </div>

      <div className={erroDoEmail ? 'campo is-erro' : 'campo'}>
        <label htmlFor="email">
          {REMOCAO.rotuloDoEmail} <span className="suave">{REMOCAO.opcional}</span>
        </label>
        <input
          className="entrada"
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          maxLength={254}
          placeholder={REMOCAO.exemploDeEmail}
          defaultValue={digitado.email}
          disabled={enviando}
          aria-invalid={erroDoEmail ? true : undefined}
          aria-describedby={erroDoEmail ? 'email-erro' : undefined}
        />
        {erroDoEmail ? (
          <p className="campo-erro" id="email-erro">
            {erroDoEmail}
          </p>
        ) : null}
      </div>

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
