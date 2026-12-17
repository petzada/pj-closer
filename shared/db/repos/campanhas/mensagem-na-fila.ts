// "Ver mensagem" da fila (melhorias do feedback, tema 9, item 4): o item de abordagem de uma
// empresa numa campanha e o texto que o usuário salva nele (`fila_de_envio.texto_do_usuario`).
//
// Corrida com o motor: o texto só é gravado (ou apagado) em item `pendente`, numa única
// atualização condicional. O motor toma o item com `tomarItem` (`pendente` -> `enviando`, também
// atômico) e usa o texto que a linha tinha nesse instante. Então, ou o texto entra antes de o motor
// tomar o item (e sai nele), ou o salvar não grava nada e a rota responde 409.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, inArray, ne } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { daConta, type Linha } from '../../dono'
import { campanhas, filaDeEnvio, leads } from '../../esquema'

export interface AbordagemNaFila {
  item: Linha<typeof filaDeEnvio>
  campanha: Linha<typeof campanhas>
  lead: Linha<typeof leads>
}

/** O item pode receber texto do usuário: ainda espera a primeira mensagem, em campanha viva. */
export function aceitaTextoDoUsuario({ item, campanha }: AbordagemNaFila): boolean {
  return item.estado === 'pendente' && campanha.estado !== 'arquivada'
}

export function repositorioDaMensagemNaFila(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /**
     * O item de abordagem da empresa `leadId` na campanha `campanhaId` da conta, em qualquer
     * estado, com a campanha e o lead. `null` se não existe nesta conta.
     */
    async abordagem(campanhaId: string, leadId: string): Promise<AbordagemNaFila | null> {
      const [linha] = await escopo
        .selecionarCampos(
          { item: filaDeEnvio, campanha: campanhas, lead: leads },
          filaDeEnvio,
          and(
            eq(filaDeEnvio.campanhaId, campanhaId),
            eq(filaDeEnvio.leadId, leadId),
            eq(filaDeEnvio.tipo, 'abordagem'),
          ),
        )
        .innerJoin(
          campanhas,
          and(eq(filaDeEnvio.campanhaId, campanhas.id), eq(campanhas.contaId, filaDeEnvio.contaId)),
        )
        .innerJoin(
          leads,
          and(eq(filaDeEnvio.leadId, leads.id), eq(leads.contaId, filaDeEnvio.contaId)),
        )
        .limit(1)
      return linha ?? null
    },

    /**
     * Grava o texto do usuário no item (`null` volta ao automático), só se o item ainda é uma
     * abordagem `pendente` de campanha não arquivada. Atômico diante do `tomarItem` do motor.
     * Devolve a linha como ficou, ou `null` se não gravou (o motor já tomou o item, já foi enviado
     * ou cancelado).
     */
    async salvarTexto(
      itemId: string,
      texto: string | null,
      agora: number,
    ): Promise<Linha<typeof filaDeEnvio> | null> {
      const [linha] = await escopo
        .atualizar(
          filaDeEnvio,
          { textoDoUsuario: texto, textoDoUsuarioSalvoEm: texto === null ? null : agora },
          and(
            eq(filaDeEnvio.id, itemId),
            eq(filaDeEnvio.tipo, 'abordagem'),
            eq(filaDeEnvio.estado, 'pendente'),
            inArray(
              filaDeEnvio.campanhaId,
              escopo.selecionarCampos(
                { id: campanhas.id },
                campanhas,
                ne(campanhas.estado, 'arquivada'),
              ),
            ),
          ),
        )
        .returning()
      return (linha as Linha<typeof filaDeEnvio> | undefined) ?? null
    },
  }
}
