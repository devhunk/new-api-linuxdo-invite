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
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

import { cn } from '@/lib/utils'

interface TrendChartProps {
  title: string
  value: ReactNode
  unit: string
  data: number[]
  labels: string[]
  color: 'yellow' | 'green'
  width?: number
  formatValue: (value: number) => string
}

const HEIGHT = 250
const PAD_L = 30
const PAD_R = 46
const PAD_T = 30
const PAD_B = 28

function smoothPath(points: Array<[number, number]>): string {
  if (points.length < 2) return ''
  let d = `M${points[0][0]},${points[0][1]}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] || p2
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  return d
}

function niceMax(values: number[]): number {
  const peak = Math.max(1, ...values)
  const magnitude = Math.pow(10, Math.floor(Math.log10(peak)))
  return Math.ceil((peak * 1.15) / magnitude) * magnitude
}

function anchorFor(index: number, total: number): 'start' | 'middle' | 'end' {
  if (index === 0) return 'start'
  if (index === total - 1) return 'end'
  return 'middle'
}

export function TrendChart(props: TrendChartProps) {
  const {
    title,
    value,
    unit,
    data,
    labels,
    color,
    width = 660,
    formatValue,
  } = props
  const rootRef = useRef<HTMLDivElement>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const pathRef = useRef<SVGPathElement>(null)
  const [on, setOn] = useState(false)
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [chartWidth, setChartWidth] = useState(width)
  const [displayData, setDisplayData] = useState<number[]>([])
  const displayRef = useRef<number[] | null>(null)

  useEffect(() => {
    if (data.length === 0) {
      displayRef.current = null
      setDisplayData([])
      return
    }
    const previous = displayRef.current
    if (!previous || previous.length !== data.length) {
      displayRef.current = data
      setDisplayData(data)
      return
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      displayRef.current = data
      setDisplayData(data)
      return
    }
    const from = [...previous]
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 900)
      const eased = 1 - (1 - progress) ** 3
      const next = data.map(
        (target, index) => from[index] + (target - from[index]) * eased
      )
      displayRef.current = next
      setDisplayData(next)
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [data])

  const values = displayData.length === data.length ? displayData : data

  const geometry = useMemo(() => {
    const max = niceMax(values)
    const plotW = chartWidth - PAD_L - PAD_R
    const plotH = HEIGHT - PAD_T - PAD_B
    const points: Array<[number, number]> = values.map((v, i) => [
      PAD_L + (i * plotW) / Math.max(1, values.length - 1),
      PAD_T + plotH - (v / max) * plotH,
    ])
    const line = smoothPath(points)
    const area = `${line} L${chartWidth - PAD_R},${HEIGHT - PAD_B} L${PAD_L},${HEIGHT - PAD_B} Z`
    return { points, line, area }
  }, [chartWidth, values])

  const labelIndexes = useMemo(() => {
    const step = chartWidth < 520 ? 2 : 1
    const indexes: number[] = []
    for (let i = 0; i < labels.length; i += step) indexes.push(i)
    const last = labels.length - 1
    if (last >= 0 && !indexes.includes(last)) indexes.push(last)
    return indexes
  }, [chartWidth, labels.length])

  useEffect(() => {
    const el = plotRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.max(220, Math.round(entry.contentRect.width))
      setChartWidth((current) =>
        Math.abs(current - next) > 1 ? next : current
      )
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOn(true)
      return
    }
    const el = rootRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setOn(true)
          observer.disconnect()
        }
      },
      { threshold: 0.35 }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const path = pathRef.current
    if (!path) return
    path.style.setProperty('--nb-len', `${path.getTotalLength()}`)
  }, [geometry])

  const handlePointerMove = (event: ReactPointerEvent<SVGRectElement>) => {
    if (data.length === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / rect.width) * chartWidth
    const ratio = (x - PAD_L) / (chartWidth - PAD_L - PAD_R)
    const index = Math.round(ratio * Math.max(1, data.length - 1))
    setHoverIndex(Math.min(data.length - 1, Math.max(0, index)))
  }

  const hovered =
    hoverIndex == null ? null : (geometry.points[hoverIndex] ?? null)
  const tooltipWidth = 112
  const tooltipHeight = 30
  const tooltipX =
    hovered == null
      ? 0
      : Math.min(
          chartWidth - PAD_R - tooltipWidth,
          Math.max(PAD_L, hovered[0] - tooltipWidth / 2)
        )
  const tooltipY = hovered == null ? 0 : Math.max(2, hovered[1] - 44)

  return (
    <div
      ref={rootRef}
      onPointerLeave={() => setHoverIndex(null)}
      className={cn(
        'nb-chart border-2 border-[var(--nb-line)] bg-[var(--nb-panel)]',
        on && 'is-on'
      )}
    >
      <div className='flex items-start justify-between px-4 pt-3 pb-1'>
        <div>
          <div className='text-[12px] font-extrabold tracking-[0.02em]'>
            {title}
          </div>
          <div className='mt-0.5 text-[28px] leading-tight font-black tracking-[-0.035em] tabular-nums'>
            {value}
            <em className='ml-1 text-[12.5px] font-bold text-[var(--nb-muted)] not-italic'>
              {unit}
            </em>
          </div>
        </div>
      </div>
      <div ref={plotRef} className='px-2 pb-2'>
        <svg
          viewBox={`0 0 ${chartWidth} ${HEIGHT}`}
          className='block h-auto w-full overflow-visible'
          role='img'
          aria-label={`${title}${unit}`}
        >
          {[0, 1, 2].map((i) => (
            <line
              key={i}
              x1={PAD_L}
              x2={chartWidth - PAD_R}
              y1={PAD_T + ((HEIGHT - PAD_T - PAD_B) * i) / 2}
              y2={PAD_T + ((HEIGHT - PAD_T - PAD_B) * i) / 2}
              stroke='var(--nb-cream)'
              strokeWidth={1.5}
              style={{ stroke: 'var(--nb-cream)' }}
            />
          ))}
          {labelIndexes.map((i) => (
            <text
              key={labels[i] ?? i}
              x={geometry.points[i]?.[0]}
              y={HEIGHT - 8}
              textAnchor={anchorFor(i, labels.length)}
              className='nb-axis'
              fontSize={10}
              fontFamily='"JetBrains Mono", monospace'
              fontWeight={600}
              fill='var(--nb-muted)'
            >
              {labels[i]}
            </text>
          ))}
          <path
            className='nb-area'
            d={geometry.area}
            style={{
              fill: color === 'yellow' ? 'var(--nb-yellow)' : 'var(--nb-green)',
            }}
          />
          <path ref={pathRef} className='nb-line' d={geometry.line} />
          {geometry.points.map(([x, y], i) => (
            <circle
              key={labels[i] ?? x}
              className='nb-dot'
              cx={x}
              cy={y}
              r={4.6}
              strokeWidth={2.5}
              style={{
                fill: 'var(--nb-panel)',
                stroke: 'var(--nb-ink)',
                transitionDelay: `${950 + i * 70}ms, ${950 + i * 70}ms`,
              }}
            />
          ))}
          {hovered && hoverIndex != null && (
            <g pointerEvents='none'>
              <line
                x1={hovered[0]}
                x2={hovered[0]}
                y1={PAD_T}
                y2={HEIGHT - PAD_B}
                stroke='var(--nb-ink)'
                strokeWidth={1.5}
                strokeDasharray='4 4'
                opacity={0.5}
              />
              <circle
                cx={hovered[0]}
                cy={hovered[1]}
                r={6.5}
                fill={
                  color === 'yellow' ? 'var(--nb-yellow)' : 'var(--nb-green)'
                }
                stroke='var(--nb-ink)'
                strokeWidth={2.5}
              />
              <rect
                x={tooltipX}
                y={tooltipY}
                width={tooltipWidth}
                height={tooltipHeight}
                fill='var(--nb-panel)'
                stroke='var(--nb-ink)'
                strokeWidth={2}
              />
              <text
                x={tooltipX + 8}
                y={tooltipY + 19.5}
                fontSize={11.5}
                fontFamily='"JetBrains Mono", monospace'
                fontWeight={700}
                fill='var(--nb-ink)'
              >
                {labels[hoverIndex]} · {formatValue(data[hoverIndex] ?? 0)}
              </text>
            </g>
          )}
          <rect
            x={PAD_L}
            y={PAD_T}
            width={chartWidth - PAD_L - PAD_R}
            height={HEIGHT - PAD_T - PAD_B}
            fill='transparent'
            pointerEvents='all'
            style={{ cursor: 'crosshair' }}
            onPointerMove={handlePointerMove}
            onPointerDown={handlePointerMove}
          />
        </svg>
      </div>
    </div>
  )
}
