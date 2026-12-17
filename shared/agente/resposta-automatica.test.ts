import { describe, expect, it } from 'vitest'
import type { MensagemDoHistorico } from '../contratos/agente'
import {
  JANELA_DA_RESPOSTA_AUTOMATICA_MS,
  JANELA_DO_TEXTO_AUTOMATICO_MS,
  eRepasse,
  pareceRespostaAutomatica,
  podeAguardarRespostaAutomatica,
  soReacaoOuFigurinha,
  soRespostaAutomatica,
} from './resposta-automatica'

// Respostas automáticas reais que o bot tratou como recusa em produção (nov/2026), com nomes e
// links trocados.
const AUTOMATICAS = [
  'Olá! Seja bem vindo (a) ao Salão Exemplo ✨️\nCom a alta demanda, pedimos a compreensão para o início do atendimento. Você está na lista de espera, aguarde um momento e logo será atendido (a) 😊\nCaso queira atendimento mais rápido, ligar no (11)90000-0001\n\nNosso horário de funcionamento 🕒:\nDe Terça-feira à sábado\nDas 08:00 às 20h00',
  '💖 *Olá, linda* 💖  Bem-vinda ao Espaço Exemplo ! Estamos felizes em te receber !🥰🌸  Para agendar seu atendimento, por favor, nos informe:   *Seu nome completo:*',
  '🐟Bar Exemplo🐟 agradece seu contato.😀  ✅Tabela de preços do rodízio. R$ 64,90 por pessoa.',
  'Advocacia Exemplo agradece seu contato. Como podemos ajudar?',
  'Olá! Para melhorar o nosso atendimento, ele agora ficou centralizado no número: (11) 90000-0000',
  '👋 Bom dia , seja bem-vindo!  📅 Este é o link para você agendar!! https://agendaservico.com/exemplo',
  '💈 Barbearia Exemplo A 💈  Obrigado pelo seu contato!  Agende seu horário agora mesmo pelo link: https://agende.online/w/exemplo  Caso prefira, aguarde que em breve retornaremos sua mensagem. 🫡🔥',
  'Olá! Seja muito bem-vindo(a) à *Odonto Exemplo*. Eu sou a Patrícia e vou te ajudar com o seu atendimento por aqui. 😊  Para que eu possa te atender da melhor forma, pode me dizer o seu nome?',
  'Barbearia Exemplo B agradece seu contato. No momento estamos em atendimento e assim que possível retornaremos. Para agilizar click no link e faça seu agendamento https://sites.appbarber.com.br/exemplo',
  '*Olá! Este é o atendimento eletrônico da Pet Loja 4* 🐶  Abertos das 08h às 20h e aos domingos das 09h às 14h  *Digite o número da opção desejada.*  *[ 1 ]* - Banho & tosa',
  'Opa tudo bem! 🙂 Pensando em facilitar ainda mais seu atendimento, a Barbearia Exemplo C agora conta com agendamento online. Agende seu horário: https://exemplo.app',
  'Caso não consiga realizar seu agendamento online, deixe seu recado, assim que possível retornaremos.  Horário de atendimento:  Segunda à Sexta-Feira  9h às 12h',
  'Barbearia Exemplo D agradece seu contato. Agende seu horário. Pelo. Link https://exemplo.gendo.app',
  'Agradecemos sua mensagem. Não estamos disponíveis no momento, logo te respondo  Ou se preferir agende seu horário pelo link  https://exemplo.gendo.app',
  'Olá!  Já já te atenderemos😃  Se quiser, você pode agendar agora mesmo pelo nosso link: https://sites.appbarber.com.br/exemplo',
  'Olá! Agradecemos o contato. No momento, este canal é dedicado ao atendimento dos clientes da Barbearia. Como sua mensagem se trata de uma oferta de serviço, vou passar seu contato para a nossa equipe. Alguém retornará em breve.',
  'Agradecemos seu contato.  Como podemos ajudar? Consultar Placa Simples ou IPVA R$ 50,00',
  'Olá! Que bom ter você aqui na Clínica. 💙  Só peço um instante para lhe atender com toda a atenção.',
  'Esta é uma mensagem automática. Retornaremos o mais breve possível.',
  // Caso real depois do primeiro deploy do fix (18/11/2026).
  // Casos reais de 19/11/2026 que escaparam da regra.
  'Barbearia Exemplo E agradece . Como podemos ajudar?',
  'Mensagem finalizada por tempo de inatividade.',
  'Pronto, já te conectei com uma pessoa da nossa equipe e ela te responde aqui mesmo neste chat.',
  'Vou chamar alguém da nossa equipe para continuar com você e cuidar disso direitinho.',
  'Olá! 😊 Que bom receber seu contato. Eu sou a Ana, especialista em loiros e cuidados capilares. Para que eu possa te informar o valor com precisão, poderia me contar um pouco sobre o seu cabelo?',
]

