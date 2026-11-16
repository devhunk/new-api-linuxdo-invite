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
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { BillingHistoryDialog } from '../components/dialogs/billing-history-dialog'
import { PaymentConfirmDialog } from '../components/dialogs/payment-confirm-dialog'
import { RechargeFormCard } from '../components/recharge-form-card'
import { requestPaymentAmount, usePayment } from '../hooks/use-payment'
import type { TopupInfo } from '../types'

const i18n = createInstance()
const originalConfig = useSystemConfigStore.getState().config
const topupInfo: TopupInfo = {
  topup_currency: 'CNY',
  enable_online_topup: true,
  enable_stripe_topup: false,
  pay_methods: [{ name: 'Alipay', type: 'alipay' }],
  min_topup: 1,
  stripe_min_topup: 1,
  amount_options: [10],
  discount: {},
}

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'en',
    resources: { en },
    nsSeparator: false,
    interpolation: { escapeValue: false },
  })
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...originalConfig.currency,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7.3,
      quotaPerUnit: 500000,
    },
  })
})

afterEach(() => {
  useSystemConfigStore.getState().setConfig(originalConfig)
})

it('quotes the entered yuan amount without applying the dollar exchange rate', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { message: 'success', data: '10.25' },
  })

  const amount = await requestPaymentAmount(10.25, 'alipay', undefined, 'CNY')

  expect(amount).toBe(10.25)
  expect(post).toHaveBeenCalledWith(
    '/api/user/amount',
    { amount: 0, amount_cny: 10.25 },
    expect.anything()
  )
})

it('submits the same yuan amount for checkout without truncating cents', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { message: 'success', data: {} },
  })
  const { result } = renderHook(() => usePayment('CNY'))

  await act(async () => {
    await result.current.processPayment(10.25, 'alipay')
  })

  expect(post).toHaveBeenCalledWith(
    '/api/user/pay',
    { amount: 0, amount_cny: 10.25, payment_method: 'alipay' },
    expect.anything()
  )
})

it.each([0, -1, 10.001, Number.POSITIVE_INFINITY])(
  'rejects invalid yuan amount %s before requesting a quote',
  async (amount) => {
    const post = vi.spyOn(api, 'post')

    await expect(
      requestPaymentAmount(amount, 'alipay', undefined, 'CNY')
    ).rejects.toThrow()

    expect(post).not.toHaveBeenCalled()
  }
)

it('does not send a CNY amount to a legacy Stripe checkout', async () => {
  const post = vi.spyOn(api, 'post')

  await expect(
    requestPaymentAmount(10, 'stripe', undefined, 'CNY')
  ).rejects.toThrow()

  expect(post).not.toHaveBeenCalled()
})

it('ignores an older quote that arrives after the current quote and returns zero to prevent stale confirmation', async () => {
  type Response = Awaited<ReturnType<typeof api.post>>
  let resolveOlder!: (response: Response) => void
  let resolveLatest!: (response: Response) => void
  const olderResponse = new Promise<Response>((resolve) => {
    resolveOlder = resolve
  })
  const latestResponse = new Promise<Response>((resolve) => {
    resolveLatest = resolve
  })
  vi.spyOn(api, 'post')
    .mockReturnValueOnce(olderResponse)
    .mockReturnValueOnce(latestResponse)
  const { result } = renderHook(() => usePayment('CNY'))
  let olderQuote!: Promise<number>
  let latestQuote!: Promise<number>
  act(() => {
    olderQuote = result.current.calculatePaymentAmount(1, 'alipay')
    latestQuote = result.current.calculatePaymentAmount(10, 'alipay')
  })

  await act(async () => {
    resolveLatest({ data: { message: 'success', data: '10.00' } } as Response)
    expect(await latestQuote).toBe(10)
  })
  expect(result.current.amount).toBe(10)
  expect(result.current.calculating).toBe(false)

  await act(async () => {
    resolveOlder({ data: { message: 'success', data: '1.00' } } as Response)
    expect(await olderQuote).toBe(0)
  })
  expect(result.current.amount).toBe(10)
  expect(result.current.calculating).toBe(false)
})

