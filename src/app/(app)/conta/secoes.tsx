'use client'

// O miolo da tela Conta (DESIGN.md, 05/12: "Conta completa"; decisões, seção 16): quem é a pessoa,
// a assinatura, os vendedores com a cobrança de cada um, os avisos, "Sair da conta" e a indicação em
// bloco de ouro. Oferta, estilos e horário são de cada vendedor e ficam na página dele. Das
// melhorias do feedback (temas 3, 5 e 11): o medidor "O que seu vendedor sabe" com a folha do
// ensino, a lista "Não soube responder" e, no fim, "Excluir minha conta".
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  BellIcon,
  ChevronRightIcon,
  CreditCardIcon,
  LogOutIcon,
  MessageCircleMoreIcon,
  MessageCircleQuestionIcon,
  PlusIcon,
} from 'lucide-react'

import { useSair } from '@/components/base/hooks/use-sair'
import { Fio, LinhaDeLista } from '@/components/base/linha-de-lista'
import { iniciais, type UsuarioDaCasca } from '@/components/base/menu-do-usuario'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import type { MedidorDoVendedor } from '@shared/agente/ensino'
import type { JanelaDeEnvio } from '@shared/contratos/conta'
import type { JanelaDeCancelamento } from '@/app/api/assinatura/_lib/permanencia'
import type { AssinaturaNaTela, PagamentoNaTela } from '@/app/api/assinatura/_lib/visao'
import { Assinatura, situacaoCurta } from './assinatura'
import { EnsinoDoVendedor } from './ensino'
import { atalhoDoMedidor, quantasPerguntas, type CampoDoEnsino } from './ensino-regras'
import { ExcluirConta } from './excluir-conta'
import { Dado, Folha } from './folha'
import { FormularioDosAvisos } from './formularios'
import { EVENTO_DE_ABRIR_SECAO, ehSecaoDaConta, type SecaoDaConta } from './link-da-conta'
import { MedidorDoQueOVendedorSabe } from './medidor'
import { NaoSoubeResponder } from './nao-soube-responder'
import { formatarTelefone } from '@/app/api/numero/_lib/textos'
import { LetraDoVendedor, SeloDoVendedor } from '@/components/base/seletor-de-vendedor'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'
import {
  caminhoDoVendedor,
  PRECO_DO_VENDEDOR,
  ROTA_DE_CONTRATAR,
  type OfertaDeVendedor,
  type VendedorNaTela,
} from '@/lib/vendedores'
import { CobrancaDoVendedor } from '../vendedores/cobranca'
import { caminhoDoTeste } from '../vendedores/[vendedorId]/testar/regras'

const DIAS_CURTOS: Record<number, string> = {
  0: 'dom',
  1: 'seg',
  2: 'ter',
  3: 'qua',
  4: 'qui',
  5: 'sex',
  6: 'sáb',
  7: 'dom',
}

/** Os dias de envio em poucas letras, para a direita da linha: "Seg a sex", "Seg, qua e sex". */
export function diasCurtos(janela: JanelaDeEnvio): string {
  const dias = [...janela.dias].sort((a, b) => a - b)
  const nome = (dia: number) => DIAS_CURTOS[dia] ?? ''
  const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1)
  if (dias.length === 0) return ''
  if (dias.length === 1) return maiuscula(nome(dias[0]))
  const seguidos = dias.every((dia, i) => i === 0 || dia === dias[i - 1] + 1)
  if (seguidos && dias.length > 2)
    return maiuscula(`${nome(dias[0])} a ${nome(dias[dias.length - 1])}`)
  if (dias.length <= 3) {
    return maiuscula(`${dias.slice(0, -1).map(nome).join(', ')} e ${nome(dias[dias.length - 1])}`)
  }
  return `${dias.length} dias`
}

/** O estado à direita da linha, cortado com reticências quando não cabe. */
function Curto({ children }: { children: string }) {
  return <span className="block max-w-28 truncate sm:max-w-56">{children}</span>
}

