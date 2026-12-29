import { describe, expect, it } from 'vitest'
import { computeTaxSummary } from '../src/core/tax/engine'
import { congelarPresentados } from '../src/core/tax/modelo130'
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
  it('never counts an unclassified income: it is reported as pending', () => {
    const summary = computeTaxSummary([tx({ amountCents: 121_000, category: 'income' })], [], range)
    expect(summary.totals.incomeBaseCents).toBe(0)
    expect(summary.totals.vatChargedCents).toBe(0)
    expect(summary.totals.pendingCount).toBe(1)
    expect(summary.totals.pendingCents).toBe(121_000)
  })

  it('splits VAT out of a classified income', () => {
    const summary = computeTaxSummary(
      [tx({ amountCents: 121_000, fiscal: { tipo: 'ingreso', ivaPct: 21 } })],
      [],
      range
    )
    expect(summary.totals.incomeBaseCents).toBe(100_000)
    expect(summary.totals.vatChargedCents).toBe(21_000)
    expect(summary.totals.pendingCount).toBe(0)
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
      [tx({ amountCents: -6050, category: 'utilities', matchedInvoiceId: 'i1', fiscal: { tipo: 'gasto' } })],
      [invoice],
      range
    )
    expect(summary.totals.expenseBaseCents).toBe(5000)
    expect(summary.totals.vatPaidCents).toBe(1050)
    expect(summary.matchedCount).toBe(1)
  })

  it('keeps the full amount as expense when its VAT is not deductible', () => {
    const summary = computeTaxSummary(
      [tx({ amountCents: -6050, category: 'utilities', fiscal: { tipo: 'gasto', ivaPct: 0 } })],
      [],
      range
    )
    expect(summary.totals.vatPaidCents).toBe(0)
    expect(summary.totals.expenseBaseCents).toBe(6050)
  })

  it('groups by calendar quarter; Modelo 130 looks at the whole year, not just the range', () => {
    const ingreso = { tipo: 'ingreso', ivaPct: 21 } as const
    const txs = [
      tx({ amountCents: 121_000, bookingDate: '2026-01-20', fiscal: ingreso }),
      tx({ amountCents: 60_500, bookingDate: '2026-04-05', fiscal: ingreso })
    ]
    const summary = computeTaxSummary(
      txs,
      [],
      { from: '2026-04-01', to: '2026-06-30' },
      {
        today: '2026-07-10',
        perfiles: [
          congelarPresentados(
            txs,
            [],
            {
              ejercicio: 2026,
              modalidad: 'simplificada',
              cobrosYPagos: true,
              casoGeneral: true,
              rendimientoAnteriorCents: 2_000_000,
              trimestres: { 1: { completo: true, presentado: 'igual' }, 2: { completo: true } }
            },
            '2026-07-10'
          ).perfil
        ]
      }
    )
    expect(summary.quarters.map((q) => q.quarter)).toEqual(['2026-Q2'])
    expect(summary.totals.vatReturnCents).toBe(10_500)
    expect(summary.modelo130).toHaveLength(1)
    // 1,500 − 5% = 1,425 → 285; Q1: 1,000 − 5% = 950 → 190
    expect(summary.modelo130[0].casillas).toMatchObject({ c01: 150_000, c04: 28_500, c05: 19_000, c19: 9_500 })
  })

  it('gives reasons instead of a Modelo 130 figure without a tax profile', () => {
    const summary = computeTaxSummary([], [], range, { today: '2026-12-01' })
    expect(summary.modelo130).toHaveLength(2)
    expect(summary.modelo130.every((r) => !r.casillas && r.motivos.length > 0)).toBe(true)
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
