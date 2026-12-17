'use client'

import * as React from 'react'
import {
  Controller,
  FormProvider,
  useFormContext,
  useFormState,
  type ControllerProps,
  type FieldPath,
  type FieldValues,
} from 'react-hook-form'

import { cn } from '@/lib/utils'
import { Label } from '@/components/ui/label'

// Peças de formulário sobre o react-hook-form. Para o caso comum (rótulo, campo, ajuda e erro),
// use <Formulario> e <CampoDeTexto> de `components/base/formulario`, que já juntam estas peças.

const Form = FormProvider

type FormFieldContextValue<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
> = {
  name: TName
}

const FormFieldContext = React.createContext<FormFieldContextValue | null>(null)

const FormField = <
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
>({
  ...props
}: ControllerProps<TFieldValues, TName>) => {
  return (
    <FormFieldContext.Provider value={{ name: props.name }}>
      <Controller {...props} />
    </FormFieldContext.Provider>
  )
}

const useFormField = () => {
  const fieldContext = React.useContext(FormFieldContext)
  const itemContext = React.useContext(FormItemContext)
  if (!fieldContext || !itemContext) {
    throw new Error('useFormField precisa estar dentro de <FormField> e <FormItem>.')
  }

  const { getFieldState } = useFormContext()
  const formState = useFormState({ name: fieldContext.name })
  const fieldState = getFieldState(fieldContext.name, formState)
  const { id } = itemContext

  return {
    id,
    name: fieldContext.name,
    formItemId: `${id}-campo`,
    formDescriptionId: `${id}-ajuda`,
    formMessageId: `${id}-erro`,
    ...fieldState,
  }
}

type FormItemContextValue = {
  id: string
}

const FormItemContext = React.createContext<FormItemContextValue | null>(null)

function FormItem({ className, ...props }: React.ComponentProps<'div'>) {
  const id = React.useId()

  return (
    <FormItemContext.Provider value={{ id }}>
      <div data-slot="form-item" className={cn('grid gap-2', className)} {...props} />
    </FormItemContext.Provider>
  )
}

function FormLabel({ className, ...props }: React.ComponentProps<'label'>) {
  const { formItemId } = useFormField()

  return <Label data-slot="form-label" className={className} htmlFor={formItemId} {...props} />
}

type AtributosDoControle = {
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

/**
 * Liga o campo filho (um único elemento) ao rótulo, à ajuda e à mensagem de erro. `comAjuda`
 * diz se existe um <FormDescription> ao lado, para o campo não apontar para um texto que não há.
 */
function FormControl({
  children,
  comAjuda = false,
}: {
  children: React.ReactElement<AtributosDoControle>
  comAjuda?: boolean
}) {
  const { error, formItemId, formDescriptionId, formMessageId } = useFormField()
  const descritoPor = [comAjuda && formDescriptionId, error && formMessageId]
    .filter(Boolean)
    .join(' ')

  return React.cloneElement(children, {
    id: formItemId,
    'aria-describedby': descritoPor || undefined,
    'aria-invalid': !!error,
  })
}

function FormDescription({ className, ...props }: React.ComponentProps<'p'>) {
  const { formDescriptionId } = useFormField()

  return (
    <p
      data-slot="form-description"
      id={formDescriptionId}
      className={cn('text-muted-foreground text-base [overflow-wrap:anywhere]', className)}
      {...props}
    />
  )
}

function FormMessage({ className, ...props }: React.ComponentProps<'p'>) {
  const { error, formMessageId } = useFormField()
  const body = error ? String(error?.message ?? '') : props.children

  if (!body) {
    return null
  }

  return (
    <p
      data-slot="form-message"
      id={formMessageId}
      role="alert"
      className={cn('text-destructive text-base font-semibold', className)}
      {...props}
    >
      {body}
    </p>
  )
}

export {
  useFormField,
  Form,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
  FormField,
}
