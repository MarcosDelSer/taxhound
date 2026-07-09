import type { BankTransaction, Invoice } from '../model/types'
import type { TaxSummary } from '../tax/types'

export interface ReportData {
  summary: TaxSummary
  transactions: BankTransaction[]
  invoices: Invoice[]
  generatedAt: string // ISO datetime
}

export function euros(cents: number, currency = 'EUR'): string {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency }).format(cents / 100)
}

export function inRange(data: ReportData): BankTransaction[] {
  const { from, to } = data.summary.range
  return data.transactions.filter((t) => t.bookingDate >= from && t.bookingDate <= to)
}

export function invoiceLabel(data: ReportData, id?: string): string {
  if (!id) return ''
  const inv = data.invoices.find((i) => i.id === id)
  return inv ? `${inv.providerName} ${inv.issueDate}` : id
}
