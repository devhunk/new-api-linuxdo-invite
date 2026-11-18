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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import i18next from 'i18next'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SiteStatsBoard } from '../components/site-stats-board'

const getSiteStats = vi.hoisted(() => vi.fn())
vi.mock('../api', () => ({ getSiteStats }))

const launchedAt = 1794672000
let client: QueryClient

function response(
  totalTokens: number,
  updatedAt: number,
  overrides: Partial<{
    total_requests: number
    today_tokens: number
    today_requests: number
    active_users_today: number
    total_users: number
    enabled_models: number
  }> = {}
) {
  return {
    success: true,
    data: {
      launched_at: launchedAt,
      total_tokens: totalTokens,
      total_requests: 0,
      today_tokens: 0,
      today_requests: 0,
      active_users_today: 0,
      total_users: 0,
      enabled_models: 0,
      ...overrides,
      server_time: updatedAt,
      updated_at: updatedAt,
    },
  }
}

function Wrapper(props: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
}

function renderBoard() {
  return render(<SiteStatsBoard />, { wrapper: Wrapper })
}

function statsRegion(): HTMLElement {
  return screen.getByRole('region', { name: 'Site monitoring' })
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  getSiteStats.mockReset()
})

afterEach(async () => {
  client.clear()
  vi.useRealTimers()
  await i18next.changeLanguage('en')
})

describe('site monitoring board', () => {
  it('renders whole running days without time-of-day components', () => {
    vi.useFakeTimers()
    vi.setSystemTime((launchedAt + 86399) * 1000)
    client.setQueryData(
      ['site-stats'],
      response(10, Math.floor(Date.now() / 1000))
    )

    renderBoard()
    const uptimeCard = within(statsRegion())
    expect(uptimeCard.getByLabelText('Running for')).toHaveTextContent('0')
    expect(uptimeCard.queryByLabelText('Elapsed time')).not.toBeInTheDocument()
  })

  it('shows loading placeholders, then an unavailable state on initial failure', async () => {
    let rejectRequest: (reason: Error) => void = () => undefined
    getSiteStats.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectRequest = reject
      })
    )

    renderBoard()
    expect(document.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(8)

    await act(async () => rejectRequest(new Error('offline')))

    expect(await screen.findAllByText('Temporarily unavailable')).toHaveLength(
      2
    )
  })

  it('renders zero as real usage and formats totals for the active language', async () => {
    getSiteStats.mockResolvedValue(response(0, launchedAt))
    const initialRender = renderBoard()
    expect(await screen.findByLabelText('Total token usage')).toHaveTextContent(
      '0'
    )

    initialRender.unmount()
    client.clear()
    await i18next.changeLanguage('de')
    getSiteStats.mockResolvedValue(response(1234567, launchedAt))
    renderBoard()

    expect(await within(statsRegion()).findByText('1,23 Mio.')).toBeVisible()
  })

  it('formats Chinese totals with only 亿 and 万 units', async () => {
    await i18next.changeLanguage('zhCN')
    getSiteStats.mockResolvedValue(
      response(885618242, launchedAt, {
        today_tokens: 12345,
        total_users: 9999,
      })
    )
    renderBoard()

    expect(await within(statsRegion()).findByText('8亿8561万')).toBeVisible()
    expect(within(statsRegion()).getByText('1万')).toBeVisible()
    expect(within(statsRegion()).getByText('9999')).toBeVisible()
  })

  it('keeps the last successful total and marks it stale after a refresh fails', async () => {
    getSiteStats
      .mockResolvedValueOnce(response(987654, launchedAt))
      .mockRejectedValueOnce(new Error('refresh failed'))
    renderBoard()

    expect(await within(statsRegion()).findByText('987.65K')).toBeVisible()

    await client.invalidateQueries({ queryKey: ['site-stats'] })

    await waitFor(() =>
      expect(screen.getByText('Data may be out of date')).toBeVisible()
    )
    expect(screen.getByText('987.65K')).toBeVisible()
  })
})
