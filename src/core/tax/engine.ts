import type { BankTransaction, DateRange, Invoice, TransactionCategory } from '../model/types'
import type { QuarterSummary, TaxRegimeConfig, TaxSummary } from './types'
import esAutonomo from './config/es-autonomo.json'

export const REGIMES: Record<string, TaxRegimeConfig> = {
  'es-autonomo': esAutonomo as TaxRegimeConfig
}

/**
 * Cash-basis engine: bank movements are the source of truth for money in/out;
 * matched invoices refine them with exact VAT/withholding breakdowns. VAT on
 * unmatched movements is decomposed at the default rate for deductible
 * categories, and never guessed for the rest. Unmatched invoices are excluded
 * from totals (no cash movement to anchor them) and reported for review.
 *
 * DISCLAIMER: this produces a working summary for you and your gestor — it is
 * not tax advice and does not replace filing obligations.
 */
export function computeTaxSummary(
  transactions: BankTransaction[],
  invoices: Invoice[],
  range: DateRange,
  regimeId = 'es-autonomo'
): TaxSummary {
  const regime = REGIMES[regimeId]
  if (!regime) throw new Error(`Unknown tax regime: ${regimeId}`)
  const defaultRate = regime.vatRates[0]
  const invoiceById = new Map(invoices.map((i) => [i.id, i]))

  const inRange = transactions.filter(
    (t) => t.bookingDate >= range.from && t.bookingDate <= range.to
  )

  const quarters = new Map<string, QuarterSummary>()
  const quarterOf = (date: string): string =>
    `${date.slice(0, 4)}-Q${Math.floor((parseInt(date.slice(5, 7), 10) - 1) / 3) + 1}`
  const getQuarter = (date: string): QuarterSummary => {
    const q = quarterOf(date)
    let s = quarters.get(q)
    if (!s) {
      s = {
        quarter: q,
        incomeBaseCents: 0,
        vatChargedCents: 0,
        expenseBaseCents: 0,
        vatPaidCents: 0,
        withholdingCents: 0,
        vatReturnCents: 0,
        estimatedIncomeTaxCents: 0
      }
      quarters.set(q, s)
    }
    return s
  }

  /** total (VAT-inclusive) → { base, vat } at a given rate. */
  const decompose = (totalCents: number, rate: number): { base: number; vat: number } => {
    const base = Math.round(totalCents / (1 + rate / 100))
    return { base, vat: totalCents - base }
  }

  const expensesByCategory = new Map<TransactionCategory, { totalCents: number; count: number }>()
  let matchedCount = 0

  for (const tx of inRange) {
    const q = getQuarter(tx.bookingDate)
    const invoice = tx.matchedInvoiceId ? invoiceById.get(tx.matchedInvoiceId) : undefined
    if (invoice) matchedCount++
    const abs = Math.abs(tx.amountCents)

    if (tx.amountCents > 0) {
      // Income. Invoice detail wins; otherwise assume VAT-inclusive at default rate.
      if (invoice) {
        const base = invoice.baseCents ?? decompose(abs + (invoice.irpfCents ?? 0), invoice.vatRate ?? defaultRate).base
        const vat = invoice.vatCents ?? decompose(abs + (invoice.irpfCents ?? 0), invoice.vatRate ?? defaultRate).vat
        q.incomeBaseCents += base
        q.vatChargedCents += vat
        q.withholdingCents += invoice.irpfCents ?? 0
      } else {
        const { base, vat } = decompose(abs, defaultRate)
        q.incomeBaseCents += base
        q.vatChargedCents += vat
      }
    } else if (tx.amountCents < 0) {
      const category = tx.category ?? 'other'
      const agg = expensesByCategory.get(category) ?? { totalCents: 0, count: 0 }
      agg.totalCents += abs
      agg.count++
      expensesByCategory.set(category, agg)

      const deductible = regime.vatDeductibleCategories.includes(category)
      if (invoice && (invoice.vatCents !== undefined || invoice.baseCents !== undefined)) {
        const rate = invoice.vatRate ?? defaultRate
        const base = invoice.baseCents ?? decompose(abs, rate).base
        const vat = invoice.vatCents ?? decompose(abs, rate).vat
        q.expenseBaseCents += base
        q.vatPaidCents += vat
      } else if (deductible && invoice) {
        const { base, vat } = decompose(abs, defaultRate)
        q.expenseBaseCents += base
        q.vatPaidCents += vat
      } else if (deductible) {
        // No invoice: expense counts for income tax, but without an invoice
        // the VAT is not deductible — keep the full amount as base.
        q.expenseBaseCents += abs
      } else {
        q.expenseBaseCents += abs
      }
    }
  }

  const quarterList = [...quarters.values()].sort((a, b) => a.quarter.localeCompare(b.quarter))
  for (const q of quarterList) {
    q.vatReturnCents = q.vatChargedCents - q.vatPaidCents
    q.estimatedIncomeTaxCents = Math.max(
      0,
      Math.round(((q.incomeBaseCents - q.expenseBaseCents) * regime.estimatedIncomeTaxRate) / 100)
    )
  }

  const totals = quarterList.reduce<QuarterSummary>(
    (acc, q) => ({
      quarter: 'TOTAL',
      incomeBaseCents: acc.incomeBaseCents + q.incomeBaseCents,
      vatChargedCents: acc.vatChargedCents + q.vatChargedCents,
      expenseBaseCents: acc.expenseBaseCents + q.expenseBaseCents,
      vatPaidCents: acc.vatPaidCents + q.vatPaidCents,
      withholdingCents: acc.withholdingCents + q.withholdingCents,
      vatReturnCents: acc.vatReturnCents + q.vatReturnCents,
      estimatedIncomeTaxCents: acc.estimatedIncomeTaxCents + q.estimatedIncomeTaxCents
    }),
    {
      quarter: 'TOTAL',
      incomeBaseCents: 0,
      vatChargedCents: 0,
      expenseBaseCents: 0,
      vatPaidCents: 0,
      withholdingCents: 0,
      vatReturnCents: 0,
      estimatedIncomeTaxCents: 0
    }
  )

  const matchedIds = new Set(inRange.map((t) => t.matchedInvoiceId).filter(Boolean))
  const unreconciledInvoiceIds = invoices
    .filter((i) => i.issueDate >= range.from && i.issueDate <= range.to && !matchedIds.has(i.id))
    .map((i) => i.id)

  return {
    regime: regime.id,
    currency: regime.currency,
    range,
    quarters: quarterList,
    totals,
    expensesByCategory: [...expensesByCategory.entries()]
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.totalCents - a.totalCents),
    unreconciledInvoiceIds,
    transactionCount: inRange.length,
    matchedCount
  }
}
