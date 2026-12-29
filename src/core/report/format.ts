import type { BankTransaction, Invoice } from '../model/types'
import type { TaxSummary } from '../tax/types'
import { descartado, porDecidir } from '../model/repetidos'

export interface ReportData {
  summary: TaxSummary
  transactions: BankTransaction[]
  invoices: Invoice[]
  generatedAt: string // ISO datetime
}

export function euros(cents: number, currency = 'EUR'): string {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency }).format(cents / 100)
}

/** «IVA neto» sin cifra mientras falte algo por revisar. */
export const SIN_CIFRA = 'Sin cifra: falta revisar'
export const ivaNeto = (cents: number | undefined): string =>
  cents === undefined ? SIN_CIFRA : euros(cents)

export function inRange(data: ReportData): BankTransaction[] {
  const { from, to } = data.summary.range
  return data.transactions.filter((t) => t.bookingDate >= from && t.bookingDate <= to)
}

/** Lo que se ha dicho del movimiento, para la lista de los informes. */
export const etiquetaFiscal = (t: BankTransaction): string =>
  descartado(t) ? 'repetido, no cuenta' : porDecidir(t) ? 'posible repetido' : (t.fiscal?.tipo ?? '')

export function invoiceLabel(data: ReportData, id?: string): string {
  if (!id) return ''
  const inv = data.invoices.find((i) => i.id === id)
  return inv ? `${inv.providerName} ${inv.issueDate}` : id
}
