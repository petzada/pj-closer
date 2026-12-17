'use client'

// As ações do painel administrativo: pausar e retomar os envios de uma conta, tirar um número da
// lista de bloqueio, isentar uma conta, marcar conta de teste, liberar e remover vaga de vendedor
// adicional, reembolsar (a assinatura ou um vendedor adicional) e mudar as chaves do painel. Toda
// ação pede confirmação numa janela, aceita uma justificativa e fica registrada na auditoria (quem
// grava é a rota, com a conta da sessão).
import { useId, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'

import { avisar } from '@/components/base/aviso'
import { CampoDoMotivo } from '@/components/base/motivo-de-saida'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { TAMANHO_MAXIMO_DA_JUSTIFICATIVA } from '@shared/contratos/admin'
import type { MotivoDeSaida } from '@shared/contratos/assinatura'
import type { MotivoDePausa } from '@shared/contratos/campanha'
import { cn } from '@/lib/utils'
import { dia, PAUSA, telefone as formatarTelefone } from './formatos'

/**
 * Janela aberta por fora (o menu "Ações" da conta): sem o botão próprio, quem abre e fecha é o
 * menu.
 */
export interface Controle {
  aberta: boolean
  aoMudar: (aberta: boolean) => void
}

interface Pedido {
  caminho: string
  metodo: 'POST' | 'DELETE'
  corpo: Record<string, unknown>
}

/** Botão que abre a janela de confirmação, com a justificativa, e manda o pedido. */
function AcaoComConfirmacao({
  rotulo,
  titulo,
  descricao,
  textoConfirmar,
  perigosa = false,
  pequeno = false,
  pedido,
  feito,
  quantidade,
  rotuloDaJustificativa = 'Justificativa (opcional)',
  avisoProprio,
  perguntarMotivoDoCliente = false,
  justificativaObrigatoria = false,
  botao,
  desligada = false,
  controle,
}: {
  /** Aberta pelo menu "Ações": sem o botão próprio. */
  controle?: Controle
  /** Sem a justificativa preenchida, não confirma (o motivo da vaga sem cobrança). */
  justificativaObrigatoria?: boolean
  /** Aparência do botão que abre a janela (padrão: contorno, ou vermelho na ação perigosa). */
  botao?: 'default' | 'outline'
  /** Botão apagado: a ação não cabe agora (o texto ao lado diz por quê). */
  desligada?: boolean
  /** Mostra a lista de motivos de saída (opcional); vai no corpo como `motivoDoCliente`. */
  perguntarMotivoDoCliente?: boolean
  /** Pede um número inteiro junto (vai no corpo do pedido, no campo `nome`). */
  quantidade?: { nome: string; rotulo: string; min: number; max: number; padrao: number }
  /** Texto do campo de justificativa (padrão: "Justificativa (opcional)"). */
  rotuloDaJustificativa?: string
  rotulo: string
  titulo: string
  descricao: ReactNode
  textoConfirmar: string
  perigosa?: boolean
  pequeno?: boolean
  pedido: Pedido
  /** Aviso de sucesso. */
  feito: string
  /**
   * Recebe o corpo da resposta quando a ação deu certo. Devolve `true` se já mostrou o próprio
   * aviso (o de sucesso padrão não aparece).
   */
  avisoProprio?: (corpo: unknown) => boolean
}) {
  const router = useRouter()
  const campo = useId()
  const campoDaQuantidade = useId()
  const [valor, setValor] = useState(String(quantidade?.padrao ?? ''))
  const [abertaAqui, setAbertaAqui] = useState(false)
  const aberta = controle ? controle.aberta : abertaAqui
  const setAberta = controle ? controle.aoMudar : setAbertaAqui
  const [trabalhando, setTrabalhando] = useState(false)
  const [justificativa, setJustificativa] = useState('')
  const [motivoDoCliente, setMotivoDoCliente] = useState<MotivoDeSaida | ''>('')

  async function confirmar() {
    setTrabalhando(true)
    try {
      const resposta = await fetch(pedido.caminho, {
        method: pedido.metodo,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...pedido.corpo,
          ...(quantidade ? { [quantidade.nome]: Number(valor) } : {}),
          justificativa: justificativa.trim() || undefined,
          ...(perguntarMotivoDoCliente && motivoDoCliente ? { motivoDoCliente } : {}),
        }),
      })
      if (!resposta.ok) {
        const corpo = (await resposta.json().catch(() => null)) as { erro?: string } | null
        avisar.erro('A ação não foi feita.', corpo?.erro ?? 'Tente de novo em instantes.')
      } else {
        const avisou = avisoProprio ? avisoProprio(await resposta.json().catch(() => null)) : false
        if (!avisou) avisar.sucesso(feito, 'Ficou registrado no histórico de ações.')
        setJustificativa('')
        setMotivoDoCliente('')
      }
      setAberta(false)
      // Nos dois casos a tela pode estar desatualizada (outra aba, pausa automática).
      router.refresh()
    } catch {
      avisar.erro('A ação não foi feita.', 'Confira sua internet e tente de novo.')
    } finally {
      setTrabalhando(false)
    }
  }

  return (
    <>
      {controle ? null : (
        <Button
          variant={botao ?? (perigosa ? 'destructive' : 'outline')}
          size={pequeno ? 'sm' : 'default'}
          // No celular até o botão pequeno tem 44 px de altura (alvo de toque).
          className={pequeno ? 'max-md:h-11' : undefined}
          disabled={desligada}
          onClick={() => setAberta(true)}
        >
          {rotulo}
        </Button>
      )}
      <AlertDialog
        open={aberta}
        onOpenChange={(abrir) => (trabalhando ? undefined : setAberta(abrir))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{titulo}</AlertDialogTitle>
            <AlertDialogDescription>{descricao}</AlertDialogDescription>
          </AlertDialogHeader>
          {quantidade ? (
            <div>
              <Label htmlFor={campoDaQuantidade}>{quantidade.rotulo}</Label>
              <Input
                id={campoDaQuantidade}
                type="number"
                inputMode="numeric"
                min={quantidade.min}
                max={quantidade.max}
                value={valor}
                onChange={(evento) => setValor(evento.target.value)}
                className="mt-1.5 max-w-32"
              />
            </div>
          ) : null}
          {perguntarMotivoDoCliente ? (
            <CampoDoMotivo
              rotulo="Por que o cliente pediu? (opcional)"
              valor={motivoDoCliente}
              aoMudar={setMotivoDoCliente}
              disabled={trabalhando}
            />
          ) : null}
          <div>
            <Label htmlFor={campo}>{rotuloDaJustificativa}</Label>
            <Textarea
              id={campo}
              rows={3}
              maxLength={TAMANHO_MAXIMO_DA_JUSTIFICATIVA}
              value={justificativa}
              onChange={(evento) => setJustificativa(evento.target.value)}
              placeholder="Por que você está fazendo isto. Fica no histórico."
              className="mt-1.5"
            />
          </div>
          <AlertDialogFooter>
            <Button variant="outline" disabled={trabalhando} onClick={() => setAberta(false)}>
              Voltar
            </Button>
            <Button
              variant={perigosa ? 'destructive' : 'default'}
              disabled={trabalhando || (justificativaObrigatoria && !justificativa.trim())}
              onClick={confirmar}
            >
              {trabalhando ? 'Um instante…' : textoConfirmar}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/**
 * Pausar ou retomar os envios de uma conta. Sem pausa: oferece pausar. Com a pausa da
 * administração: oferece retomar. Com pausa de outro motivo (proteção, usuário, assinatura):
 * oferece pausar por cima dela. A pausa da administração prevalece, o cliente não a desfaz, e a
 * retomada devolve a conta à pausa em que ela estava.
 */
export function AcoesDeEnvio({
  contaId,
  nome,
  pausa,
  controle,
}: {
  contaId: string
  nome: string
  controle?: Controle
  /** A pausa em vigor; `null` = envios rodando. */
  pausa: { motivo: MotivoDePausa | null } | null
}) {
  const caminho = `/api/admin/contas/${encodeURIComponent(contaId)}/envios`

  if (pausa === null) {
    return (
      <AcaoComConfirmacao
        controle={controle}
        rotulo="Pausar envios"
        titulo={`Pausar os envios de ${nome}?`}
        descricao="O PJ Closer para de iniciar conversas por esta conta até você retomar. As conversas em andamento continuam."
        textoConfirmar="Sim, pausar"
        perigosa
        pedido={{ caminho, metodo: 'POST', corpo: { acao: 'pausar' } }}
        feito="Envios pausados."
      />
    )
  }
  if (pausa.motivo === 'administracao') {
    return (
      <AcaoComConfirmacao
        controle={controle}
        rotulo="Retomar envios"
        titulo={`Retomar os envios de ${nome}?`}
        descricao="Sai a pausa da administração e a conta volta ao estado em que estava antes dela: se o cliente tinha pausado, ou se havia uma pausa de proteção, essa pausa continua valendo. Sem pausa anterior, o PJ Closer volta a iniciar conversas no próximo ciclo."
        textoConfirmar="Sim, retomar"
        pedido={{ caminho, metodo: 'POST', corpo: { acao: 'retomar' } }}
        feito="Envios retomados."
      />
    )
  }
  const porCima = (
    <AcaoComConfirmacao
      controle={controle}
      rotulo="Pausar pela administração"
      titulo={`Pausar os envios de ${nome} pela administração?`}
      descricao="A pausa da administração passa a valer no lugar da pausa atual, e o cliente não consegue retomar os envios. Quando você retomar, a conta volta à pausa em que estava. As conversas em andamento continuam."
      textoConfirmar="Sim, pausar"
      perigosa
      pedido={{ caminho, metodo: 'POST', corpo: { acao: 'pausar' } }}
      feito="Envios pausados pela administração."
    />
  )
  if (controle) return porCima
  return (
    <div className="grid justify-items-start gap-2">
      <p className="text-muted-foreground text-base">
        Os envios já estão pausados{pausa.motivo ? ` (${PAUSA[pausa.motivo]})` : ''}. A pausa da
        administração entra por cima desta e o cliente não consegue retomar enquanto ela durar.
      </p>
      {porCima}
    </div>
  )
}

/** Tirar um número da lista de bloqueio global, com confirmação. */
export function RemoverBloqueio({ telefone }: { telefone: string }) {
  const numero = formatarTelefone(telefone)
  return (
    <AcaoComConfirmacao
      rotulo="Remover da lista"
      titulo={`Remover ${numero} da lista de bloqueio?`}
      descricao="Todas as contas voltam a poder abordar este número. Só remova se o bloqueio foi engano ou se a pessoa pediu para voltar a receber contato."
      textoConfirmar="Sim, remover"
      perigosa
      pequeno
      pedido={{ caminho: '/api/admin/bloqueios', metodo: 'DELETE', corpo: { telefone } }}
      feito={`${numero} saiu da lista de bloqueio.`}
    />
  )
}

/**
 * Isentar a conta da cobrança (acesso completo, sem pagar) ou tirar a isenção. Conta do fundador e
 * conta com assinatura paga em andamento não mostram a ação. Se a isenção tinha tirado um pedido
 * de cancelamento, a janela de tirar avisa que ele volta e quando a conta será apagada (#397).
 */
export function AcoesDeIsencao({
  contaId,
  nome,
  isenta,
  pedidoQueVolta = null,
  controle,
}: {
  controle?: Controle
  contaId: string
  nome: string
  isenta: boolean
  pedidoQueVolta?: { canceladaEm: number; apagarEm: number } | null
}) {
  const caminho = `/api/admin/contas/${encodeURIComponent(contaId)}/isencao`
  return isenta ? (
    <AcaoComConfirmacao
      controle={controle}
      rotulo="Tirar a isenção"
      titulo={`Tirar a isenção de ${nome}?`}
      descricao={
        <>
          A conta volta a ser um usuário sem assinatura: para conectar o WhatsApp e buscar, vai
          precisar assinar. Os envios param no próximo ciclo.
          {pedidoQueVolta ? (
            <>
              {' '}
              <strong className="text-foreground font-semibold">
                Esta conta tinha pedido o cancelamento em {dia(pedidoQueVolta.canceladaEm)}. Ao
                tirar a isenção, o pedido volta a valer e a conta será apagada em{' '}
                {dia(pedidoQueVolta.apagarEm)}, se não assinar antes.
              </strong>
            </>
          ) : null}
        </>
      }
      textoConfirmar="Sim, tirar"
      perigosa
      pedido={{ caminho, metodo: 'POST', corpo: { acao: 'remover' } }}
      feito="Isenção retirada."
    />
  ) : (
    <AcaoComConfirmacao
      controle={controle}
      rotulo="Isentar da cobrança"
      titulo={`Isentar ${nome} da cobrança?`}
      descricao="A conta passa a usar o PJ Closer inteiro sem pagar (como a sua) e não entra nos números de pagantes. Uma reserva de pagamento em aberto é desfeita."
      textoConfirmar="Sim, isentar"
      pedido={{ caminho, metodo: 'POST', corpo: { acao: 'isentar' } }}
      feito="Conta isenta."
    />
  )
}

/** Marcar ou desmarcar a conta de teste (fora de todos os números do painel). */
export function MarcarTeste({
  contaId,
  nome,
  teste,
  controle,
}: {
  controle?: Controle
  contaId: string
  nome: string
  teste: boolean
}) {
  const caminho = `/api/admin/contas/${encodeURIComponent(contaId)}/teste`
  return (
    <AcaoComConfirmacao
      controle={controle}
      rotulo={teste ? 'Desmarcar teste' : 'Marcar como teste'}
      titulo={
        teste ? `${nome} deixa de ser conta de teste?` : `Marcar ${nome} como conta de teste?`
      }
      descricao={
        teste
          ? 'A conta volta a entrar nos números do painel (contas, funil, pagantes, movimento).'
          : 'A conta sai de todos os números do painel (contas, funil, pagantes, movimento). Ela continua funcionando normalmente.'
      }
      textoConfirmar={teste ? 'Sim, desmarcar' : 'Sim, marcar'}
      pedido={{ caminho, metodo: 'POST', corpo: { teste: !teste } }}
      feito={teste ? 'Conta desmarcada.' : 'Conta marcada como teste.'}
    />
  )
}

/**
 * Trial: acesso completo sem pagar por N dias (1 a 30). Uma conta que já teve trial pede a
 * confirmação de um segundo. Com trial em curso, oferece encerrar na hora.
 */
export function AcoesDeTrial({
  contaId,
  nome,
  trialAte,
  agora,
  controle,
}: {
  controle?: Controle
  contaId: string
  nome: string
  trialAte: number | null
  agora: number
}) {
  const caminho = `/api/admin/contas/${encodeURIComponent(contaId)}/trial`
  const emCurso = trialAte !== null && trialAte > agora
  if (emCurso) {
    return (
      <AcaoComConfirmacao
        controle={controle}
        rotulo="Encerrar trial"
        titulo={`Encerrar o trial de ${nome} agora?`}
        descricao="Os envios param na hora. A conta ainda lê e responde as conversas por 3 dias, e o WhatsApp é desconectado em 7 dias se ela não assinar."
        textoConfirmar="Sim, encerrar"
        perigosa
        pedido={{ caminho, metodo: 'POST', corpo: { acao: 'encerrar' } }}
        feito="Trial encerrado."
      />
    )
  }
  const repetir = trialAte !== null
  return (
    <AcaoComConfirmacao
      controle={controle}
      rotulo={repetir ? 'Dar outro trial' : 'Dar trial'}
      titulo={repetir ? `${nome} já teve um trial. Dar outro?` : `Dar trial para ${nome}?`}
      descricao="A conta usa o PJ Closer inteiro sem pagar até o fim do prazo: conecta o WhatsApp, busca e envia. Depois, se não assinar, os envios param, ela lê e responde por 3 dias e o WhatsApp é desconectado em 7 dias."
      textoConfirmar={repetir ? 'Sim, dar outro' : 'Dar trial'}
      quantidade={{ nome: 'dias', rotulo: 'Dias de trial (1 a 30)', min: 1, max: 30, padrao: 7 }}
      pedido={{ caminho, metodo: 'POST', corpo: { acao: 'conceder', repetir } }}
      feito="Trial concedido."
    />
  )
}

/** Quanto tempo fica na tela o aviso de que a recorrência do Pix pode continuar ativa. */
export const DURACAO_DO_AVISO_DA_RECORRENCIA = 20_000

/**
 * A rota do reembolso responde `{ ok, registro, resultado }`. Quando a Woovi não confirma o
 * cancelamento da recorrência do Pix (`resultado.recorrenciaCancelada === false`), o aviso é de
 * atenção e fica mais tempo: o fundador precisa cancelar no painel da Woovi.
 */
function avisarSobreARecorrencia(corpo: unknown): boolean {
  const resultado = (corpo as { resultado?: { recorrenciaCancelada?: unknown } } | null)?.resultado
  if (resultado?.recorrenciaCancelada !== false) return false
  avisar.atencao(
    'Reembolso feito, mas a recorrência do Pix pode continuar ativa',
    'A Woovi não confirmou o cancelamento. Cancele no painel da Woovi para o cliente não ser cobrado de novo.',
    DURACAO_DO_AVISO_DA_RECORRENCIA,
  )
  return true
}

/** Uma escolha numa lista de opções únicas (o alvo do reembolso, o modo de uma chave). */
function Opcoes<T extends string>({
  rotulo,
  nome,
  opcoes,
  valor,
  aoMudar,
  disabled,
}: {
  /** Diz ao leitor de tela o que se escolhe. */
  rotulo: string
  nome: string
  opcoes: { valor: T; titulo: string; descricao: string; desligada?: boolean }[]
  valor: T | null
  aoMudar: (valor: T) => void
  disabled?: boolean
}) {
  return (
    <div role="radiogroup" aria-label={rotulo} className="flex flex-col gap-2">
      {opcoes.map((opcao) => (
        <label
          key={opcao.valor}
          className={cn(
            'border-input has-checked:border-petroleo flex min-h-14 cursor-pointer items-start gap-3 rounded-2xl border-[1.5px] px-3.5 py-3',
            'has-focus-visible:ring-ring has-focus-visible:ring-2',
            opcao.desligada && 'cursor-not-allowed opacity-55',
          )}
        >
          <input
            type="radio"
            name={nome}
            value={opcao.valor}
            checked={valor === opcao.valor}
            disabled={disabled || opcao.desligada}
            onChange={() => aoMudar(opcao.valor)}
            className="accent-petroleo mt-0.5 size-5 shrink-0"
          />
          <span className="min-w-0">
            <span className="block font-semibold break-words">{opcao.titulo}</span>
            <span className="text-muted-foreground block">{opcao.descricao}</span>
          </span>
        </label>
      ))}
    </div>
  )
}

/** Manda o pedido de uma ação e devolve o corpo da resposta, ou o erro para mostrar. */
async function mandar(
  pedido: Pedido,
): Promise<{ ok: true; corpo: unknown } | { ok: false; erro: string }> {
  try {
    const resposta = await fetch(pedido.caminho, {
      method: pedido.metodo,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pedido.corpo),
    })
    const corpo = (await resposta.json().catch(() => null)) as { erro?: string } | null
    return resposta.ok
      ? { ok: true, corpo }
      : { ok: false, erro: corpo?.erro ?? 'Tente de novo em instantes.' }
  } catch {
    return { ok: false, erro: 'Confira sua internet e tente de novo.' }
  }
}

/** O que dá para reembolsar numa conta: a assinatura ou um vendedor adicional (seção 16). */
export interface AlvoDoReembolso {
  /** `null`: a assinatura. */
  adicionalId: string | null
  /** O que acontece depois da devolução, quando não é o texto da assinatura nem o do adicional. */
  consequencia?: string
  /** "Assinatura" ou `Vendedor "<nome>"`. */
  titulo: string
  /** "R$ 97,00 pagos em 05/12, no Pix Automático", ou por que não há o que devolver. */
  descricao: string
  /** Valor do último pagamento, já formatado; `null` sem pagamento para devolver. */
  valor: string | null
  /** Parcelas do último pagamento no cartão (o anual vai em até 3x; ausente = 1). */
  parcelas?: number
}

const ASSINATURA = 'assinatura'

/**
 * Reembolso com alvo: devolve só o último pagamento do alvo escolhido, no provedor (ou só registra,
 * se o dinheiro já foi devolvido pelo painel do provedor). A assinatura reembolsada encerra tudo,
 * inclusive os vendedores adicionais, sem devolver os deles; o vendedor adicional reembolsado
 * encerra só ele.
 */
export function AcoesDeReembolso({
  contaId,
  alvos,
  controle,
  justificativaObrigatoria = false,
}: {
  contaId: string
  /** A assinatura primeiro, depois os vendedores adicionais. */
  alvos: AlvoDoReembolso[]
  /** Aberta pelo menu "Ações" da conta: sem o botão próprio. */
  controle?: Controle
  /** Sem o motivo escrito, o botão vermelho fica apagado (o "Ações" da conta). */
  justificativaObrigatoria?: boolean
}) {
  const router = useRouter()
  const nome = useId()
  const campo = useId()
  const escolhiveis = alvos.filter((alvo) => alvo.valor !== null)
  const [abertaAqui, setAbertaAqui] = useState(false)
  const aberta = controle ? controle.aberta : abertaAqui
  const setAberta = controle ? controle.aoMudar : setAbertaAqui
  const [trabalhando, setTrabalhando] = useState(false)
  const [escolha, setEscolha] = useState<string | null>(null)
  const [soRegistrar, setSoRegistrar] = useState(false)
  const [justificativa, setJustificativa] = useState('')
  const [motivoDoCliente, setMotivoDoCliente] = useState<MotivoDeSaida | ''>('')
  if (escolhiveis.length === 0) return null

  const chave = (alvo: AlvoDoReembolso) => alvo.adicionalId ?? ASSINATURA
  const daAssinatura = (alvo: AlvoDoReembolso) => !alvo.adicionalId
  // Com um alvo só, ele já vem escolhido.
  const alvo =
    escolhiveis.find((a) => chave(a) === escolha) ??
    (escolhiveis.length === 1 ? escolhiveis[0]! : null)
  const temAdicionais = alvos.some((a) => a.adicionalId !== null)

  async function confirmar() {
    if (!alvo) return
    setTrabalhando(true)
    const resultado = await mandar({
      caminho: `/api/admin/contas/${encodeURIComponent(contaId)}/reembolso`,
      metodo: 'POST',
      corpo: {
        devolverNoProvedor: !soRegistrar,
        ...(alvo.adicionalId ? { adicionalId: alvo.adicionalId } : {}),
        justificativa: justificativa.trim() || undefined,
        ...(daAssinatura(alvo) && motivoDoCliente ? { motivoDoCliente } : {}),
      },
    })
    setTrabalhando(false)
    if (!resultado.ok) {
      avisar.erro('A ação não foi feita.', resultado.erro)
    } else {
      if (!avisarSobreARecorrencia(resultado.corpo)) {
        avisar.sucesso(
          soRegistrar ? 'Reembolso registrado.' : 'Reembolso feito.',
          'Ficou registrado no histórico de ações.',
        )
      }
      setJustificativa('')
      setMotivoDoCliente('')
      setEscolha(null)
      setSoRegistrar(false)
    }
    setAberta(false)
    router.refresh()
  }

  return (
    <>
      {controle ? null : (
        <Button variant="destructive" onClick={() => setAberta(true)}>
          Reembolsar
        </Button>
      )}
      <AlertDialog
        open={aberta}
        onOpenChange={(abrir) => (trabalhando ? undefined : setAberta(abrir))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reembolsar o quê?</AlertDialogTitle>
            <AlertDialogDescription>
              Devolve só o último pagamento do alvo escolhido. Não dá para desfazer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Opcoes
            rotulo="Alvo do reembolso"
            nome={nome}
            valor={alvo ? chave(alvo) : null}
            aoMudar={setEscolha}
            disabled={trabalhando}
            opcoes={alvos.map((a) => ({
              valor: chave(a),
              titulo: a.titulo,
              descricao: a.descricao,
              desligada: a.valor === null,
            }))}
          />
          {alvo ? (
            <p role="status" className="bg-atencao-claro text-atencao rounded-2xl px-4 py-3.5">
              {soRegistrar ? 'Não pede a devolução de novo: só registra' : 'Devolve'} {alvo.valor}
              {(alvo.parcelas ?? 1) > 1
                ? `, o valor total pago em ${alvo.parcelas}x: a AbacatePay estorna todas as parcelas de uma vez`
                : ''}
              .{' '}
              {alvo.consequencia
                ? alvo.consequencia
                : alvo.adicionalId
                  ? 'Este vendedor é encerrado e o número dele sai na hora. A assinatura e os outros vendedores seguem.'
                  : `A cobrança recorrente para, a assinatura é encerrada na hora e o WhatsApp da conta é desconectado.${
                      temAdicionais
                        ? ' Os vendedores adicionais são encerrados e os números deles saem na hora, sem devolver o que cada um pagou.'
                        : ''
                    }`}
            </p>
          ) : null}
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <Checkbox
              checked={soRegistrar}
              onCheckedChange={(marcado) => setSoRegistrar(marcado === true)}
              disabled={trabalhando}
            />
            Já devolvi pelo painel do provedor: só registrar
          </label>
          {alvo && daAssinatura(alvo) ? (
            <CampoDoMotivo
              rotulo="Por que o cliente pediu? (opcional)"
              valor={motivoDoCliente}
              aoMudar={setMotivoDoCliente}
              disabled={trabalhando}
            />
          ) : null}
          <div>
            <Label htmlFor={campo}>
              {justificativaObrigatoria
                ? 'Por que você está reembolsando? (vai para o provedor e para o histórico)'
                : 'Motivo (opcional, vai para o provedor e para o histórico)'}
            </Label>
            <Textarea
              id={campo}
              rows={3}
              maxLength={TAMANHO_MAXIMO_DA_JUSTIFICATIVA}
              value={justificativa}
              onChange={(evento) => setJustificativa(evento.target.value)}
              placeholder="Por que você está fazendo isto. Fica no histórico."
              className="mt-1.5"
            />
          </div>
          <AlertDialogFooter>
            <Button variant="outline" disabled={trabalhando} onClick={() => setAberta(false)}>
              Agora não
            </Button>
            <Button
              variant="destructive"
              disabled={trabalhando || !alvo || (justificativaObrigatoria && !justificativa.trim())}
              onClick={confirmar}
            >
              {trabalhando
                ? 'Um instante…'
                : !alvo
                  ? 'Escolha o alvo'
                  : soRegistrar
                    ? 'Sim, registrar o reembolso'
                    : `Sim, reembolsar ${alvo.valor}`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/**
 * Dá uma vaga de vendedor adicional sem cobrança (conta do fundador, isenta, em trial ou caso de
 * suporte). Pede o motivo, que fica no histórico. No teto, o botão fica apagado.
 */
export function LiberarVaga({
  contaId,
  nome,
  noTeto,
  controle,
}: {
  controle?: Controle
  contaId: string
  nome: string
  /** A conta já tem os 2 adicionais: não cabe outra vaga. */
  noTeto: boolean
}) {
  return (
    <AcaoComConfirmacao
      controle={controle}
      rotulo="Liberar vaga sem cobrança"
      titulo={`Liberar uma vaga sem cobrança para ${nome}?`}
      descricao="A conta ganha mais um vendedor sem pagar a mensalidade do vendedor adicional. A vaga soma 30 buscas no Google e 100 na Receita e não entra na receita do painel."
      textoConfirmar="Sim, liberar a vaga"
      botao={noTeto ? 'outline' : 'default'}
      desligada={noTeto}
      rotuloDaJustificativa="Motivo"
      justificativaObrigatoria
      pedido={{
        caminho: `/api/admin/contas/${encodeURIComponent(contaId)}/vendedores`,
        metodo: 'POST',
        corpo: {},
      }}
      feito="Vaga liberada."
    />
  )
}

/** Tira a vaga liberada pelo fundador. Não há período pago: sai na hora. */
export function RemoverVaga({
  contaId,
  adicionalId,
  nome,
  controle,
}: {
  controle?: Controle
  contaId: string
  adicionalId: string
  /** Nome do vendedor. */
  nome: string
}) {
  return (
    <AcaoComConfirmacao
      controle={controle}
      rotulo="Remover vaga"
      titulo={`Remover a vaga de "${nome}"?`}
      descricao="O vendedor é encerrado e o número dele sai agora. A oferta e as campanhas são apagadas; as conversas ficam para leitura."
      textoConfirmar="Sim, remover a vaga"
      perigosa
      botao="outline"
      pequeno
      pedido={{
        caminho: `/api/admin/contas/${encodeURIComponent(contaId)}/vendedores/${encodeURIComponent(adicionalId)}`,
        metodo: 'DELETE',
        corpo: {},
      }}
      feito="Vaga removida."
    />
  )
}

/**
 * Liga ou desliga as empresas novas da Receita (`receita_ligada`, R7.9) para todas as contas, com
 * confirmação e auditoria.
 */
export function ChaveDaReceita({ ligada }: { ligada: boolean }) {
  return ligada ? (
    <AcaoComConfirmacao
      rotulo="Desligar as empresas novas"
      titulo="Desligar as empresas novas para todos?"
      descricao="A busca da Receita, a opção no onboarding e o anúncio somem para todas as contas. Os leads que já vieram da Receita continuam nas campanhas. A carga mensal segue rodando."
      textoConfirmar="Sim, desligar"
      perigosa
      pedido={{ caminho: '/api/admin/receita', metodo: 'POST', corpo: { ligada: false } }}
      feito="Empresas novas desligadas."
    />
  ) : (
    <AcaoComConfirmacao
      rotulo="Ligar as empresas novas"
      titulo="Ligar as empresas novas para todos?"
      descricao="A busca da Receita, a opção no onboarding e o anúncio aparecem para todas as contas na hora."
      textoConfirmar="Sim, ligar"
      pedido={{ caminho: '/api/admin/receita', metodo: 'POST', corpo: { ligada: true } }}
      feito="Empresas novas ligadas."
    />
  )
}