/** O que a seção de avisos precisa: o WhatsApp pessoal e a janela do principal (vai junto na rota). */
export interface AvisosDaConta {
  whatsappPessoal: string | null
  janela: JanelaDeEnvio
}

/** Os vendedores da conta, com a cobrança de cada um, e o convite a contratar. */
export interface VendedoresDaConta {
  lista: VendedorNaTela[]
  /** `null`: nada oferece a compra (chave de lançamento desligada). */
  oferta: OfertaDeVendedor | null
  assinaturaParada: boolean
}

/** Um vendedor na Conta: quem é, como está e o que paga, com remover e desfazer no lugar. */
function VendedorNaConta({
  vendedor,
  assinaturaParada,
}: {
  vendedor: VendedorNaTela
  assinaturaParada: boolean
}) {
  return (
    <li className={cardVariants({ espaco: 'nenhum' })}>
      <Link
        href={caminhoDoVendedor(vendedor)}
        className="hover:bg-muted active:bg-muted focus-visible:ring-ring flex min-h-15 items-center gap-3 rounded-xl px-4 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset"
      >
        <LetraDoVendedor nome={vendedor.nome} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{vendedor.nome}</span>
          <SeloDoVendedor vendedor={vendedor} assinaturaParada={assinaturaParada} />
        </span>
        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
      </Link>
      <div className="border-t px-4 py-3">
        {vendedor.papel === 'principal' ? (
          <p className="text-muted-foreground">Vem com a assinatura</p>
        ) : (
          <CobrancaDoVendedor vendedor={vendedor} />
        )}
      </div>
    </li>
  )
}

/** O que o vendedor da tela sabe: o medidor e quantas perguntas ele não soube responder. */
export interface EnsinoDaConta {
  vendedor: { id: string; nome: string }
  /** A conta tem mais de um vendedor: as telas dizem de quem é o ensino. */
  varios: boolean
  medidor: MedidorDoVendedor
  perguntasAbertas: number
}

function ConviteAContratar({ oferta }: { oferta: OfertaDeVendedor | null }) {
  if (!oferta) return null
  if (oferta.tipo === 'teto') {
    return <p className="text-muted-foreground">Você tem os 3 vendedores que cabem em uma conta.</p>
  }
  if (oferta.tipo === 'assinatura') {
    return (
      <p className="text-muted-foreground">
        Para contratar outro vendedor, a assinatura precisa estar em dia.{' '}
        <Link href={ROTA_DE_ASSINATURA} className="text-foreground font-semibold underline">
          Pagar a assinatura
        </Link>
      </p>
    )
  }
  return (
    <Link
      href={ROTA_DE_CONTRATAR}
      className="hover:bg-muted active:bg-muted focus-visible:ring-ring flex min-h-15 items-center gap-3 rounded-xl border border-dashed px-4 py-2.5 outline-none focus-visible:ring-2"
    >
      <span
        aria-hidden="true"
        className="grid size-10 shrink-0 place-items-center rounded-full border border-dashed"
      >
        <PlusIcon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Contratar mais um vendedor</span>
        <span className="text-muted-foreground block">
          {PRECO_DO_VENDEDOR}/mês ·{' '}
          {oferta.vagasLivres === 1 ? '1 vaga livre' : `${oferta.vagasLivres} vagas livres`}
        </span>
      </span>
      <ChevronRightIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
    </Link>
  )
}

