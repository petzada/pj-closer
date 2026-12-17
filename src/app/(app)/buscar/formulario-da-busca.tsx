'use client'

// O formulário da busca do Google (RF10), numa tela só: o tipo de empresa, a cidade (ou o CEP), a
// opção "Só empresas sem site" (issue #398) e o botão "Buscar empresas", com a cota do mês
// embaixo. Nada vai ao Google antes do botão: cada busca é uma chamada paga. O botão fica no fluxo
// da página (não é fixo), então o teclado do celular não o cobre, e nenhum campo ganha o foco
// sozinho.
import { z } from 'zod'
import type { Municipio } from '@shared/contratos/receita'
import type { SituacaoDaCota } from '@shared/cotas/busca'
import { CampoDeCidade, type BuscarNaApi } from '@/components/base/busca-em-etapas'
import {
  CampoDeMarcar,
  CampoDeTexto,
  Formulario,
  useFormulario,
} from '@/components/base/formulario'
import { Button } from '@/components/ui/button'
import { IndicadorDaCota } from './cota'
import { cotaDoGanho } from './selecao'

const esquema = z.object({
  nicho: z
    .string()
    .trim()
    .min(2, 'Diga que tipo de empresa você procura.')
    .max(80, 'Use menos palavras no tipo de empresa.'),
  semSite: z.boolean(),
})

export function FormularioDaBusca({
  nicho,
  semSite,
  cidade,
  aoMudarCidade,
  cota,
  travado = false,
  secundario = false,
  aoBuscar,
  buscarNaApi,
}: {
  /** O tipo de empresa com que o campo abre (o da última tentativa ou o da prévia). */
  nicho: string
  /** Opção "Só empresas sem site" com que o formulário abre (a da última busca). */
  semSite: boolean
  cidade: Municipio | null
  aoMudarCidade: (cidade: Municipio) => void
  cota: SituacaoDaCota
  /** Sem número conectado: os campos aparecem, apagados, atrás do recado que diz a saída. */
  travado?: boolean
  /** Com o bloco de ouro na tela, a ação principal é a dele: o "Buscar empresas" fica em pedra. */
  secundario?: boolean
  /** Só é chamada com o tipo de empresa válido e uma cidade escolhida. */
  aoBuscar: (nicho: string, semSite: boolean) => void | Promise<void>
  /** Só nos testes: o fetch do campo de cidade. */
  buscarNaApi?: BuscarNaApi
}) {
  const formulario = useFormulario(esquema, { nicho, semSite })

  return (
    <Formulario
      formulario={formulario}
      aoEnviar={(valores) => {
        if (!cidade || travado) return
        return aoBuscar(valores.nicho, valores.semSite)
      }}
      className="gap-4"
    >
      <CampoDeTexto
        nome="nicho"
        rotulo="Tipo de empresa"
        placeholder="Ex.: barbearia"
        ajuda="Escreva como você procuraria no Google Maps."
        autoComplete="off"
        autoCapitalize="none"
        enterKeyHint="search"
        maxLength={80}
        disabled={travado}
      />
      <CampoDeCidade
        valor={cidade}
        aoMudar={aoMudarCidade}
        desligado={travado}
        // Travado, o campo não vai ao servidor atrás da última cidade.
        usarUltimaCidade={!travado}
        // A frase padrão fala da cidade da última busca: sem cidade no campo, ela não vale.
        {...(cidade ? {} : { ajuda: 'Uma cidade por busca.' })}
        {...(buscarNaApi ? { buscar: buscarNaApi } : {})}
      />
      {/* Escolha antes de buscar, não filtro do resultado: a busca gasta igual com ou sem ela. */}
      <CampoDeMarcar
        nome="semSite"
        rotulo="Só empresas sem site"
        ajuda="Traz quem não tem site e quem só tem rede social, delivery ou cardápio digital (Instagram, iFood e parecidos) no lugar do site. Desmarcada, traz todas."
        disabled={travado}
      />
      <Button
        type="submit"
        variant={secundario ? 'secondary' : 'default'}
        disabled={!cidade || travado}
        className="mt-1 w-full"
      >
        Buscar empresas
      </Button>
      {travado ? null : (
        <>
          {/* O botão apagado diz por quê: sem cidade da lista, a busca não sai. */}
          {cidade ? null : (
            <p className="text-muted-foreground text-center leading-snug">
              Escolha a cidade na lista ou pelo CEP para buscar.
            </p>
          )}
          <p className="text-muted-foreground text-center leading-snug">
            O PJ Closer procura até 60 no Google Maps e mostra só as que têm WhatsApp, das mais
            avaliadas para as menos. {cotaDoGanho(cota)}
          </p>
          {/* Com folga, a frase acima já diz quanto da cota foi usado; a barra entra perto do fim. */}
          {cota.nivel === 'livre' ? null : <IndicadorDaCota cota={cota} />}
        </>
      )}
    </Formulario>
  )
}
