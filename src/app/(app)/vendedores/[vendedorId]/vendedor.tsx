'use client'

// O miolo da página do vendedor (prancha 05): as linhas de nome, oferta, estilos, dias e horário e
// número, cada uma abrindo a sua folha (as mesmas da Conta de antes, agora nas rotas deste
// vendedor), e a cobrança embaixo. A faixa do vendedor com problema vai em cima.
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  CalendarClockIcon,
  MessageCircleMoreIcon,
  MessagesSquareIcon,
  PencilIcon,
  SmartphoneIcon,
  UserIcon,
} from 'lucide-react'
import { z } from 'zod'

import { Dado, Folha, AcoesDaFolha } from '@/app/(app)/conta/folha'
import {
  FormularioDoHorario,
  FormularioDoPerfil,
  FormularioDosEstilos,
  type OfertaEAvisosIniciais,
} from '@/app/(app)/conta/formularios'
import { ErroDoPedido, mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { diasCurtos } from '@/app/(app)/conta/secoes'
import { formatarTelefone } from '@/app/api/numero/_lib/textos'
import { avisar } from '@/components/base/aviso'
import {
  BotaoDeEnviar,
  CampoDeTexto,
  Formulario,
  useFormulario,
} from '@/components/base/formulario'
import { Fio, LinhaDeLista } from '@/components/base/linha-de-lista'
import { CabecalhoDePagina, Secao } from '@/components/base/pagina'
import { SeloDoVendedor } from '@/components/base/seletor-de-vendedor'
import { cardVariants } from '@/components/ui/card'
import { caminhoDoNumero, seloDoVendedor, type VendedorNaTela } from '@/lib/vendedores'
import { ESTILOS_DE_ABORDAGEM } from '@shared/agente/estilos'
import { formatarReais } from '@shared/agente/regras'
import { CobrancaDoVendedor } from '../cobranca'
import { FaixaDoVendedor } from '../faixa-do-vendedor'
import { caminhoDoTeste } from './testar/regras'

const FOLHAS = ['nome', 'oferta', 'estilos', 'horario'] as const
type FolhaAberta = (typeof FOLHAS)[number]

/** O mesmo limite da rota (`TAMANHO_DO_NOME`). */
const TAMANHO_DO_NOME = 30

const esquemaDoNome = z.object({
  nome: z
    .string()
    .trim()
    .min(1, 'Dê um nome ao vendedor.')
    .max(TAMANHO_DO_NOME, `Use até ${TAMANHO_DO_NOME} letras.`),
})

/** O estado à direita da linha, cortado com reticências quando não cabe. */
function Curto({ children }: { children: string }) {
  return <span className="block max-w-28 truncate sm:max-w-56">{children}</span>
}

function FormularioDoNome({
  nome,
  base,
  aoFechar,
  aoSalvar,
}: {
  nome: string
  base: string
  aoFechar: () => void
  aoSalvar: (nome: string) => void
}) {
  const formulario = useFormulario(esquemaDoNome, { nome })

  async function salvar(valores: z.output<typeof esquemaDoNome>) {
    try {
      const salvo = await pedir<{ nome: string }>(base, 'PATCH', valores)
      aoSalvar(salvo.nome)
      avisar.sucesso('Nome salvo.')
    } catch (falha) {
      const noCampo = falha instanceof ErroDoPedido ? falha.campos.nome : undefined
      if (noCampo) formulario.setError('nome', { message: noCampo })
      else avisar.erro('Não foi possível salvar o nome.', mensagemDoErro(falha))
    }
  }

  return (
    <Formulario formulario={formulario} aoEnviar={salvar}>
      <CampoDeTexto
        nome="nome"
        rotulo="Nome do vendedor"
        ajuda={`Até ${TAMANHO_DO_NOME} letras. Só você vê: serve para saber de quem é cada conversa e cada campanha.`}
        autoComplete="off"
        maxLength={TAMANHO_DO_NOME}
      />
      <AcoesDaFolha aoFechar={aoFechar}>
        <BotaoDeEnviar enviando="Salvando…">Salvar nome</BotaoDeEnviar>
      </AcoesDaFolha>
    </Formulario>
  )
}

export function PaginaDoVendedor({
  vendedor,
  oferta,
  assinaturaParada = false,
}: {
  vendedor: VendedorNaTela
  /** O perfil, os estilos e o horário deste vendedor, lidos no servidor. */
  oferta: OfertaEAvisosIniciais
  /** A assinatura venceu: a faixa da casca já diz; a deste vendedor não repete. */
  assinaturaParada?: boolean
}) {
  const roteador = useRouter()
  const base = `/api/vendedores/${vendedor.id}`
  const [nome, setNome] = useState(vendedor.nome)
  const [dados, setDados] = useState(oferta)
  const [aberta, setAberta] = useState<FolhaAberta | null>(null)
  const fechar = () => setAberta(null)

  // `/vendedores/<id>#oferta` (a janela de cancelamento, a Conta de antes) abre a folha.
  useEffect(() => {
    const peloEndereco = () => {
      const secao = window.location.hash.slice(1)
      if ((FOLHAS as readonly string[]).includes(secao)) setAberta(secao as FolhaAberta)
    }
    // Fora do corpo do efeito: a folha sobe depois da primeira pintura da tela.
    const espera = window.setTimeout(peloEndereco, 0)
    window.addEventListener('hashchange', peloEndereco)
    return () => {
      window.clearTimeout(espera)
      window.removeEventListener('hashchange', peloEndereco)
    }
  }, [])

  const atual = { ...vendedor, nome }
  const nomeNaConversa = dados.respostas.apresentacao || dados.nomeDeApresentacao || 'você'
  const estilos = dados.estilos.length
  const selo = seloDoVendedor(atual, assinaturaParada)

  return (
    <>
      {assinaturaParada ? null : (
        <FaixaDoVendedor vendedor={atual} colada={false} className="mb-4" />
      )}
      <CabecalhoDePagina
        titulo={<span className="wrap-anywhere">{nome}</span>}
        descricao={<SeloDoVendedor vendedor={atual} assinaturaParada={assinaturaParada} />}
        voltar={{ href: '/conta', rotulo: 'Conta' }}
      />

      {/* As linhas avançam 12 px para os lados: o ícone alinha com a margem da tela. */}
      <div className="-mx-3">
        <LinhaDeLista
          icone={PencilIcon}
          titulo="Nome"
          estado={<Curto>{nome}</Curto>}
          aria-haspopup="dialog"
          onClick={() => setAberta('nome')}
        />
        <Fio />
        <LinhaDeLista
          icone={UserIcon}
          titulo="Oferta"
          estado={dados.respostas.oferta ? <Curto>{dados.respostas.oferta}</Curto> : undefined}
          aria-haspopup="dialog"
          onClick={() => setAberta('oferta')}
        />
        <Fio />
        <LinhaDeLista
          icone={MessagesSquareIcon}
          titulo="Estilos de abordagem"
          estado={
            estilos === 1 ? (
              ESTILOS_DE_ABORDAGEM[dados.estilos[0]].nome
            ) : estilos > 1 ? (
              // Em tela de 360 px só cabe o número; o leitor de tela ouve "2 estilos".
              <>
                {estilos}
                <span className="max-[389px]:sr-only"> estilos</span>
              </>
            ) : undefined
          }
          aria-haspopup="dialog"
          onClick={() => setAberta('estilos')}
        />
        <Fio />
        <LinhaDeLista
          icone={CalendarClockIcon}
          titulo="Dias e horário"
          estado={diasCurtos(dados.janela) || undefined}
          aria-haspopup="dialog"
          onClick={() => setAberta('horario')}
        />
        <Fio />
        <LinhaDeLista
          icone={SmartphoneIcon}
          titulo="Número"
          estado={
            <Curto>
              {vendedor.telefone && vendedor.numero !== null
                ? `${selo.palavra} · ${formatarTelefone(vendedor.telefone)}`
                : selo.palavra}
            </Curto>
          }
          href={caminhoDoNumero(vendedor)}
        />
        <Fio />
        <LinhaDeLista
          icone={MessageCircleMoreIcon}
          titulo="Testar meu vendedor"
          href={caminhoDoTeste(vendedor.id)}
        />
      </div>

      <Secao titulo="Cobrança" className="mt-6">
        <div
          id="cobranca"
          className={cardVariants({ variante: 'plano', className: 'scroll-mt-20' })}
        >
          {vendedor.papel === 'principal' ? (
            <>
              <p className="font-semibold">Vem com a assinatura</p>
              <p className="text-muted-foreground mt-1">
                O vendedor principal não tem cobrança à parte e não pode ser removido.
              </p>
            </>
          ) : (
            <CobrancaDoVendedor vendedor={atual} />
          )}
        </div>
      </Secao>

      <Folha
        aberta={aberta === 'nome'}
        aoFechar={fechar}
        titulo="Nome do vendedor"
        descricao="Aparece no seletor, nas campanhas e na etiqueta das conversas. As empresas não veem."
      >
        <FormularioDoNome
          nome={nome}
          base={base}
          aoFechar={fechar}
          aoSalvar={(novo) => {
            setNome(novo)
            fechar()
            // A pílula e a folha "Seus vendedores" vêm do servidor.
            roteador.refresh()
          }}
        />
      </Folha>

      <Folha
        aberta={aberta === 'oferta'}
        aoFechar={fechar}
        titulo="Oferta"
        descricao="O perfil de venda deste vendedor: o que o PJ Closer sabe sobre o que ele vende. Ele não diz nada além disso."
      >
        <dl className="grid gap-4 sm:grid-cols-2">
          <Dado nome="Preço a partir de">
            {dados.precoAPartirDeCentavos === null
              ? 'Não informado'
              : formatarReais(dados.precoAPartirDeCentavos)}
          </Dado>
          <Dado nome="Portfólio">
            {dados.portfolioUrl ? (
              <span className="break-all">{dados.portfolioUrl}</span>
            ) : (
              'Sem link'
            )}
          </Dado>
        </dl>
        <div className="border-t pt-4">
          <FormularioDoPerfil
            dados={dados}
            base={base}
            aoFechar={fechar}
            aoSalvar={(nova) => {
              setDados((atuais) => ({
                ...atuais,
                ...nova,
                nomeDeApresentacao: nova.respostas.apresentacao ?? atuais.nomeDeApresentacao,
              }))
              fechar()
            }}
          />
        </div>
      </Folha>

      <Folha
        aberta={aberta === 'estilos'}
        aoFechar={fechar}
        titulo="Estilos de abordagem"
        descricao="Os jeitos de puxar conversa que você pode escolher ao criar uma campanha deste vendedor."
      >
        <FormularioDosEstilos
          estilos={dados.estilos}
          nome={nomeNaConversa}
          trilha={dados.trilha ?? null}
          base={base}
          aoFechar={fechar}
          aoSalvar={(novos) => {
            setDados((atuais) => ({ ...atuais, estilos: novos }))
            fechar()
          }}
        />
      </Folha>

      <Folha
        aberta={aberta === 'horario'}
        aoFechar={fechar}
        titulo="Dias e horário"
        descricao="Quando este vendedor pode puxar conversa com empresas novas. Cada vendedor tem o seu."
      >
        <FormularioDoHorario
          janela={dados.janela}
          base={base}
          aoFechar={fechar}
          aoSalvar={(janela) => {
            setDados((atuais) => ({ ...atuais, janela }))
            fechar()
          }}
        />
      </Folha>
    </>
  )
}
