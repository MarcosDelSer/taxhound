import { promises as fs } from 'fs'
import { AVISO, FILAS_130, lectura130, titulo130 } from './modelo130'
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
  rows.push([AVISO])
  rows.push([])
  rows.push([
    'Trimestre',
    'Base ingresos',
    'IVA repercutido',
    'Base gastos',
    'IVA soportado',
    'Retenciones IRPF',
    'IVA neto orientativo',
    'Movimientos por revisar',
    'Importe por revisar'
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
      q.pendingCount,
      euros(q.pendingCents)
    ])
  }
  rows.push([])
  rows.push(['IRPF, pago fraccionado (modelo 130)'])
  for (const r of summary.modelo130) {
    rows.push([titulo130(r), lectura130(r)])
    if (r.casillas) for (const f of FILAS_130) rows.push(['', f.texto, euros(r.casillas[f.clave])])
    for (const m of r.motivos) rows.push(['', m])
    for (const n of r.normas ?? []) rows.push(['', n.texto, n.url])
  }
  rows.push([])
  rows.push(['Salidas por categoría'])
  for (const c of summary.expensesByCategory) rows.push([c.category, euros(c.totalCents), c.count])
  rows.push([])
  rows.push(['Fecha', 'Fecha valor', 'Descripción', 'Importe', 'Categoría', 'Clasificación fiscal', 'Factura casada'])
  for (const t of inRange(data)) {
    rows.push([
      t.bookingDate,
      t.valueDate,
      t.description,
      euros(t.amountCents, t.currency),
      t.category ?? '',
      t.fiscal?.tipo ?? '',
      invoiceLabel(data, t.matchedInvoiceId)
    ])
  }

  return rows.map((r) => r.map(esc).join(';')).join('\n') + '\n'
}

export async function writeCsv(data: ReportData, outPath: string): Promise<void> {
  // BOM so Excel opens it as UTF-8.
  await fs.writeFile(outPath, '﻿' + buildCsv(data), 'utf8')
}
