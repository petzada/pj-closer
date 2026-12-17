// Termos de uso do PJ Closer.
//
// TODO(E10.4): dublê. O texto provisório vem do E10.4, redigido pela IA com duas revisões
// independentes (D24.1). Nunca invente texto jurídico aqui fora dessa issue.
import type { DocumentoLegal } from './documento'
import { VERSAO_DOS_TERMOS, VIGENCIA_DOS_TERMOS } from './versoes'

export const TERMOS_DE_USO: DocumentoLegal = {
  titulo: 'Termos de uso',
  versao: VERSAO_DOS_TERMOS,
  vigencia: VIGENCIA_DOS_TERMOS,
  resumo: ['Os Termos de uso do PJ Closer estão em preparação.'],
  secoes: [],
}
