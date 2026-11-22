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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import {
  DataTablePagination,
  StaticDataTable,
  useDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { formatTimestamp } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  disableLinuxDOInvite,
  generateLinuxDOInvites,
  getLinuxDOInvites,
  type LinuxDOInvite,
} from './linuxdo-invites-api'

const countSchema = z.object({
  count: z
    .number({ error: 'Invitation code count must be between 1 and 100' })
    .int()
    .min(1, 'Invitation code count must be between 1 and 100')
    .max(100, 'Invitation code count must be between 1 and 100'),
})
const queryKey = ['linuxdo-invites'] as const

export function LinuxDOInviteManager() {
  const isRoot = useAuthStore(
    (state) => (state.auth.user?.role ?? 0) >= ROLE.SUPER_ADMIN
  )
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  if (!isRoot) return null
  return (
    <>
      <div className='space-y-2 rounded-lg border p-4'>
        <p className='text-sm'>
          {t(
            'New LinuxDO users only need to meet the minimum trust level; invitation codes are no longer required for registration.'
          )}
        </p>
        <Button type='button' variant='outline' onClick={() => setOpen(true)}>
          {t('Manage LinuxDO invitation codes')}
        </Button>
      </div>
      {open && <LinuxDOInviteManagerDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function LinuxDOInviteManagerDialog(props: { onClose: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 })
  const [disableTarget, setDisableTarget] = useState<LinuxDOInvite | null>(null)
  const form = useForm<z.infer<typeof countSchema>>({
    resolver: zodResolver(countSchema),
    defaultValues: { count: 1 },
  })
  const list = useQuery({
    queryKey: [...queryKey, pagination.pageIndex, pagination.pageSize],
    queryFn: () =>
      getLinuxDOInvites(pagination.pageIndex + 1, pagination.pageSize),
    meta: { errorToast: false },
  })
  const generated = useMutation({
    mutationFn: generateLinuxDOInvites,
    gcTime: 0,
    retry: false,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey }),
    onError: (error) =>
      handleServerError(error, t('Failed to generate invitation codes')),
  })
  const disable = useMutation({
    mutationFn: disableLinuxDOInvite,
    onSuccess: () => {
      setDisableTarget(null)
      void queryClient.invalidateQueries({ queryKey })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to disable invitation code')),
  })
  const data = list.data?.items ?? []
  const { table } = useDataTable({
    data,
    columns: [],
    totalCount: list.data?.total ?? 0,
    manualPagination: true,
    pagination,
    onPaginationChange: setPagination,
    columnVisibilityStorageKey: false,
    columnSizingStorageKey: false,
  })
  const columns: StaticDataTableColumn<LinuxDOInvite>[] = [
    { id: 'id', header: t('ID'), cell: (row) => row.id },
    {
      id: 'created_by',
      header: t('Created by'),
      cell: (row) => row.created_by,
    },
    {
      id: 'created_at',
      header: t('Created at'),
      cell: (row) => formatTimestamp(row.created_at),
    },
    {
      id: 'status',
      header: t('Status'),
      cell: (row) => {
        if (row.status === 'used') return t('Used')
        if (row.status === 'disabled') return t('Disabled')
        return t('Available')
      },
    },
    { id: 'used_by', header: t('Used by'), cell: (row) => row.used_by || '—' },
    {
      id: 'used_at',
      header: t('Used at'),
      cell: (row) => (row.used_at ? formatTimestamp(row.used_at) : '—'),
    },
    {
      id: 'actions',
      header: t('Actions'),
      cell: (row) => (
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={row.status !== 'available' || disable.isPending}
          onClick={() => setDisableTarget(row)}
          aria-label={t('Disable invitation code {{id}}', { id: row.id })}
        >
          {t('Disable')}
        </Button>
      ),
    },
  ]

  return (
    <>
      <Dialog
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            generated.reset()
            props.onClose()
          }
        }}
        title={t('LinuxDO invitation codes')}
        description={t(
          'Each code allows one eligible LinuxDO user to register. Unused codes remain valid until disabled.'
        )}
        contentClassName='sm:max-w-5xl'
      >
        <div className='space-y-5'>
          <Form {...form}>
            <form
              className='flex flex-wrap items-end gap-3'
              onSubmit={(event) => {
                event.stopPropagation()
                void form.handleSubmit((values) =>
                  generated.mutate(values.count)
                )(event)
              }}
            >
              <FormField
                control={form.control}
                name='count'
                render={({ field }) => (
                  <FormItem className='w-40'>
                    <FormLabel>{t('Number of codes')}</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        max={100}
                        step={1}
                        {...field}
                        onChange={(event) =>
                          field.onChange(
                            event.target.value === ''
                              ? ''
                              : Number(event.target.value)
                          )
                        }
                        disabled={generated.isPending}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Button type='submit' disabled={generated.isPending}>
                {generated.isPending
                  ? t('Generating...')
                  : t('Generate invitation codes')}
              </Button>
            </form>
          </Form>
          {generated.data && (
            <div className='space-y-3 rounded-lg border p-4'>
              <p className='text-sm font-medium'>
                {t('Copy these codes now. They will not be shown again.')}
              </p>
              <div className='flex items-center gap-2'>
                <CopyButton
                  size='default'
                  variant='outline'
                  tooltip={t('Copy all codes')}
                  value={generated.data.map((item) => item.code).join('\n')}
                >
                  <span>{t('Copy all codes')}</span>
                </CopyButton>
              </div>
              <div className='bg-muted max-h-48 overflow-auto rounded-md p-3 font-mono text-xs [overflow-wrap:anywhere]'>
                {generated.data.map((item) => (
                  <p key={item.id}>{item.code}</p>
                ))}
              </div>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => generated.reset()}
              >
                {t('Hide codes')}
              </Button>
            </div>
          )}
          {list.isPending && <LoadingState />}
          {list.isError && (
            <ErrorState
              description={t('Failed to load invitation codes')}
              onRetry={() => void list.refetch()}
            />
          )}
          {list.isSuccess && (
            <>
              <StaticDataTable
                columns={columns}
                data={data}
                getRowKey={(row) => row.id}
                emptyContent={t('No invitation codes yet')}
              />
              <DataTablePagination table={table} compact />
            </>
          )}
        </div>
      </Dialog>
      <ConfirmDialog
        open={disableTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDisableTarget(null)
        }}
        title={t('Disable invitation code')}
        desc={t(
          'Disabling this invitation code no longer affects registration; it only makes this code unusable.'
        )}
        confirmText={t('Disable')}
        isLoading={disable.isPending}
        handleConfirm={() => {
          if (disableTarget) disable.mutate(disableTarget.id)
        }}
      />
    </>
  )
}
