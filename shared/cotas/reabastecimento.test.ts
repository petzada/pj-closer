import { describe, expect, it } from 'vitest'
import { DIA_MS, HORA_MS } from '../contratos/tempo'
import { br } from '../regras/testes/apoio'
import {
  blocoCheio,
  dentroDoHorarioDosAvisos,
  ehMinutoDaPassada,
  esperaDepoisDeFalha,
  filaCurta,
  limiteDoAutomatico,
  motivoDaFilaAcabando,
  planoComVizinhas,
  planoDepoisDaVizinha,
  planoDepoisDoBloco,
  planoInicial,
  planoLocalizado,
  podeAvisarDeNovo,
  situacaoVigente,
  proximoPasso,
} from './reabastecimento'

const CIDADE = {
  retangulo: {
    baixo: { latitude: -23, longitude: -47 },
    alto: { latitude: -22, longitude: -46 },
  },
  centro: { latitude: -22.5, longitude: -46.5 },
  uf: 'SP',
  municipio: 'São Paulo',
}

describe('plano do reabastecimento', () => {
  it('esgota a cidade em blocos (o cheio se divide até o nível 2) e depois passa às vizinhas', () => {
    let plano = planoLocalizado(planoInicial(), CIDADE)
    expect(plano.blocos).toHaveLength(4)

    // O primeiro quarto veio cheio: vira quatro pedaços de nível 2, buscados antes dos outros.
    plano = planoDepoisDoBloco(plano, true)
    expect(plano.blocos).toHaveLength(7)
    expect(plano.blocos[0].nivel).toBe(2)
    // No nível 2, cheio não divide mais.
    plano = planoDepoisDoBloco(plano, true)
    expect(plano.blocos).toHaveLength(6)

    for (let i = 0; i < 6; i += 1) plano = planoDepoisDoBloco(plano, false)
    expect(plano.etapa).toBe('vizinhas')
    expect(proximoPasso(plano)).toEqual({ tipo: 'procurar_vizinhas' })
  })

  it('começa pelo bloco do centro, e não por um canto do retângulo', () => {
    // Valinhos no Google em 15/12/2026: o centro fica no quarto nordeste.
    const centro = { latitude: -22.9691, longitude: -46.9958 }
    const plano = planoLocalizado(planoInicial(), {
      ...CIDADE,
      retangulo: {
        baixo: { latitude: -23.0453, longitude: -47.0748 },
        alto: { latitude: -22.9267, longitude: -46.9628 },
      },
      centro,
    })
    const contem = ({ baixo, alto }: (typeof plano.blocos)[number]) =>
      baixo.latitude <= centro.latitude &&
      centro.latitude <= alto.latitude &&
      baixo.longitude <= centro.longitude &&
      centro.longitude <= alto.longitude
    expect(contem(plano.blocos[0])).toBe(true)
    // O bloco dividido também segue do centro para fora.
    expect(contem(planoDepoisDoBloco(plano, true).blocos[0])).toBe(true)
  })

  it('bloco cheio de empresas da cidade ao lado não se divide', () => {
    expect(blocoCheio(3, 20)).toBe(true)
    expect(blocoCheio(3, 19)).toBe(false)
    expect(blocoCheio(2, 40)).toBe(false)
  })

  it('vizinhas sem a própria cidade nem repetidas, até 10; acabadas, esgotado', () => {
    const plano = planoComVizinhas(
      { ...planoInicial(), etapa: 'vizinhas', centro: CIDADE.centro },
      'São Paulo, SP',
      ['Sao Paulo', 'Osasco', 'osasco', ...Array.from({ length: 12 }, (_, i) => `Cidade ${i}`)],
    )
    expect(plano.vizinhas[0]).toBe('Osasco')
    expect(plano.vizinhas).toHaveLength(10)
    expect(proximoPasso(plano)).toEqual({ tipo: 'vizinha', cidade: 'Osasco' })

    let fim = plano
    for (let i = 0; i < 10; i += 1) fim = planoDepoisDaVizinha(fim)
    expect(fim.etapa).toBe('esgotado')
    expect(proximoPasso(fim)).toBeNull()
    expect(planoComVizinhas(plano, 'Osasco', []).etapa).toBe('esgotado')
  })
})

