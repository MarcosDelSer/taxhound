import type { BankTransaction, DateRange, Invoice, TransactionCategory } from '../model/types'
import type { QuarterSummary, TaxRegimeConfig, TaxSummary } from './types'
import { clasificar } from './clasificacion'
import { descartado, porDecidir, textoRepetidos } from '../model/repetidos'
import { esFecha } from '../model/fechas'
import { EJERCICIOS_130, calcular130, motivoSinFecha, trimestresDe, type PerfilFiscal } from './modelo130'
import esAutonomo from './config/es-autonomo.json'

export const REGIMES: Record<string, TaxRegimeConfig> = {
  'es-autonomo': esAutonomo as TaxRegimeConfig
}

export interface SummaryOptions {
  regimeId?: string
  /** One per tax year. Without it, Modelo 130 is not computed for that year. */
  perfiles?: PerfilFiscal[]
  /** ISO date, for tests. */
  today?: string
}

/** Local calendar day, not UTC: near midnight they differ. */
export function localToday(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * Cash-basis engine: bank movements are the source of truth for money in/out.
 * A movement only counts once we know what it is: either the person classified
 * it, or it is matched to an issued invoice with a full breakdown. Everything
 * else is reported as pending and adds to no column — never guessed.
 *
 * DISCLAIMER: this produces a working summary for you and your gestor — it is
 * not tax advice and does not replace filing obligations.
 */
export function computeTaxSummary(
  todos: BankTransaction[],
  invoices: Invoice[],
  range: DateRange,
  options: SummaryOptions = {}
): TaxSummary {
  const transactions = todos.filter((t) => !descartado(t))
  const regimeId = options.regimeId ?? 'es-autonomo'
  const regime = REGIMES[regimeId]
  if (!regime) throw new Error(`Unknown tax regime: ${regimeId}`)
  const today = options.today ?? localToday()
  const invoiceById = new Map(invoices.map((i) => [i.id, i]))

  // Con una fecha imposible no se sabe el trimestre: no puede sumar en ninguno, ni callarse.
  const sinFecha = transactions.filter(
    (t) => !esFecha(t.bookingDate) && t.fiscal?.tipo !== 'ajeno'
  ).length
  const inRange = transactions.filter(
    (t) => esFecha(t.bookingDate) && t.bookingDate >= range.from && t.bookingDate <= range.to
  )

  const repetidos = inRange.filter(porDecidir).length
  // No tocan las cifras de este periodo, pero no se pueden olvidar.
  const fueraPorDecidir = transactions
    .filter((t) => porDecidir(t) && esFecha(t.bookingDate) && !(t.bookingDate >= range.from && t.bookingDate <= range.to))
    .map((t) => t.bookingDate)
    .sort()

  const empty = (quarter: string): QuarterSummary => ({
    quarter,
    incomeBaseCents: 0,
    vatChargedCents: 0,
    expenseBaseCents: 0,
    vatPaidCents: 0,
    withholdingCents: 0,
    vatReturnCents: undefined,
    pendingCount: 0,
    pendingCents: 0
  })
  const quarters = new Map<string, QuarterSummary>()
  const getQuarter = (date: string): QuarterSummary => {
    const q = `${date.slice(0, 4)}-Q${Math.floor((parseInt(date.slice(5, 7), 10) - 1) / 3) + 1}`
    let s = quarters.get(q)
    if (!s) {
      s = empty(q)
      quarters.set(q, s)
    }
    return s
  }

  const expensesByCategory = new Map<TransactionCategory, { totalCents: number; count: number }>()
  let matchedCount = 0

  for (const tx of inRange) {
    const q = getQuarter(tx.bookingDate)
    const invoice = tx.matchedInvoiceId ? invoiceById.get(tx.matchedInvoiceId) : undefined
    if (invoice) matchedCount++

    // Every outflow, classified or not (except possible duplicates, which could count twice): this table describes the account, not the tax base.
    if (tx.amountCents < 0 && tx.currency === regime.currency && !porDecidir(tx)) {
      const category = tx.category ?? 'other'
      const agg = expensesByCategory.get(category) ?? { totalCents: 0, count: 0 }
      agg.totalCents += -tx.amountCents
      agg.count++
      expensesByCategory.set(category, agg)
    }

    const c = clasificar(tx, invoice)
    if (!c.ok) {
      q.pendingCount++
      if (tx.currency === regime.currency) q.pendingCents += Math.abs(tx.amountCents)
      continue
    }
    q.incomeBaseCents += c.efecto.ingresoCents
    q.vatChargedCents += c.efecto.ivaRepercutidoCents
    q.withholdingCents += c.efecto.retencionCents
    q.expenseBaseCents += c.efecto.gastoCents
    q.vatPaidCents += c.efecto.ivaSoportadoCents
  }

  const ivaNeto = (q: QuarterSummary): number | undefined =>
    q.pendingCount > 0 || sinFecha > 0 ? undefined : q.vatChargedCents - q.vatPaidCents

  const quarterList = [...quarters.values()].sort((a, b) => a.quarter.localeCompare(b.quarter))
  const totals = empty('TOTAL')
  for (const q of quarterList) {
    q.vatReturnCents = ivaNeto(q)
    totals.incomeBaseCents += q.incomeBaseCents
    totals.vatChargedCents += q.vatChargedCents
    totals.expenseBaseCents += q.expenseBaseCents
    totals.vatPaidCents += q.vatPaidCents
    totals.withholdingCents += q.withholdingCents
    totals.pendingCount += q.pendingCount
    totals.pendingCents += q.pendingCents
  }
  totals.vatReturnCents = ivaNeto(totals)

  const matchedIds = new Set(inRange.map((t) => t.matchedInvoiceId).filter(Boolean))
  const unreconciledInvoiceIds = invoices
    .filter((i) => i.issueDate >= range.from && i.issueDate <= range.to && !matchedIds.has(i.id))
    .map((i) => i.id)

  const years = new Set([
    ...EJERCICIOS_130,
    ...inRange.map((t) => Number(t.bookingDate.slice(0, 4)))
  ])
  const modelo130 = trimestresDe(range.from, range.to)
    .filter((t) => years.has(t.ejercicio))
    .map((t) =>
      calcular130(
        transactions,
        invoices,
        options.perfiles?.find((p) => p.ejercicio === t.ejercicio),
        t.ejercicio,
        t.trimestre,
        today,
        options.perfiles?.find((p) => p.ejercicio === t.ejercicio - 1)
      )
    )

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
    modelo130,
    avisos: [
      ...(sinFecha > 0 ? [motivoSinFecha(sinFecha)] : []),
      ...(repetidos > 0 ? [textoRepetidos(repetidos)] : []),
      ...(fueraPorDecidir.length > 0
        ? [
            `Fuera del periodo elegido quedan ${fueraPorDecidir.length} por decidir como posible repetido, ` +
              `del ${fueraPorDecidir[0]} al ${fueraPorDecidir.at(-1)}. Cambia las fechas para verlos.`
          ]
        : [])
    ],
    transactionCount: inRange.length,
    matchedCount
  }
}
