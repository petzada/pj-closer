'use client'

import {
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  useForm,
  useFormContext,
  useFormState,
  type DefaultValues,
  type FieldValues,
  type RefCallBack,
  type UseFormReturn,
} from 'react-hook-form'
import type { z } from 'zod'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

// Padrão de formulário com validação (react-hook-form + zod). As mensagens de erro vêm do
// esquema zod, então escreva-as lá, em português e dizendo como corrigir:
//
//   const esquema = z.object({
//     nicho: z.string().trim().min(2, 'Diga que tipo de empresa você procura.'),
//     cidade: z.string().trim().min(2, 'Diga a cidade.'),
//   })
//
//   const formulario = useFormulario(esquema, { nicho: '', cidade: '' })
//
//   <Formulario formulario={formulario} aoEnviar={async (valores) => { ... }}>
//     <CampoDeTexto nome="nicho" rotulo="Tipo de empresa" placeholder="Ex.: barbearia" />
//     <CampoDeTexto nome="cidade" rotulo="Cidade" ajuda="Só uma cidade por busca." />
//     <BotaoDeEnviar>Buscar</BotaoDeEnviar>
//   </Formulario>

/** Cria o formulário já ligado ao esquema zod. A validação roda ao sair do campo e ao enviar. */
export function useFormulario<Entrada extends FieldValues, Saida extends FieldValues>(
  esquema: z.ZodType<Saida, Entrada>,
  valoresIniciais: DefaultValues<Entrada>,
) {
  return useForm<Entrada, unknown, Saida>({
    resolver: zodResolver(esquema),
    defaultValues: valoresIniciais,
    mode: 'onTouched',
  })
}

/** O <form>. `aoEnviar` só é chamada com os valores já validados. */
export function Formulario<Entrada extends FieldValues, Saida extends FieldValues>({
  formulario,
  aoEnviar,
  aoInvalido,
  className,
  children,
}: {
  formulario: UseFormReturn<Entrada, unknown, Saida>
  aoEnviar: (valores: Saida) => void | Promise<void>
  /** Envio barrado pela validação: recebe os nomes dos campos com erro. */
  aoInvalido?: (campos: string[]) => void
  className?: string
  children: ReactNode
}) {
  return (
    <Form {...formulario}>
      <form
        noValidate
        onSubmit={formulario.handleSubmit(
          aoEnviar,
          aoInvalido ? (erros) => aoInvalido(Object.keys(erros)) : undefined,
        )}
        className={cn('grid gap-5', className)}
      >
        {children}
      </form>
    </Form>
  )
}

const semAssinatura = () => () => {}

/**
 * Falso no servidor e na hidratação; verdadeiro depois dela e em todo componente montado já no
 * navegador (navegação sem passar pelo servidor).
 */
export function useHidratado() {
  return useSyncExternalStore(
    semAssinatura,
    () => true,
    () => false,
  )
}

/**
 * O que a pessoa escreve antes da hidratação (rede lenta: o campo já está na tela, o JavaScript
 * ainda não) fica só no elemento: o React o preserva, mas o formulário segue com o valor inicial, e
 * a próxima renderização apagaria o texto. Ao hidratar, o formulário adota o que está no campo
 * (inclusive o campo apagado). Montado já no navegador, não faz nada.
 *
 * Devolve `ligar`, que envolve o `ref` do `field` e entrega o elemento aos dois:
 *
 *   const ligar = useEscritoAntesDaHidratacao(nome)
 *   <Input {...field} ref={ligar(field.ref)} />
 */
export function useEscritoAntesDaHidratacao(nome: string) {
  const { getValues, setValue } = useFormContext()
  const hidratado = useHidratado()
  const veioDoServidor = useRef(!hidratado)
  const elemento = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const no = elemento.current
    if (!veioDoServidor.current || !no) return
    veioDoServidor.current = false
    if (no.value !== String(getValues(nome) ?? '')) setValue(nome, no.value, { shouldDirty: true })
  }, [getValues, setValue, nome])
  return useCallback(
    (refDoCampo: RefCallBack) => (no: HTMLInputElement | HTMLTextAreaElement | null) => {
      elemento.current = no
      refDoCampo(no)
    },
    [],
  )
}

