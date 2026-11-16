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
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { z } from 'zod'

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
import { AuthOperationError } from '@/lib/secure-verification'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  completeLinuxDORegistration,
  linuxDOInviteSchema,
  type LinuxDORegistrationRequired,
} from '../lib/linuxdo-registration'
import type { LoginResult } from '../secure-verification/types'

type LinuxDOInviteFormProps = {
  authorization: LinuxDORegistrationRequired
  onComplete: (result: LoginResult) => Promise<void>
  onRestart: () => void
}

export function LinuxDOInviteForm(props: LinuxDOInviteFormProps) {
  const { t } = useTranslation()
  const [expired, setExpired] = useState(
    () => props.authorization.expires_at * 1000 <= Date.now()
  )
  const form = useForm<z.infer<typeof linuxDOInviteSchema>>({
    resolver: zodResolver(linuxDOInviteSchema),
    defaultValues: { invite_code: '' },
  })
  useEffect(() => {
    const remaining = props.authorization.expires_at * 1000 - Date.now()
    setExpired(remaining <= 0)
    if (remaining <= 0) return
    const timeout = window.setTimeout(() => setExpired(true), remaining)
    return () => window.clearTimeout(timeout)
  }, [props.authorization.expires_at])

  const registration = useMutation({
    mutationFn: async (values: z.infer<typeof linuxDOInviteSchema>) => {
      if (props.authorization.expires_at * 1000 <= Date.now()) {
        setExpired(true)
        throw new AuthOperationError(
          'LinuxDO registration authorization has expired. Please sign in again.'
        )
      }
      return completeLinuxDORegistration(
        props.authorization.flow_token,
        values.invite_code
      )
    },
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
    onSuccess: async (result) => {
      form.reset()
      await props.onComplete(result)
    },
    onError: (error) => {
      const authError = AuthOperationError.from(
        error,
        'Failed to complete LinuxDO registration'
      )
      if (
        authError.message ===
        'LinuxDO registration authorization has expired. Please sign in again.'
      ) {
        setExpired(true)
      }
      form.setError('invite_code', {
        message: getServerErrorMessage(authError),
      })
    },
  })

  return (
    <div className='space-y-6'>
      <div className='space-y-2'>
        <h1 className='text-2xl font-semibold'>
          {t('Complete LinuxDO registration')}
        </h1>
        <p className='text-muted-foreground text-sm'>
          {t(
            'Your LinuxDO account is authorized. Enter an invitation code to create your account.'
          )}
        </p>
      </div>
      {expired ? (
        <p role='alert' className='text-destructive text-sm'>
          {t(
            'LinuxDO registration authorization has expired. Please sign in again.'
          )}
        </p>
      ) : (
        <Form {...form}>
          <form
            className='space-y-4'
            onSubmit={form.handleSubmit((values) =>
              registration.mutate(values)
            )}
          >
            <FormField
              control={form.control}
              name='invite_code'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Invitation code')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      autoFocus
                      autoComplete='off'
                      maxLength={128}
                      disabled={
                        registration.isPending || registration.isSuccess
                      }
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              className='w-full'
              type='submit'
              disabled={registration.isPending || registration.isSuccess}
            >
              {registration.isPending
                ? t('Creating account...')
                : t('Create account')}
            </Button>
          </form>
        </Form>
      )}
      <Button
        type='button'
        variant='outline'
        className='w-full'
        disabled={registration.isPending}
        onClick={props.onRestart}
      >
        {t('Back to sign in')}
      </Button>
    </div>
  )
}
