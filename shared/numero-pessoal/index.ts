// Comparação entre o WhatsApp pessoal cadastrado e outros números. Desde o número único
// (17/11/2026) o número pessoal pode ser o número do bot: o bloqueio que desfazia a conexão saiu.
// Sobra a comparação, usada para não mandar o mesmo aviso duas vezes ao mesmo celular.
import { normalizarCelular } from '../regras/telefone'
import { mesmoNumero } from '../whatsapp/numero'

/**
 * Os dois números são o mesmo celular? Compara no formato normalizado (`55` + DDD + 9 dígitos).
 * Quando um deles não normaliza (o WhatsApp devolve contas antigas sem o nono dígito), valem o DDD
 * e os oito últimos dígitos.
 */
export function ehOMesmoCelular(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false
  const [normalA, normalB] = [normalizarCelular(a), normalizarCelular(b)]
  if (normalA && normalB) return normalA === normalB
  return mesmoNumero(a, b)
}
