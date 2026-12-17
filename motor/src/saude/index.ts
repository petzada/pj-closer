// Módulo `saude` do motor (T30): monitor de saúde do número, pausa automática e queda.
// - rotina (a cada 5 minutos): reavalia todas as contas (`monitor.ts`): pausa por recusas ou
//   silêncio, volta depois de 24 horas na metade do limite, recuperação gradual, avanço da rampa e
//   número novo. Na pausa de proteção e na volta, avisa o usuário no WhatsApp pessoal
//   (`aviso-ao-usuario.ts`).
// - evento `conexao.mudou`: registra a queda, distingue banimento de queda comum e registra o
//   número quando a conexão volta.
import { provedorDoAmbiente } from '../../../shared/whatsapp'
import type { ModuloDoMotor } from '../modulo'
import { avisarPeloWhatsApp } from './aviso-ao-usuario'
import { rotinaDeSaude, tratarMudancaDeConexao } from './monitor'

export const modulo: ModuloDoMotor = {
  nome: 'saude',

  async rotina({ ambiente, agora }) {
    const avisar = avisarPeloWhatsApp({
      d1: ambiente.DB,
      provedor: () => provedorDoAmbiente(ambiente),
      siteUrl: ambiente.SITE_URL,
    })
    // O provedor nem sempre avisa a queda: a rotina também pergunta o estado da conexão.
    await rotinaDeSaude(ambiente.DB, agora, avisar, {
      estadoDaConexao: (instancia) => provedorDoAmbiente(ambiente).estadoDaConexao(instancia),
    })
  },

  async evento(evento, { ambiente, agora }) {
    if (evento.tipo === 'conexao.mudou')
      await tratarMudancaDeConexao(ambiente.DB, evento, agora, (instancia) =>
        provedorDoAmbiente(ambiente).removerConexao(instancia),
      )
  },
}
