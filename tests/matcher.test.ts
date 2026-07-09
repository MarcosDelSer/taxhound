import { describe, expect, it } from 'vitest'
import { matchInvoices } from '../src/core/reconcile/matcher'
import type { BankTransaction, Invoice } from '../src/core/model/types'

const tx = (over: Partial<BankTransaction>): BankTransaction => ({
  id: Math.random().toString(36).slice(2),
  accountId: 'acc',
  bookingDate: '2026-01-15',
  valueDate: '2026-01-15',
  amountCents: -6050,
  currency: 'EUR',
  description: 'RECIBO',
  ...over
})

const inv = (over: Partial<Invoice>): Invoice => ({
  id: Math.random().toString(36).slice(2),
  providerId: 'endesa',
  providerName: 'Endesa Energía',
  issueDate: '2026-01-10',
  totalCents: 6050,
  currency: 'EUR',
  direction: 'received',
  ...over
})

describe('matchInvoices', () => {
  it('matches on exact amount within the date window', () => {
    const invoice = inv({ id: 'i1' })
    const { transactions, matchedInvoiceIds } = matchInvoices([tx({ id: 't1' })], [invoice])
    expect(transactions[0].matchedInvoiceId).toBe('i1')
    expect(matchedInvoiceIds.has('i1')).toBe(true)
  })

  it('does not match different amounts or out-of-window dates', () => {
    const far = tx({ id: 't-far', bookingDate: '2026-06-01' })
    const wrongAmount = tx({ id: 't-wrong', amountCents: -9999 })
    const { transactions } = matchInvoices([far, wrongAmount], [inv({})])
    expect(transactions.every((t) => !t.matchedInvoiceId)).toBe(true)
  })

  it('requires the sign to match the invoice direction', () => {
    const income = tx({ id: 't1', amountCents: 6050 })
    const { transactions } = matchInvoices([income], [inv({ direction: 'received' })])
    expect(transactions[0].matchedInvoiceId).toBeUndefined()
  })

  it('prefers the closest date among equal-amount candidates', () => {
    const near = tx({ id: 'near', bookingDate: '2026-01-11' })
    const farther = tx({ id: 'farther', bookingDate: '2026-01-30' })
    const { transactions } = matchInvoices([farther, near], [inv({ id: 'i1' })])
    expect(transactions.find((t) => t.id === 'near')?.matchedInvoiceId).toBe('i1')
    expect(transactions.find((t) => t.id === 'farther')?.matchedInvoiceId).toBeUndefined()
  })

  it('never matches one transaction to two invoices', () => {
    const only = tx({ id: 't1' })
    const { transactions, matchedInvoiceIds } = matchInvoices(
      [only],
      [inv({ id: 'i1', issueDate: '2026-01-10' }), inv({ id: 'i2', issueDate: '2026-01-12' })]
    )
    expect(transactions[0].matchedInvoiceId).toBe('i1')
    expect(matchedInvoiceIds.size).toBe(1)
  })
})
