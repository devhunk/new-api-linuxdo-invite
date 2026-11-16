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
import { z } from 'zod'

import { api } from '@/lib/api'
import { authResult } from '@/lib/secure-verification'

import type { LoginResult } from '../secure-verification/types'

export interface LinuxDORegistrationRequired {
  registration_required: true
  provider: 'linuxdo'
  flow_token: string
  expires_at: number
}

export function isLinuxDORegistrationRequired(
  value: unknown
): value is LinuxDORegistrationRequired {
  if (!value || typeof value !== 'object') return false
  const result = value as Partial<LinuxDORegistrationRequired>
  return (
    result.registration_required === true &&
    result.provider === 'linuxdo' &&
    typeof result.flow_token === 'string' &&
    result.flow_token.length > 0 &&
    typeof result.expires_at === 'number' &&
    Number.isFinite(result.expires_at)
  )
}

export const linuxDOInviteSchema = z.object({
  invite_code: z
    .string()
    .trim()
    .min(1, 'A valid LinuxDO invitation code is required')
    .max(128, 'A valid LinuxDO invitation code is required'),
})

export async function completeLinuxDORegistration(
  flowToken: string,
  inviteCode: string
): Promise<LoginResult> {
  return authResult<LoginResult>(
    api.post(
      '/api/oauth/linuxdo/register',
      {
        flow_token: flowToken,
        invite_code: inviteCode,
      },
      {
        skipAuthRefresh: true,
        skipBusinessError: true,
        singleUseAuthorization: true,
      }
    ),
    'Failed to complete LinuxDO registration'
  )
}
