import { testarIsolamento } from '../../testes/isolamento'
import { cnpjDeTeste } from '../../../conta/testes/cnpj-de-teste'
import { repositorioDoCnpjDaConta } from './cnpj'

testarIsolamento('CNPJ da conta', {
  async semear(d1, contaA) {
    const cnpj = cnpjDeTeste()
    await repositorioDoCnpjDaConta(d1, contaA).gravar(
      { cnpj, razaoSocial: 'EMPRESA A EXEMPLO LTDA' },
      1,
    )
    return { cnpj }
  },
  tentativas: {
    'ler o CNPJ de A': async (d1, contaB) => repositorioDoCnpjDaConta(d1, contaB).obter(),
    'tomar o CNPJ de A': async (d1, contaB, { cnpj }) => {
      const resultado = await repositorioDoCnpjDaConta(d1, contaB).gravar(
        { cnpj, razaoSocial: 'OUTRA EXEMPLO LTDA' },
        2,
      )
      return resultado === 'gravado'
    },
  },
})
