import { promises as fs } from 'fs'
import { euros, inRange, invoiceLabel, type ReportData } from './format'

function esc(v: string | number): string {
  const s = String(v)
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * Semicolon-separated (Spanish Excel default) with a tax summary block on
 * top and the full movement listing below.
 */
export function buildCsv(data: ReportData): string {
  const { summary } = data
  const rows: (string | number)[][] = []

  rows.push(['TaxHound — resumen fiscal', `${summary.range.from} a ${summary.range.to}`])
  rows.push([])
  rows.push([
    'Trimestre',
    'Base ingresos',
    'IVA repercutido',
    'Base gastos',
    'IVA soportado',
    'Retenciones IRPF',
    'Resultado IVA (303)',
    'Pago fraccionado est. (130)'
  ])
  for (const q of [...summary.quarters, summary.totals]) {
    rows.push([
      q.quarter,
      euros(q.incomeBaseCents),
      euros(q.vatChargedCents),
      euros(q.expenseBaseCents),
      euros(q.vatPaidCents),
      euros(q.withholdingCents),
      euros(q.vatReturnCents),
      euros(q.estimatedIncomeTaxCents)
    ])
  }
  rows.push([])
  rows.push(['Gastos por categoría'])
  for (const c of summary.expensesByCategory) rows.push([c.category, euros(c.totalCents), c.count])
  rows.push([])
  rows.push(['Fecha', 'Fecha valor', 'Descripción', 'Importe', 'Categoría', 'Factura casada'])
  for (const t of inRange(data)) {
    rows.push([
      t.bookingDate,
      t.valueDate,
      t.description,
      euros(t.amountCents, t.currency),
      t.category ?? '',
      invoiceLabel(data, t.matchedInvoiceId)
    ])
  }

  return rows.map((r) => r.map(esc).join(';')).join('\n') + '\n'
}

export async function writeCsv(data: ReportData, outPath: string): Promise<void> {
  // BOM so Excel opens it as UTF-8.
  await fs.writeFile(outPath, '﻿' + buildCsv(data), 'utf8')
}
