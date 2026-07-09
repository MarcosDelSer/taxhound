import { describe, expect, it } from 'vitest'
import { computeTaxSummary } from '../src/core/tax/engine'
import type { BankTransaction, Invoice } from '../src/core/model/types'

const range = { from: '2026-01-01', to: '2026-06-30' }

const tx = (over: Partial<BankTransaction>): BankTransaction => ({
  id: Math.random().toString(36).slice(2),
  accountId: 'acc',
  bookingDate: '2026-01-15',
  valueDate: '2026-01-15',
  amountCents: -6050,
  currency: 'EUR',
  description: 'x',
  ...over
})

describe('computeTaxSummary (es-autonomo)', () => {
  it('decomposes unmatched income at the default VAT rate (21%)', () => {
    const summary = computeTaxSummary(
      [tx({ amountCents: 121_000, category: 'income' })],
      [],
      range
    )
    expect(summary.totals.incomeBaseCents).toBe(100_000)
    expect(summary.totals.vatChargedCents).toBe(21_000)
  })

  it('uses the invoice VAT breakdown when a transaction is matched', () => {
    const invoice: Invoice = {
      id: 'i1',
      providerId: 'endesa',
      providerName: 'Endesa',
      issueDate: '2026-01-10',
      totalCents: 6050,
      baseCents: 5000,
      vatRate: 21,
      vatCents: 1050,
      currency: 'EUR',
      direction: 'received'
    }
    const summary = computeTaxSummary(
      [tx({ amountCents: -6050, category: 'utilities', matchedInvoiceId: 'i1' })],
      [invoice],
      range
    )
    expect(summary.totals.expenseBaseCents).toBe(5000)
    expect(summary.totals.vatPaidCents).toBe(1050)
    expect(summary.matchedCount).toBe(1)
  })

  it('does not deduct VAT on deductible-category expenses without an invoice', () => {
    const summary = computeTaxSummary(
      [tx({ amountCents: -6050, category: 'utilities' })],
      [],
      range
    )
    expect(summary.totals.vatPaidCents).toBe(0)
    expect(summary.totals.expenseBaseCents).toBe(6050)
  })

  it('groups by calendar quarter and computes Modelo 303/130 style results', () => {
    const summary = computeTaxSummary(
      [
        tx({ amountCents: 121_000, bookingDate: '2026-01-20', category: 'income' }),
        tx({ amountCents: 60_500, bookingDate: '2026-04-05', category: 'income' })
      ],
      [],
      range
    )
    expect(summary.quarters.map((q) => q.quarter)).toEqual(['2026-Q1', '2026-Q2'])
    const q1 = summary.quarters[0]
    expect(q1.vatReturnCents).toBe(21_000) // nothing deductible
    expect(q1.estimatedIncomeTaxCents).toBe(20_000) // 20% of 100,000 base
    expect(summary.totals.vatReturnCents).toBe(31_500)
  })

  it('lists in-range unmatched invoices as unreconciled and excludes them from totals', () => {
    const invoice: Invoice = {
      id: 'ghost',
      providerId: 'p',
      providerName: 'P',
      issueDate: '2026-02-01',
      totalCents: 9999,
      currency: 'EUR',
      direction: 'received'
    }
    const summary = computeTaxSummary([], [invoice], range)
    expect(summary.unreconciledInvoiceIds).toEqual(['ghost'])
    expect(summary.totals.expenseBaseCents).toBe(0)
  })

  it('ignores transactions outside the range', () => {
    const summary = computeTaxSummary(
      [tx({ amountCents: 121_000, bookingDate: '2025-12-31', category: 'income' })],
      [],
      range
    )
    expect(summary.transactionCount).toBe(0)
    expect(summary.quarters).toHaveLength(0)
  })
})
