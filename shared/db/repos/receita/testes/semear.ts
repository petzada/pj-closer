// Só para testes: semeia o banco da Receita em memória (`env.RECEITA`), que nos Workers é só
// leitura. Em produção quem escreve nele é a carga mensal (RF2), pelo wrangler.
import type { D1Database } from '@cloudflare/workers-types'
import type { PorteDaReceita } from '../../../../contratos/receita'

export interface EmpresaSemeada {
  cnpj: string
  cnae: string
  municipio: string
  abertaEm: number
  telefone1?: string | null
  telefone2?: string | null
  temCelular?: boolean
  nomeFantasia?: string | null
  razaoSocial?: string
  primeiroNomeTitular?: string | null
  bairro?: string | null
  porte?: PorteDaReceita
  natureza?: string
  mei?: boolean
}

export interface Semente {
  municipios?: { codigo: string; nome: string; uf: string; nomeNormalizado: string }[]
  cnaes?: { codigo: string; descricao: string }[]
  empresas?: EmpresaSemeada[]
  cargas?: { mes: string; inicioEm: number; resultado: string }[]
}

/** Grava as linhas pedidas (ignora as que já existem). */
export async function semearReceita(d1: D1Database, semente: Semente): Promise<void> {
  const linha = (sqlTexto: string, ...valores: unknown[]) =>
    // eslint-disable-next-line no-restricted-syntax -- semente de teste do banco da Receita
    d1.prepare(sqlTexto).bind(...valores)
  const comandos = [
    ...(semente.municipios ?? []).map((m) =>
      linha(
        'insert or ignore into municipios (codigo, nome, uf, nome_normalizado) values (?, ?, ?, ?)',
        m.codigo,
        m.nome,
        m.uf,
        m.nomeNormalizado,
      ),
    ),
    ...(semente.cnaes ?? []).map((c) =>
      linha('insert or ignore into cnaes (codigo, descricao) values (?, ?)', c.codigo, c.descricao),
    ),
    ...(semente.empresas ?? []).map((e) =>
      linha(
        `insert or ignore into empresas (cnpj, nome_fantasia, razao_social, primeiro_nome_titular,
           cnae, municipio, bairro, aberta_em, telefone_1, telefone_2, tem_celular, porte, natureza, mei)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        e.cnpj,
        e.nomeFantasia ?? null,
        e.razaoSocial ?? `EMPRESA ${e.cnpj}`,
        e.primeiroNomeTitular ?? null,
        e.cnae,
        e.municipio,
        e.bairro ?? null,
        e.abertaEm,
        e.telefone1 ?? null,
        e.telefone2 ?? null,
        (e.temCelular ?? [e.telefone1, e.telefone2].some((t) => t?.length === 13)) ? 1 : 0,
        e.porte ?? 'micro',
        e.natureza ?? '2062',
        e.mei ? 1 : 0,
      ),
    ),
    ...(semente.cargas ?? []).map((c) =>
      linha(
        'insert into cargas (mes, inicio_em, resultado) values (?, ?, ?)',
        c.mes,
        c.inicioEm,
        c.resultado,
      ),
    ),
  ]
  for (let i = 0; i < comandos.length; i += 50) await d1.batch(comandos.slice(i, i + 50))
}
