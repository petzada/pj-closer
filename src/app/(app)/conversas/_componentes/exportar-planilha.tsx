'use client'

import { useState } from 'react'
import { DownloadIcon } from 'lucide-react'

import {
  CABECALHO_DAS_LINHAS,
  CABECALHO_DO_CORTE,
  enderecoDaExportacao,
  type FiltroDoBotao,
} from '@/app/api/exportacao/contrato'
import { avisar } from '@/components/base/aviso'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Nome do arquivo que a rota sugeriu (`Content-Disposition`), ou um nome padrão. */
function nomeDoArquivo(resposta: Response): string {
  const disposicao = resposta.headers.get('Content-Disposition') ?? ''
  return /filename="([^"]+)"/.exec(disposicao)?.[1] ?? 'pj-closer-conversas.csv'
}

async function mensagemDeErro(resposta: Response): Promise<string | null> {
  try {
    const corpo: unknown = await resposta.json()
    if (typeof corpo === 'object' && corpo !== null && 'erro' in corpo)
      return typeof corpo.erro === 'string' ? corpo.erro : null
  } catch {
    // Sem corpo JSON: fica a mensagem padrão.
  }
  return null
}

/**
 * "Exportar planilha" (tema 7, item 9): baixa o `.csv` das empresas abordadas, com o filtro e o
 * vendedor escolhidos na tela. Botão discreto (sem cor), com "Gerando…" enquanto a rota monta o
 * arquivo; erro e corte pelo teto em aviso rápido.
 */
export function ExportarPlanilha({
  filtro,
  className,
}: {
  filtro?: FiltroDoBotao
  className?: string
}) {
  const [gerando, setGerando] = useState(false)

  async function exportar() {
    setGerando(true)
    try {
      const resposta = await fetch(enderecoDaExportacao(filtro), { cache: 'no-store' })
      if (!resposta.ok) {
        avisar.erro(
          (await mensagemDeErro(resposta)) ?? 'Não conseguimos gerar a planilha.',
          'Tente de novo em instantes.',
        )
        return
      }
      const linhas = Number(resposta.headers.get(CABECALHO_DAS_LINHAS) ?? '0')
      if (linhas === 0) {
        avisar.info(
          'Nenhuma empresa para exportar aqui.',
          'As empresas abordadas entram na planilha.',
        )
        return
      }
      const arquivo = await resposta.blob()
      const endereco = URL.createObjectURL(arquivo)
      const link = document.createElement('a')
      link.href = endereco
      link.download = nomeDoArquivo(resposta)
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(endereco), 1_000)
      if (resposta.headers.get(CABECALHO_DO_CORTE) === 'sim')
        avisar.atencao(
          `A planilha saiu com as ${linhas.toLocaleString('pt-BR')} empresas mais recentes.`,
          'Use os filtros para baixar as demais em partes.',
        )
      else avisar.sucesso('Planilha baixada.')
    } catch {
      avisar.erro('Não conseguimos gerar a planilha.', 'Confira sua internet e tente de novo.')
    } finally {
      setGerando(false)
    }
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn('shrink-0', className)}
      carregando={gerando && 'Gerando…'}
      onClick={exportar}
    >
      <DownloadIcon aria-hidden="true" />
      Exportar planilha
    </Button>
  )
}
