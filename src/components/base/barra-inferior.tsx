'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { EllipsisIcon, LoaderCircleIcon, LogOutIcon } from 'lucide-react'

import { useSair } from '@/components/base/hooks/use-sair'
import { SituacaoDoNumero, type EstadoDoNumero } from '@/components/base/indicador-do-numero'
import { Fio, LinhaDeLista } from '@/components/base/linha-de-lista'
import { iniciais, type UsuarioDaCasca } from '@/components/base/menu-do-usuario'
import { itemEstaAtivo, itensPrincipais, NAVEGACAO, textoDoSelo } from '@/components/base/navegacao'
import { PontoDoSuporte } from '@/components/base/ponto-do-suporte'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

// Só ícones. O item ativo abre o nome numa pílula petróleo (nome em 14 px, para "Campanhas" e
// "Conversas" caberem em 340 px); os inativos dividem o resto, com 44 px de toque no mínimo.
const CLASSES_DO_ITEM =
  'focus-visible:ring-ring relative flex h-12 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-offset-2'
const INATIVO = 'text-muted-foreground active:bg-muted active:text-foreground w-full min-w-11'
const ATIVO = 'bg-primary min-w-0 gap-1.5 px-3 text-sm font-semibold whitespace-nowrap text-white'

/** O nome do item: à vista no ativo, só para o leitor de tela nos outros. */
function Nome({ ativo, children }: { ativo: boolean; children: string }) {
  return <span className={ativo ? 'truncate' : 'sr-only'}>{children}</span>
}

/** "3 esperam você", para o leitor de tela (o selo mostra só o número). */
function fraseDeQuemEspera(quantidade: number) {
  return quantidade === 1 ? ': 1 espera você' : `: ${quantidade} esperam você`
}

/** Selo de ouro em Conversas: quantas esperam você. Some quando não há nenhuma. */
function SeloDeQuemEspera({ quantidade }: { quantidade: number }) {
  if (quantidade <= 0) return null
  return (
    <span
      aria-hidden="true"
      data-slot="selo-de-quem-espera"
      className="bg-ouro text-ouro-tinta absolute -top-2 -right-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-xs leading-none font-extrabold"
    >
      {textoDoSelo(quantidade)}
    </span>
  )
}

/**
 * Navegação do celular: barra fixa embaixo, ao alcance do polegar, com os quatro destinos do dia
 * a dia e "Mais", que abre a folha com quem é a pessoa, Conta, Número, Suporte e "Sair da conta".
 *
 * Embaixo da barra vai SEMPRE a faixa branca que cobre a área segura do aparelho
 * (`env(safe-area-inset-bottom)`): sem ela, a barra de navegação do Safari sobe e desce e a tela
 * pisca. É pedido do dono (DESIGN.md, 05/12/2026): não tire nem troque por `padding` transparente.
 *
 * Some no celular com o teclado aberto e enquanto a página tiver qualquer elemento com o atributo
 * `data-tela-cheia`: a tela que precisa do fundo inteiro (o rodapé das etapas de busca, uma
 * conversa aberta) marca um elemento seu com ele, sem falar com a barra.
 */
