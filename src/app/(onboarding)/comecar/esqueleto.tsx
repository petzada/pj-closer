import { Doca, TelaDeEntrada, TopoDaConversa } from '@/components/entrada/tela'

/**
 * A conversa do começo ainda chegando: o topo com a assistente, o lugar da primeira fala e a barra de
 * escrever, no tamanho de cada um. `texto` é o que o leitor de tela ouve.
 */
export function EsqueletoDoOnboarding({ texto }: { texto: string }) {
  return (
    <TelaDeEntrada
      doca={
        <Doca
          pose="buscando"
          titulo="Vamos achar seus primeiros clientes"
          texto="Três perguntas e a assistente já mostra quem dá para abordar."
        />
      }
    >
      <div role="status" aria-label={texto} className="flex flex-1 flex-col">
        <div className="lg:hidden">
          <TopoDaConversa progresso={0} />
        </div>
        <div className="flex flex-1 flex-col justify-end gap-3.5 px-[22px] pb-[max(22px,env(safe-area-inset-bottom))] lg:mx-auto lg:w-full lg:max-w-[520px] lg:px-0 lg:py-[30px]">
          <span className="h-[68px] w-3/4 rounded-[20px] rounded-bl-[6px] bg-(--entrada-suave) motion-safe:animate-pulse" />
          <span className="h-[58px] rounded-full bg-white lg:h-14" />
        </div>
      </div>
    </TelaDeEntrada>
  )
}
