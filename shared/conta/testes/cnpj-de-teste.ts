// Só para testes: CNPJ fictício com os dígitos verificadores certos, diferente a cada chamada (o
// índice único `contas_cnpj_uq` vale para o arquivo de teste inteiro).
import { lerCnpj, type Cnpj } from '../cnpj'

export function cnpjDeTeste(): Cnpj {
  for (;;) {
    const base = String(Math.floor(Math.random() * 1e12)).padStart(12, '0')
    for (let verificadores = 0; verificadores < 100; verificadores++) {
      const cnpj = lerCnpj(base + String(verificadores).padStart(2, '0'))
      if (cnpj) return cnpj
    }
  }
}
