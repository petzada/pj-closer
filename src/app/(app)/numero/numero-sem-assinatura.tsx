// Tela Número para quem ainda não assina. Nenhuma chamada ao provedor sai daqui: a conexão no
// WhatsMiau só é criada depois do pagamento (`comPagante` nas rotas do número).
//
// Novo onboarding (26/11/2026): "Iniciar campanha" leva para cá. A tela mostra
// "Conectar meu WhatsApp", que leva a `/assinar`; depois do pagamento, o QR code.
import { BlocoDeOuro } from '@/components/base/blocos'
import { Secao } from '@/components/base/pagina'
import type { ResumoDaPrevia } from '@/app/api/onboarding/_lib/previa'
import { ConectarSemAssinatura } from './conectar-sem-assinatura'

const ORIENTACOES = [
  {
    titulo: 'Escolha o número',
    texto:
      'Pode ser o WhatsApp que você já usa ou um chip só para o PJ Closer. Use um número que tenha WhatsApp há algum tempo, com foto e nome no perfil: número recém-criado é o que o WhatsApp mais restringe.',
  },
  {
    titulo: 'Prefira o WhatsApp Business',
    texto:
      'É gratuito e feito para empresas: nome, descrição e horário de atendimento passam mais confiança para quem recebe a mensagem.',
  },
  {
    titulo: 'Deixe esse celular ligado e com internet',
    texto:
      'O WhatsApp desconecta os aparelhos ligados a ele se o celular principal ficar muitos dias sem abrir o aplicativo.',
  },
]

export function NumeroSemAssinatura({
  previa = null,
}: {
  /** A prévia do onboarding, quando deu resultado. */
  previa?: ResumoDaPrevia | null
  /** Mantido por compatibilidade: o preço fica na página de assinatura. */
  precoCentavos?: number | null
}) {
  return (
    <div className="grid gap-4">
      {/* Conta nova: o bloco de ouro é o próximo passo. */}
      <BlocoDeOuro className="flex flex-col gap-3">
        <h2 className="text-xl font-extrabold">Conecte seu WhatsApp</h2>
        <p>
          O PJ Closer vai abordar as empresas pelo número que você conectar
          {previa ? `, começando pelas de ${previa.nicho.toLowerCase()} em ${previa.cidade}` : ''}.
        </p>
        <ConectarSemAssinatura />
      </BlocoDeOuro>
      <Orientacoes />
    </div>
  )
}

function Orientacoes() {
  return (
    <Secao titulo="Enquanto isso, deixe pronto">
      <ol className="grid gap-4">
        {ORIENTACOES.map((item, i) => (
          <li key={item.titulo} className="flex gap-3">
            <span
              aria-hidden="true"
              className="bg-pedra flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold"
            >
              {i + 1}
            </span>
            <div>
              <p className="font-semibold">{item.titulo}</p>
              <p className="text-muted-foreground mt-0.5">{item.texto}</p>
            </div>
          </li>
        ))}
      </ol>
    </Secao>
  )
}
