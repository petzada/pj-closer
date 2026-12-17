// POST /api/csp: relatórios de violação da política de conteúdo, só para o log. Ver `./tratador.ts`.
import { receberRelatorioDeCsp } from './tratador'

export function POST(requisicao: Request): Promise<Response> {
  return receberRelatorioDeCsp(requisicao, {
    agora: Date.now(),
    registrar: (violacao) => console.warn('política de conteúdo bloqueou', violacao),
  })
}
