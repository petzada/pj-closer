// Casos das regras do recorte. Os mesmos casos testam as funções em TypeScript
// (`regras.test.ts`) e as macros do DuckDB (`scripts/receita/conferir-sql.ts`, que o job da VPS
// roda antes de processar). Sem importações em tempo de execução, pelo mesmo motivo de `regras.ts`.

const REFERENCIA = '20261115'

export const CASOS_DE_TELEFONE: { ddd: string; numero: string; esperado: string | null }[] = [
  // Celular sem o nono dígito: ganha o 9 (R3.1).
  { ddd: '11', numero: '98765432', esperado: '5511998765432' },
  { ddd: '47', numero: '61234567', esperado: '5547961234567' },
  // Fixo: começa em 2 a 5.
  { ddd: '47', numero: '33331125', esperado: '554733331125' },
  { ddd: '82', numero: '23456789', esperado: '558223456789' },
  // Já com o nono dígito.
  { ddd: '21', numero: '991234567', esperado: '5521991234567' },
  // Zeros à esquerda e sujeira.
  { ddd: '011', numero: '0 9876-5432', esperado: '5511998765432' },
  { ddd: ' 31', numero: '3333-0436', esperado: '553133330436' },
  // Inválidos.
  { ddd: '', numero: '98765432', esperado: null },
  { ddd: '10', numero: '98765432', esperado: null },
  { ddd: '1', numero: '98765432', esperado: null },
  { ddd: '11', numero: '', esperado: null },
  { ddd: '11', numero: '12345678', esperado: null },
  { ddd: '11', numero: '1234567', esperado: null },
  { ddd: '11', numero: '812345678', esperado: null },
  { ddd: '11', numero: '9123456789', esperado: null },
  { ddd: '11', numero: '99999999', esperado: null },
  { ddd: '11', numero: '00000000', esperado: null },
]

export const CASOS_DE_CELULAR: { telefone: string | null; esperado: boolean }[] = [
  { telefone: '5511998765432', esperado: true },
  { telefone: '554733331125', esperado: false },
  { telefone: null, esperado: false },
]

export const CASOS_DE_TELEFONES_FINAIS: {
  a: string | null
  b: string | null
  esperado: [string | null, string | null]
}[] = [
  { a: '5511998765432', b: '554733331125', esperado: ['5511998765432', '554733331125'] },
  { a: '5511998765432', b: '5511998765432', esperado: ['5511998765432', null] },
  { a: null, b: '554733331125', esperado: ['554733331125', null] },
  { a: '5511998765432', b: null, esperado: ['5511998765432', null] },
  { a: null, b: null, esperado: [null, null] },
]

export const CASOS_DE_NATUREZA: { natureza: string; esperado: boolean }[] = [
  { natureza: '2062', esperado: true }, // sociedade limitada
  { natureza: '2135', esperado: true }, // empresário individual
  { natureza: '2305', esperado: true }, // EIRELI
  { natureza: '1015', esperado: false }, // órgão público
  { natureza: '3069', esperado: false }, // fundação
  { natureza: '3085', esperado: false }, // condomínio
  { natureza: '3220', esperado: false }, // organização religiosa
  { natureza: '3999', esperado: false }, // associação
  { natureza: '4090', esperado: false }, // candidato
  { natureza: '206', esperado: false },
  { natureza: '', esperado: false },
]

export const CASOS_DE_CNAE: { cnae: string; esperado: boolean }[] = [
  { cnae: '4781400', esperado: true },
  { cnae: '9492800', esperado: false }, // campanha eleitoral (R2.6)
  { cnae: '478140', esperado: false },
  { cnae: '', esperado: false },
]

export const CASOS_DE_DATA: { texto: string; esperado: number | null }[] = [
  { texto: '20260315', esperado: Date.UTC(2026, 2, 15) },
  { texto: '20240229', esperado: Date.UTC(2024, 1, 29) },
  { texto: '20250229', esperado: null },
  { texto: '20261301', esperado: null },
  { texto: '00000000', esperado: null },
  { texto: '', esperado: null },
  { texto: '2026031', esperado: null },
]

