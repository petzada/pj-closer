// Tratadores das rotas de `/api/vendedores` (decisões, seção 16): a lista dos vendedores da conta
// com o número e o estado da vaga, renomear, perfil, estilos, horário, número, aceite da oferta e a
// criação (`criando` → `ativo`). As rotas só conferem a sessão e o vendedor da URL; os testes chamam
// direto.
//
// O vendedor vem da URL, então nunca vale sem conferência: `vendedorDaRota` confere o id contra a
// conta da sessão (`daConta`). Id de outra conta, apagado ou inexistente responde 404, sem dizer se
// existe em outro lugar. O perfil, os estilos e o número reaproveitam os tratadores de `api/conta` e
// `api/numero`, com o vendedor nas dependências.
import { z } from 'zod'
import type { IdConta } from '@shared/contratos/conta'
import type { Instante } from '@shared/contratos/tempo'
import type { IdVendedor } from '@shared/contratos/vendedor'
import { adicionalEmVigor, repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import {
  janelaDoVendedor,
  repositorioDeVendedores,
  type Vendedor,
} from '@shared/db/repos/vendedores/vendedores'
import { errosDaJanela } from '@shared/regras/janela'
import { vendedorDaConta } from '@/lib/vendedor-atual'
import type { Dependencias } from '../../onboarding/_lib/dependencias'
import { erro, lerCorpo } from '../../onboarding/_lib/http'
import { estadoNaTela, type EstadoDoNumeroNaTela } from '../../numero/_lib/situacao'

/** Tamanho máximo do nome do vendedor (seção 16). */
export const TAMANHO_DO_NOME = 30

export const VENDEDOR_NAO_ENCONTRADO = 'Vendedor não encontrado.'

/**
 * O vendedor da URL, conferido contra a conta da sessão, ou a resposta 404. Quem recebe o vendedor
 * passa a usar o id dele (nunca o texto da URL).
 */
export async function vendedorDaRota(
  deps: Pick<Dependencias, 'd1' | 'contaId'>,
  daUrl: string,
): Promise<{ ok: true; vendedor: Vendedor } | { ok: false; resposta: Response }> {
  const vendedor = await vendedorDaConta(deps.d1, deps.contaId, daUrl)
  if (!vendedor) return { ok: false, resposta: erro(404, VENDEDOR_NAO_ENCONTRADO) }
  return { ok: true, vendedor }
}

/** O que a lista de vendedores mostra de cada um. */
export interface VendedorNaLista {
  id: IdVendedor
  nome: string
  papel: Vendedor['papel']
  estado: Vendedor['estado']
  numero: { estado: EstadoDoNumeroNaTela; numero: string | null }
  /** A vaga do adicional (o principal não tem). */
  adicional: {
    estado: string
    origem: string
    /** Até quando o período pago vale (`null`: liberada ou sem período). */
    periodoAte: Instante | null
    /** Pediu o cancelamento: segue até o fim do período. */
    canceladoEm: Instante | null
    emVigor: boolean
  } | null
  ofertaAceitaEm: Instante | null
}

async function naLista(
  d1: Dependencias['d1'],
  contaId: IdConta,
  vendedor: Vendedor,
): Promise<VendedorNaLista> {
  const [conexao, adicional] = await Promise.all([
    repositorioDeConexoes(d1, contaId, vendedor.id).obterAtiva(),
    vendedor.papel === 'adicional'
      ? repositorioDeAdicionais(d1, contaId).doVendedor(vendedor.id)
      : Promise.resolve(null),
  ])
  return {
    id: vendedor.id,
    nome: vendedor.nome,
    papel: vendedor.papel,
    estado: vendedor.estado,
    numero: { estado: estadoNaTela(conexao), numero: conexao?.numero ?? null },
    adicional: adicional
      ? {
          estado: adicional.estado,
          origem: adicional.origem,
          periodoAte: adicional.periodoAte,
          canceladoEm: adicional.canceladoEm,
          emVigor: adicionalEmVigor(adicional),
        }
      : null,
    ofertaAceitaEm: vendedor.ofertaAceitaEm,
  }
}

/** GET /api/vendedores: os vendedores da conta (sem os apagados), o principal primeiro. */
export async function listarVendedores(deps: Dependencias): Promise<Response> {
  const vendedores = (await repositorioDeVendedores(deps.d1, deps.contaId).listar()).filter(
    (v) => v.apagadoEm === null,
  )
  const lista = await Promise.all(vendedores.map((v) => naLista(deps.d1, deps.contaId, v)))
  return Response.json({ vendedores: lista })
}

const esquemaDoNome = z.object({
  nome: z
    .string({ error: 'Dê um nome ao vendedor.' })
    .transform((nome) => nome.replace(/\s+/g, ' ').trim())
    .pipe(
      z
        .string()
        .min(1, 'Dê um nome ao vendedor.')
        .max(TAMANHO_DO_NOME, `Use até ${TAMANHO_DO_NOME} letras.`),
    ),
})

/** PATCH /api/vendedores/<id>: troca o nome (até 30 letras). */
export async function renomearVendedor(
  requisicao: Request,
  deps: Dependencias,
  vendedor: Vendedor,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoNome)
  if (!corpo.ok) return corpo.resposta
  const repo = repositorioDeVendedores(deps.d1, deps.contaId)
  const renomeado = await repo.renomear(vendedor.id, corpo.dados.nome, deps.agora)
  if (!renomeado) return erro(404, VENDEDOR_NAO_ENCONTRADO)
  return Response.json(await naLista(deps.d1, deps.contaId, renomeado))
}

