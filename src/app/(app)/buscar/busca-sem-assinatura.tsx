// Tela Buscar para quem ainda não assina (DESIGN.md, estados de Buscar): o bloco de ouro convida a
// assinar e o formulário aparece travado atrás dele, para a pessoa ver o que vem depois. Embaixo,
// a busca de exemplo do onboarding (a prévia). Nenhuma busca no Google sai daqui: as rotas de
// busca exigem assinatura ativa (`comAssinante`).
import Link from 'next/link'

import { BlocoDeOuro } from '@/components/base/blocos'
import { Secao } from '@/components/base/pagina'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ConversaDaPrevia, EmpresasDaPrevia } from '@/app/(onboarding)/comecar/passos/previa'
import { previaComResultado, type PreviaDoOnboarding } from '@/app/api/onboarding/_lib/previa'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'

export function BuscaSemAssinatura({
  previa,
  emNomeDe,
}: {
  previa: PreviaDoOnboarding | null
  emNomeDe: string
}) {
  const comPrevia = previa && previaComResultado(previa) ? previa : null
  const quantas = comPrevia
    ? comPrevia.paraAbordar === 1
      ? '1 empresa'
      : `${comPrevia.paraAbordar} empresas`
    : ''

  return (
    <div className="grid gap-4">
      <BlocoDeOuro className="flex flex-col gap-3.5">
        <div>
          <p className="text-xl font-extrabold">Assine para buscar empresas</p>
          <p className="mt-1.5">
            O PJ Closer busca no Google Maps as empresas da sua cidade e aborda por você. São até
            100 buscas por mês, com até 60 empresas por vez.
          </p>
        </div>
        <Link href={ROTA_DE_ASSINATURA} className={buttonVariants({ className: 'w-full' })}>
          Assinar
        </Link>
      </BlocoDeOuro>

      {/* O formulário travado: mostra o que a assinatura libera, sem deixar buscar. */}
      <div aria-hidden="true" className="grid gap-4">
        <div className="grid gap-2">
          <p className="font-semibold">Tipo de empresa</p>
          <Input disabled tabIndex={-1} placeholder="Ex.: barbearia" />
        </div>
        <div className="grid gap-2">
          <p className="font-semibold">Cidade</p>
          <Input disabled tabIndex={-1} placeholder="Ex.: Campinas" />
        </div>
        <Button disabled tabIndex={-1} className="w-full">
          Buscar empresas
        </Button>
      </div>

      {comPrevia ? (
        <Secao
          titulo={`Sua busca de exemplo: ${comPrevia.nicho} em ${comPrevia.cidade}`}
          descricao={`Achamos ${quantas} para abordar, entre as ${comPrevia.encontradas} que o Google mostrou. Nada foi enviado.`}
          className="mt-2"
        >
          <EmpresasDaPrevia empresas={comPrevia.empresas} cidade={comPrevia.cidade} />
          {comPrevia.mensagem ? (
            <ConversaDaPrevia
              empresa={comPrevia.mensagem.empresa}
              texto={comPrevia.mensagem.texto}
              emNomeDe={emNomeDe}
            />
          ) : null}
        </Secao>
      ) : null}
    </div>
  )
}
