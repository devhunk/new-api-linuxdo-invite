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
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { cn } from '@/lib/utils'

import { prefersReducedMotion, useReveal } from './use-reveal'

export function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode
  delay?: number
  className?: string
}) {
  const {
    ref,
    className: revealClassName,
    style,
  } = useReveal<HTMLDivElement>(delay)
  return (
    <div ref={ref} className={cn(revealClassName, className)} style={style}>
      {children}
    </div>
  )
}

/** Eases a number from its previous value to the next one. */
export function CountUp({
  value,
  duration = 1100,
  className,
  children,
}: {
  value: number | null | undefined
  duration?: number
  className?: string
  children: (value: number) => ReactNode
}) {
  const [display, setDisplay] = useState(0)
  const displayRef = useRef(0)

  useEffect(() => {
    if (value == null) return
    if (prefersReducedMotion()) {
      displayRef.current = value
      setDisplay(value)
      return
    }
    const from = displayRef.current
    const delta = value - from
    if (delta === 0) {
      setDisplay(value)
      return
    }
    let frame = 0
    const start = performance.now()
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - (1 - progress) ** 3
      const next = from + delta * eased
      displayRef.current = next
      setDisplay(next)
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [duration, value])

  if (value == null) return <span className={className}>—</span>
  return <span className={className}>{children(display)}</span>
}
