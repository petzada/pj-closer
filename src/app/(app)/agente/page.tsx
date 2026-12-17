// "/agente" abre a primeira aba da tela do agente.
import { redirect } from 'next/navigation'

export default function Agente() {
  redirect('/agente/perguntas')
}
