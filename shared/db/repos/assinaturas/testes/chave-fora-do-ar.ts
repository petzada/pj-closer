// Só para testes: o mesmo D1, mas a leitura da chave `planos` em `configuracoes` falha (como um D1
// fora do ar naquela consulta). O resto do banco responde normalmente.
import type { D1Database } from '@cloudflare/workers-types'
import { CHAVE_DOS_PLANOS } from '../../../../contratos/assinatura'

export function semAChaveDosPlanos(d1: D1Database): D1Database {
  return new Proxy(d1, {
    get(alvo, nome) {
      if (nome === 'prepare') {
        return (consulta: string) => {
          // Utilitário só de teste: repassa a consulta já montada ao D1, não escreve SQL.
          // eslint-disable-next-line no-restricted-syntax
          const comando = alvo.prepare(consulta)
          return new Proxy(comando, {
            get(c, n) {
              if (n === 'bind') {
                return (...valores: unknown[]) => {
                  if (consulta.includes('configuracoes') && valores.includes(CHAVE_DOS_PLANOS)) {
                    throw new Error('D1 fora do ar')
                  }
                  return c.bind(...valores)
                }
              }
              const valor = Reflect.get(c, n)
              return typeof valor === 'function' ? valor.bind(c) : valor
            },
          })
        }
      }
      const valor = Reflect.get(alvo, nome)
      return typeof valor === 'function' ? valor.bind(alvo) : valor
    },
  })
}