it('keeps the latest quote loading when an older quote fails first', async () => {
  type Response = Awaited<ReturnType<typeof api.post>>
  let rejectOlder!: (error: Error) => void
  let resolveLatest!: (response: Response) => void
  const olderResponse = new Promise<Response>((_resolve, reject) => {
    rejectOlder = reject
  })
  const latestResponse = new Promise<Response>((resolve) => {
    resolveLatest = resolve
  })
  vi.spyOn(api, 'post')
    .mockReturnValueOnce(olderResponse)
    .mockReturnValueOnce(latestResponse)
  const { result } = renderHook(() => usePayment('CNY'))
  let olderQuote!: Promise<number>
  let latestQuote!: Promise<number>
  act(() => {
    olderQuote = result.current.calculatePaymentAmount(1, 'alipay')
    latestQuote = result.current.calculatePaymentAmount(10, 'alipay')
  })

  await act(async () => {
    rejectOlder(new Error('Old quote failed'))
    expect(await olderQuote).toBe(0)
  })
  expect(result.current.calculating).toBe(true)

  await act(async () => {
    resolveLatest({ data: { message: 'success', data: '10.00' } } as Response)
    expect(await latestQuote).toBe(10)
  })
  expect(result.current.amount).toBe(10)
  expect(result.current.calculating).toBe(false)
})

it('labels yuan input and shows a ten yuan preset and payment without multiplying by 7.3', () => {
  const change = vi.fn()
  render(
    <I18nextProvider i18n={i18n}>
      <RechargeFormCard
        topupInfo={topupInfo}
        presetAmounts={[{ value: 10, discount: 0.8 }]}
        selectedPreset={null}
        topupAmount={10}
        paymentAmount={10}
        priceRatio={7.3}
        usdExchangeRate={7.3}
        calculating={false}
        paymentLoading={null}
        redemptionCode=''
        redeeming={false}
        onSelectPreset={vi.fn()}
        onTopupAmountChange={change}
        onPaymentMethodSelect={vi.fn()}
        onRedemptionCodeChange={vi.fn()}
        onRedeem={vi.fn()}
      />
    </I18nextProvider>
  )

  expect(screen.getByRole('button', { name: /¥10 Pay ¥10/ })).toBeVisible()
  const input = screen.getByRole('spinbutton', { name: 'Custom Amount (CNY)' })
  fireEvent.change(input, { target: { value: '10.25' } })
  expect(change).toHaveBeenLastCalledWith(10.25)
  expect(screen.queryByText(/¥73/)).not.toBeInTheDocument()
})

it('confirms ten yuan credited and ten yuan paid without a second conversion', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <PaymentConfirmDialog
        open
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
        topupAmount={10}
        paymentAmount={10}
        paymentMethod={{ name: 'Alipay', type: 'alipay' }}
        calculating={false}
        processing={false}
        topupCurrency='CNY'
        usdExchangeRate={7.3}
      />
    </I18nextProvider>
  )

  expect(screen.getAllByText('¥10')).toHaveLength(2)
  expect(screen.queryByText('¥73')).not.toBeInTheDocument()
})

it('renders a CNY order quota snapshot as ten yuan in billing history', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            id: 1,
            status: 'success',
            amount: 684932,
            money: 10,
            trade_no: 'cny-order',
            payment_method: 'alipay',
            payment_provider: 'epay_cny',
            create_time: 1,
          },
        ],
      },
    },
  })
  render(
    <I18nextProvider i18n={i18n}>
      <BillingHistoryDialog open onOpenChange={vi.fn()} />
    </I18nextProvider>
  )

  await screen.findByText('cny-order')
  expect(screen.getAllByText('¥10')).toHaveLength(2)
})
