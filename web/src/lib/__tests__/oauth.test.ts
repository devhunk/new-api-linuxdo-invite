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
import { afterEach, describe, expect, it, vi } from 'vitest'

import { buildLinuxDOOAuthUrl } from '../oauth'

describe('LinuxDO OAuth URL', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('includes the backend callback as redirect_uri', () => {
    vi.stubGlobal('window', {
      ...window,
      location: new URL('https://api.iodevo.com/login'),
    })
    const url = new URL(buildLinuxDOOAuthUrl('client-id', 'state-token'))

    expect(url.origin + url.pathname).toBe(
      'https://connect.linux.do/oauth2/authorize'
    )
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('client_id')).toBe('client-id')
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.iodevo.com/api/oauth/linuxdo'
    )
    expect(url.searchParams.get('state')).toBe('state-token')
  })
})
