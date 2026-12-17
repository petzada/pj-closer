// Lê o primeiro (e único) arquivo de um ZIP como fluxo, sem descompactar em disco: o CSV de
// Estabelecimentos passa de 7 GB descompactado. Serve também para o ZIP do DuckDB. Só o Node,
// sem `unzip` na máquina.
//
// A Receita publica um CSV por ZIP, comprimido com deflate. O cabeçalho local do arquivo diz onde
// os dados começam; o deflate sabe onde termina, então o tamanho (que pode estar no descritor do
// fim, ou no ZIP64) não importa.
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { createInflateRaw } from 'node:zlib'

const ASSINATURA_DO_CABECALHO_LOCAL = 0x04034b50

export async function abrirArquivoDoZip(caminho: string): Promise<Readable> {
  const arquivo = await open(caminho, 'r')
  const cabecalho = Buffer.alloc(30)
  try {
    await arquivo.read(cabecalho, 0, 30, 0)
  } finally {
    await arquivo.close()
  }
  if (cabecalho.readUInt32LE(0) !== ASSINATURA_DO_CABECALHO_LOCAL) {
    throw new Error(`${caminho} não é um ZIP.`)
  }
  const metodo = cabecalho.readUInt16LE(8)
  const inicio = 30 + cabecalho.readUInt16LE(26) + cabecalho.readUInt16LE(28)
  const dados = createReadStream(caminho, { start: inicio, highWaterMark: 1 << 20 })
  if (metodo === 0) throw new Error(`${caminho}: ZIP sem compressão não é esperado da Receita.`)
  if (metodo !== 8) throw new Error(`${caminho}: método de compressão ${metodo} não suportado.`)
  const inflar = createInflateRaw({ chunkSize: 1 << 20 })
  dados.on('error', (e) => inflar.destroy(e))
  return dados.pipe(inflar)
}