// Frases de gente (muitas tiradas de conversas reais): nunca automáticas.
const HUMANAS = [
  'Bom dia',
  'Oi, quem fala?',
  'quanto custa?',
  'Eu uso um app chamado figaro, por lá eles agendam',
  'Aguarde que vou chamar o dono',
  'Como posso ajudar?',
  'Estou aposentada, apenas finalizando processos, e por isso não tenho mais escritório.',
  'Olá bom dia, nós agradecemos o contato mais não podemos ter o site, somos franquia.',
  'Bom dia, Leonardo. Agradecemos a oferta, mas já possuimos o nosso site.',
  'Me envia uma proposta',
  'Tratar com responsável em loja física',
  'ja temos nossos sites e sistemas, muito obrigado',
  'Isso é mensagem automática?',
  'Seja bem-vindo! Isso é um robô?',
  'Vamos agendar uma reunião, me manda o link',
  'para marcar, me manda o link',
  'Qual o horário de atendimento de vocês?',
  'Dr. Yoshihico não está na clinica hoje, vou repassar a sua mensagem para ele',
  'vou passar para a Dra e caso ela tenha interesse entraremos em contato',
  'Vou chamar o dono, um minuto',
]

// Recusa ganha da cara de automática.
const RECUSAS = [
  'não tenho interesse',
  'pare de mandar mensagem',
  'Olá João Pedro, obrigado pelo contato! 😊 No momento não temos interesse nesse tipo de serviço.',
  'Seja bem-vindo! Não temos interesse, obrigado.',
  'Barbearia X agradece seu contato. Não me mande mais mensagens.',
]

describe('resposta automática de atendimento', () => {
  it.each(AUTOMATICAS)('automática: %s', (texto) => {
    expect(pareceRespostaAutomatica(texto)).toBe(true)
  })

  it.each(HUMANAS)('humana: %s', (texto) => {
    expect(pareceRespostaAutomatica(texto)).toBe(false)
  })

  it.each(RECUSAS)('recusa nunca é automática: %s', (texto) => {
    expect(pareceRespostaAutomatica(texto)).toBe(false)
  })

  it('texto vazio não é automático', () => {
    expect(pareceRespostaAutomatica('')).toBe(false)
    expect(pareceRespostaAutomatica('  ✨ ')).toBe(false)
  })
})

