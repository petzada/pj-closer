// Clientes atuais (RF13; mockup aprovado em `design/telas/clientes-atuais.html`): a gestora sobe a
// planilha dos clientes que já tem, e eles nunca são abordados. Só o gestor (o padrão da guarda).
import { paginaDeClientesAtuais } from '@shared/db/repos/base/clientes-atuais'
import { Pagina } from '@/components/base/pagina'
import { exigirContaPronta } from '@/lib/sessao'
import { AbasDaBusca } from '../abas-da-busca'
import { TelaDosClientesAtuais } from './tela-dos-clientes-atuais'

export const metadata = { title: 'Clientes atuais' }

export default async function ClientesAtuais() {
  const { contaId, ambiente } = await exigirContaPronta({
    assinatura: 'qualquer',
    voltar: '/buscar/clientes-atuais',
  })
  const { clientes, total, achados } = await paginaDeClientesAtuais(ambiente.DB, contaId)
  return (
    <Pagina largura="estreita">
      <AbasDaBusca atual="/buscar/clientes-atuais" />
      <TelaDosClientesAtuais
        inicial={{
          clientes: clientes.map(({ id, nome, cnpj, telefone, criadoEm }) => ({
            id,
            nome,
            cnpj,
            telefone,
            criadoEm,
          })),
          total,
          achados,
          temMais: clientes.length < achados,
        }}
      />
    </Pagina>
  )
}
