// Um exemplo de primeira mensagem por estilo, só para o usuário sentir o tom ao escolher, no jeito
// da trilha da conta (sem trilha: sites). A mensagem de verdade é escrita pela IA para cada
// empresa, em primeira pessoa, como o próprio usuário, citando só o nicho e a cidade da empresa.
// Fora da trilha de sites, site nunca entra na conversa (decisões, seção 13).
import type { IdDoEstilo } from '@shared/agente/estilos'
import { trilhaDaOferta, type TrilhaDeOferta } from '@shared/contratos/oferta'

const EXEMPLOS: Record<TrilhaDeOferta, Record<IdDoEstilo, string>> = {
  sites: {
    direto:
      'Oi! Aqui é a Ana. Faço sites para barbearias de Santo André, e a Barbearia do Zé ainda não tem um site próprio. Faz sentido eu te mostrar como ficaria?',
    consultivo:
      'Olá! Aqui é a Ana. Trabalho com sites para barbearias aqui de Santo André e queria entender uma coisa: como os clientes novos chegam até vocês hoje?',
    proximo:
      'Oi, tudo bem? 😊 Aqui é a Ana. Faço sites para barbearias aqui de Santo André e pensei em vocês: posso te contar rapidinho como um site ajuda a barbearia?',
    formal:
      'Boa tarde. Meu nome é Ana. Desenvolvo sites para barbearias de Santo André. Vocês teriam interesse em conhecer a proposta?',
  },
  marketing: {
    direto:
      'Oi! Aqui é a Ana. Cuido de anúncios e redes sociais para barbearias de Santo André. Faz sentido eu te mostrar como trazer mais clientes pelo Instagram?',
    consultivo:
      'Olá! Aqui é a Ana. Trabalho com anúncios para barbearias aqui de Santo André e queria entender uma coisa: como vocês atraem clientes novos hoje?',
    proximo:
      'Oi, tudo bem? 😊 Aqui é a Ana. Cuido do Instagram de barbearias aqui de Santo André e pensei em vocês: já anunciam para quem mora perto?',
    formal:
      'Boa tarde. Meu nome é Ana. Faço a gestão de anúncios de barbearias de Santo André. Vocês teriam interesse em conhecer a proposta?',
  },
  outra: {
    direto:
      'Oi! Aqui é a Ana. Forneço produtos para barbearias de Santo André. Faz sentido eu te mandar a lista do que temos e os preços?',
    consultivo:
      'Olá! Aqui é a Ana. Atendo barbearias aqui de Santo André e queria entender uma coisa: como vocês resolvem hoje a compra dos produtos do dia a dia?',
    proximo:
      'Oi, tudo bem? 😊 Aqui é a Ana. Atendo barbearias aqui de Santo André e pensei em vocês: posso te contar rapidinho o que eu ofereço?',
    formal:
      'Boa tarde. Meu nome é Ana. Atendo barbearias de Santo André. Vocês teriam interesse em conhecer a proposta?',
  },
}

/** O exemplo do estilo na trilha da conta (sem trilha: sites). */
export function exemploDoEstiloNaBusca(estilo: IdDoEstilo, trilha?: TrilhaDeOferta | null): string {
  return EXEMPLOS[trilhaDaOferta(trilha)][estilo]
}
