// GET /api/exportacao: planilha `.csv` do funil e das conversas (tema 7, item 9). Parâmetros:
// `estagio`, `precisa=1` e `vendedor` (o filtro da tela). Vale também nos 3 dias depois do
// vencimento da assinatura, como ler as conversas. Contrato em `./contrato.ts`.
import { comLeitura } from '@/lib/sessao'
import { CABECALHO_DAS_LINHAS, CABECALHO_DO_CORTE } from './contrato'
import { exportarFunilEConversas } from './servico'

export const GET = comLeitura(async (requisicao, { ambiente, contaId }) => {
  try {
    const resultado = await exportarFunilEConversas(
      ambiente.DB,
      contaId,
      Object.fromEntries(new URL(requisicao.url).searchParams),
      Date.now(),
    )
    if (resultado.status !== 200)
      return Response.json(
        { erro: resultado.erro },
        { status: resultado.status, headers: { 'Cache-Control': 'no-store' } },
      )
    return new Response(resultado.arquivo, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${resultado.nome}"`,
        'Cache-Control': 'no-store',
        [CABECALHO_DO_CORTE]: resultado.cortada ? 'sim' : 'nao',
        [CABECALHO_DAS_LINHAS]: String(resultado.linhas),
      },
    })
  } catch (falha) {
    console.error('Erro na exportação da planilha', falha)
    return Response.json(
      { erro: 'Não conseguimos gerar a planilha agora. Tente de novo em instantes.' },
      { status: 500 },
    )
  }
})