describe('leva nova do lead só de resposta automática', () => {
  let n = 0
  const msg = (
    autor: MensagemDoHistorico['autor'],
    texto: string | null,
    tipo: MensagemDoHistorico['tipo'] = 'texto',
  ): MensagemDoHistorico => ({ id: `m${(n += 1)}`, autor, tipo, texto, criadoEm: n })
  const abordagem = msg('bot', 'Oi, tudo bem? Vi que vocês ainda não têm site.')

  it('uma ou várias bolhas automáticas depois da abordagem: sim', () => {
    expect(soRespostaAutomatica([abordagem, msg('lead', AUTOMATICAS[0])])).toBe(true)
    expect(
      soRespostaAutomatica([abordagem, msg('lead', AUTOMATICAS[12]), msg('lead', AUTOMATICAS[13])]),
    ).toBe(true)
  })

  it('qualquer frase humana, imagem ou áudio sem transcrição na leva: não', () => {
    expect(
      soRespostaAutomatica([abordagem, msg('lead', AUTOMATICAS[0]), msg('lead', 'Bom dia')]),
    ).toBe(false)
    expect(
      soRespostaAutomatica([abordagem, msg('lead', AUTOMATICAS[0]), msg('lead', null, 'imagem')]),
    ).toBe(false)
    expect(soRespostaAutomatica([abordagem, msg('lead', null, 'audio')])).toBe(false)
  })

  it('só a leva depois da última mensagem do nosso lado conta', () => {
    const historico = [
      abordagem,
      msg('lead', AUTOMATICAS[0]),
      msg('bot', 'Oi! Posso falar com o responsável?'),
      msg('lead', 'Sou eu, pode falar'),
    ]
    expect(soRespostaAutomatica(historico)).toBe(false)
    expect(soRespostaAutomatica([...historico, msg('bot', 'Ótimo!')])).toBe(false)
  })

  it('leva automática que chega até 1 hora depois (celular da empresa reconectando): sim', () => {
    const nossa = msg('bot', 'Oi, tudo bem?')
    const tarde: MensagemDoHistorico = {
      ...msg('lead', AUTOMATICAS[0]),
      criadoEm: nossa.criadoEm + JANELA_DO_TEXTO_AUTOMATICO_MS + 1,
    }
    expect(soRespostaAutomatica([nossa, tarde])).toBe(false)
    // casos reais: ausência e menu chegaram 9, 10 e 35 minutos depois da abordagem
    for (const minutos of [4, 9, 35]) {
      const logo: MensagemDoHistorico = { ...tarde, criadoEm: nossa.criadoEm + minutos * 60_000 }
      expect(soRespostaAutomatica([nossa, logo])).toBe(true)
    }
    // frase de gente depois de meia hora continua com o modelo
    const gente: MensagemDoHistorico = {
      ...msg('lead', 'Bom dia, quem fala?'),
      criadoEm: nossa.criadoEm + 30 * 60_000,
    }
    expect(soRespostaAutomatica([nossa, gente])).toBe(false)
  })

  it('o lead já escreveu como gente antes nesta conversa: não', () => {
    const historico = [
      abordagem,
      msg('lead', 'Oi, pode falar'),
      msg('bot', 'Vi que vocês ainda não têm site.'),
      msg('lead', AUTOMATICAS[0]),
    ]
    expect(soRespostaAutomatica(historico)).toBe(false)
  })

  it('automática de novo depois de uma retomada, sem gente no meio: sim', () => {
    const historico = [
      abordagem,
      msg('lead', AUTOMATICAS[3]),
      msg('bot', 'Oi de novo! Passando para saber se posso ajudar.'),
      msg('lead', AUTOMATICAS[3]),
    ]
    expect(soRespostaAutomatica(historico)).toBe(true)
  })

  it('sem mensagem nova do lead: não', () => {
    expect(soRespostaAutomatica([abordagem])).toBe(false)
    expect(soRespostaAutomatica([])).toBe(false)
  })
})

describe('trava do aguardar (atendente virtual reconhecido pelo modelo)', () => {
  const EBJ =
    '*EBJ Odontologia:* Olá! No momento, posso ajudar apenas com assuntos relacionados ao atendimento odontológico da clínica'
  const MINUTO = 60_000
  const em = (
    id: string,
    autor: MensagemDoHistorico['autor'],
    texto: string | null,
    criadoEm: number,
    tipo: MensagemDoHistorico['tipo'] = 'texto',
  ): MensagemDoHistorico => ({ id, autor, tipo, texto, criadoEm })
  const abordagem = em('a', 'bot', 'Oi, tudo bem? Vi que vocês ainda não têm site.', 0)

  it('a regra fixa não reconhece o atendente de IA, mas a trava deixa aguardar logo depois da abordagem', () => {
    const historico = [abordagem, em('l1', 'lead', EBJ, MINUTO)]
    expect(soRespostaAutomatica(historico)).toBe(false)
    expect(podeAguardarRespostaAutomatica(historico)).toBe(true)
    expect(
      podeAguardarRespostaAutomatica([
        ...historico,
        em('l2', 'lead', 'Como você ajuda clínicas nessa área?', 2 * MINUTO),
      ]),
    ).toBe(true)
  })

  it('leva que começa ou termina fora da janela: não (a pessoa que escreve depois não fica calada)', () => {
    expect(
      podeAguardarRespostaAutomatica([
        abordagem,
        em('l1', 'lead', EBJ, JANELA_DA_RESPOSTA_AUTOMATICA_MS + 1),
      ]),
    ).toBe(false)
    expect(
      podeAguardarRespostaAutomatica([
        abordagem,
        em('l1', 'lead', EBJ, MINUTO),
        em('l2', 'lead', 'Oi, aqui é a Joana da recepção', 30 * MINUTO),
      ]),
    ).toBe(false)
  })

  it('o lead já escreveu como gente antes: não', () => {
    expect(
      podeAguardarRespostaAutomatica([
        abordagem,
        em('l1', 'lead', 'Oi, pode falar', MINUTO),
        em('b2', 'bot', 'Vi que vocês ainda não têm site.', 2 * MINUTO),
        em('l2', 'lead', EBJ, 3 * MINUTO),
      ]),
    ).toBe(false)
  })

  it('recusa, pergunta se é robô, mensagem sem texto ou sem mensagem nossa antes: não', () => {
    expect(
      podeAguardarRespostaAutomatica([abordagem, em('l1', 'lead', 'não tenho interesse', MINUTO)]),
    ).toBe(false)
    expect(
      podeAguardarRespostaAutomatica([abordagem, em('l1', 'lead', null, MINUTO, 'imagem')]),
    ).toBe(false)
    expect(
      podeAguardarRespostaAutomatica([
        abordagem,
        em('l1', 'lead', 'Isso é mensagem automática?', MINUTO),
      ]),
    ).toBe(false)
    expect(podeAguardarRespostaAutomatica([em('l1', 'lead', EBJ, MINUTO)])).toBe(false)
    expect(podeAguardarRespostaAutomatica([abordagem])).toBe(false)
  })
})

