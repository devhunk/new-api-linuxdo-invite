/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

// Adapted from https://neobrutalism.com/r/base/button.json
const buttonVariants = cva(
  cn(
    'group/button inline-flex cursor-pointer items-center justify-center gap-2 rounded-[5px] font-bold whitespace-nowrap select-none transition-all duration-200',
    'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-60',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--nb-line)]',
    'border-2 border-[var(--nb-line)] shadow-[3px_3px_0_0_var(--nb-line)]',
    'hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_0_var(--nb-line)]',
    'active:translate-x-0.5 active:translate-y-0.5 active:shadow-none',
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
  ),
  {
    variants: {
      variant: {
        default: 'bg-[var(--nb-yellow)] text-[var(--nb-ink)]',
        secondary: 'bg-[var(--nb-panel)] text-[var(--nb-ink)]',
        green: 'bg-[var(--nb-green)] text-black',
        dark: 'bg-[var(--nb-ink)] text-[var(--nb-bg)]',
        ghost:
          'border-transparent bg-transparent shadow-none hover:translate-0 hover:shadow-none',
      },
      size: {
        default: 'px-4 py-2 text-[15px]',
        sm: 'px-3 py-1 text-[13px]',
        lg: 'px-6 py-3 text-[16px]',
        icon: 'p-2',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
)

function NeobrutalButton({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot='button'
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { NeobrutalButton, buttonVariants as neobrutalButtonVariants }
