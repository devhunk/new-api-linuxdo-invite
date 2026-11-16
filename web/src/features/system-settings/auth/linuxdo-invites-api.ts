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
import type { ApiResponse } from '@/features/auth/types'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export interface LinuxDOInvite {
  id: number
  created_by: number
  created_at: number
  status: 'available' | 'used' | 'disabled'
  used_by: number
  used_at: number
}

export interface LinuxDOInvitesPage {
  page: number
  page_size: number
  total: number
  items: LinuxDOInvite[]
}

export interface GeneratedLinuxDOInvite {
  id: number
  code: string
  created_at: number
}

const endpoint = '/api/option/linuxdo-invites'

export async function getLinuxDOInvites(
  page: number,
  pageSize: number
): Promise<LinuxDOInvitesPage> {
  const response = await api.get<ApiResponse<LinuxDOInvitesPage>>(endpoint, {
    params: { p: page, page_size: pageSize },
    skipBusinessError: true,
  })
  const data = requireServerSuccess(response.data).data
  if (!data) throw new Error('Failed to load invitation codes')
  return data
}

export async function generateLinuxDOInvites(
  count: number
): Promise<GeneratedLinuxDOInvite[]> {
  const response = await api.post<
    ApiResponse<{ codes: GeneratedLinuxDOInvite[] }>
  >(endpoint, { count }, { skipBusinessError: true })
  const data = requireServerSuccess(response.data).data
  if (!data) throw new Error('Failed to generate invitation codes')
  return data.codes
}

export async function disableLinuxDOInvite(id: number): Promise<void> {
  const response = await api.post<ApiResponse>(
    `${endpoint}/${id}/disable`,
    {},
    { skipBusinessError: true }
  )
  requireServerSuccess(response.data)
}
