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
const CHINESE_NUMBER_SCALES = [
  { value: 100_000_000, suffix: '亿' },
  { value: 10_000, suffix: '万' },
] as const

function formatChineseUnitNumber(value: number, locale: string): string {
  const remaining = Math.max(0, Math.floor(value))
  const formatter = new Intl.NumberFormat(locale, { useGrouping: false })
  const parts: string[] = []
  let rest = remaining
  for (const scale of CHINESE_NUMBER_SCALES) {
    const amount = Math.floor(rest / scale.value)
    if (amount > 0) {
      parts.push(`${formatter.format(amount)}${scale.suffix}`)
      rest -= amount * scale.value
    }
  }
  return parts.length === 0 ? formatter.format(remaining) : parts.join('')
}

export function formatSiteNumber(value: number, locale?: string): string {
  const resolved = locale || 'zh-CN'
  if (resolved.startsWith('zh')) {
    return formatChineseUnitNumber(value, resolved)
  }
  return Intl.NumberFormat(resolved, {
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(value)
}

/** Split a compact number into the value and its Chinese unit for large display. */
export function splitSiteNumber(
  value: number,
  locale?: string
): { value: string; unit: string } {
  const formatted = formatSiteNumber(value, locale)
  const match = formatted.match(/(亿|万)$/)
  if (!match) return { value: formatted, unit: '' }
  return { value: formatted.slice(0, -match[0].length), unit: match[0] }
}

export function formatDayLabel(date: string): string {
  const [, month, day] = date.split('-')
  return `${month}/${day}`
}
