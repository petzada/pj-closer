'use client'

// A lista dos clientes atuais (`design/telas/clientes-atuais.html`, quadros 05 a 07): busca por
// nome, CNPJ ou telefone, remoção confirmada na própria linha e "Ver mais". "Importar planilha"
// abre o passo a passo da importação (quadros 01 a 04, 08 e 09) na mesma tela.
import { useEffect, useRef, useState } from 'react'
import { UsersIcon } from 'lucide-react'
import { formatarCnpj } from '@shared/conta/cnpj'
import { formatarTelefone } from '@shared/places/telefone'
import type {
  ClienteAtualNaLista,
  ListaDeClientesAtuais,
} from '@/app/api/importacao/clientes-atuais/tratadores'
import { mensagemDoErro, pedir } from '@/app/(app)/buscar/pedir'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { EstadoVazio } from '@/components/base/estados'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ImportarClientes } from './importar-clientes'

const ROTA = '/api/importacao/clientes-atuais'
const milhar = (numero: number) => numero.toLocaleString('pt-BR')
const dia = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' })

function detalhe({ cnpj, telefone }: ClienteAtualNaLista): string {
  return [cnpj ? formatarCnpj(cnpj) : null, telefone ? formatarTelefone(telefone) : null]
    .filter(Boolean)
    .join(' · ')
}

function LinhaDoCliente({
  cliente,
  aoRemover,
}: {
  cliente: ClienteAtualNaLista
  aoRemover: (cliente: ClienteAtualNaLista) => Promise<void>
}) {
  const [confirmando, setConfirmando] = useState(false)
  const [removendo, setRemovendo] = useState(false)
  const [falha, setFalha] = useState<string | null>(null)

  async function remover() {
    setRemovendo(true)
    setFalha(null)
    try {
      await aoRemover(cliente)
    } catch (erro) {
      setFalha(mensagemDoErro(erro))
      setRemovendo(false)
    }
  }

  return (
    <li className="grid gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{cliente.nome}</p>
          {detalhe(cliente) ? (
            <p className="text-muted-foreground truncate">{detalhe(cliente)}</p>
          ) : null}
        </div>
        <span className="text-muted-foreground shrink-0">{dia.format(cliente.criadoEm)}</span>
        {confirmando ? null : (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Remover ${cliente.nome}`}
            onClick={() => setConfirmando(true)}
          >
            Remover
          </Button>
        )}
      </div>
      {confirmando ? (
        <div
          role="alertdialog"
          aria-label={`Remover ${cliente.nome}`}
          className="bg-pedra flex flex-col gap-3 rounded-lg p-3.5 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="leading-snug">
            <strong>Remover a {cliente.nome}?</strong> Ela volta a poder ser abordada pelos seus
            agentes.
          </p>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" carregando={removendo && 'Removendo…'} onClick={() => void remover()}>
              Remover
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={removendo}
              onClick={() => setConfirmando(false)}
            >
              Manter
            </Button>
          </div>
          {falha ? (
            <p role="alert" className="text-destructive font-medium">
              {falha}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

export function TelaDosClientesAtuais({ inicial }: { inicial: ListaDeClientesAtuais }) {
  const [lista, setLista] = useState(inicial)
  const [busca, setBusca] = useState('')
  const [carregando, setCarregando] = useState(false)
  const [falha, setFalha] = useState<string | null>(null)
  const [importando, setImportando] = useState(false)
  const primeira = useRef(true)
  // Só a resposta do último pedido vale: a busca anterior que chega depois é descartada.
  const ultimoPedido = useRef(0)

  async function carregar(texto: string, inicio: number) {
    const numero = ++ultimoPedido.current
    setCarregando(true)
    setFalha(null)
    try {
      const parametros = new URLSearchParams({ busca: texto, inicio: String(inicio) })
      const nova = await pedir<ListaDeClientesAtuais>(`${ROTA}?${parametros}`)
      if (numero !== ultimoPedido.current) return
      setLista((atual) =>
        inicio === 0 ? nova : { ...nova, clientes: [...atual.clientes, ...nova.clientes] },
      )
    } catch (erro) {
      if (numero === ultimoPedido.current) setFalha(mensagemDoErro(erro))
    } finally {
      if (numero === ultimoPedido.current) setCarregando(false)
    }
  }

  // A busca espera a pessoa parar de digitar.
  useEffect(() => {
    if (primeira.current) {
      primeira.current = false
      return
    }
    const espera = setTimeout(() => void carregar(busca, 0), 300)
    return () => clearTimeout(espera)
  }, [busca])

  async function remover(cliente: ClienteAtualNaLista) {
    await pedir(ROTA, { metodo: 'DELETE', corpo: { id: cliente.id } })
    setLista((atual) => ({
      ...atual,
      clientes: atual.clientes.filter((c) => c.id !== cliente.id),
      total: atual.total - 1,
      achados: atual.achados - 1,
    }))
  }

  if (importando) {
    return (
      <ImportarClientes
        aoSair={() => setImportando(false)}
        aoVerLista={() => {
          setImportando(false)
          setBusca('')
          void carregar('', 0)
        }}
      />
    )
  }

  const importar = () => <Button onClick={() => setImportando(true)}>Importar planilha</Button>

  if (lista.total === 0 && !busca) {
    return (
      <div className="grid gap-4">
        <h1>Clientes atuais</h1>
        <div className={cardVariants()}>
          <EstadoVazio
            icone={UsersIcon}
            titulo="Nenhum cliente importado"
            descricao="Suba a planilha dos clientes que você já tem. Eles aparecem aqui e nunca são abordados."
            acao={importar()}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1>Clientes atuais</h1>
          <Badge>{milhar(lista.total)}</Badge>
        </div>
        {importar()}
      </header>

      <div className="grid max-w-sm gap-1.5">
        <Label htmlFor="busca-de-cliente">Buscar cliente</Label>
        <Input
          id="busca-de-cliente"
          type="search"
          value={busca}
          placeholder="Nome, CNPJ ou telefone"
          onChange={(evento) => setBusca(evento.target.value)}
        />
      </div>

      {falha ? (
        <AvisoFixo tom="perigo" titulo="Não conseguimos carregar a lista">
          {falha}
        </AvisoFixo>
      ) : null}

      {lista.clientes.length === 0 ? (
        <div className={cardVariants()}>
          <EstadoVazio icone={UsersIcon} titulo="Nenhum cliente com esse nome, CNPJ ou telefone." />
        </div>
      ) : (
        <div className={cardVariants()} aria-busy={carregando || undefined}>
          <ul className="divide-border grid divide-y">
            {lista.clientes.map((cliente) => (
              <LinhaDoCliente key={cliente.id} cliente={cliente} aoRemover={remover} />
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground" role="status">
          {busca.trim()
            ? `${milhar(lista.achados)} de ${milhar(lista.total)} com "${busca.trim()}".`
            : `Quem está aqui nunca é abordado. Mostrando ${milhar(lista.clientes.length)} de ${milhar(lista.total)}.`}
        </p>
        {lista.temMais ? (
          <Button
            variant="ghost"
            size="sm"
            carregando={carregando && 'Carregando…'}
            onClick={() => void carregar(busca, lista.clientes.length)}
          >
            Ver mais
          </Button>
        ) : null}
      </div>
    </div>
  )
}
