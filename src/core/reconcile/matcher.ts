import type { BankTransaction, Invoice } from '../model/types'
import { descartado, porDecidir } from '../model/repetidos'

/**
 * Match downloaded invoices against bank movements so the tax engine can use
 * the invoice's exact VAT breakdown instead of estimating it.
 *
 * Heuristic, deliberately conservative (a wrong match is worse than no match):
 *  1. amount must match exactly (invoice total == |transaction amount|)
 *  2. the charge must happen within `windowDays` of the invoice issue date
 *  3. among candidates, prefer the closest date, then a provider-name hit
 *     in the transaction description
 * Each invoice and each transaction is matched at most once.
 */
export interface MatchResult {
  transactions: BankTransaction[]
  matchedInvoiceIds: Set<string>
}

const DEFAULT_WINDOW_DAYS = 45

function daysBetween(a: string, b: string): number {
  return Math.abs((Date.parse(a) - Date.parse(b)) / 86_400_000)
}

function nameHit(invoice: Invoice, tx: BankTransaction): boolean {
  const words = invoice.providerName
    .toUpperCase()
    .split(/[^A-ZÁÉÍÓÚÑ0-9]+/)
    .filter((w) => w.length >= 4)
  const desc = tx.description.toUpperCase()
  return words.some((w) => desc.includes(w))
}

export function matchInvoices(
  transactions: BankTransaction[],
  invoices: Invoice[],
  windowDays = DEFAULT_WINDOW_DAYS
): MatchResult {
  const result = transactions.map((t) => ({ ...t }))
  const matchedInvoiceIds = new Set<string>()
  const takenTx = new Set<string>()

  // Most constrained first: older invoices get first pick deterministically.
  const ordered = [...invoices].sort((a, b) => a.issueDate.localeCompare(b.issueDate))

  for (const invoice of ordered) {
    const wantSign = invoice.direction === 'received' ? -1 : 1
    const candidates = result.filter(
      (t) =>
        !takenTx.has(t.id) &&
        !porDecidir(t) &&
        !descartado(t) &&
        Math.sign(t.amountCents) === wantSign &&
        Math.abs(t.amountCents) === invoice.totalCents &&
        daysBetween(t.bookingDate, invoice.issueDate) <= windowDays
    )
    if (candidates.length === 0) continue
    candidates.sort((a, b) => {
      const dateDelta =
        daysBetween(a.bookingDate, invoice.issueDate) - daysBetween(b.bookingDate, invoice.issueDate)
      if (dateDelta !== 0) return dateDelta
      return Number(nameHit(invoice, b)) - Number(nameHit(invoice, a))
    })
    const chosen = candidates[0]
    chosen.matchedInvoiceId = invoice.id
    takenTx.add(chosen.id)
    matchedInvoiceIds.add(invoice.id)
  }

  return { transactions: result, matchedInvoiceIds }
}