export function SecoesDaConta({
  usuario,
  avisos,
  vendedores,
  assinatura,
  historico,
  janela = null,
  adicionaisEmVigor = 0,
  ensino = null,
  podeExcluirConta = false,
}: {
  usuario: UsuarioDaCasca
  avisos: AvisosDaConta
  vendedores: VendedoresDaConta
  assinatura: AssinaturaNaTela
  historico: PagamentoNaTela[]
  /** Números da conta e oferta de permanência para a janela de cancelamento. */
  janela?: JanelaDeCancelamento | null
  /** Vendedores adicionais em vigor: o cancelamento do anual avisa que eles param junto. */
  adicionaisEmVigor?: number
  /** `null`: a leitura falhou; a Conta aparece sem o bloco do ensino. */
  ensino?: EnsinoDaConta | null
  /** Falso na conta do fundador: ela não sai por aqui. */
  podeExcluirConta?: boolean
}) {
  const roteador = useRouter()
  const [whatsappPessoal, setWhatsappPessoal] = useState(avisos.whatsappPessoal)
  const [assinaturaAtual, setAssinaturaAtual] = useState(assinatura)
  const [aberta, setAberta] = useState<SecaoDaConta | null>(null)
  const [medidor, setMedidor] = useState(ensino?.medidor ?? null)
  const [perguntasAbertas, setPerguntasAbertas] = useState(ensino?.perguntasAbertas ?? 0)
  // O campo que a folha do ensino abre em foco (atalho do medidor); `null`: abre no topo.
  const [foco, setFoco] = useState<CampoDoEnsino | null>(null)
  const [excluindo, setExcluindo] = useState(false)
  const { sair, saindo } = useSair()
  const fechar = () => setAberta(null)
  const abrirEnsino = (campo: CampoDoEnsino | null) => {
    setFoco(campo)
    setAberta('ensino')
  }
  const temEnsino = ensino !== null
  const vendedorDoEnsino = ensino?.vendedor.id ?? null
  // Quem chega pelo atalho (Início, `/conta#ensino`) cai no campo que falta.
  const campoQueFalta =
    medidor && vendedorDoEnsino ? (atalhoDoMedidor(medidor, vendedorDoEnsino)?.campo ?? null) : null
  // Em referência: o medidor muda ao salvar, e isso não pode reabrir a folha pelo endereço.
  const campoDoAtalho = useRef(campoQueFalta)
  useEffect(() => {
    campoDoAtalho.current = campoQueFalta
  }, [campoQueFalta])
  const principal = vendedores.lista.find((v) => v.papel === 'principal') ?? null

  // `/conta#assinatura` (faixa do topo, `/assinar`, e-mails) abre a folha daquela seção.
  useEffect(() => {
    const abrir = (secao: unknown) => {
      if (!ehSecaoDaConta(secao)) return
      // A oferta e os estilos são do vendedor: os endereços de antes levam à página do principal.
      if (secao === 'oferta' || secao === 'estilos') {
        if (principal) roteador.replace(`${caminhoDoVendedor(principal)}#${secao}`)
        return
      }
      if ((secao === 'ensino' || secao === 'nao-soube-responder') && !temEnsino) return
      if (secao === 'excluir' && !podeExcluirConta) return
      if (secao === 'ensino') setFoco(campoDoAtalho.current)
      setAberta(secao)
    }
    const peloEndereco = () => abrir(window.location.hash.slice(1))
    const peloEvento = (evento: Event) => abrir((evento as CustomEvent<unknown>).detail)
    // Fora do corpo do efeito: a folha sobe depois da primeira pintura da tela.
    const espera = window.setTimeout(peloEndereco, 0)
    window.addEventListener('hashchange', peloEndereco)
    window.addEventListener(EVENTO_DE_ABRIR_SECAO, peloEvento)
    return () => {
      window.clearTimeout(espera)
      window.removeEventListener('hashchange', peloEndereco)
      window.removeEventListener(EVENTO_DE_ABRIR_SECAO, peloEvento)
    }
  }, [temEnsino, podeExcluirConta, principal, roteador])

  const estadoDaAssinatura = situacaoCurta(assinaturaAtual)
  const estadoDoAnual = estadoDaAssinatura.startsWith('Anual ·') ? estadoDaAssinatura : null

  return (
    <>
      <div className="flex items-center gap-3 pb-3.5">
        <Avatar className="size-14">
          {usuario.imagem ? (
            <AvatarImage src={usuario.imagem} alt="" referrerPolicy="no-referrer" />
          ) : null}
          <AvatarFallback className="text-xl">{iniciais(usuario.nome)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="truncate text-[1.0625rem] leading-snug font-bold">{usuario.nome}</p>
          <p className="text-muted-foreground truncate">{usuario.email}</p>
        </div>
      </div>

      {/* As linhas avançam 12 px para os lados: o ícone alinha com a margem da tela. */}
      <div className="-mx-3">
        <LinhaDeLista
          icone={CreditCardIcon}
          // No anual o estado é longo ("Anual · renova em 07/12/2027"): vai embaixo do nome, como
          // no mockup, em vez de à direita (onde não cabe no celular).
          titulo={
            estadoDoAnual ? (
              <>
                Assinatura
                <span className="text-muted-foreground block font-normal">{estadoDoAnual}</span>
              </>
            ) : (
              'Assinatura'
            )
          }
          estado={estadoDoAnual ? undefined : estadoDaAssinatura}
          aria-haspopup="dialog"
          onClick={() => setAberta('assinatura')}
        />
        <Fio />
        <LinhaDeLista
          icone={BellIcon}
          titulo="Avisos"
          estado={whatsappPessoal ? <Curto>{formatarTelefone(whatsappPessoal)}</Curto> : undefined}
          aria-haspopup="dialog"
          onClick={() => setAberta('avisos')}
        />
        <Fio />
        <LinhaDeLista
          icone={LogOutIcon}
          titulo={saindo ? 'Saindo…' : 'Sair da conta'}
          perigo
          disabled={saindo}
          aria-busy={saindo || undefined}
          onClick={() => void sair()}
        />
      </div>

      {ensino && medidor ? (
        <div className="mt-4 grid gap-1.5">
          <MedidorDoQueOVendedorSabe
            medidor={medidor}
            vendedor={ensino.vendedor}
            varios={ensino.varios}
            aoEnsinar={abrirEnsino}
          />
          <div className="-mx-3">
            <LinhaDeLista
              icone={MessageCircleMoreIcon}
              titulo="Testar meu vendedor"
              href={caminhoDoTeste(ensino.vendedor.id)}
            />
            <Fio />
            <LinhaDeLista
              icone={MessageCircleQuestionIcon}
              titulo="Não soube responder"
              estado={
                perguntasAbertas > 0 ? (
                  <Badge variant="contador-ouro">
                    {perguntasAbertas}
                    <span className="sr-only">
                      {perguntasAbertas === 1 ? ' pergunta' : ' perguntas'}
                    </span>
                  </Badge>
                ) : undefined
              }
              aria-haspopup="dialog"
              onClick={() => setAberta('nao-soube-responder')}
            />
          </div>
        </div>
      ) : null}

      <section aria-labelledby="titulo-dos-vendedores" className="mt-5 grid gap-2.5">
        <h2 id="titulo-dos-vendedores">Vendedores e cobranças</h2>
        <ul className="grid gap-2.5">
          {vendedores.lista.map((vendedor) => (
            <VendedorNaConta
              key={vendedor.id}
              vendedor={vendedor}
              assinaturaParada={vendedores.assinaturaParada}
            />
          ))}
        </ul>
        <ConviteAContratar oferta={vendedores.oferta} />
      </section>

      {podeExcluirConta ? (
        // Longe de "Sair da conta" e sem peso: é ação sem volta, não um atalho.
        <div className="mt-6 flex justify-center">
          <Button variant="link-perigo" aria-haspopup="dialog" onClick={() => setAberta('excluir')}>
            Excluir minha conta
          </Button>
        </div>
      ) : null}

      {ensino ? (
        <>
          <Folha
            aberta={aberta === 'ensino'}
            aoFechar={fechar}
            titulo="O que seu vendedor sabe"
            descricao={
              <>
                O PJ Closer usa isto para responder com as suas palavras, em vez de passar a
                conversa para você. Nada aqui é obrigatório.
                {ensino.varios ? (
                  <>
                    {' '}
                    Vale para <strong className="text-foreground">{ensino.vendedor.nome}</strong>.
                  </>
                ) : null}
              </>
            }
          >
            <EnsinoDoVendedor
              vendedorId={ensino.vendedor.id}
              foco={foco}
              aoFechar={fechar}
              aoSalvar={(salvo) => {
                setMedidor(salvo.medidor)
                fechar()
              }}
            />
          </Folha>
          <Folha
            aberta={aberta === 'nao-soube-responder'}
            aoFechar={fechar}
            titulo="Não soube responder"
            descricao={
              <>
                Perguntas que as empresas fizeram e o PJ Closer não soube responder, então passou a
                conversa para você. Ensine a resposta e, da próxima vez, ele responde sozinho.
                {perguntasAbertas > 0 ? ` ${quantasPerguntas(perguntasAbertas)} na lista.` : null}
              </>
            }
          >
            <NaoSoubeResponder
              vendedorId={ensino.vendedor.id}
              aoFechar={fechar}
              aoMudar={setPerguntasAbertas}
              aoEnsinar={setMedidor}
              aoVerPerguntasFrequentes={() => abrirEnsino('perguntasFrequentes')}
            />
          </Folha>
        </>
      ) : null}

      {podeExcluirConta ? (
        <Folha
          aberta={aberta === 'excluir'}
          // Com o pedido em curso a folha não fecha tocando fora.
          aoFechar={excluindo ? () => {} : fechar}
          titulo="Excluir minha conta"
          descricao="Isto apaga a sua conta do PJ Closer para sempre. Não tem como desfazer."
        >
          <ExcluirConta
            aoFechar={fechar}
            aoTrabalhar={setExcluindo}
            aoAbrirAssinatura={() => setAberta('assinatura')}
            aoVerVendedores={() => {
              fechar()
              // Depois de a folha descer: os vendedores e a cobrança de cada um ficam na Conta.
              window.setTimeout(
                () =>
                  document
                    .getElementById('titulo-dos-vendedores')
                    ?.scrollIntoView({ block: 'start' }),
                250,
              )
            }}
          />
        </Folha>
      ) : null}

      <Folha aberta={aberta === 'assinatura'} aoFechar={fechar} titulo="Assinatura" comFechar>
        <Assinatura
          inicial={assinaturaAtual}
          historico={historico}
          janela={janela}
          adicionaisEmVigor={adicionaisEmVigor}
          aoMudar={setAssinaturaAtual}
          aoRevisarOferta={
            principal ? () => roteador.push(`${caminhoDoVendedor(principal)}#oferta`) : undefined
          }
        />
      </Folha>

      <Folha
        aberta={aberta === 'avisos'}
        aoFechar={fechar}
        titulo="Avisos"
        descricao="Onde o PJ Closer chama você quando uma empresa se interessa. Os dias e o horário de envio ficam na página de cada vendedor."
      >
        <dl className="grid gap-4">
          <Dado nome="Onde chegam os avisos">
            <span className="font-normal">
              Aqui no PJ Closer, no e-mail{' '}
              <strong className="wrap-anywhere">{usuario.email}</strong> e no WhatsApp conectado, na
              conversa “Você”.
            </span>
          </Dado>
        </dl>
        <div className="border-t pt-4">
          <FormularioDosAvisos
            whatsappPessoal={whatsappPessoal}
            janela={avisos.janela}
            aoFechar={fechar}
            aoSalvar={(novo) => {
              setWhatsappPessoal(novo)
              fechar()
            }}
          />
        </div>
      </Folha>
    </>
  )
}
