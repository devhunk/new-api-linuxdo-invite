import { useQuery } from '@tanstack/react-query'
import { Activity, Clock3 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getSiteStats } from '../api'

const SITE_STATS_REFRESH_INTERVAL = 60 * 1000

const CHINESE_NUMBER_SCALES = [
  { value: 100_000_000, suffix: '亿' },
  { value: 10_000, suffix: '万' },
] as const

function formatPreciseChineseNumber(
  value: number,
  locale: string | undefined
): string {
  let remaining = Math.floor(value)
  const parts: string[] = []
  for (const scale of CHINESE_NUMBER_SCALES) {
    const amount = Math.floor(remaining / scale.value)
    if (amount > 0) {
      parts.push(
        `${Intl.NumberFormat(locale, { useGrouping: false }).format(amount)}${scale.suffix}`
      )
      remaining -= amount * scale.value
    }
  }
  if (remaining > 0 || parts.length === 0) {
    parts.push(
      Intl.NumberFormat(locale, { useGrouping: false }).format(remaining)
    )
  }
  return parts.join('')
}

function formatPreciseCompactNumber(
  value: number,
  locale: string | undefined
): string {
  const isChinese = locale === 'zh-CN' || locale === 'zh-TW'
  if (isChinese) {
    return formatPreciseChineseNumber(value, locale)
  }
  return Intl.NumberFormat(locale, {
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(value)
}

export function SiteStatsBoard() {
  const { i18n, t } = useTranslation()
  const statsQuery = useQuery({
    queryKey: ['site-stats'],
    queryFn: async () => {
      const response = requireServerSuccess(await getSiteStats())
      if (!response.data) {
        throw new Error('Site statistics response is missing data')
      }
      return response
    },
    refetchInterval: SITE_STATS_REFRESH_INTERVAL,
    retry: false,
    staleTime: SITE_STATS_REFRESH_INTERVAL,
    meta: { errorToast: false },
  })

  const stats = statsQuery.data?.data
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  let runningDays: number | null = null
  if (stats) {
    runningDays = Math.max(
      0,
      Math.floor((stats.server_time - stats.launched_at) / 86400)
    )
  }

  const unavailable = statsQuery.isError && !stats
  const stale = statsQuery.isRefetchError && !!stats
  let totalTokens = t('Temporarily unavailable')
  if (stats) {
    totalTokens = formatPreciseCompactNumber(stats.total_tokens, locale)
  }
  let runningContent: ReactNode
  if (statsQuery.isLoading) {
    runningContent = (
      <div className='mt-5'>
        <Skeleton className='h-12 w-24' />
      </div>
    )
  } else if (unavailable) {
    runningContent = (
      <p className='text-muted-foreground mt-5 font-medium'>
        {t('Temporarily unavailable')}
      </p>
    )
  } else {
    runningContent = (
      <div className='mt-4 flex items-baseline gap-1.5 tabular-nums'>
        <div className='flex items-baseline gap-1.5'>
          <span className='text-4xl leading-none font-semibold tracking-tight sm:text-5xl'>
            {formatNumber(runningDays, locale)}
          </span>
          <span className='text-muted-foreground text-sm'>{t('days')}</span>
        </div>
      </div>
    )
  }

  return (
    <section
      className='mx-auto w-full max-w-[880px] px-5 pt-6 pb-8 sm:pt-8 md:max-w-6xl md:px-6'
      aria-label={t('Site monitoring')}
    >
      <Card className='border-border/60 bg-card/60 overflow-visible rounded-2xl shadow-sm ring-0'>
        <div className='border-border/60 flex items-center gap-2 border-b px-5 py-3 sm:px-6'>
          <span className='size-1.5 rounded-full bg-emerald-500' />
          <span className='text-foreground/80 text-xs font-semibold tracking-[0.14em] uppercase'>
            IODEVO
          </span>
          <span className='text-muted-foreground ml-auto text-xs'>
            {t('Site monitoring')}
          </span>
        </div>
        <div className='divide-border/60 grid divide-y sm:grid-cols-[1.05fr_1fr] sm:divide-x sm:divide-y-0'>
          <div className='px-5 py-6 sm:px-6'>
            <div className='text-muted-foreground flex items-center gap-2 text-sm'>
              <Clock3 className='size-4' aria-hidden='true' />
              {t('Running for')}
            </div>
            {runningContent}
          </div>
          <div className='px-5 py-6 sm:px-6'>
            <div className='text-muted-foreground flex items-center gap-2 text-sm'>
              <Activity className='size-4' aria-hidden='true' />
              {t('Total token usage')}
            </div>
            {statsQuery.isLoading ? (
              <>
                <Skeleton className='mt-5 h-10 w-11/12' />
                <Skeleton className='mt-4 h-4 w-3/5' />
              </>
            ) : (
              <>
                <p
                  className='mt-4 text-3xl leading-tight font-semibold tracking-tight tabular-nums sm:text-4xl'
                  aria-label={t('Total token usage')}
                >
                  {totalTokens}
                </p>
                <p className='text-muted-foreground mt-3 text-xs'>
                  {stale
                    ? t('Data may be out of date')
                    : t('Input + output tokens · updated every minute')}
                </p>
              </>
            )}
          </div>
        </div>
      </Card>
    </section>
  )
}
