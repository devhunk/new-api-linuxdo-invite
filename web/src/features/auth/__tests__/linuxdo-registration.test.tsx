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
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { OAuthCallback } from '@/routes/oauth/$provider'
import { useAuthStore, type AuthBundle } from '@/stores/auth-store'

import { LinuxDOInviteForm } from '../components/linuxdo-invite-form'
import type { LinuxDORegistrationRequired } from '../lib/linuxdo-registration'

const authorization: LinuxDORegistrationRequired = {
  registration_required: true,
  provider: 'linuxdo',
  flow_token: 'registration-authorization-token',
  expires_at: Math.floor(Date.now() / 1000) + 600,
}
const bundle: AuthBundle = {
  access_token: 'test-access-token',
  token_type: 'Bearer',
  access_expires_at: 4102444800,
  user: { id: 42, username: 'linuxdo-user', role: 1 },
  session: {
    sid: 'linuxdo-session',
    current: true,
    login_method: 'linuxdo',
    ip: '127.0.0.1',
    user_agent: 'test',
    created_at: 1,
    last_active_at: 1,
    expires_at: 4102444800,
  },
}
const clients: QueryClient[] = []
function client() {
  const value = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  clients.push(value)
  return value
}
async function renderCallback(provider = 'linuxdo') {
  const root = createRootRoute({ component: Outlet })
  const callback = createRoute({
    getParentRoute: () => root,
    path: '/oauth/$provider',
    component: OAuthCallback,
  })
  const dashboard = createRoute({
    getParentRoute: () => root,
    path: '/dashboard',
    component: () => <h1>Dashboard</h1>,
  })
  const signIn = createRoute({
    getParentRoute: () => root,
    path: '/sign-in',
    component: () => <h1>Sign in</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([callback, dashboard, signIn]),
    history: createMemoryHistory({
      initialEntries: [`/oauth/${provider}?state=oauth-state&code=oauth-code`],
    }),
  })
  await router.load()
  render(
    <StrictMode>
      <QueryClientProvider client={client()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>
  )
}
beforeEach(() => {
  useAuthStore.getState().auth.reset()
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  clients.splice(0).forEach((value) => value.clear())
  useAuthStore.getState().auth.reset()
})

describe('LinuxDO invitation registration', () => {
  it('asks a new authorized user for an invitation, retries an invalid code, and signs in only after acceptance', async () => {
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValue({ data: { success: true, data: authorization } })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: {
          success: false,
          message: 'A valid LinuxDO invitation code is required',
        },
      })
      .mockResolvedValueOnce({ data: { success: true, data: bundle } })
    const user = userEvent.setup()
    await renderCallback()
    const field = await screen.findByRole('textbox', {
      name: 'Invitation code',
    })
    expect(get).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().auth.user).toBeNull()
    for (const storage of [localStorage, sessionStorage]) {
      const savedValues = Array.from({ length: storage.length }, (_, index) => {
        const key = storage.key(index)
        return key ? storage.getItem(key) : null
      })
      expect(savedValues.join('\n')).not.toContain(authorization.flow_token)
    }
    await user.type(field, 'INVALID')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(
      await screen.findByText('A valid LinuxDO invitation code is required')
    ).toBeVisible()
    expect(useAuthStore.getState().auth.user).toBeNull()
    await user.clear(field)
    await user.type(field, 'VALID-INVITATION')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(
      await screen.findByRole('heading', { name: 'Dashboard' })
    ).toBeVisible()
    expect(useAuthStore.getState().auth.user?.id).toBe(42)
    expect(post).toHaveBeenLastCalledWith(
      '/api/oauth/linuxdo/register',
      { flow_token: authorization.flow_token, invite_code: 'VALID-INVITATION' },
      expect.objectContaining({
        singleUseAuthorization: true,
        skipAuthRefresh: true,
      })
    )
  })

  it.each(['linuxdo', 'github'])(
    'signs in an existing %s user without requesting or consuming an invitation',
    async (provider) => {
      vi.spyOn(api, 'get').mockResolvedValue({
        data: { success: true, data: bundle },
      })
      const post = vi.spyOn(api, 'post')
      await renderCallback(provider)
      expect(
        await screen.findByRole('heading', { name: 'Dashboard' })
      ).toBeVisible()
      expect(
        screen.queryByRole('textbox', { name: 'Invitation code' })
      ).not.toBeInTheDocument()
      expect(post).not.toHaveBeenCalled()
    }
  )

  it('requires a nonempty code before calling the registration API', async () => {
    const post = vi.spyOn(api, 'post')
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client()}>
        <LinuxDOInviteForm
          authorization={authorization}
          onComplete={vi.fn()}
          onRestart={vi.fn()}
        />
      </QueryClientProvider>
    )
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(
      await screen.findByText('A valid LinuxDO invitation code is required')
    ).toBeVisible()
    expect(post).not.toHaveBeenCalled()
  })

  it('requires fresh authorization when the server rejects the pending flow', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: false,
        message:
          'LinuxDO registration authorization has expired. Please sign in again.',
      },
    })
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client()}>
        <LinuxDOInviteForm
          authorization={authorization}
          onComplete={vi.fn()}
          onRestart={vi.fn()}
        />
      </QueryClientProvider>
    )
    await user.type(
      screen.getByRole('textbox', { name: 'Invitation code' }),
      'VALID-INVITATION'
    )
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'LinuxDO registration authorization has expired'
    )
    expect(
      screen.queryByRole('textbox', { name: 'Invitation code' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Back to sign in' })
    ).toBeEnabled()
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('offers fresh authorization instead of submitting an expired registration', async () => {
    const restart = vi.fn()
    const post = vi.spyOn(api, 'post')
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client()}>
        <LinuxDOInviteForm
          authorization={{ ...authorization, expires_at: 1 }}
          onComplete={vi.fn()}
          onRestart={restart}
        />
      </QueryClientProvider>
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'LinuxDO registration authorization has expired'
    )
    expect(
      screen.queryByRole('textbox', { name: 'Invitation code' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back to sign in' }))
    await waitFor(() => expect(restart).toHaveBeenCalledOnce())
    expect(post).not.toHaveBeenCalled()
  })
})
