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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { NeobrutalButton } from '@/components/ui/neobrutal-button'
import { cn } from '@/lib/utils'

import { Reveal } from './motion'
import { useReveal } from './use-reveal'

const KICKER =
  'inline-block border-2 border-[var(--nb-line)] bg-[var(--nb-panel)] px-2.5 py-0.5 text-[11px] font-extrabold tracking-[0.12em] uppercase shadow-[2px_2px_0_0_var(--nb-line)]'

const CARD =
  'border-[3px] border-[var(--nb-line)] bg-[var(--nb-panel)] p-5 shadow-[7px_7px_0_0_var(--nb-line)]'

export function GettingStarted() {
  const { t } = useTranslation()
  const reveal = useReveal<HTMLElement>()
  const steps = [
    {
      no: '01',
      title: t('Create an API key'),
      body: t(
        'Open Console → Tokens → Add token. The key starts with sk- and is shown once.'
      ),
    },
    {
      no: '02',
      title: t('Choose a model'),
      body: t(
        'Browse the model marketplace for available models and pricing, then note the model name.'
      ),
    },
    {
      no: '03',
      title: t('Start chatting'),
      body: t(
        'Enter the key in any compatible client, pick the model, and start the conversation.'
      ),
    },
  ]

  return (
    <section
      ref={reveal.ref}
      style={reveal.style}
      className={cn('pt-16', reveal.className)}
    >
      <div className={KICKER}>Getting started</div>
      <h2 className='mt-4 mb-8 text-[32px] font-black tracking-[-0.025em]'>
        {t('Get started in three steps')}
      </h2>
      <div className='grid gap-5 md:grid-cols-3'>
        {steps.map((step, index) => (
          <Reveal
            key={step.no}
            delay={index * 90}
            className={cn(CARD, 'nb-card')}
          >
            <div className='mb-3.5 grid size-8.5 place-items-center border-2 border-[var(--nb-line)] bg-[var(--nb-green)] text-[13px] font-black text-black shadow-[3px_3px_0_0_var(--nb-line)]'>
              {step.no}
            </div>
            <h3 className='text-base font-extrabold'>{step.title}</h3>
            <p className='mt-2 text-sm leading-[1.8] text-[var(--nb-muted)]'>
              {step.body}
            </p>
          </Reveal>
        ))}
      </div>
    </section>
  )
}

export function HomeCta({ isAuthenticated }: { isAuthenticated: boolean }) {
  const { t } = useTranslation()
  const reveal = useReveal<HTMLElement>(80)
  return (
    <section
      ref={reveal.ref}
      style={reveal.style}
      className={cn(
        'nb-card mt-16 mb-16 flex flex-col items-start justify-between gap-6 border-[3px] border-[#0A0A0A] bg-[var(--nb-yellow)] px-11 py-10 text-black shadow-[9px_9px_0_0_#0A0A0A] md:flex-row md:items-center',
        reveal.className
      )}
    >
      <div>
        <h2 className='text-[36px] font-black tracking-[-0.025em] text-black'>
          {t('Start calling now')}
        </h2>
        <p className='mt-2 text-[14.5px] font-semibold text-[#3b3722]'>
          {t('Sign up for trial credits')}
        </p>
      </div>
      <NeobrutalButton
        variant='dark'
        size='lg'
        className='border-[#0A0A0A] bg-[#0A0A0A] text-[#FFF6E5] shadow-[4px_4px_0_0_#0A0A0A] hover:shadow-[6px_6px_0_0_#0A0A0A]'
        render={<Link to={isAuthenticated ? '/dashboard' : '/sign-up'} />}
      >
        {isAuthenticated ? t('Go to Dashboard') : t('Create an API Key →')}
      </NeobrutalButton>
    </section>
  )
}

export function HomeFooter() {
  const { t } = useTranslation()
  return (
    <footer className='flex flex-col justify-between gap-2 border-t-[3px] border-[var(--nb-line)] py-7 text-[12.5px] font-semibold text-[var(--nb-muted)] sm:flex-row'>
      <span>IODEVO · {t('AI API Gateway')}</span>
      <span>api.iodevo.com</span>
    </footer>
  )
}
