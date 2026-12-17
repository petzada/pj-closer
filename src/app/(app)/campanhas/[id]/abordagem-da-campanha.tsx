'use client'

// A primeira mensagem da campanha, em balão: a que o usuário escreveu, com as partes que mudam de
// uma empresa para outra marcadas, ou um exemplo do estilo em que o PJ Closer escreve. "Mudar" abre a
// janela para trocar; a troca vale para as próximas abordagens.
import { Fragment, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { ESTILOS_DE_ABORDAGEM, type IdDoEstilo } from '@shared/agente/estilos'
import { saudacaoDaHora } from '@shared/agente/modelo-de-mensagem'
import type { AbordagemPropria } from '@shared/contratos/abordagem'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import { exemploDoEstiloNaBusca } from '@/app/(app)/buscar/exemplos-de-estilo'
import { avisar } from '@/components/base/aviso'
import { Balao } from '@/components/base/pecas'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { mensagemDoErro, pedir } from '../../buscar/pedir'
import {
  abordagemDoRascunho,
  EscolhaDaAbordagem,
  problemaDoRascunho,
  rascunhoInicial,
  type EmpresaDeExemplo,
  type RascunhoDaAbordagem,
} from '../escolha-da-abordagem'

/** `{Saudação}` e `{saudacao}` são a mesma variável. */
function nomeDaVariavel(marcador: string): string {
  return marcador.slice(1, -1).trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * O texto com as partes variáveis marcadas: cada `{variável}` vira o valor da empresa de exemplo
 * numa etiqueta branca. Sem valor para mostrar, a etiqueta fica com o próprio nome da variável.
 */
export function MensagemMarcada({
  texto,
  valores,
}: {
  texto: string
  valores: Record<string, string | null | undefined>
}) {
  return (
    <>
      {texto.split(/(\{[^{}]+\})/g).map((parte, indice) => {
        if (!/^\{[^{}]+\}$/.test(parte)) return <Fragment key={indice}>{parte}</Fragment>
        return (
          <mark key={indice} className="bg-card text-foreground rounded-md px-1 font-semibold">
            {valores[nomeDaVariavel(parte)]?.trim() || parte}
          </mark>
        )
      })}
    </>
  )
}

/** O balão da primeira mensagem: pedra, na largura toda, com a ponta em cima à esquerda. */
export const BALAO_DA_MENSAGEM = 'max-w-full self-stretch rounded-tl-md rounded-br-[1.25rem]'

export function AbordagemDaCampanha({
  campanhaId,
  arquivada,
  estilo,
  abordagemPropria,
  trilha,
  exemplo,
}: {
  campanhaId: string
  arquivada: boolean
  estilo: IdDoEstilo
  abordagemPropria: AbordagemPropria | null
  trilha: TrilhaDeOferta | null
  exemplo?: EmpresaDeExemplo
}) {
  const router = useRouter()
  // "Bom dia", "Boa tarde" ou "Boa noite", da hora em que a tela abriu.
  const [saudacao] = useState(() => saudacaoDaHora(Date.now()))
  const [aberta, setAberta] = useState(false)
  const [rascunho, setRascunho] = useState<RascunhoDaAbordagem>(() =>
    rascunhoInicial(estilo, abordagemPropria),
  )
  const [falha, setFalha] = useState<string | null>(null)
  const [trabalhando, setTrabalhando] = useState(false)
  const nomeDoEstilo = ESTILOS_DE_ABORDAGEM[estilo].nome.toLowerCase()

  function abrir() {
    setRascunho(rascunhoInicial(estilo, abordagemPropria))
    setFalha(null)
    setAberta(true)
  }

  async function salvar(evento: FormEvent) {
    evento.preventDefault()
    if (trabalhando) return
    const problema = problemaDoRascunho(rascunho)
    if (problema) {
      setFalha(problema)
      return
    }
    setFalha(null)
    setTrabalhando(true)
    try {
      await pedir(`/api/campanhas/${campanhaId}/abordagem`, {
        metodo: 'PUT',
        corpo: abordagemDoRascunho(rascunho),
      })
      setAberta(false)
      avisar.sucesso('Primeira mensagem salva.', 'Vale para as próximas empresas desta campanha.')
      router.refresh()
    } catch (erro) {
      setFalha(mensagemDoErro(erro))
    } finally {
      setTrabalhando(false)
    }
  }

  return (
    <section className="mt-4 grid gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2>Primeira mensagem</h2>
        {arquivada ? null : (
          <Button
            type="button"
            variant="link"
            className="-my-2"
            aria-label="Mudar a primeira mensagem"
            onClick={abrir}
          >
            Mudar
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {abordagemPropria ? (
          abordagemPropria.versoes.map((versao, indice) => (
            <Balao key={indice} de="pj-closer" className={BALAO_DA_MENSAGEM}>
              {abordagemPropria.versoes.length > 1 ? (
                <span className="text-muted-foreground mb-0.5 block text-sm font-semibold">
                  Versão {indice + 1}
                </span>
              ) : null}
              <MensagemMarcada texto={versao} valores={{ saudacao, ...exemplo }} />
            </Balao>
          ))
        ) : (
          <Balao de="pj-closer" className={BALAO_DA_MENSAGEM}>
            {exemploDoEstiloNaBusca(estilo, trilha)}
          </Balao>
        )}
      </div>
      <p className="text-muted-foreground">
        {abordagemPropria
          ? abordagemPropria.modo === 'variar'
            ? 'O PJ Closer varia só a saudação e o jeito de chamar a empresa (por exemplo, “Oi”, “Boa tarde, pessoal do Salão Bela”). O resto sai exatamente como você escreveu.'
            : 'Sai exatamente como você escreveu. Só as partes marcadas mudam de uma empresa para outra.'
          : `Um exemplo do estilo ${nomeDoEstilo}. O PJ Closer escreve a mensagem de verdade para cada empresa, com o seu nome e a sua oferta.`}
      </p>

      <Dialog
        open={aberta}
        onOpenChange={(abrirJanela) => (trabalhando ? undefined : setAberta(abrirJanela))}
      >
        <DialogContent>
          <form onSubmit={salvar} noValidate className="grid gap-5">
            <DialogHeader>
              <DialogTitle>Primeira mensagem</DialogTitle>
              <DialogDescription>
                Vale para as próximas empresas. As que já foram abordadas não mudam.
              </DialogDescription>
            </DialogHeader>
            <EscolhaDaAbordagem
              rascunho={rascunho}
              aoMudar={setRascunho}
              trilha={trilha}
              exemplo={exemplo}
            />
            <DialogFooter className="sm:flex-wrap">
              <Button
                type="button"
                variant="secondary"
                disabled={trabalhando}
                onClick={() => setAberta(false)}
              >
                Agora não
              </Button>
              <Button type="submit" carregando={trabalhando && 'Salvando…'}>
                Salvar mensagem
              </Button>
              {/*
                A falha fica dentro do rodapé grudado, à vista junto dos botões. Por último no HTML:
                o rodapé é `flex-col-reverse` no celular (ela aparece acima dos botões); no
                computador, `order-first` numa linha só dela.
              */}
              {falha ? (
                <p
                  role="alert"
                  className="text-destructive leading-snug font-medium sm:order-first sm:basis-full"
                >
                  {falha}
                </p>
              ) : null}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}
