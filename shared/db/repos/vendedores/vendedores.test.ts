import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { testarIsolamento } from '../../testes/isolamento'
import { repositorioDeVendedores } from './vendedores'

testarIsolamento('vendedores', {
  async semear(d1, contaA) {
    const vendedores = repositorioDeVendedores(d1, contaA)
    await vendedores.renomear(vendedorPrincipalDa(contaA), 'Vendedor de A', 1)
    return { vendedorDeA: vendedorPrincipalDa(contaA) }
  },
  tentativas: {
    'ler o vendedor de A': (d1, contaB, { vendedorDeA }) =>
      repositorioDeVendedores(d1, contaB).obter(vendedorDeA),
    'ler a janela de A pelo id': async (d1, contaB, { vendedorDeA }) => {
      // Vendedor de outra conta não existe para B: vale a janela padrão, nunca a de A.
      const janela = await repositorioDeVendedores(d1, contaB).janela(vendedorDeA)
      return janela.inicioMinutos === 540 ? null : janela
    },
    'renomear o vendedor de A': (d1, contaB, { vendedorDeA }) =>
      repositorioDeVendedores(d1, contaB).renomear(vendedorDeA, 'invasão', 2),
    'trocar a janela do vendedor de A': (d1, contaB, { vendedorDeA }) =>
      repositorioDeVendedores(d1, contaB).salvarJanela(
        vendedorDeA,
        { dias: [6], inicioMinutos: 480, fimMinutos: 500 },
        2,
      ),
    'marcar a comemoração de A como vista': (d1, contaB, { vendedorDeA }) =>
      repositorioDeVendedores(d1, contaB).marcarComemoracaoVista(vendedorDeA, 2),
    'registrar o aceite da oferta de A': (d1, contaB, { vendedorDeA }) =>
      repositorioDeVendedores(d1, contaB).registrarAceiteDaOferta(vendedorDeA, 2),
  },
})
