// O perfil como o agente lê (`PerfilParaOAgente`) a partir da linha de `perfis_dos_vendedores`.
// Espelha `repositorioDePerfil(...).paraOAgente()` para quem já leu a linha inteira (a resposta do
// bot precisa também das perguntas de qualificação, RF27) e não quer ler o perfil duas vezes. O
// teste `perfil-do-agente.test.ts` confere que os dois dão o mesmo resultado.
import type { PerfilParaOAgente } from '../contratos/agente'
import { trilhaDaOferta } from '../contratos/oferta'
import type { PerfilDeOferta } from '../db/repos/perfil/perfil'

/** `null`: sem perfil, ou o perfil ainda não foi revisado pelo usuário. */
export function perfilParaOAgente(perfil: PerfilDeOferta | null): PerfilParaOAgente | null {
  if (!perfil?.texto || !perfil.nomeDeApresentacao || perfil.revisadoEm === null) return null
  const respostas = Object.fromEntries(
    Object.entries(perfil.respostas ?? {}).filter(([, valor]) => valor?.trim()),
  )
  const texto = (valor: string | null) => (valor?.trim() ? valor.trim() : null)
  const ensino = {
    comoEuFalo: texto(perfil.comoEuFalo),
    garantia: texto(perfil.garantia),
    condicoes: texto(perfil.condicoes),
    materialParaEnviar: texto(perfil.materialParaEnviar),
  }
  return {
    nomeDeApresentacao: perfil.nomeDeApresentacao,
    texto: perfil.texto,
    precoAPartirDeCentavos: perfil.precoAPartirDeCentavos,
    portfolioUrl: perfil.portfolioUrl,
    trilha: trilhaDaOferta(perfil.trilha),
    ...(Object.keys(respostas).length ? { respostasDaEntrevista: respostas } : {}),
    ...Object.fromEntries(Object.entries(ensino).filter(([, valor]) => valor !== null)),
    ...(perfil.perguntasFrequentes.length
      ? { perguntasFrequentes: perfil.perguntasFrequentes }
      : {}),
  }
}
