'use client'

import { useFormContext } from 'react-hook-form'

import { cardVariants } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField, FormItem, FormMessage } from '@/components/ui/form'
import { ESTILOS_DE_ABORDAGEM, IDS_DOS_ESTILOS, type IdDoEstilo } from '@shared/agente/estilos'
import { trilhaDaOferta, type TrilhaDeOferta } from '@shared/contratos/oferta'
import { cn } from '@/lib/utils'

/**
 * Uma primeira mensagem de exemplo em cada estilo, para uma barbearia inventada, no jeito da trilha
 * da conta (sem trilha: sites). Todas seguem as regras fixas do agente: escrevem em primeira pessoa,
 * como o próprio usuário, dizem por que chamam citando só o nicho e a cidade da empresa e não levam
 * link. Fora da trilha de sites, site nunca entra na conversa (decisões, seção 13).
 */
export function exemploDoEstilo(
  estilo: IdDoEstilo,
  nome: string,
  trilha?: TrilhaDeOferta | null,
): string {
  switch (trilhaDaOferta(trilha)) {
    case 'marketing':
      switch (estilo) {
        case 'direto':
          return `Olá! Aqui é ${nome}. Cuido de anúncios e redes sociais para barbearias de Campinas. Faz sentido eu mostrar como trazer mais clientes para a Barbearia do Zé pelo Instagram?`
        case 'consultivo':
          return `Olá! Aqui é ${nome}. Trabalho com anúncios para barbearias aqui de Campinas e queria entender uma coisa: hoje a Barbearia do Zé atrai clientes novos mais por indicação ou pelas redes sociais?`
        case 'proximo':
          return `Oi, tudo bem? 😊 Aqui é ${nome}. Cuido do Instagram e dos anúncios de barbearias aqui de Campinas e pensei em vocês: já anunciam para quem mora perto?`
        case 'formal':
          return `Boa tarde. Meu nome é ${nome}. Faço a gestão de anúncios e redes sociais de barbearias de Campinas e gostaria de saber se a Barbearia do Zé teria interesse em conhecer uma proposta.`
      }
      break
    case 'outra':
      switch (estilo) {
        case 'direto':
          return `Olá! Aqui é ${nome}. Forneço produtos para barbearias de Campinas. Faz sentido eu mandar para a Barbearia do Zé a lista do que temos e os preços?`
        case 'consultivo':
          return `Olá! Aqui é ${nome}. Atendo barbearias aqui de Campinas e queria entender uma coisa: hoje a Barbearia do Zé compra de quem os produtos que usa no dia a dia?`
        case 'proximo':
          return `Oi, tudo bem? 😊 Aqui é ${nome}. Atendo barbearias aqui de Campinas e pensei em vocês: posso te contar rapidinho o que a gente oferece?`
        case 'formal':
          return `Boa tarde. Meu nome é ${nome}. Atendo barbearias de Campinas e gostaria de saber se a Barbearia do Zé teria interesse em conhecer a nossa proposta.`
      }
      break
  }
  switch (estilo) {
    case 'direto':
      return `Olá! Aqui é ${nome}. Faço sites para barbearias de Campinas, e a Barbearia do Zé ainda não tem um site próprio. Faz sentido eu mostrar como ficaria?`
    case 'consultivo':
      return `Olá! Aqui é ${nome}. Trabalho com sites para barbearias aqui de Campinas e queria entender uma coisa: hoje os clientes novos da Barbearia do Zé chegam mais por indicação ou pelas redes sociais?`
    case 'proximo':
      return `Oi, tudo bem? 😊 Aqui é ${nome}. Faço sites para barbearias aqui de Campinas e pensei em vocês: já pensaram em ter um site próprio, com horários e agendamento?`
    case 'formal':
      return `Boa tarde. Meu nome é ${nome}. Desenvolvo sites para barbearias de Campinas e gostaria de saber se a Barbearia do Zé teria interesse em conhecer uma proposta.`
  }
}

/**
 * A escolha dos estilos de abordagem, com um exemplo de primeira mensagem em cada um. Para dentro
 * de um formulário que tenha o campo `estilos`. Usada pelo onboarding e pela tela de conta.
 */
export function CampoDosEstilos({
  nome,
  trilha,
}: {
  nome: string
  /** Trilha da conta, para os exemplos (sem trilha: sites). */
  trilha?: TrilhaDeOferta | null
}) {
  const formulario = useFormContext<{ estilos: IdDoEstilo[] }>()

  return (
    <>
      <FormField
        control={formulario.control}
        name="estilos"
        render={({ field }) => (
          <FormItem>
            <fieldset className="grid gap-3">
              <legend className="sr-only">Estilos de abordagem</legend>
              <p className="text-muted-foreground text-base">
                Marque um ou mais. Veja em cada um como a primeira mensagem costuma ficar.
              </p>
              {IDS_DOS_ESTILOS.map((id) => {
                const estilo = ESTILOS_DE_ABORDAGEM[id]
                const marcado = field.value.includes(id)
                return (
                  <label
                    key={id}
                    className={cn(
                      cardVariants({ variante: 'selecionavel', marcado, className: 'flex gap-3' }),
                    )}
                  >
                    <Checkbox
                      checked={marcado}
                      onCheckedChange={(ligado) =>
                        field.onChange(
                          ligado
                            ? [...field.value, id]
                            : field.value.filter((outro) => outro !== id),
                        )
                      }
                      className="mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold">{estilo.nome}</span>
                      <span className="text-muted-foreground block">{estilo.descricao}</span>
                      <span className="bg-pedra mt-3 block rounded-[1.25rem] rounded-br-md px-3.5 py-2.5 text-base">
                        {exemploDoEstilo(id, nome, trilha)}
                      </span>
                    </span>
                  </label>
                )
              })}
            </fieldset>
            <FormMessage />
          </FormItem>
        )}
      />
      <p className="text-muted-foreground text-base">
        As mensagens acima são só exemplos. O PJ Closer escreve uma diferente para cada empresa, em
        primeira pessoa, como você, dizendo por que está chamando. Se perguntarem, confirma que você
        usa uma ferramenta automática no primeiro contato.
      </p>
    </>
  )
}