describe('travas', () => {
  it('fila curta é menos de 1 dia no ritmo; o automático deixa a reserva da busca manual', () => {
    expect(filaCurta(29, 30)).toBe(true)
    expect(filaCurta(30, 30)).toBe(false)
    expect(limiteDoAutomatico(300)).toBe(270)
    expect(limiteDoAutomatico(900)).toBe(810)
    expect(limiteDoAutomatico(20)).toBe(0)
  })

  it('espera depois de falha do Google: 1 h, 4 h e depois 24 h', () => {
    expect(esperaDepoisDeFalha(1)).toBe(HORA_MS)
    expect(esperaDepoisDeFalha(2)).toBe(4 * HORA_MS)
    expect(esperaDepoisDeFalha(7)).toBe(DIA_MS)
  })

  it('passada a cada 10 minutos; aviso só em dia útil, das 9h às 18h', () => {
    expect(ehMinutoDaPassada(br('2026-12-14T10:03'))).toBe(true)
    expect(ehMinutoDaPassada(br('2026-12-14T10:04'))).toBe(false)
    expect(dentroDoHorarioDosAvisos(br('2026-12-14T09:00'))).toBe(true)
    expect(dentroDoHorarioDosAvisos(br('2026-12-14T18:00'))).toBe(false)
    expect(dentroDoHorarioDosAvisos(br('2026-12-13T10:00'))).toBe(false)
  })
})

describe('aviso de fila acabando', () => {
  it('só quando o automático não resolve', () => {
    const ligada = (situacao: Parameters<typeof motivoDaFilaAcabando>[0][number]['situacao']) => ({
      reabastecer: true,
      situacao,
      empresasNovas: false,
    })
    const desligada = { reabastecer: false, situacao: null, empresasNovas: false }
    expect(motivoDaFilaAcabando([desligada])).toBe('desligado')
    expect(motivoDaFilaAcabando([desligada, ligada(null)])).toBeNull()
    expect(motivoDaFilaAcabando([ligada('ok')])).toBeNull()
    // Falha do Google é problema nosso: a espera tenta de novo, sem aviso.
    expect(motivoDaFilaAcabando([ligada('falhou')])).toBeNull()
    expect(motivoDaFilaAcabando([ligada('sem_empresas'), ligada('sem_cota')])).toBe('sem_cota')
    expect(motivoDaFilaAcabando([ligada('sem_empresas'), desligada])).toBe('sem_empresas')
    expect(motivoDaFilaAcabando([])).toBeNull()
  })

  it('empresas novas não têm busca automática, e a trava de estoque passa na frente', () => {
    const doGoogle = { reabastecer: true, situacao: null, empresasNovas: false }
    // Mesmo com a coluna ligada, a campanha de empresas novas não busca sozinha.
    const novas = { reabastecer: true, situacao: null, empresasNovas: true }
    expect(motivoDaFilaAcabando([novas])).toBe('empresas_novas')
    // Com uma do Google ainda buscando, o automático resolve; desligada, o que há a fazer é ligar.
    expect(motivoDaFilaAcabando([novas, doGoogle])).toBeNull()
    expect(motivoDaFilaAcabando([novas, { ...doGoogle, reabastecer: false }])).toBe('desligado')
    expect(motivoDaFilaAcabando([novas, doGoogle], { estoqueTravado: true })).toBe('estoque')
    expect(motivoDaFilaAcabando([novas], { estoqueTravado: true })).toBe('estoque')
  })

  it('o sem cota de um mês que passou não vale mais', () => {
    const agora = br('2027-01-01T09:00')
    expect(situacaoVigente('sem_cota', br('2026-12-31T23:00'), agora)).toBeNull()
    expect(situacaoVigente('sem_cota', br('2027-01-01T00:10'), agora)).toBe('sem_cota')
    expect(situacaoVigente('sem_empresas', br('2026-12-01T10:00'), agora)).toBe('sem_empresas')
  })

  it('no máximo um a cada 2 dias', () => {
    const agora = br('2026-12-14T10:00')
    expect(podeAvisarDeNovo(null, agora)).toBe(true)
    expect(podeAvisarDeNovo(agora - 2 * DIA_MS + 1, agora)).toBe(false)
    expect(podeAvisarDeNovo(agora - 2 * DIA_MS, agora)).toBe(true)
  })
})
