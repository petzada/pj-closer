// /admin/ajustes: Chaves de lançamento (`design/telas/admin-novo.html`, quadros 31 e 32). As seis
// chaves juntas, em linhas: o nome, o que muda para o cliente e o estado. Só o fundador.
import { formatarReais } from '@shared/agente/regras'
import { PARCELAS_DO_ANUAL, PRECO_ANUAL_CENTAVOS } from '@shared/assinatura/anual'
import {
  PRECO_DO_COMPLETO_ANUAL_CENTAVOS,
  PRECO_DO_COMPLETO_MENSAL_CENTAVOS,
  PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS,
} from '@shared/assinatura/planos'
import { modoDosVendedoresAdicionais } from '@shared/db/repos/adicionais/lancamento'
import { planoAnualLigado } from '@shared/db/repos/assinaturas/plano-anual'
import { planosLigados } from '@shared/db/repos/assinaturas/planos'
import { progressoLigado } from '@shared/db/repos/progresso/progresso'
import { receitaLigada } from '@shared/db/repos/receita/chave'
import { exigirFundador } from '@/lib/sessao'
import { ChaveDosVendedoresEmLinha, Interruptor, LinhaDaChave } from '../_componentes/chaves'
import { CabecaDaSecao } from '../_componentes/pecas'

export const dynamic = 'force-dynamic'

export default async function ChavesDeLancamento() {
  const { ambiente } = await exigirFundador()
  const [receita, vendedores, anual, planos, progresso] = await Promise.all([
    receitaLigada(ambiente.DB),
    modoDosVendedoresAdicionais(ambiente.DB),
    planoAnualLigado(ambiente.DB),
    planosLigados(ambiente.DB),
    progressoLigado(ambiente.DB),
  ])
  const parcelas = Math.max(...PARCELAS_DO_ANUAL)
  return (
    <>
      <CabecaDaSecao titulo="Chaves de lançamento">
        O que os clientes veem. Vale na hora.
      </CabecaDaSecao>
      <div>
        <LinhaDaChave
          titulo="Empresas novas da Receita"
          apoio="A busca “Recém-abertas” aparece para todos."
        >
          <Interruptor
            nome="Empresas novas da Receita"
            ligada={receita}
            caminho="/api/admin/receita"
            campo="ligada"
            textos={{
              ligar: {
                titulo: 'Ligar as empresas novas para todos?',
                descricao:
                  'A busca da Receita, a opção no começo e o anúncio aparecem para todas as contas na hora.',
              },
              desligar: {
                titulo: 'Desligar as empresas novas?',
                descricao:
                  'A busca da Receita some para todas as contas. Os leads que já vieram dela continuam nas campanhas, e a carga mensal segue rodando.',
              },
            }}
          />
        </LinhaDaChave>
        <LinhaDaChave
          titulo="Vendedores adicionais"
          apoio="Como o cliente paga por um vendedor a mais."
        >
          <ChaveDosVendedoresEmLinha modo={vendedores} />
        </LinhaDaChave>
        <LinhaDaChave
          titulo="Plano anual"
          apoio={`${formatarReais(PRECO_ANUAL_CENTAVOS)} por ano no cartão, em até ${parcelas} vezes.`}
        >
          <Interruptor
            nome="Plano anual"
            ligada={anual}
            caminho="/api/admin/plano-anual"
            campo="ligado"
            textos={{
              ligar: {
                titulo: 'Ligar o plano anual?',
                descricao:
                  'A pílula Mensal | Anual aparece na página pública e o Assinar passa a oferecer o anual para todos, na hora.',
              },
              desligar: {
                titulo: 'Desligar o plano anual?',
                descricao: 'Quem já assinou continua; ninguém novo vê a opção.',
              },
            }}
          />
        </LinhaDaChave>
        <LinhaDaChave
          titulo="Planos Essencial e Completo"
          apoio={`Essencial a ${formatarReais(PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS)} e Completo a ${formatarReais(PRECO_DO_COMPLETO_MENSAL_CENTAVOS)}.`}
        >
          <Interruptor
            nome="Planos Essencial e Completo"
            ligada={planos}
            caminho="/api/admin/planos"
            campo="ligado"
            textos={{
              ligar: {
                titulo: 'Ligar o Essencial e o Completo?',
                descricao: `O Essencial passa a ${formatarReais(PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS)} por mês para quem assina agora e o Completo (${formatarReais(PRECO_DO_COMPLETO_MENSAL_CENTAVOS)} por mês ou ${formatarReais(PRECO_DO_COMPLETO_ANUAL_CENTAVOS)} por ano) passa a ser vendido. Quem já assina segue com o preço que tem.`,
              },
              desligar: {
                titulo: 'Desligar o Essencial e o Completo?',
                descricao:
                  'Ninguém mais assina, sobe ou desce de plano, e quem assina agora volta ao preço de sempre. Quem já está no Completo continua com ele.',
              },
            }}
          />
        </LinhaDaChave>
        <LinhaDaChave
          titulo="E-mails de progresso"
          apoio="Resumo da primeira semana do que o PJ Closer fez."
        >
          <Interruptor
            nome="E-mails de progresso"
            ligada={progresso}
            caminho="/api/admin/progresso"
            campo="ligada"
            textos={{
              ligar: {
                titulo: 'Ligar os e-mails de progresso?',
                descricao: 'Os próximos entram na fila em até 5 minutos.',
              },
              desligar: {
                titulo: 'Desligar os e-mails de progresso?',
                descricao: 'Nenhum entra na fila, e os que já estavam nela não saem.',
              },
            }}
          />
        </LinhaDaChave>
      </div>
    </>
  )
}
