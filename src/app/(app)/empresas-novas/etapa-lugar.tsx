'use client'

// Etapa 2, Lugar (mockups 03 e 06A/B): a cidade ou o CEP, e quantas empresas do ramo abriram ali
// no último ano, com o caminho desde o Brasil. Zero na cidade não gasta nada: a tela sugere as 3
// cidades do mesmo estado com mais empresas do ramo (R8.5).
import {
  CampoDeCidade,
  CartaoDeGanho,
  formatarNumero,
  nomeDaCidade,
} from '@/components/base/busca-em-etapas'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Button } from '@/components/ui/button'
import type { Municipio, RespostaDaContagem } from '@shared/contratos/receita'
import type { EstadoDaContagem } from './use-contagem'
import { respostaDa } from './use-contagem'

/** A cidade não tem nenhuma empresa do ramo: o "Continuar" fica desligado. */
export function cidadeSemEmpresas(resposta: RespostaDaContagem | null): boolean {
  return resposta?.municipio === 0
}

export function EtapaLugar({
  cidade,
  contagem,
  aoMudarCidade,
  aoVoltarAoRamo,
}: {
  cidade: Municipio | null
  /** A contagem com o município escolhido. */
  contagem: EstadoDaContagem
  aoMudarCidade: (cidade: Municipio) => void
  aoVoltarAoRamo: () => void
}) {
  const resposta = respostaDa(contagem)
  const numero = cidade && resposta && resposta.municipio !== null ? resposta.municipio : null

  return (
    <>
      <CampoDeCidade valor={cidade} aoMudar={aoMudarCidade} />

      {cidade && resposta && numero === 0 ? (
        <AvisoFixo
          tom="atencao"
          className="mt-4"
          titulo={`Nenhuma empresa desse tipo abriu em ${cidade.nome} no último ano`}
          acao={
            <>
              {resposta.cidadesSugeridas.map(({ cidade: sugerida, total }) => (
                <Button
                  key={sugerida.codigo}
                  type="button"
                  variant="branco"
                  aria-label={`${nomeDaCidade(sugerida)}, ${formatarNumero(total)} empresas`}
                  onClick={() => aoMudarCidade(sugerida)}
                >
                  {sugerida.nome} ({formatarNumero(total)})
                </Button>
              ))}
              <Button type="button" variant="branco" onClick={aoVoltarAoRamo}>
                Voltar ao tipo de empresa
              </Button>
            </>
          }
        >
          {resposta.cidadesSugeridas.length > 0 ? (
            <>
              <h2 className="text-base font-semibold">
                Cidades do seu estado com empresas desse tipo
              </h2>
              <p>Escolha uma delas ou volte e adicione outra atividade.</p>
            </>
          ) : (
            <p>Tente outra cidade ou volte e adicione outra atividade.</p>
          )}
        </AvisoFixo>
      ) : null}

      {cidade && resposta && numero !== null ? (
        <CartaoDeGanho
          className="mt-4"
          numero={numero}
          titulo={`abriram em ${nomeDaCidade(cidade)} no último ano`}
          caminho={[
            { rotulo: 'Brasil', numero: resposta.brasil },
            { rotulo: cidade.nome, numero },
          ]}
          nota={numero === 0 ? 'Nada foi gasto.' : undefined}
          carregando={contagem.tipo === 'contando'}
        />
      ) : null}
    </>
  )
}
