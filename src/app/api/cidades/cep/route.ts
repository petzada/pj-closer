// CEP para cidade (BrasilAPI, depois ViaCEP). O CEP nunca é gravado nem vai para log.
import { comConta } from '@/lib/sessao'
import { traduzirCep } from '../tratadores'

export const GET = comConta((requisicao, { ambiente }) =>
  traduzirCep(requisicao, { receita: ambiente.RECEITA }),
)
