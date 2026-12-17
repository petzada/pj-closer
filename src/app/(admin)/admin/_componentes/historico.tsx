// O histórico das ações do painel (`design/telas/admin-novo.html`, quadro 34): uma linha por ação,
// com quando, o que foi feito, em qual conta (ou número), como estava antes e a justificativa
// quando houve. Serve a Ajustes › Histórico e a aba Histórico da conta.
import Link from 'next/link'
import { TriangleAlertIcon } from 'lucide-react'

import type { AcaoNoHistorico } from '@shared/db/repos/admin/acoes'
import { BLOQUEIO, numero, PAUSA, rotuloDaAcao, telefone } from './formatos'
import { Selo } from './pecas'

const quandoCurto = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

/** "12.345.678/0001-90"; CNPJ fora do formato fica como veio. */
export function cnpjFormatado(cnpj: string): string {
  const partes = /^(\w{2})(\w{3})(\w{3})(\w{4})(\d{2})$/.exec(cnpj)
  return partes ? `${partes[1]}.${partes[2]}.${partes[3]}/${partes[4]}-${partes[5]}` : cnpj
}

export function plural(n: number, um: string, varios: string): string {
  return `${numero(n)} ${n === 1 ? um : varios}`
}

/**
 * Como a conta (ou o número) estava antes da ação; `null` nas ações que não guardam o estado de
 * antes (chaves, promoções, devoluções, marcas da fila…), em vez de "Envios rodando" para todas.
 */
export function estadoAnterior(acao: AcaoNoHistorico): string | null {
  const { detalhe } = acao
  switch (acao.tipo) {
    case 'isentar_conta':
      return detalhe?.assinaturaAnterior ? 'Com reserva ou assinatura antiga' : 'Sem assinatura'
    case 'remover_isencao':
      return 'Isenta'
    case 'apagar_empresa': {
      const conversas = Number(detalhe?.conversas ?? 0)
      const contas = Number(detalhe?.contas ?? 0)
      return `${plural(conversas, 'conversa', 'conversas')} em ${plural(contas, 'conta', 'contas')}`
    }
    case 'marcar_teste':
      return 'Conta comum'
    case 'desmarcar_teste':
      return 'Conta de teste'
    case 'abrir_vagas_de_fundador':
    case 'fechar_vagas_de_fundador': {
      const antes = detalhe?.vagasAntes
      const depois = detalhe?.vagasDepois
      return typeof antes === 'number' && typeof depois === 'number'
        ? `Lote de ${antes} vagas, agora ${depois}`
        : 'Lote de fundador'
    }
    case 'liberar_oferta':
    case 'recusar_oferta': {
      const motivo = detalhe?.motivoAnterior
      return typeof motivo === 'string' && motivo
        ? `Em revisão: ${motivo.length > 120 ? `${motivo.slice(0, 119)}…` : motivo}`
        : 'Em revisão'
    }
  }
  if (acao.tipo === 'remover_bloqueio') {
    const motivo = detalhe?.motivoDoBloqueio
    const rotulo = motivo && motivo in BLOQUEIO ? BLOQUEIO[motivo as keyof typeof BLOQUEIO] : null
    return rotulo ? `Bloqueado: ${rotulo.toLowerCase()}` : 'Bloqueado'
  }
  if (acao.tipo !== 'pausar_envios' && acao.tipo !== 'retomar_envios') return null
  const pausa = detalhe?.pausaAnterior
  if (!pausa) return 'Envios rodando'
  return `Pausado: ${pausa in PAUSA ? PAUSA[pausa as keyof typeof PAUSA] : pausa}`
}

function Alvo({ acao }: { acao: AcaoNoHistorico }) {
  if (acao.telefone) return <>{telefone(acao.telefone)}</>
  if (acao.tipo === 'apagar_empresa' && typeof acao.detalhe?.cnpj === 'string') {
    return <>CNPJ {cnpjFormatado(acao.detalhe.cnpj)}</>
  }
  if (acao.contaAlvo && acao.nomeDaContaAlvo) {
    return (
      <Link
        href={`/admin/contas/${encodeURIComponent(acao.contaAlvo)}`}
        className="underline-offset-2 hover:underline"
      >
        {acao.nomeDaContaAlvo}
      </Link>
    )
  }
  return acao.contaAlvo ? <>Conta apagada</> : null
}

export function ListaDoHistorico({
  acoes,
  vazio,
  semAlvo = false,
}: {
  acoes: AcaoNoHistorico[]
  vazio: string
  /** Na aba da conta, a conta é a mesma em todas as linhas: não repete. */
  semAlvo?: boolean
}) {
  if (acoes.length === 0) return <p className="text-muted-foreground py-6">{vazio}</p>
  return (
    <ul aria-label="Histórico de ações do painel" className="flex flex-col border-t">
      {acoes.map((acao) => {
        const justificativa = acao.detalhe?.justificativa
        const antes = estadoAnterior(acao)
        const recorrenciaAberta =
          acao.tipo === 'reembolsar_conta' && acao.detalhe?.recorrenciaCancelada === false
        return (
          <li
            key={acao.id}
            className="grid gap-x-4 gap-y-0.5 border-b py-[13px] md:grid-cols-[130px_minmax(0,1fr)]"
          >
            <span className="text-muted-foreground whitespace-nowrap">
              {quandoCurto.format(acao.criadoEm).replace(', ', ' · ')}
            </span>
            <div className="min-w-0">
              <p className="font-semibold">
                {rotuloDaAcao(acao.tipo).rotulo}
                {semAlvo ? null : (
                  <>
                    {' '}
                    <span className="font-normal">
                      <Alvo acao={acao} />
                    </span>
                  </>
                )}
              </p>
              <p className="text-muted-foreground break-words">
                {antes ? `Antes: ${antes} · ` : ''}
                {justificativa ? `“${justificativa}” · ` : ''}
                {acao.nomeDoAutor}
              </p>
              {recorrenciaAberta ? (
                <p className="mt-1 flex flex-wrap items-center gap-2">
                  <Selo tom="atencao">
                    <TriangleAlertIcon aria-hidden className="mr-1.5 size-3.5" />
                    Recorrência do Pix não confirmada
                  </Selo>
                  <span className="text-muted-foreground">
                    A Woovi não confirmou o cancelamento da recorrência: cancele no painel da Woovi.
                  </span>
                </p>
              ) : null}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
