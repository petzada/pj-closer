import { toast } from 'sonner'

/**
 * Avisos rápidos que aparecem no topo e somem sozinhos (resultado de uma ação do usuário).
 * Só em componentes de navegador. O título diz o que aconteceu; o detalhe, opcional, diz o que
 * fazer em seguida.
 *
 *   avisar.sucesso('Campanha pausada.')
 *   avisar.erro('Não foi possível salvar.', 'Confira sua internet e tente de novo.')
 *
 * Para um recado que precisa ficar na tela, use <AvisoFixo>.
 */
export const avisar = {
  sucesso: (titulo: string, detalhe?: string) => toast.success(titulo, { description: detalhe }),
  erro: (titulo: string, detalhe?: string) =>
    toast.error(titulo, { description: detalhe, duration: 8000 }),
  /** `duracao` (ms) só para o recado que pede uma ação e precisa de mais tempo na tela. */
  atencao: (titulo: string, detalhe?: string, duracao?: number) =>
    toast.warning(titulo, { description: detalhe, duration: duracao }),
  info: (titulo: string, detalhe?: string) => toast.info(titulo, { description: detalhe }),
}