export const CASOS_DE_MEI: {
  opcao: string
  dataDeOpcao: string
  dataDeExclusao: string
  referencia: string
  esperado: boolean
}[] = [
  {
    opcao: 'S',
    dataDeOpcao: '20260101',
    dataDeExclusao: '00000000',
    referencia: REFERENCIA,
    esperado: true,
  },
  // A marca atual diz N, mas a data diz que era MEI na referência.
  {
    opcao: 'N',
    dataDeOpcao: '20260101',
    dataDeExclusao: '20261201',
    referencia: REFERENCIA,
    esperado: true,
  },
  {
    opcao: 'N',
    dataDeOpcao: '20260101',
    dataDeExclusao: '20260601',
    referencia: REFERENCIA,
    esperado: false,
  },
  {
    opcao: 'S',
    dataDeOpcao: '20261120',
    dataDeExclusao: '00000000',
    referencia: REFERENCIA,
    esperado: false,
  },
  // Sem data de opção: vale a marca.
  {
    opcao: 'S',
    dataDeOpcao: '00000000',
    dataDeExclusao: '00000000',
    referencia: REFERENCIA,
    esperado: true,
  },
  {
    opcao: 'N',
    dataDeOpcao: '00000000',
    dataDeExclusao: '00000000',
    referencia: REFERENCIA,
    esperado: false,
  },
  { opcao: '', dataDeOpcao: '', dataDeExclusao: '', referencia: REFERENCIA, esperado: false },
]

export const CASOS_DE_PORTE: {
  codigo: string
  mei: boolean
  esperado: 'mei' | 'micro' | 'pequena' | 'demais'
}[] = [
  { codigo: '01', mei: true, esperado: 'mei' },
  { codigo: '01', mei: false, esperado: 'micro' },
  { codigo: '03', mei: false, esperado: 'pequena' },
  { codigo: '05', mei: false, esperado: 'demais' },
  { codigo: '00', mei: false, esperado: 'demais' },
  { codigo: '', mei: false, esperado: 'demais' },
]

export const CASOS_DE_RAZAO_SOCIAL: { razao: string; natureza: string; esperado: string }[] = [
  { razao: 'MARIA DA SILVA 12345678901', natureza: '2135', esperado: 'MARIA DA SILVA' },
  { razao: 'JOAO PEREIRA 123.456.789-01', natureza: '2135', esperado: 'JOAO PEREIRA' },
  { razao: ' 12345678901 ANA LIMA ', natureza: '2135', esperado: 'ANA LIMA' },
  { razao: 'POSTO 2000 LTDA', natureza: '2062', esperado: 'POSTO 2000 LTDA' },
  { razao: 'ACME 12345678901 LTDA ', natureza: '2062', esperado: 'ACME 12345678901 LTDA' },
]

export const CASOS_DE_TITULAR: { razao: string; natureza: string; esperado: string | null }[] = [
  { razao: 'MARIA DA SILVA 12345678901', natureza: '2135', esperado: 'Maria' },
  // O MEI de hoje: o CNPJ básico com pontos na frente do nome.
  { razao: '69.252.803 JOSIMAR ARAUJO DE MEDEIROS', natureza: '2135', esperado: 'Josimar' },
  { razao: "D'ÁVILA SERVIÇOS", natureza: '2135', esperado: null },
  { razao: '12345678901 JOSÉ SANTOS', natureza: '2135', esperado: 'José' },
  { razao: 'ÁUREA LIMA', natureza: '2135', esperado: 'Áurea' },
  { razao: 'joao souza', natureza: '2135', esperado: 'Joao' },
  { razao: 'J. SOUZA COMERCIO', natureza: '2135', esperado: null },
  { razao: 'J SOUZA', natureza: '2135', esperado: null },
  { razao: '12345678901', natureza: '2135', esperado: null },
  { razao: 'MARIA DA SILVA LTDA', natureza: '2062', esperado: null },
]

export const REFERENCIA_DOS_CASOS = REFERENCIA
