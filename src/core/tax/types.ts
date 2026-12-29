import type { TransactionCategory } from '../model/types'
import type { Resultado130 } from './modelo130'

/** Country/regime configuration — everything jurisdiction-specific lives in config, not code. */
export interface TaxRegimeConfig {
  id: string
  name: string
  currency: string
  /** VAT rates offered to classify movements. */
  vatRates: number[]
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
  /** vatCharged - vatPaid; positive = you owe the tax agency. Undefined while anything is pending: no figure. */
  vatReturnCents?: number
  /** Movimientos sin clasificar: no suman en ninguna columna. */
  pendingCount: number
  /** Suma de los importes de esos movimientos, sin signo. Solo los que están en euros. */
  pendingCents: number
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
  /** Un resultado por cada trimestre natural que toca el periodo, siempre con el año acumulado. */
  modelo130: Resultado130[]
  /** Problemas de los datos que impiden dar alguna cifra. */
  avisos: string[]
  transactionCount: number
  matchedCount: number
}
