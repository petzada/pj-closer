'use client'

// O resultado de uma busca do Google (DESIGN.md, enquete 10): o número de empresas prontas para
// abordar em bloco de ouro, uma linha com o que ficou de fora, a lista numa folha para quem quiser
// tirar algumas e o "Abordar as N" fixo embaixo. Todas as empresas livres já vêm marcadas.
import { useState } from 'react'
import Link from 'next/link'
import { UsersRoundIcon } from 'lucide-react'
import type { BuscaNaTela } from '@/app/api/busca/tipos'
import type { EnvioConcluido } from './janela-de-campanha'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoDeOuro, NumeroDeDestaque } from '@/components/base/blocos'
import { EstadoVazio } from '@/components/base/estados'
import { RodapeDaAcao } from '@/components/base/pecas'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { CabecalhoComVoltar } from './cabecalho-com-voltar'
import { FolhaDeTirar } from './folha-de-tirar'
import { ListaDaBusca } from './lista-da-busca'
import {
  comCadaVendedor,
  explicarBuscaVazia,
  ficaramDeFora,
  exemplosDeSeparadas,
  idsLivres,
  idsProntos,
  nomeSugerido,
  plural,
  resumoDoEnvio,
  rotuloDeAbordar,
  separadasPelaTriagem,
} from './selecao'

/** A linha de apoio do bloco de ouro: de onde são e o que se sabe do WhatsApp delas. */
function apoioDoNumero(busca: BuscaNaTela): string {
  if (busca.reaberta) return 'Reabrir uma busca não gasta uma busca nova.'
  const contato =
    busca.verificacao === 'ok' ? 'todas com WhatsApp (no celular ou no fixo)' : 'todas com telefone'
  return busca.semSite
    ? `Em ${busca.cidade}, ${contato.replace('todas com', 'todas sem site próprio e com')}.`
    : `Em ${busca.cidade}, ${contato}.`
}

/**
 * Abaixo disto, com a opção "Só empresas sem site" tirando empresas, o resultado conta como poucas
 * e a tela diz como ver mais.
 */
const POUCAS = 10

