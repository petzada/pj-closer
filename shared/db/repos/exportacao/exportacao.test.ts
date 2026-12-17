import { describe, expect, it } from 'vitest'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeOcultos } from '../ocultos/ocultos'
import { separarLinhas } from '../../../planilha/importacao'
import { BOM, celula, montarCsv, telefoneDaExportacao } from './csv'
import { repositorioDeExportacao } from './exportacao'
import { T0, abordada } from './testes/apoio'

describe('linhas da exportação', () => {
  it('traz as empresas abordadas com campanha, estágio, datas de Brasília, valor e fatos; fora as de fora do funil e as excluídas', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'exportacao')
    await abordada(d1, contaId, {
      nome: 'Padaria do Zé',
      telefone: '5511911110001',
      ultimaMensagemEm: T0 + 60_000,
      estagio: 'fechado',
      campanha: 'Padarias SP',
      valorDaVendaCentavos: 123_450,
      fatosDoLead: ['Tem duas lojas', 'Quer site até o Natal'],
    })
    await abordada(d1, contaId, {
      nome: 'Quem chamou',
      telefone: '5511911110002',
      ultimaMensagemEm: T0 + 120_000,
      origem: 'externa',
    })
    await abordada(d1, contaId, {
      nome: 'Excluída',
      telefone: '5511911110003',
      ultimaMensagemEm: T0,
    })
    await repositorioDeOcultos(d1, contaId).ocultar(
      { telefone: '5511911110003', lugarId: null, nome: 'Excluída' },
      T0 + 1,
    )

    const { linhas, cortada } = await repositorioDeExportacao(d1, contaId).linhas()

    expect(cortada).toBe(false)
    expect(linhas).toEqual([
      {
        nome: 'Padaria do Zé',
        telefone: '(11) 91111-0001',
        cidade: 'São Paulo',
        ramo: 'Padaria',
        campanha: 'Padarias SP',
        estagio: 'Fechado',
        abordado_em: '08/12/2026 12:30',
        ultima_mensagem_em: '08/12/2026 12:31',
        valor_fechado: '1234,50',
        fatos_do_lead: 'Tem duas lojas | Quer site até o Natal',
      },
    ])
  })

  it('respeita o filtro de estágio e de "precisa de você"', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'exportacao')
    await abordada(d1, contaId, {
      nome: 'Interessada',
      telefone: '5511911110011',
      ultimaMensagemEm: T0,
      estagio: 'interessado',
      precisaDoUsuario: true,
    })
    await abordada(d1, contaId, {
      nome: 'Perdida',
      telefone: '5511911110012',
      ultimaMensagemEm: T0,
      estagio: 'perdido',
    })
    const repo = repositorioDeExportacao(d1, contaId)

    expect((await repo.linhas({ estagio: 'perdido' })).linhas.map((l) => l.nome)).toEqual([
      'Perdida',
    ])
    expect((await repo.linhas({ precisaDoUsuario: true })).linhas.map((l) => l.nome)).toEqual([
      'Interessada',
    ])
  })

  it('no teto, saem as mais recentes, lidas em partes, e o resultado avisa do corte', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'exportacao')
    for (let i = 0; i < 4; i += 1)
      await abordada(d1, contaId, {
        nome: `Empresa ${i}`,
        telefone: `551191111002${i}`,
        ultimaMensagemEm: T0 + i * 60_000,
      })
    const repo = repositorioDeExportacao(d1, contaId)

    const noTeto = await repo.linhas({}, 4)
    expect(noTeto.cortada).toBe(false)
    expect(noTeto.linhas).toHaveLength(4)

    const acima = await repo.linhas({}, 3)
    expect(acima.cortada).toBe(true)
    expect(acima.linhas.map((l) => l.nome)).toEqual(['Empresa 3', 'Empresa 2', 'Empresa 1'])
  })
})

describe('tipo de empresa e telefone', () => {
  it('sem categoria do Google, o tipo de empresa é o da busca ou da planilha', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1, 'exportacao-ramo')
    await abordada(d1, contaId, {
      nome: 'Da planilha',
      telefone: '5511911110041',
      ultimaMensagemEm: T0,
      categoria: null,
      nichoDaBusca: 'barbearia',
    })
    const { linhas } = await repositorioDeExportacao(d1, contaId).linhas()
    expect(linhas[0]).toMatchObject({ ramo: 'barbearia' })
  })

  it('o telefone sai como texto e a importação lê de volta o mesmo número', () => {
    const numeros = ['5511999998888', '551133334444']
    const exportados = numeros.map(telefoneDaExportacao)
    expect(exportados).toEqual(['(11) 99999-8888', '(11) 3333-4444'])
    // Nada que a planilha leia como número ou fórmula.
    for (const texto of exportados) expect(celula(texto)).toBe(texto)
    const { empresas } = separarLinhas(
      exportados.map((telefone, i) => ({ linha: i + 2, nome: `E${i}`, telefone })),
    )
    expect(empresas.map((e) => e.telefone)).toEqual(numeros)
  })
})

describe('formato do arquivo', () => {
  it('célula que começa como fórmula ganha apóstrofo; aspas, separador e quebra de linha ficam entre aspas', () => {
    for (const inicio of ['=', '+', '-', '@', '\t', '\r'])
      expect(celula(`${inicio}HYPERLINK("x")`).replace(/^"/, '')).toMatch(/^'/)
    expect(celula('=1+1')).toBe("'=1+1")
    expect(celula('Bar "do Zé"; centro')).toBe('"Bar ""do Zé""; centro"')
    expect(celula('linha 1\nlinha 2')).toBe('"linha 1\nlinha 2"')
    expect(celula('Padaria do Zé')).toBe('Padaria do Zé')
  })

  it('sai com BOM, cabeçalho em português e linhas separadas por ;', () => {
    const csv = montarCsv([
      {
        nome: '@Zé',
        telefone: '5511911110001',
        cidade: '',
        ramo: '',
        campanha: '',
        estagio: 'Abordado',
        abordado_em: '',
        ultima_mensagem_em: '',
        valor_fechado: '',
        fatos_do_lead: '',
      },
    ])
    expect(csv.startsWith(BOM)).toBe(true)
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Nome;Telefone;Cidade;Tipo de empresa;Campanha;Estágio;Abordada em;Última mensagem em;Valor fechado (R$);O que a empresa contou',
      "'@Zé;5511911110001;;;;Abordado;;;;",
      '',
    ])
  })
})

testarIsolamento('exportação do funil e das conversas', {
  async semear(d1, contaA) {
    await abordada(d1, contaA, {
      nome: 'Empresa de A',
      telefone: '5511911119999',
      ultimaMensagemEm: T0,
      campanha: 'Campanha de A',
    })
    return null
  },
  tentativas: {
    'exportar as empresas abordadas de A': async (d1, contaB) =>
      (await repositorioDeExportacao(d1, contaB).linhas()).linhas,
  },
})
