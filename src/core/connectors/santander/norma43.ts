import { createHash } from 'crypto'
import type { BankAccount, BankTransaction, TransactionCategory } from '../../model/types'

/**
 * Parser for AEB Norma 43 (Cuaderno 43 / CSB43) bank statement files —
 * the Spanish banking standard for machine-readable account movements.
 * Fixed-width records identified by their first two characters:
 *
 *   11  account header (entity, office, account, period, opening balance)
 *   22  movement (dates, common/own concept codes, debit/credit flag, amount)
 *   23  complementary description lines (up to 5 per movement)
 *   24  currency equivalence (ignored)
 *   33  account footer (totals, closing balance)
 *   88  end of file
 *
 * Spec: AEB "Cuaderno 43 — Información normalizada de cuenta corriente".
 */

export interface Norma43Statement {
  account: BankAccount
  openingBalanceCents: number
  closingBalanceCents?: number
  currency: string
  transactions: BankTransaction[]
}

/** ISO 4217 numeric → alpha for the currencies Spanish banks actually emit. */
const CURRENCIES: Record<string, string> = {
  '978': 'EUR',
  '840': 'USD',
  '826': 'GBP',
  '756': 'CHF'
}

/** AEB "concepto común" codes → coarse category. */
const CONCEPT_CATEGORIES: Record<string, TransactionCategory> = {
  '01': 'other', // talones / reintegros
  '02': 'other', // abonarés / entregas
  '03': 'utilities', // recibos domiciliados
  '04': 'transfer', // giros y transferencias
  '05': 'other', // amortización préstamos
  '12': 'card', // tarjetas
  '15': 'social-security', // nómina / seguros sociales
  '17': 'bank-fees' // intereses y comisiones
}

function parseYYMMDD(s: string): string {
  const yy = parseInt(s.slice(0, 2), 10)
  // Statements are always recent history; two-digit years are 20xx.
  return `20${String(yy).padStart(2, '0')}-${s.slice(2, 4)}-${s.slice(4, 6)}`
}

function parseAmount(digits: string, debitCredit: string): number {
  const cents = parseInt(digits, 10)
  if (Number.isNaN(cents)) throw new Error(`Invalid Norma 43 amount: "${digits}"`)
  return debitCredit === '1' ? -cents : cents // 1 = debe (debit), 2 = haber (credit)
}

export function parseNorma43(content: string): Norma43Statement[] {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.length > 0)

  const statements: Norma43Statement[] = []
  let current: Norma43Statement | null = null
  let lastTx: BankTransaction | null = null
  /** Two identical movements on the same day are two movements, not a duplicate. */
  const seen = new Map<string, number>()

  for (const line of lines) {
    const record = line.slice(0, 2)
    switch (record) {
      case '11': {
        const entity = line.slice(2, 6)
        const office = line.slice(6, 10)
        const account = line.slice(10, 20)
        const currency = CURRENCIES[line.slice(47, 50)] ?? 'EUR'
        const openingBalanceCents = parseAmount(line.slice(33, 47), line.slice(32, 33))
        const holder = line.slice(51, 77).trim()
        current = {
          account: {
            id: `${entity}-${office}-${account}`,
            bank: entity,
            name: holder || `${entity} ${account}`
          },
          openingBalanceCents,
          currency,
          transactions: []
        }
        statements.push(current)
        lastTx = null
        break
      }
      case '22': {
        if (!current) throw new Error('Norma 43: movement record (22) before account header (11)')
        const bookingDate = parseYYMMDD(line.slice(10, 16))
        const valueDate = parseYYMMDD(line.slice(16, 22))
        const conceptCode = line.slice(22, 24)
        const amountCents = parseAmount(line.slice(28, 42), line.slice(27, 28))
        const document = line.slice(42, 52).trim()
        const reference = `${line.slice(52, 64).trim()} ${line.slice(64, 80).trim()}`.trim()
        const hash = createHash('sha1')
          .update(
            `${current.account.id}|${bookingDate}|${valueDate}|${conceptCode}|${amountCents}|${document}|${reference}`
          )
          .digest('hex')
          .slice(0, 16)
        const repeats = seen.get(hash) ?? 0
        seen.set(hash, repeats + 1)
        const id = repeats === 0 ? hash : `${hash}-${repeats + 1}`
        lastTx = {
          id,
          accountId: current.account.id,
          bookingDate,
          valueDate,
          amountCents,
          currency: current.currency,
          description: reference || document,
          conceptCode,
          category: amountCents > 0 ? 'income' : (CONCEPT_CATEGORIES[conceptCode] ?? 'other')
        }
        current.transactions.push(lastTx)
        break
      }
      case '23': {
        if (!lastTx) break
        const text = line.slice(4).trim()
        if (text) {
          lastTx.description = lastTx.description ? `${lastTx.description} ${text}`.trim() : text
        }
        break
      }
      case '33': {
        if (!current) break
        current.closingBalanceCents = parseAmount(line.slice(59, 73), line.slice(58, 59))
        break
      }
      // 24 (currency equivalence) and 88 (file end) carry nothing we need.
      default:
        break
    }
  }

  if (statements.length === 0) {
    throw new Error('Not a Norma 43 file: no account header (record 11) found')
  }
  return statements
}