export function ResultadoDaBusca({
  busca,
  selecao,
  aoMudarSelecao,
  envio,
  aoNovaBusca,
  aoAbordar,
  aoEditarNome,
  aoExcluir,
  excluidas = 0,
}: {
  busca: BuscaNaTela
  /** As empresas marcadas para abordar (só as livres). */
  selecao: ReadonlySet<string>
  aoMudarSelecao: (nova: Set<string>) => void
  /** Último envio para campanha desta busca, para o recado no topo. */
  envio: EnvioConcluido | null
  /** Volta ao formulário, com o que foi buscado. Não dispara busca. */
  aoNovaBusca: () => void
  aoAbordar: (ids: string[]) => void
  aoEditarNome: (id: string, nomeNaConversa: string) => void
  aoExcluir: (id: string) => void
  /** Quantas empresas a pessoa excluiu desta busca. */
  excluidas?: number
}) {
  /** A folha da lista: fechada, aberta no topo ou aberta já no grupo das separadas. */
  const [lista, setLista] = useState<'fechada' | 'topo' | 'separadas'>('fechada')
  const listaAberta = lista !== 'fechada'
  const setListaAberta = (aberta: boolean) => setLista(aberta ? 'topo' : 'fechada')
  const livres = idsLivres(busca.empresas)
  const marcadas = livres.filter((id) => selecao.has(id))
  // As que o PJ Closer separou não contam como tiradas pela pessoa: têm o bloco delas.
  const prontas = idsProntos(busca.empresas)
  const fora = ficaramDeFora(busca, prontas.filter((id) => !selecao.has(id)).length)
  const separadas = separadasPelaTriagem(busca.empresas)
  const deVolta = separadas.filter((empresa) => selecao.has(empresa.id)).length
  const { exemplos, outras } = exemplosDeSeparadas(separadas)
  const tipo = busca.nicho.trim().toLocaleLowerCase('pt-BR')
  const titulo = nomeSugerido(busca.nicho, busca.cidade)

  const recadoDoEnvio = envio ? (
    <AvisoFixo
      tom="sucesso"
      titulo={`Campanha "${envio.nomeDaCampanha}"`}
      acao={
        <Link href="/campanhas" className={buttonVariants({ variant: 'branco' })}>
          Ver campanhas
        </Link>
      }
    >
      {resumoDoEnvio(envio.adicionados, envio.ignorados)}
      {envio.comeco ? ` ${envio.comeco}` : null}
    </AvisoFixo>
  ) : null

  const folhaDaLista = (
    <FolhaDeTirar
      aberta={listaAberta}
      aoMudar={setListaAberta}
      marcadas={marcadas.length}
      titulo="Empresas da busca"
      descricao="Marque quem o PJ Closer deve abordar."
    >
      <ListaDaBusca
        busca={busca}
        selecao={selecao}
        aoMudarSelecao={aoMudarSelecao}
        aoEditarNome={aoEditarNome}
        aoExcluir={aoExcluir}
        irParaSeparadas={lista === 'separadas'}
      />
    </FolhaDeTirar>
  )

  // Todas as empresas da busca já têm vendedor (seção 16): não há ninguém para abordar. Diz com
  // quem estão, por que não entram e oferece mudar a busca.
  const comVendedor = comCadaVendedor(busca.empresas)
  if (
    livres.length === 0 &&
    !envio &&
    busca.empresas.length > 0 &&
    busca.empresas.every((empresa) => empresa.comVendedor)
  ) {
    const total = busca.empresas.length
    const partes = comVendedor.map(({ nome, quantas }, i) =>
      i === 0 ? `${plural(quantas, 'está', 'estão')} com ${nome}` : `${quantas} com ${nome}`,
    )
    const comQuem =
      partes.length > 1 ? `${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}` : partes[0]
    return (
      <>
        <CabecalhoComVoltar titulo={titulo} rotulo="Voltar" aoVoltar={aoNovaBusca} />
        <EstadoVazio
          icone={UsersRoundIcon}
          titulo={
            total === 1 ? 'A empresa já tem vendedor' : `As ${total} empresas já têm vendedor`
          }
          descricao={`${comVendedor.length === 1 && total > 1 ? 'Todas estão' : comQuem.charAt(0).toLocaleUpperCase('pt-BR') + comQuem.slice(1)}${
            comVendedor.length === 1 && total > 1 ? ` com ${comVendedor[0]?.nome}` : ''
          }. Cada empresa conversa com um vendedor só, para não receber duas abordagens suas.`}
          acao={
            <>
              <Button onClick={aoNovaBusca}>Mudar a busca</Button>
              <Button variant="secondary" onClick={() => setListaAberta(true)}>
                {total === 1 ? 'Ver a empresa' : `Ver as ${total} empresas`}
              </Button>
            </>
          }
        />
        {folhaDaLista}
      </>
    )
  }

  // Nada para abordar: ou a busca não trouxe ninguém, ou todas já foram para campanha.
  if (livres.length === 0) {
    // Excluiu as que sobravam: o vazio diz isso, em vez de culpar a busca.
    const { titulo: tituloDoVazio, descricao } =
      excluidas > 0
        ? {
            titulo: 'Não sobrou empresa nesta busca',
            descricao:
              'Você excluiu as que faltavam. Faça uma busca nova, em outra cidade ou com outro tipo de empresa.',
          }
        : explicarBuscaVazia(
            // Com empresas na lista, todas já em campanha: vale o texto da busca sem empresa livre.
            busca.empresas.length > 0 ? { ...busca, reaberta: true } : busca,
          )
    return (
      <>
        <CabecalhoComVoltar titulo={titulo} rotulo="Voltar" aoVoltar={aoNovaBusca} />
        {recadoDoEnvio}
        {envio ? null : (
          <EstadoVazio
            ilustracao
            titulo={tituloDoVazio}
            descricao={descricao}
            acao={<Button onClick={aoNovaBusca}>Mudar a busca</Button>}
          />
        )}
        {envio ? (
          <Button variant="secondary" className="mt-4 w-full" onClick={aoNovaBusca}>
            Nova busca
          </Button>
        ) : null}
      </>
    )
  }

  return (
    // `data-tela-cheia`: a barra de baixo sai e o rodapé da ação fica no lugar dela.
    <div data-tela-cheia="" className="grid gap-4 pb-40">
      <CabecalhoComVoltar titulo={titulo} rotulo="Voltar" aoVoltar={aoNovaBusca} />
      {recadoDoEnvio}

      {marcadas.length > 0 ? (
        <BlocoDeOuro>
          <NumeroDeDestaque>{marcadas.length}</NumeroDeDestaque>
          <p className="mt-2.5 text-xl font-extrabold">
            {marcadas.length === 1
              ? 'empresa pronta para abordar'
              : 'empresas prontas para abordar'}
          </p>
          <p className="mt-1">{apoioDoNumero(busca)}</p>
        </BlocoDeOuro>
      ) : (
        // Sem ouro: não há número para olhar enquanto nenhuma estiver marcada.
        <div className={cardVariants({ variante: 'plano' })}>
          <p className="font-bold">Nenhuma empresa marcada</p>
          <p className="text-muted-foreground mt-1">
            {prontas.length > 0 ? 'Você tirou todas. ' : null}Abra a lista e marque quem o PJ Closer
            deve abordar.
          </p>
        </div>
      )}

      {/* O que a conferência do tipo de empresa separou, e por quê (tema 2, item 5): em pedra, sem
          alarme. O atalho abre a lista já no grupo. */}
      {separadas.length > 0 ? (
        <div className={cardVariants({ variante: 'plano', espaco: 'compacto' })}>
          <p className="font-bold">
            {separadas.length === 1
              ? '1 não parece do ramo'
              : `${separadas.length} não parecem do ramo`}
          </p>
          <p className="mt-0.5 wrap-anywhere">
            {separadas.length === 1
              ? `O PJ Closer deixou desmarcada a que não parece ser ${tipo}.`
              : `O PJ Closer deixou desmarcadas as que não parecem ser ${tipo}.`}
            {deVolta > 0 ? ` Você marcou ${deVolta} de volta.` : null}
          </p>
          {exemplos.map((exemplo) => (
            <p key={exemplo.id} className="text-muted-foreground mt-1 wrap-anywhere">
              {exemplo.texto}
            </p>
          ))}
          {exemplos.length > 0 && outras > 0 ? (
            <p className="text-muted-foreground mt-1">E mais {outras}.</p>
          ) : null}
          <Button variant="link" className="mt-1 w-fit" onClick={() => setLista('separadas')}>
            {separadas.length === 1 ? 'Ver a separada' : `Ver as ${separadas.length} separadas`}
          </Button>
        </div>
      ) : null}
      {/* A conferência não rodou (falha ou indisponível): todas vieram marcadas, e a tela diz. Na
          busca reaberta `triagem` é nula e valem os vereditos gravados. */}
      {busca.triagem === 'falhou' || busca.triagem === 'sem_ia' ? (
        <div className={cardVariants({ variante: 'plano', espaco: 'compacto' })}>
          <p className="font-bold">Não deu para conferir o tipo de empresa</p>
          <p className="mt-0.5 wrap-anywhere">
            Desta vez o PJ Closer não conseguiu conferir se todas são mesmo {tipo}. Vieram todas
            marcadas: vale passar o olho na lista antes de abordar.
          </p>
        </div>
      ) : null}

      {busca.incompleta ? (
        <AvisoFixo tom="atencao" titulo="A lista pode estar incompleta">
          O Google parou de responder no meio da busca.
        </AvisoFixo>
      ) : null}
      {/* A conferência de WhatsApp não respondeu direito: as empresas aparecem, por confirmar. */}
      {!busca.reaberta && busca.verificacao !== 'ok' ? (
        <AvisoFixo tom="atencao" titulo="Não deu para confirmar o WhatsApp destas empresas agora">
          Você pode abordar normalmente: antes de mandar a primeira mensagem, o PJ Closer confere o
          número de novo. Quem não tiver WhatsApp sai da fila sem gastar o seu limite do dia.
        </AvisoFixo>
      ) : null}

      {busca.reaberta && fora.length === 0 ? null : (
        <div className={cardVariants({ espaco: 'compacto' })}>
          <p className="font-bold">
            {busca.reaberta
              ? 'Ficaram de fora'
              : `O Google Maps trouxe ${plural(busca.resultadosBrutos, 'empresa', 'empresas')}`}
          </p>
          <p className="text-muted-foreground mt-0.5">
            {fora.length > 0 ? `Ficaram de fora: ${fora.join(' · ')}.` : 'Nenhuma ficou de fora.'}
          </p>
          {/* Poucas com a opção ligada: quantas a opção tirou e o caminho para ver mais. Conta o
              que a busca trouxe, não o que já foi para campanha. */}
          {!busca.reaberta &&
          !envio &&
          busca.semSite &&
          busca.funil &&
          busca.funil.comSite > 0 &&
          busca.empresas.length < POUCAS ? (
            <p className="text-muted-foreground mt-2">
              {`Ficaram poucas: ${plural(busca.funil.comSite, 'tinha', 'tinham')} site próprio. Para ver também essas, desmarque "Só empresas sem site" e busque de novo (gasta outra busca do mês).`}
            </p>
          ) : null}
        </div>
      )}

      <Button variant="link" className="w-fit" onClick={() => setListaAberta(true)}>
        Ver a lista e tirar algumas
      </Button>

      {folhaDaLista}

      <RodapeDaAcao>
        <Button disabled={marcadas.length === 0} onClick={() => aoAbordar(marcadas)}>
          {marcadas.length === 0 ? 'Abordar' : rotuloDeAbordar(marcadas.length)}
        </Button>
        <Button variant="secondary" onClick={aoNovaBusca}>
          Nova busca
        </Button>
      </RodapeDaAcao>
    </div>
  )
}
