// Corpo da tela /admin/recuperacao: os números da campanha e quem assinou pela oferta. Sem estado:
// recebe o resumo pronto do repositório (`resumoDaRecuperacao`).
import Link from 'next/link'

import type { ResumoDaRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { Secao } from '@/components/base/pagina'
import { numero, porcentagem, quando, reais } from './formatos'
import { GradeDeNumeros, Nada, Numero, Tabela } from './tabela'

export function TelaDaRecuperacao({ resumo }: { resumo: ResumoDaRecuperacao }) {
  return (
    <>
      <GradeDeNumeros>
        <Numero rotulo="Contas com oferta" valor={numero(resumo.contasComOferta)} />
        <Numero
          rotulo="E-mails enviados"
          valor={numero(resumo.emailsEnviados)}
          detalhe="Ofertas e lembretes"
        />
        <Numero rotulo="Pagaram com desconto" valor={numero(resumo.pagas)} />
        <Numero
          rotulo="Ainda ativos"
          valor={numero(resumo.ativas)}
          detalhe="Dos que pagaram, seguem assinando e sem reembolso"
        />
        <Numero
          rotulo="Conversão"
          valor={porcentagem(resumo.conversao)}
          detalhe={`Pagaram sobre ${numero(resumo.decididas)} ${
            resumo.decididas === 1 ? 'oferta encerrada' : 'ofertas encerradas'
          }`}
        />
        <Numero
          rotulo="Em aberto"
          valor={numero(resumo.emAberto)}
          detalhe="Ofertas ainda no prazo de 48 h, fora da conversão"
        />
      </GradeDeNumeros>

      <Secao titulo="Quem assinou pela oferta">
        {resumo.assinantes.length === 0 ? (
          <Nada>Ninguém assinou pela oferta ainda.</Nada>
        ) : (
          <>
            <Tabela
              rotulo="Contas que assinaram pela oferta de recuperação"
              cartoes
              linhas={resumo.assinantes}
              chave={(linha) => linha.contaId}
              colunas={[
                {
                  titulo: 'Conta',
                  noCartao: 'principal',
                  celula: (linha) => (
                    <Link
                      href={`/admin/contas/${linha.contaId}`}
                      className="text-foreground font-semibold underline-offset-2 outline-none hover:underline focus-visible:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
                    >
                      {linha.nome || linha.email || linha.contaId}
                    </Link>
                  ),
                },
                { titulo: 'E-mail', className: 'max-md:break-all', celula: (linha) => linha.email },
                {
                  titulo: 'Desconto',
                  noCartao: 'oculta',
                  celula: (linha) => `${linha.percentual}%`,
                  aDireita: true,
                },
                {
                  titulo: 'Preço pago',
                  celula: (linha) => reais(linha.precoCentavos),
                  aDireita: true,
                },
                { titulo: 'Assinou em', celula: (linha) => quando(linha.pagaEm), aDireita: true },
              ]}
            />
            {resumo.pagas > resumo.assinantes.length ? (
              <p className="text-muted-foreground mt-2 text-sm">
                Mostrando as {numero(resumo.assinantes.length)} mais recentes de{' '}
                {numero(resumo.pagas)}.
              </p>
            ) : null}
          </>
        )}
      </Secao>
    </>
  )
}
