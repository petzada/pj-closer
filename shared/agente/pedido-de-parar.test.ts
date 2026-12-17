import { describe, expect, it } from 'vitest'
import { pedidoClaroDeParar } from './pedido-de-parar'
import { pedeParaParar } from './recusa'

describe('pedido claro de parar (regra fixa: a mensagem inteira é o pedido)', () => {
  it.each([
    'pare',
    'Pare!',
    'PARE',
    'parem',
    'para de mandar',
    'Pare de mandar.',
    'para de mandar mensagem',
    'pode parar de mandar mensagem',
    'não mande mais mensagem',
    'não manda mais mensagens',
    'tira meu número da lista',
    'me deixa em paz',
    'Pare de mandar mensagens.',
    'para de me mandar mensagem',
    'Não, pare de mandar mensagem',
    'Não, pare',
    'por favor, pare',
    'Pare, por favor',
    'oi, pare de mandar mensagem por favor',
    'não quero mais receber mensagens',
    'não quero receber mais mensagens, obrigado',
    'não me mande mais mensagens',
    'não me chame mais',
    'me tira da lista',
    'me tira dessa lista',
    'me remova da sua lista',
    'já falei pra parar',
    'já falei pra parar de mandar mensagem',
  ])('para: %s', (texto) => {
    expect(pedidoClaroDeParar(texto)).toBe(true)
  })

  // A tabela de falsos positivos da revisão: nenhuma pode casar.
  it.each([
    'O pessoal vê o anúncio mas não entra em contato',
    'Coloquei o celular em não perturbe, respondo depois',
    'Desculpa a hora, espero que não incomode',
    'Sábado não quero ser incomodado, me chama segunda',
    'Não quero ser incomodado por ligação, prefiro mensagem',
    'Por telefone não quero contato',
    'Ligação eu não quero receber',
    'Quem disse que não quero mais?',
    'Então se eu não gostar é só falar que não quero mais?',
    'Do fornecedor atual eu não quero mais',
    'Só o básico, não quero mais nada, obrigado',
    'E as fotos, não manda mais?',
    'Por que você não me manda mais mensagens?',
    'Áudio não manda mais, por favor',
    'Calma, não vou te bloquear, pode mandar',
    'Esse outro número que fica me ligando eu vou bloquear',
    'O cliente vê o preço e sai fora',
    'Isso sai fora do meu orçamento',
    'Quero parar de mandar mensagem manual pros meus clientes, vocês automatizam?',
    'Para de mandar mensagem nesse número, fala com o dono no 11 99999-0000',
    'Não precisa parar de mandar mensagem',
    'Eu não falei pra parar de mandar',
    'Imagina, para com isso',
    'Guarda aí, não apaga meu contato',
    'O Google sempre remove meu número',
    'Como faço o descadastro dos meus clientes?',
    'não pare',
    'pare de mandar áudio, manda texto',
    // outros casos que só o modelo pode julgar
    'não',
    'não quero',
    'não quero mais',
    'não tenho interesse',
    'agora não',
    'para?',
    'pare de mandar mensagem?',
    'pode parar aí no escritório amanhã?',
    'parei de usar o outro fornecedor',
    'para mim serve',
    'me tira uma dúvida',
    // ambíguas mesmo como mensagem inteira: ficam para o modelo
    'para',
    'Para!',
    'Para 😂',
    'Chega',
    'Para com isso 😂',
    'para com isso',
    'Ok, para',
    'Ok, pare',
    'para, obrigado',
    'Sai fora!',
    'sai fora',
    // preferência de canal, não pedido de parar
    'Não quero receber mensagem',
    'não quero receber mensagens, me liga',
    'não quero mais receber ligação, só WhatsApp',
    'vou bloquear um horário pra gente conversar',
    'remove esse telefone do site e coloca o novo',
    'oi',
    'obrigado',
    '',
  ])('não para: %s', (texto) => {
    expect(pedidoClaroDeParar(texto)).toBe(false)
  })

  it('mensagem longa nunca casa, mesmo terminando num pedido', () => {
    expect(pedidoClaroDeParar('olha eu já te expliquei tudo ontem então por favor pare')).toBe(
      false,
    )
  })

  it('a regra larga (bloqueio global, depois da decisão do modelo) continua a da main', () => {
    // a regressão do estreitamento anterior: a vírgula some na normalização
    expect(pedeParaParar('Não, pare de mandar mensagem')).toBe(true)
    expect(pedeParaParar('para de mandar mensagem')).toBe(true)
    expect(pedeParaParar('não tenho interesse')).toBe(true)
  })
})
