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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { LinuxDOInviteManager } from '../linuxdo-invite-manager'

const available = {
  id: 1,
  created_by: 100,
  created_at: 1730000000,
  status: 'available',
  used_by: 0,
  used_at: 0,
}
const used = {
  ...available,
  id: 2,
  status: 'used',
  used_by: 42,
  used_at: 1730001000,
}
let client: QueryClient
beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore.getState().auth.reset()
  useAuthStore.getState().auth.setUser({ id: 100, username: 'root', role: 100 })
  localStorage.clear()
})
afterEach(() => {
  client.clear()
  useAuthStore.getState().auth.reset()
})
function renderManager() {
  render(
    <QueryClientProvider client={client}>
      <LinuxDOInviteManager />
    </QueryClientProvider>
  )
}

describe('LinuxDO invitation management', () => {
  it('keeps invitation management unavailable to non-root administrators', () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 10, username: 'admin', role: 10 })
    const get = vi.spyOn(api, 'get')
    renderManager()
    expect(
      screen.queryByRole('button', { name: 'Manage LinuxDO invitation codes' })
    ).not.toBeInTheDocument()
    expect(get).not.toHaveBeenCalled()
  })

  it('shows generated plaintext once, clears it on close, and prevents disabling consumed codes', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: { page: 1, page_size: 20, total: 2, items: [available, used] },
      },
    })
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          codes: [{ id: 3, code: 'NEW-SECRET-INVITE', created_at: 1730000000 }],
        },
      },
    })
    const user = userEvent.setup()
    renderManager()
    await user.click(
      screen.getByRole('button', { name: 'Manage LinuxDO invitation codes' })
    )
    expect(
      await screen.findByRole('button', { name: 'Disable invitation code 1' })
    ).toBeEnabled()
    expect(
      screen.getByRole('button', { name: 'Disable invitation code 2' })
    ).toBeDisabled()
    await user.click(
      screen.getByRole('button', { name: 'Generate invitation codes' })
    )
    expect(await screen.findByText('NEW-SECRET-INVITE')).toBeVisible()
    expect(post).toHaveBeenCalledWith(
      '/api/option/linuxdo-invites',
      { count: 1 },
      expect.objectContaining({ skipBusinessError: true })
    )
    expect(screen.getByRole('button', { name: 'Copy all codes' })).toBeEnabled()
    const stored = Array.from({ length: localStorage.length }, (_, index) => {
      const key = localStorage.key(index)
      return key ? localStorage.getItem(key) : null
    })
    expect(stored.join('\n')).not.toContain('NEW-SECRET-INVITE')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(
      screen.getByRole('button', { name: 'Manage LinuxDO invitation codes' })
    )
    expect(
      await screen.findByRole('button', { name: 'Generate invitation codes' })
    ).toBeVisible()
    expect(screen.queryByText('NEW-SECRET-INVITE')).not.toBeInTheDocument()
  })

  it('confirms disabling and requests later pages without exposing invitation plaintext', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: { page: 1, page_size: 20, total: 21, items: [available, used] },
      },
    })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true } })
    const user = userEvent.setup()
    renderManager()
    await user.click(
      screen.getByRole('button', { name: 'Manage LinuxDO invitation codes' })
    )
    await user.click(
      await screen.findByRole('button', { name: 'Disable invitation code 1' })
    )
    const confirm = await screen.findByRole('alertdialog')
    expect(post).not.toHaveBeenCalled()
    await user.click(within(confirm).getByRole('button', { name: 'Disable' }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/api/option/linuxdo-invites/1/disable',
        {},
        expect.objectContaining({ skipBusinessError: true })
      )
    )
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole('button', { name: 'Go to next page' }))
    await waitFor(() =>
      expect(get).toHaveBeenLastCalledWith(
        '/api/option/linuxdo-invites',
        expect.objectContaining({ params: { p: 2, page_size: 20 } })
      )
    )
  })
})
