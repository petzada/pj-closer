'use client'

import { Switch as SwitchPrimitive } from '@base-ui/react/switch'

import { cn } from '@/lib/utils'

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer bg-input focus-visible:ring-ouro data-checked:bg-petroleo outline-petroleo relative inline-flex h-[30px] w-[50px] shrink-0 cursor-pointer items-center rounded-full outline-offset-[3px] transition-colors after:absolute after:-inset-2 focus-visible:ring-3 focus-visible:outline-2 data-disabled:cursor-not-allowed data-disabled:opacity-60',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-6 translate-x-[3px] rounded-full bg-white transition-transform data-checked:translate-x-[23px]"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
