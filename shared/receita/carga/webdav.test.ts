import { describe, expect, it } from 'vitest'
import {
  arquivosDaCarga,
  grupoDoArquivo,
  lerPropfind,
  mesesPublicados,
  mesNovo,
  situacaoDoMes,
} from './webdav'

const resposta = (itens: { href: string; pasta?: boolean; tamanho?: number; data?: string }[]) =>
  `<?xml version="1.0"?>\n<d:multistatus xmlns:d="DAV:">${itens
    .map(
      (i) =>
        `<d:response><d:href>${i.href}</d:href><d:propstat><d:prop><d:getlastmodified>${i.data ?? 'Mon, 16 Nov 2026 10:10:13 GMT'}</d:getlastmodified>${
          i.pasta
            ? '<d:resourcetype><d:collection/></d:resourcetype>'
            : `<d:resourcetype/><d:getcontentlength>${i.tamanho ?? 10}</d:getcontentlength>`
        }</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`,
    )
    .join('')}</d:multistatus>`

const BASE = '/public.php/webdav/Dados/Cadastros/CNPJ'

const mesCompleto = (data?: string) =>
  lerPropfind(
    resposta([
      { href: `${BASE}/2026-11/`, pasta: true },
      { href: `${BASE}/2026-11/Cnaes.zip`, data },
      { href: `${BASE}/2026-11/Empresas1.zip`, data },
      { href: `${BASE}/2026-11/Empresas0.zip`, data },
      { href: `${BASE}/2026-11/Estabelecimentos10.zip`, data },
      { href: `${BASE}/2026-11/Estabelecimentos2.zip`, data },
      { href: `${BASE}/2026-11/Municipios.zip`, data },
      { href: `${BASE}/2026-11/Naturezas.zip`, data },
      { href: `${BASE}/2026-11/Simples.zip`, data },
      { href: `${BASE}/2026-11/Socios0.zip`, data },
    ]),
  )

describe('listagem da Receita por WebDAV', () => {
  it('lê os meses publicados e escolhe o mês novo', () => {
    const itens = lerPropfind(
      resposta([
        { href: `${BASE}/`, pasta: true },
        { href: `${BASE}/2026-10/`, pasta: true },
        { href: `${BASE}/2026-11/`, pasta: true },
        { href: `${BASE}/2023-05/`, pasta: true },
        { href: `${BASE}/cnpj.tar.gz`, tamanho: 99 },
      ]),
    )
    expect(mesesPublicados(itens)).toEqual(['2023-05', '2026-10', '2026-11'])
    expect(mesNovo(mesesPublicados(itens), '2026-10')).toBe('2026-11')
    expect(mesNovo(mesesPublicados(itens), '2026-11')).toBeNull()
    expect(mesNovo(mesesPublicados(itens), null)).toBe('2026-11')
    expect(mesNovo([], null)).toBeNull()
  })

  it('lê tamanho e data de cada arquivo', () => {
    const [pasta, cnaes] = mesCompleto()
    expect(pasta).toMatchObject({ nome: '2026-11', pasta: true, tamanho: null })
    expect(cnaes).toEqual({
      nome: 'Cnaes.zip',
      pasta: false,
      tamanho: 10,
      modificadoEm: Date.UTC(2026, 10, 16, 10, 10, 13),
    })
  })

  it('separa os arquivos da carga, sem Sócios, com Estabelecimentos primeiro', () => {
    expect(grupoDoArquivo('Socios3.zip')).toBeNull()
    expect(grupoDoArquivo('Naturezas.zip')).toBeNull()
    expect(grupoDoArquivo('Estabelecimentos9.zip')).toBe('Estabelecimentos')
    expect(arquivosDaCarga(mesCompleto()).map((a) => a.nome)).toEqual([
      'Estabelecimentos2.zip',
      'Estabelecimentos10.zip',
      'Empresas0.zip',
      'Empresas1.zip',
      'Simples.zip',
      'Municipios.zip',
      'Cnaes.zip',
    ])
  })

  it('só considera o mês completo com todos os grupos e a pasta parada', () => {
    const agora = Date.UTC(2026, 10, 16, 13, 0)
    expect(situacaoDoMes(mesCompleto(), agora)).toEqual({ completo: true })
    expect(situacaoDoMes(mesCompleto('Mon, 16 Nov 2026 12:30:00 GMT'), agora)).toMatchObject({
      completo: false,
    })
    const semSimples = mesCompleto().filter((i) => i.nome !== 'Simples.zip')
    expect(situacaoDoMes(semSimples, agora)).toEqual({
      completo: false,
      motivo: 'Faltam arquivos: Simples.',
    })
  })
})