describe('leva nova só de reação ou figurinha', () => {
  const m = (
    autor: MensagemDoHistorico['autor'],
    texto: string | null,
    tipo: MensagemDoHistorico['tipo'] = 'texto',
    id = Math.random().toString(),
  ): MensagemDoHistorico => ({ id, autor, tipo, texto, criadoEm: 1 })
  const abordagem = m('bot', 'Oi! Aqui é o Rafael, crio sites para salões.')

  it('reação ou figurinha sozinhas: sim', () => {
    expect(soReacaoOuFigurinha([abordagem, m('lead', '[reação 👍]', 'outro')])).toBe(true)
    expect(soReacaoOuFigurinha([abordagem, m('lead', '[figurinha]', 'outro')])).toBe(true)
  })

  it('com texto, vídeo, documento ou contato na leva: não', () => {
    expect(
      soReacaoOuFigurinha([
        abordagem,
        m('lead', '[reação 👍]', 'outro'),
        m('lead', 'quanto custa?'),
      ]),
    ).toBe(false)
    expect(soReacaoOuFigurinha([abordagem, m('lead', '[vídeo]', 'outro')])).toBe(false)
    expect(soReacaoOuFigurinha([abordagem, m('lead', '[contato]', 'outro')])).toBe(false)
    expect(soReacaoOuFigurinha([abordagem])).toBe(false)
  })

  it('👍 a uma pergunta de sim ou não é um sim: o modelo decide', () => {
    const simOuNao = m('bot', 'Ele cria sites para clínicas. Faz sentido conversarmos sobre isso?')
    expect(soReacaoOuFigurinha([simOuNao, m('lead', '[reação 👍]', 'outro')])).toBe(false)
    // figurinha, ou 👍 a uma pergunta aberta, segue sem resposta
    expect(soReacaoOuFigurinha([simOuNao, m('lead', '[figurinha]', 'outro')])).toBe(true)
    const aberta = m('bot', 'Como vocês recebem clientes novos hoje?')
    expect(soReacaoOuFigurinha([aberta, m('lead', '[reação 👍]', 'outro')])).toBe(true)
  })
})

describe('repasse a outra pessoa', () => {
  const m = (
    autor: MensagemDoHistorico['autor'],
    texto: string,
    criadoEm: number,
  ): MensagemDoHistorico => ({ id: `${autor}${criadoEm}`, autor, tipo: 'texto', texto, criadoEm })

  it('reconhece o repasse, mas não pergunta nem recusa', () => {
    expect(eRepasse('Já te conectei com a nossa equipe para continuar a conversa.')).toBe(true)
    expect(eRepasse('Vou deixar sua mensagem com a responsável para avaliação.')).toBe(true)
    expect(eRepasse('Obrigada, Felipe. Vou encaminhar sua mensagem para a responsável.')).toBe(true)
    expect(eRepasse('Quer que eu passe para o time conversar com você?')).toBe(false)
    expect(eRepasse('Não tenho interesse, vou deixar sua mensagem de lado')).toBe(false)
    expect(eRepasse('Bom dia, quanto custa?')).toBe(false)
  })

  it('o aguardar vale depois de conversa quando a leva nova só repassa (caso real de 19/11)', () => {
    const historico = [
      m('bot', 'Oi! Aqui é o Lucas, crio sites.', 1),
      m('lead', 'Quer que eu passe para o time conversar com você sobre presença na internet?', 2),
      m('bot', 'Pode sim, obrigado!', 3),
      m('lead', 'Pronto, já te conectei com a nossa equipe. Eles respondem aqui mesmo.', 4),
    ]
    expect(podeAguardarRespostaAutomatica(historico)).toBe(true)
    // conversa de verdade depois disso: a trava volta a valer
    expect(
      podeAguardarRespostaAutomatica([...historico.slice(0, 3), m('lead', 'Quanto custa?', 4)]),
    ).toBe(false)
  })
})