const esquemaDoHorario = z.object({
  janela: z.object(
    {
      dias: z.array(z.number().int(), { error: 'Escolha pelo menos um dia.' }),
      inicioMinutos: z.number({ error: 'Escolha o horário de início.' }).int(),
      fimMinutos: z.number({ error: 'Escolha o horário de fim.' }).int(),
    },
    { error: 'Escolha os dias e os horários de envio.' },
  ),
})

/** PUT /api/vendedores/<id>/horario: a janela de envio do vendedor (a mesma regra da conta). */
export async function salvarHorario(
  requisicao: Request,
  deps: Dependencias,
  vendedor: Vendedor,
): Promise<Response> {
  const corpo = await lerCorpo(requisicao, esquemaDoHorario)
  if (!corpo.ok) return corpo.resposta
  const problemas = errosDaJanela(corpo.dados.janela)
  if (problemas.length) return erro(422, problemas.join(' '), { janela: problemas.join(' ') })
  const repo = repositorioDeVendedores(deps.d1, deps.contaId)
  await repo.salvarJanela(vendedor.id, corpo.dados.janela, deps.agora)
  return Response.json({ janela: janelaDoVendedor(await repo.obter(vendedor.id)) })
}

/**
 * POST /api/vendedores/<id>/oferta/aceite: a pessoa aceita a responsabilidade pela oferta deste
 * vendedor (a mesma declaração da conta, por vendedor). Repetir não muda a data.
 */
export async function aceitarOferta(deps: Dependencias, vendedor: Vendedor): Promise<Response> {
  const repo = repositorioDeVendedores(deps.d1, deps.contaId)
  await repo.registrarAceiteDaOferta(vendedor.id, deps.agora)
  const atual = await repo.obter(vendedor.id)
  return Response.json({ ofertaAceitaEm: atual?.ofertaAceitaEm ?? null })
}

export const FALTA_O_PERFIL = 'Termine o perfil da oferta deste vendedor antes de ativar.'
export const FALTA_O_ACEITE =
  'Aceite a responsabilidade pela oferta deste vendedor antes de ativar.'
export const VAGA_FORA_DE_VIGOR =
  'A vaga deste vendedor não está em dia. Confira a cobrança dele em Conta.'

/**
 * POST /api/vendedores/<id>/ativar: fim da criação do adicional. Exige o perfil revisado, o aceite
 * da oferta e a vaga em vigor; o número pode vir depois (sem número, ele só não envia). Repetir com
 * o vendedor já ativo devolve o mesmo resultado.
 */
export async function ativarVendedor(deps: Dependencias, vendedor: Vendedor): Promise<Response> {
  if (vendedor.papel !== 'adicional') return erro(409, 'O vendedor principal já está ativo.')
  if (vendedor.estado === 'encerrado') return erro(409, VAGA_FORA_DE_VIGOR)
  if (vendedor.estado === 'criando') {
    const [perfil, adicional] = await Promise.all([
      repositorioDePerfil(deps.d1, deps.contaId, vendedor.id).paraOAgente(),
      repositorioDeAdicionais(deps.d1, deps.contaId).doVendedor(vendedor.id),
    ])
    if (!perfil) return erro(409, FALTA_O_PERFIL)
    if (vendedor.ofertaAceitaEm === null) return erro(409, FALTA_O_ACEITE)
    if (!adicional || !adicionalEmVigor(adicional)) return erro(409, VAGA_FORA_DE_VIGOR)
    await repositorioDeVendedores(deps.d1, deps.contaId).ativar(vendedor.id, deps.agora)
  }
  const atual = await repositorioDeVendedores(deps.d1, deps.contaId).obter(vendedor.id)
  if (!atual) return erro(404, VENDEDOR_NAO_ENCONTRADO)
  return Response.json(await naLista(deps.d1, deps.contaId, atual))
}
