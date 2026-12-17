// Worker `pj-closer-simulador`: só existe no ambiente de desenvolvimento (ver ./simulador.ts).
import { tratar, type AmbienteDoSimulador } from './simulador'

const simulador = {
  fetch(pedido: Request, env: AmbienteDoSimulador): Promise<Response> {
    return tratar(pedido, env)
  },
}

export default simulador