export function BarraInferior({
  usuario,
  estadoDoNumero,
  esperamVoce = 0,
}: {
  usuario: UsuarioDaCasca
  estadoDoNumero: EstadoDoNumero | null
  /** Quantas conversas esperam a resposta do usuário (o selo de ouro em Conversas). */
  esperamVoce?: number
}) {
  const caminho = usePathname()
  const principais = itensPrincipais()
  const demais = NAVEGACAO.filter((item) => !item.principal)
  const [maisAberto, setMaisAberto] = useState(false)
  const maisAtivo = demais.some((item) => itemEstaAtivo(item, caminho))

  return (
    <>
      <div
        data-slot="barra-inferior"
        className="teclado-aberto:hidden fixed inset-x-0 bottom-0 z-30 lg:hidden [body:has([data-tela-cheia])_&]:hidden"
      >
        <nav aria-label="Principal" className="bg-card border-t">
          <ul className="mx-auto flex max-w-xl items-center gap-1 p-2">
            {principais.map((item) => {
              const ativo = itemEstaAtivo(item, caminho)
              const Icone = item.icone
              return (
                <li key={item.href} className={ativo ? 'min-w-0' : 'min-w-11 flex-1'}>
                  <Link
                    href={item.href}
                    aria-current={ativo ? 'page' : undefined}
                    className={cn(CLASSES_DO_ITEM, ativo ? ATIVO : INATIVO)}
                  >
                    <span className="relative shrink-0">
                      <Icone aria-hidden="true" className="size-6" />
                      {item.href === '/conversas' ? (
                        <SeloDeQuemEspera quantidade={esperamVoce} />
                      ) : null}
                    </span>
                    <Nome ativo={ativo}>{item.rotulo}</Nome>
                    {item.href === '/conversas' && esperamVoce > 0 ? (
                      <span className="sr-only">{fraseDeQuemEspera(esperamVoce)}</span>
                    ) : null}
                  </Link>
                </li>
              )
            })}
            <li className={maisAtivo ? 'min-w-0' : 'min-w-11 flex-1'}>
              <button
                type="button"
                onClick={() => setMaisAberto(true)}
                aria-haspopup="dialog"
                aria-expanded={maisAberto}
                className={cn(CLASSES_DO_ITEM, maisAtivo ? ATIVO : INATIVO)}
              >
                <Nome ativo={maisAtivo}>Mais</Nome>
                <span className="relative order-first shrink-0">
                  <EllipsisIcon aria-hidden="true" className="size-6" />
                  <PontoDoSuporte
                    prefixo=": "
                    className="border-card absolute -top-1 -right-1.5 box-content border-2"
                  />
                </span>
              </button>
            </li>
          </ul>
        </nav>
        {/* A faixa branca da área segura. Não remover (veja o comentário do componente). */}
        <div
          aria-hidden="true"
          data-slot="faixa-da-area-segura"
          className="bg-card h-[env(safe-area-inset-bottom)]"
        />
      </div>

      <FolhaMais
        aberta={maisAberto}
        aoMudar={setMaisAberto}
        usuario={usuario}
        estadoDoNumero={estadoDoNumero}
      />
    </>
  )
}

/** A folha "Mais": quem é a pessoa, Conta, Número, Suporte e "Sair da conta". */
function FolhaMais({
  aberta,
  aoMudar,
  usuario,
  estadoDoNumero,
}: {
  aberta: boolean
  aoMudar: (aberta: boolean) => void
  usuario: UsuarioDaCasca
  estadoDoNumero: EstadoDoNumero | null
}) {
  const caminho = usePathname()
  const demais = NAVEGACAO.filter((item) => !item.principal)
  const { sair, saindo } = useSair()
  return (
    <Sheet open={aberta} onOpenChange={aoMudar}>
      {/* Se ainda assim não couber (tela muito baixa, letra grande), a folha rola, com a barra à vista. */}
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="max-h-dvh gap-0 overflow-y-auto px-2"
      >
        <SheetTitle className="sr-only">Mais</SheetTitle>
        {/* Só para quem navega pelo teclado ou pelo leitor de tela: os outros arrastam ou tocam fora. */}
        <button
          type="button"
          onClick={() => aoMudar(false)}
          className="bg-primary text-primary-foreground sr-only z-10 rounded-full px-4 py-2 font-semibold focus-visible:not-sr-only focus-visible:absolute focus-visible:top-2 focus-visible:right-3"
        >
          Fechar
        </button>
        <div className="flex items-center gap-3 px-3 pt-5 pb-3.5">
          <Avatar>
            {usuario.imagem ? (
              <AvatarImage src={usuario.imagem} alt="" referrerPolicy="no-referrer" />
            ) : null}
            <AvatarFallback>{iniciais(usuario.nome)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate text-[1.0625rem] leading-snug font-bold">{usuario.nome}</p>
            <p className="text-muted-foreground truncate">{usuario.email}</p>
          </div>
        </div>
        <ul>
          {demais.map((item) => (
            <li key={item.href}>
              <LinhaDeLista
                href={item.href}
                icone={item.icone}
                titulo={item.rotulo}
                estado={
                  item.href === '/numero' ? (
                    <SituacaoDoNumero estado={estadoDoNumero} prefixo=": " />
                  ) : item.href === '/ajuda' ? (
                    <PontoDoSuporte prefixo=": " />
                  ) : undefined
                }
                aria-current={itemEstaAtivo(item, caminho) ? 'page' : undefined}
                onClick={() => aoMudar(false)}
              />
            </li>
          ))}
        </ul>
        <Fio afastado />
        <LinhaDeLista
          icone={saindo ? Girador : LogOutIcon}
          titulo="Sair da conta"
          perigo
          onClick={sair}
          disabled={saindo}
          aria-busy={saindo || undefined}
          className="mb-3"
        />
      </SheetContent>
    </Sheet>
  )
}

function Girador({ className }: { className?: string }) {
  return <LoaderCircleIcon aria-hidden="true" className={cn(className, 'animate-spin')} />
}
