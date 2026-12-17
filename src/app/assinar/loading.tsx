import { Doca, TelaDeEntrada, TopoDeEntrada } from '@/components/entrada/tela'

/** Enquanto a assinatura da conta é lida: o topo da escolha do plano e os dois blocos vazios. */
export default function CarregandoAAssinatura() {
  return (
    <TelaDeEntrada doca={<Doca pose="espiando" titulo="Escolha seu plano" />}>
      <div className="lg:hidden">
        <TopoDeEntrada titulo="Escolha seu plano" />
      </div>
      <div
        role="status"
        aria-label="Carregando sua assinatura…"
        className="grid gap-[22px] px-[26px] pt-[30px] lg:mx-auto lg:my-auto lg:w-full lg:max-w-[520px] lg:px-0"
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="h-[300px] rounded-3xl bg-white motion-safe:animate-pulse lg:h-[262px]" />
          <div className="h-[300px] rounded-3xl bg-white motion-safe:animate-pulse lg:h-[262px]" />
        </div>
        <div className="h-[54px] rounded-full bg-white motion-safe:animate-pulse" />
      </div>
    </TelaDeEntrada>
  )
}
