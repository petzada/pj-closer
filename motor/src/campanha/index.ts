// Módulo `campanha` do motor (T20): agendador de envios. A cada minuto, lê as contas com envio
// vencido e envia, para cada uma, no máximo uma mensagem iniciada pelo bot (abordagem ou retomada),
// na ordem da fila única da conta e no ritmo das regras de `shared/regras`.
//
// - `ciclo.ts`: contas vencidas, paralelismo, varredura de encerramento.
// - `conta.ts`: o ciclo de uma conta (pausas, janela, limite, reserva, bloqueio, envio, registro).
// - `conversas.ts`: o que o envio grava nas conversas.
// - `reabastecimento.ts`: depois do ciclo, a cada 10 minutos, o reabastecimento automático da fila
//   e o aviso de fila acabando (#675); `aviso-de-fila.ts` manda o aviso.
import { criarModelo } from '../../../shared/agente'
import { modeloMedido } from '../../../shared/db/repos/uso/uso'
import { modeloMaisBarato } from '../../../shared/receita/busca/sugestao'
import type { ModeloDeIA } from '../../../shared/contratos/ia'
import { provedorDoAmbiente } from '../../../shared/whatsapp'
import type { ModuloDoMotor } from '../modulo'
import { avisarPeloWhatsApp } from '../saude/aviso-ao-usuario'
import { avisarFilaAcabando } from './aviso-de-fila'
import { rodarRotina } from './ciclo'
import { rodarReabastecimento } from './reabastecimento'

export const modulo: ModuloDoMotor = {
  nome: 'campanha',
  async rotina({ ambiente, agora }) {
    let modelo: ModeloDeIA | undefined
    const provedor = provedorDoAmbiente(ambiente)
    try {
      await rodarRotina({
        d1: ambiente.DB,
        provedor,
        // Restrição do WhatsApp (erro 463): o mesmo aviso no WhatsApp pessoal da pausa de proteção.
        avisar: avisarPeloWhatsApp({
          d1: ambiente.DB,
          provedor: () => provedor,
          siteUrl: ambiente.SITE_URL,
        }),
        // Só cria o modelo quando há mensagem para escrever: sem a chave, falha com mensagem clara.
        modelo: () => (modelo ??= criarModelo(ambiente)),
        // Horário real de cada passo: o ciclo de várias contas leva alguns segundos.
        relogio: () => Date.now(),
        aleatorio: Math.random,
      })
    } finally {
      // Também quando um vendedor deu erro no ciclo: ele não segura a fila dos outros.
      // Depois dos envios, e só no minuto da passada: nunca atrasa uma mensagem. Nunca lança.
      await rodarReabastecimento({
        d1: ambiente.DB,
        provedor,
        chaveDoMaps: ambiente.GOOGLE_MAPS_API_KEY,
        // A triagem de nicho da busca: o modelo mais barato, com o uso gravado na conta (como a tela).
        modeloDaTriagem: (contaId) => {
          const id = modeloMaisBarato(ambiente)
          return id ? modeloMedido(criarModelo(ambiente, id), ambiente.DB, contaId) : null
        },
        avisar: avisarFilaAcabando({
          d1: ambiente.DB,
          provedor: () => provedor,
          siteUrl: ambiente.SITE_URL,
        }),
        relogio: () => Date.now(),
        disparadoEm: agora,
      })
    }
  },
}
