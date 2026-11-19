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
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getSiteStats, getSiteStatsTrend } from '../api'
import { formatDayLabel, formatSiteNumber, splitSiteNumber } from './format'
import { CountUp } from './motion'
import { TrendChart } from './trend-chart'
import { useReveal } from './use-reveal'

const REFRESH_INTERVAL = 60 * 1000

export function SiteMonitor() {
  const { i18n, t } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const reveal = useReveal<HTMLElement>()

  const statsQuery = useQuery({
    queryKey: ['site-stats'],
    queryFn: async () => {
      const response = requireServerSuccess(await getSiteStats())
      if (!response.data) throw new Error('Missing site stats')
      return response
    },
    refetchInterval: REFRESH_INTERVAL,
    retry: false,
    staleTime: REFRESH_INTERVAL,
    meta: { errorToast: false },
  })

  const trendQuery = useQuery({
    queryKey: ['site-stats-trend', 7],
    queryFn: async () => {
      const response = requireServerSuccess(await getSiteStatsTrend(7))
      if (!response.data) throw new Error('Missing site trend')
      return response
    },
    refetchInterval: REFRESH_INTERVAL,
    retry: false,
    staleTime: REFRESH_INTERVAL,
    meta: { errorToast: false },
  })

  const stats = statsQuery.data?.data
  const trend = trendQuery.data?.data?.days
  const tokenValues = useMemo(
    () => (trend ?? []).map((point) => point.tokens),
    [trend]
  )
  const requestValues = useMemo(
    () => (trend ?? []).map((point) => point.requests),
    [trend]
  )
  const labels = useMemo(
    () => (trend ?? []).map((point) => formatDayLabel(point.date)),
    [trend]
  )
  const weekRequests = requestValues.reduce((sum, value) => sum + value, 0)

  const runningDays = stats
    ? Math.max(0, Math.floor((stats.server_time - stats.launched_at) / 86400))
    : null

  const updatedLabel = stats
    ? t('Updated at {{time}}', {
        time: new Intl.DateTimeFormat(locale, {
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(stats.updated_at * 1000)),
      })
    : ''

  const unavailable = t('Temporarily unavailable')

  const cells = [
    { label: t('Tokens today'), value: stats?.today_tokens },
    { label: t('Requests today'), value: stats?.today_requests },
    { label: t('Active users today'), value: stats?.active_users_today },
    { label: t('Registered users'), value: stats?.total_users },
    { label: t('Available models'), value: stats?.enabled_models },
  ]

  return (
    <section
      ref={reveal.ref}
      style={reveal.style}
      aria-label={t('Site monitoring')}
      className={cn(
        'border-[3px] border-[var(--nb-line)] bg-[var(--nb-panel)] shadow-[10px_10px_0_0_var(--nb-line)]',
        reveal.className
      )}
    >
      <div className='flex items-center justify-between border-b-[3px] border-[var(--nb-line)] bg-[var(--nb-cream)] px-5 py-2.5 text-[12.5px] font-extrabold'>
        <span className='inline-flex items-center gap-2'>
          <span className='block size-2.5 border-2 border-[var(--nb-line)] bg-[var(--nb-green)]' />
          {t('Site monitoring')}
        </span>
        <span className='text-[var(--nb-muted)]'>
          {t('Last 7 days')}
          {updatedLabel ? ` · ${updatedLabel}` : ''}
        </span>
      </div>

      <div className='grid grid-cols-1 border-b-[3px] border-[var(--nb-line)] sm:grid-cols-3'>
        <div className='px-6 py-5 sm:border-r-[3px] sm:border-[var(--nb-line)]'>
          <div className='text-[12.5px] font-bold text-[var(--nb-muted)]'>
            {t('Running for')}
          </div>
          <b className='mt-2 block text-[54px] leading-none font-black tracking-[-0.05em] tabular-nums'>
            <CountUp value={runningDays}>
              {(value) => formatSiteNumber(Math.round(value), locale)}
            </CountUp>
            {runningDays != null && (
              <em className='ml-1.5 text-[22px] font-extrabold not-italic'>
                {t('days')}
              </em>
            )}
          </b>
          <small className='mt-1.5 block text-[11.5px] font-bold text-[var(--nb-muted)]'>
            {t('Stable service since launch')}
          </small>
        </div>
        <div className='border-t-[3px] border-[var(--nb-line)] px-6 py-5 sm:border-t-0 sm:border-r-[3px]'>
          <div className='text-[12.5px] font-bold text-[var(--nb-muted)]'>
            {t('Total token usage')}
          </div>
          <b className='mt-2 block text-[54px] leading-none font-black tracking-[-0.05em] tabular-nums'>
            <CountUp value={stats?.total_tokens}>
              {(value) => {
                const parts = splitSiteNumber(Math.round(value), locale)
                return (
                  <>
                    {parts.value}
                    {parts.unit && (
                      <em className='ml-1.5 text-[22px] font-extrabold not-italic'>
                        {parts.unit}
                      </em>
                    )}
                  </>
                )
              }}
            </CountUp>
          </b>
          <small className='mt-1.5 block text-[11.5px] font-bold text-[var(--nb-muted)]'>
            {t('All models combined')}
          </small>
        </div>
        <div className='border-t-[3px] border-[var(--nb-line)] px-6 py-5 sm:border-t-0'>
          <div className='text-[12.5px] font-bold text-[var(--nb-muted)]'>
            {t('Total requests')}
          </div>
          <b className='mt-2 block text-[54px] leading-none font-black tracking-[-0.05em] tabular-nums'>
            <CountUp value={stats?.total_requests}>
              {(value) => {
                const parts = splitSiteNumber(Math.round(value), locale)
                return (
                  <>
                    {parts.value}
                    {parts.unit && (
                      <em className='ml-1.5 text-[22px] font-extrabold not-italic'>
                        {parts.unit}
                      </em>
                    )}
                  </>
                )
              }}
            </CountUp>
          </b>
          <small className='mt-1.5 block text-[11.5px] font-bold text-[var(--nb-muted)]'>
            {t('{{count}} requests in the last 7 days', {
              count: formatSiteNumber(weekRequests, locale),
            })}
          </small>
        </div>
      </div>

      <div className='grid grid-cols-1 gap-5 p-5 lg:grid-cols-[1.55fr_1fr]'>
        <TrendChart
          title={t('Token usage')}
          value={
            <CountUp value={stats?.today_tokens}>
              {(value) => formatSiteNumber(Math.round(value), locale)}
            </CountUp>
          }
          unit={`/ ${t('Today')}`}
          data={tokenValues}
          labels={labels}
          color='yellow'
          width={660}
          formatValue={(value) => formatSiteNumber(value, locale)}
        />
        <TrendChart
          title={t('Requests')}
          value={
            <CountUp value={stats?.today_requests}>
              {(value) => formatSiteNumber(Math.round(value), locale)}
            </CountUp>
          }
          unit={`/ ${t('Today')}`}
          data={requestValues}
          labels={labels}
          color='green'
          width={400}
          formatValue={(value) => formatSiteNumber(value, locale)}
        />
      </div>

      <div className='grid grid-cols-2 border-t-[3px] border-[var(--nb-line)] sm:grid-cols-5'>
        {cells.map((cell, index) => (
          <div
            key={cell.label}
            className={[
              'px-4 py-3.5',
              index > 0 ? 'sm:border-l-[3px] sm:border-[var(--nb-line)]' : '',
              index % 2 === 1 ? 'border-l-[3px] border-[var(--nb-line)]' : '',
              index >= 2 ? 'border-t-[3px] sm:border-t-0' : '',
              index === 4 ? 'col-span-2 sm:col-span-1' : '',
            ].join(' ')}
          >
            <span className='block text-[11.5px] font-bold text-[var(--nb-muted)]'>
              {cell.label}
            </span>
            <b className='mt-1 block text-[22px] font-black tracking-[-0.03em] tabular-nums'>
              <CountUp value={cell.value}>
                {(value) => formatSiteNumber(Math.round(value), locale)}
              </CountUp>
            </b>
          </div>
        ))}
      </div>

      {statsQuery.isError && !stats && (
        <div className='border-t-[3px] border-[var(--nb-line)] px-5 py-2 text-[12px] font-bold'>
          {unavailable}
        </div>
      )}
    </section>
  )
}
