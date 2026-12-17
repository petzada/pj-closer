// As chaves que o `/assinar` lê para mostrar (ou esconder) as buscas de empresas novas da Receita
// (`receita_ligada`) e o vendedor adicional (`vendedores_adicionais`). Se a leitura falhar, o item
// fica escondido: a falha não pode derrubar a página nem anunciar o que pode não estar liberado.
import type { D1Database } from '@cloudflare/workers-types'

import { modoDosVendedoresAdicionais } from '@shared/db/repos/adicionais/lancamento'
import { receitaLigada } from '@shared/db/repos/receita/chave'

export async function anuncioDaReceitaNoAr(d1: D1Database): Promise<boolean> {
  try {
    return await receitaLigada(d1)
  } catch (erro) {
    console.error('receita: não foi possível ler a chave do anúncio', erro)
    return false
  }
}

export async function anuncioDoVendedorNoAr(d1: D1Database): Promise<boolean> {
  try {
    return (await modoDosVendedoresAdicionais(d1)) !== 'desligado'
  } catch (erro) {
    console.error('vendedores: não foi possível ler a chave do anúncio', erro)
    return false
  }
}
