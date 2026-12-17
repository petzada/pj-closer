// Carregando o painel: esqueleto no tamanho final das linhas da fila, em pedra (quadro 06). Nada
// pula quando os dados chegam.
export default function CarregandoOPainel() {
  return (
    <div aria-busy="true" aria-label="Carregando" className="flex flex-col gap-[22px]">
      <div className="bg-pedra h-12 w-48 rounded-2xl" />
      <ul className="-mt-2 flex flex-col">
        {Array.from({ length: 7 }, (_, i) => (
          <li
            key={i}
            className="grid items-center gap-4 border-b py-3.5 sm:min-h-[77px] sm:grid-cols-[172px_minmax(0,1fr)_auto]"
          >
            <div className="bg-pedra h-7 w-[140px] rounded-full" />
            <div>
              <div className="bg-pedra h-[18px] w-[58%] rounded-2xl" />
              <div className="bg-pedra mt-2 h-[18px] w-[82%] rounded-2xl" />
            </div>
            <div className="bg-pedra h-11 w-[260px] rounded-full max-sm:w-full" />
          </li>
        ))}
      </ul>
      <div className="bg-pedra h-[60px] rounded-2xl" />
    </div>
  )
}
