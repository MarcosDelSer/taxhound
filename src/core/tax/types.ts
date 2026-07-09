import type { TransactionCategory } from '../model/types'

/** Country/regime configuration — everything jurisdiction-specific lives in config, not code. */
export interface TaxRegimeConfig {
  id: string
  name: string
  currency: string
  /** Valid VAT rates, first one is the default used to decompose VAT-inclusive amounts. */
  vatRates: number[]
  /** Income-tax withholding rate applied on issued invoices (IRPF retención for Spanish autónomos). */
  incomeWithholdingRate: number
  /** Quarterly estimated income tax payment rate (Modelo 130: 20% of net profit). */
  estimatedIncomeTaxRate: number
  /** Expense categories deductible for VAT purposes. */
  vatDeductibleCategories: TransactionCategory[]
  /** Labels used in reports. */
  labels: {
    vat: string
    vatReturn: string // e.g. "IVA (Modelo 303)"
    incomeTaxReturn: string // e.g. "IRPF pago fraccionado (Modelo 130)"
    withholding: string // e.g. "Retenciones IRPF"
  }
}

export interface QuarterSummary {
  quarter: string // e.g. "2026-Q1"
  incomeBaseCents: number
  vatChargedCents: number // repercutido
  expenseBaseCents: number
  vatPaidCents: number // soportado (deducible)
  withholdingCents: number // IRPF retained by clients on issued invoices
  /** vatCharged - vatPaid; positive = you owe the tax agency. */
  vatReturnCents: number
  /** estimatedIncomeTaxRate × (incomeBase - expenseBase), floored at 0. */
  estimatedIncomeTaxCents: number
}

export interface TaxSummary {
  regime: string
  currency: string
  range: { from: string; to: string }
  quarters: QuarterSummary[]
  totals: QuarterSummary // quarter = 'TOTAL'
  expensesByCategory: { category: TransactionCategory; totalCents: number; count: number }[]
  /** Invoices we couldn't match to any bank movement — excluded from totals, listed for review. */
  unreconciledInvoiceIds: string[]
  transactionCount: number
  matchedCount: number
}
