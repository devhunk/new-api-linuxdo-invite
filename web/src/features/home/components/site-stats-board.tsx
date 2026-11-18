import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  Boxes,
  CalendarDays,
  Clock3,
  MessageSquare,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react'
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

function formatChineseUnitNumber(
  value: number,
  locale: string | undefined
): string {
  const remaining = Math.max(0, Math.floor(value))
  const formatter = Intl.NumberFormat(locale, { useGrouping: false })
  const parts: string[] = []
  let rest = remaining
  for (const scale of CHINESE_NUMBER_SCALES) {
    const amount = Math.floor(rest / scale.value)
    if (amount > 0) {
      parts.push(`${formatter.format(amount)}${scale.suffix}`)
      rest -= amount * scale.value
    }
  }
  if (parts.length === 0) {
    return formatter.format(remaining)
  }
  return parts.join('')
}

function formatSiteNumber(value: number, locale: string | undefined): string {
  const isChinese = locale === 'zh-CN' || locale === 'zh-TW'
  if (isChinese) {
    return formatChineseUnitNumber(value, locale)
  }
  return Intl.NumberFormat(locale, {
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(value)
}

interface MetricTileProps {
  icon: ReactNode
  label: string
  value: string
  loading: boolean
}

function MetricTile({ icon, label, value, loading }: MetricTileProps) {
  return (
    <div className='px-5 py-4 sm:px-6'>
      <div className='text-muted-foreground flex items-center gap-2 text-xs'>
        {icon}
        {label}
      </div>
      {loading ? (
        <Skeleton className='mt-3 h-6 w-20' />
      ) : (
        <p className='mt-2 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl'>
          {value}
        </p>
      )}
    </div>
  )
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
  const isLoading = statsQuery.isLoading
  const unavailable = statsQuery.isError && !stats
  const stale = statsQuery.isRefetchError && !!stats

  const runningDays = stats
    ? Math.max(0, Math.floor((stats.server_time - stats.launched_at) / 86400))
    : null

  const unavailableValue = t('Temporarily unavailable')
  const metric = (value: number | null | undefined) =>
    value == null ? unavailableValue : formatSiteNumber(value, locale)
  const tileValue = (value: number | null | undefined) =>
    value == null ? '—' : formatSiteNumber(value, locale)

  const tiles = [
    {
      key: 'total_requests',
      icon: <MessageSquare className='size-3.5' aria-hidden='true' />,
      label: t('Total requests'),
      value: stats?.total_requests,
    },
    {
      key: 'today_tokens',
      icon: <Zap className='size-3.5' aria-hidden='true' />,
      label: t('Tokens today'),
      value: stats?.today_tokens,
    },
    {
      key: 'today_requests',
      icon: <CalendarDays className='size-3.5' aria-hidden='true' />,
      label: t('Requests today'),
      value: stats?.today_requests,
    },
    {
      key: 'active_users_today',
      icon: <Users className='size-3.5' aria-hidden='true' />,
      label: t('Active users today'),
      value: stats?.active_users_today,
    },
    {
      key: 'total_users',
      icon: <UserPlus className='size-3.5' aria-hidden='true' />,
      label: t('Registered users'),
      value: stats?.total_users,
    },
    {
      key: 'enabled_models',
      icon: <Boxes className='size-3.5' aria-hidden='true' />,
      label: t('Available models'),
      value: stats?.enabled_models,
    },
  ]

  let updatedLabel = ''
  if (stats) {
    updatedLabel = t('Updated at {{time}}', {
      time: new Intl.DateTimeFormat(locale, {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(stats.updated_at * 1000)),
    })
  }

  let runningContent: ReactNode
  if (isLoading) {
    runningContent = (
      <div className='mt-5'>
        <Skeleton className='h-12 w-24' />
      </div>
    )
  } else if (unavailable || runningDays == null) {
    runningContent = (
      <p className='text-muted-foreground mt-5 font-medium'>
        {t('Temporarily unavailable')}
      </p>
    )
  } else {
    runningContent = (
      <div className='mt-4 flex items-baseline gap-1.5 tabular-nums'>
        <span
          className='text-4xl leading-none font-semibold tracking-tight sm:text-5xl'
          aria-label={t('Running for')}
        >
          {formatNumber(runningDays, locale)}
        </span>
        <span className='text-muted-foreground text-sm'>{t('days')}</span>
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
            {stale ? (
              <span className='text-amber-600 dark:text-amber-400'>
                {t('Data may be out of date')}
              </span>
            ) : (
              <>
                {t('Site monitoring')}
                {updatedLabel ? ` · ${updatedLabel}` : ''}
              </>
            )}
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
            {isLoading ? (
              <Skeleton className='mt-5 h-10 w-11/12' />
            ) : (
              <p
                className='mt-4 text-3xl leading-tight font-semibold tracking-tight tabular-nums sm:text-4xl'
                aria-label={t('Total token usage')}
              >
                {metric(stats?.total_tokens)}
              </p>
            )}
          </div>
        </div>
        <div className='border-border/60 grid grid-cols-2 divide-x divide-y border-t sm:grid-cols-3'>
          {tiles.map((tile) => (
            <MetricTile
              key={tile.key}
              icon={tile.icon}
              label={tile.label}
              value={tileValue(tile.value)}
              loading={isLoading}
            />
          ))}
        </div>
      </Card>
    </section>
  )
}