interface PropsDoCampo {
  /** Nome do campo no esquema zod. */
  nome: string
  /** Texto acima do campo. Sempre visível: não use só o placeholder. */
  rotulo: ReactNode
  /** Frase curta abaixo do campo, explicando o que preencher. */
  ajuda?: ReactNode
}

/** Campo de uma linha com rótulo, ajuda e mensagem de erro. Aceita as props de <input>. */
export function CampoDeTexto({
  nome,
  rotulo,
  ajuda,
  className,
  ...props
}: PropsDoCampo & Omit<ComponentProps<'input'>, 'name'>) {
  const { control } = useFormContext()
  const ligar = useEscritoAntesDaHidratacao(nome)

  return (
    <FormField
      control={control}
      name={nome}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>{rotulo}</FormLabel>
          <FormControl comAjuda={!!ajuda}>
            <Input {...props} {...field} ref={ligar(field.ref)} value={field.value ?? ''} />
          </FormControl>
          {ajuda ? <FormDescription>{ajuda}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

/** Campo de várias linhas (perfil de oferta, mensagem). Aceita as props de <textarea>. */
export function CampoDeTextoLongo({
  nome,
  rotulo,
  ajuda,
  className,
  ...props
}: PropsDoCampo & Omit<ComponentProps<'textarea'>, 'name'>) {
  const { control } = useFormContext()
  const ligar = useEscritoAntesDaHidratacao(nome)

  return (
    <FormField
      control={control}
      name={nome}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>{rotulo}</FormLabel>
          <FormControl comAjuda={!!ajuda}>
            <Textarea {...props} {...field} ref={ligar(field.ref)} value={field.value ?? ''} />
          </FormControl>
          {ajuda ? <FormDescription>{ajuda}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

/** Lista de escolha. As opções entram como <option> em `children`. */
export function CampoDeEscolha({
  nome,
  rotulo,
  ajuda,
  className,
  children,
  ...props
}: PropsDoCampo & Omit<ComponentProps<'select'>, 'name'>) {
  const { control } = useFormContext()

  return (
    <FormField
      control={control}
      name={nome}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>{rotulo}</FormLabel>
          <FormControl comAjuda={!!ajuda}>
            <Select {...props} {...field} value={field.value ?? ''}>
              {children}
            </Select>
          </FormControl>
          {ajuda ? <FormDescription>{ajuda}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

/** Caixa de marcar com o texto ao lado (filtro "sem site", aceites). O valor é verdadeiro ou falso. */
export function CampoDeMarcar({
  nome,
  rotulo,
  ajuda,
  className,
  disabled,
}: PropsDoCampo & { className?: string; disabled?: boolean }) {
  const { control } = useFormContext()

  return (
    <FormField
      control={control}
      name={nome}
      render={({ field }) => (
        <FormItem className={cn('gap-1.5', className)}>
          <div className="flex items-start gap-3">
            <FormControl comAjuda={!!ajuda}>
              <Checkbox
                ref={field.ref}
                name={field.name}
                checked={!!field.value}
                onCheckedChange={(marcado) => field.onChange(marcado)}
                onBlur={field.onBlur}
                disabled={disabled ?? field.disabled}
                className="mt-0.5"
              />
            </FormControl>
            <div className="grid gap-1">
              <FormLabel className="font-medium">{rotulo}</FormLabel>
              {ajuda ? <FormDescription>{ajuda}</FormDescription> : null}
            </div>
          </div>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

/**
 * Botão que envia o formulário. Enquanto o envio está em andamento, trava e mostra o girador no
 * lugar do rótulo (`carregando` do `Button`), sem mudar de tamanho.
 */
export function BotaoDeEnviar({
  children,
  enviando,
  ...props
}: ComponentProps<typeof Button> & {
  /** O verbo que aparece enquanto envia ("Salvando…", "Buscando…"). */
  enviando?: string
}) {
  const { isSubmitting } = useFormState()

  return (
    <Button
      type="submit"
      {...props}
      carregando={isSubmitting ? (enviando ?? true) : props.carregando}
    >
      {children}
    </Button>
  )
}
