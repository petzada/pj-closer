// Sugestão de atividades (CNAE) para o nicho, pelo modelo de IA mais barato configurado. O uso da
// IA fica gravado na conta (`modeloMedido`).
import { criarModelo } from '@shared/agente/modelos'
import { modeloMedido } from '@shared/db/repos/uso/uso'
import { modeloMaisBarato } from '@shared/receita/busca/sugestao'
import { comConta } from '@/lib/sessao'
import { sugerir } from '../tratadores'

export const POST = comConta((requisicao, { contaId, ambiente }) =>
  sugerir(
    requisicao,
    { d1: ambiente.DB, receita: ambiente.RECEITA, contaId },
    {
      modelo: () => {
        const id = modeloMaisBarato(ambiente)
        return id ? modeloMedido(criarModelo(ambiente, id), ambiente.DB, contaId) : null
      },
    },
  ),
)
