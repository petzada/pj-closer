// Endereço a partir do CEP, no navegador, para o formulário do Pix Automático: a pessoa digita o
// CEP e só falta o número. Consulta a ViaCEP e, se ela falhar, a BrasilAPI (as duas abertas, sem
// chave, com CORS). Só o CEP sai do navegador; nada é gravado. Falha de consulta não trava nada:
// a pessoa preenche à mão.

export interface EnderecoDoCep {
  rua: string
  bairro: string
  cidade: string
  uf: string
}

const TEMPO_LIMITE_MS = 4_000

type Registro = Record<string, unknown>
const textoDe = (valor: unknown) => (typeof valor === 'string' ? valor.trim() : '')

function daViaCep(corpo: Registro): EnderecoDoCep | null {
  if (corpo.erro) return null
  const endereco = {
    rua: textoDe(corpo.logradouro),
    bairro: textoDe(corpo.bairro),
    cidade: textoDe(corpo.localidade),
    uf: textoDe(corpo.uf).toUpperCase(),
  }
  return endereco.cidade && endereco.uf ? endereco : null
}

function daBrasilApi(corpo: Registro): EnderecoDoCep | null {
  const endereco = {
    rua: textoDe(corpo.street),
    bairro: textoDe(corpo.neighborhood),
    cidade: textoDe(corpo.city),
    uf: textoDe(corpo.state).toUpperCase(),
  }
  return endereco.cidade && endereco.uf ? endereco : null
}

/** `null` quando o CEP não existe ou nenhuma das consultas respondeu. */
export async function buscarEnderecoPeloCep(
  cep: string,
  buscar: typeof fetch = fetch,
): Promise<EnderecoDoCep | null> {
  const digitos = cep.replace(/\D/g, '')
  if (digitos.length !== 8) return null
  const fontes: [string, (corpo: Registro) => EnderecoDoCep | null][] = [
    [`https://viacep.com.br/ws/${digitos}/json/`, daViaCep],
    [`https://brasilapi.com.br/api/cep/v1/${digitos}`, daBrasilApi],
  ]
  for (const [url, ler] of fontes) {
    try {
      const resposta = await buscar(url, { signal: AbortSignal.timeout(TEMPO_LIMITE_MS) })
      // CEP inexistente: a ViaCEP responde 200 com `erro`, a BrasilAPI, 404. Não adianta insistir.
      if (resposta.status === 404) return null
      if (!resposta.ok) continue
      const corpo = (await resposta.json()) as unknown
      if (typeof corpo !== 'object' || corpo === null) continue
      const registro = corpo as Registro
      if (registro.erro) return null
      const endereco = ler(registro)
      if (endereco) return endereco
    } catch {
      // Fora do ar ou tempo-limite: tenta a próxima.
    }
  }
  return null
}
