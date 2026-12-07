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
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'

import { USER_STATUS } from '../../constants'
import type { User } from '../../types'
import { useUsersColumns } from '../users-columns'

function StatusCells(props: { users: User[] }) {
  const columns = useUsersColumns()
  const table = useReactTable({
    columns,
    data: props.users,
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <TooltipProvider>
      <table>
        <tbody>
          {table.getRowModel().rows.map((row) => {
            const cell = row
              .getVisibleCells()
              .find(({ column }) => column.id === 'status')
            return (
              <tr key={row.id}>
                <th scope='row'>{row.original.username}</th>
                <td>
                  {cell &&
                    flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </TooltipProvider>
  )
}

it('shows the active deadline and keeps expired or manually disabled users in their own status', () => {
  const base = {
    display_name: '',
    group: 'default',
    quota: 0,
    request_count: 0,
    role: 1,
    status: USER_STATUS.ENABLED,
    used_quota: 0,
  }
  const now = Math.floor(Date.now() / 1000)
  const deadline = now + 3600
  render(
    <StatusCells
      users={[
        { ...base, id: 2, username: 'active', suspended_until: deadline },
        { ...base, id: 3, username: 'expired', suspended_until: now - 1 },
        {
          ...base,
          id: 4,
          username: 'manual',
          status: USER_STATUS.DISABLED,
          suspended_until: deadline,
        },
      ]}
    />
  )
  const active = screen.getByRole('row', { name: /active/ })
  expect(active).toHaveTextContent('Temporarily suspended')
  expect(active.querySelector('time')).toHaveAttribute(
    'dateTime',
    new Date(deadline * 1000).toISOString()
  )
  expect(screen.getByRole('row', { name: /expired/ })).toHaveTextContent(
    'Enabled'
  )
  expect(screen.getByRole('row', { name: /manual/ })).toHaveTextContent(
    'Disabled'
  )
})
