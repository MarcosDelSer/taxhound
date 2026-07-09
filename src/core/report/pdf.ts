import { chromium } from 'playwright'
import { euros, inRange, invoiceLabel, type ReportData } from './format'

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function buildReportHtml(data: ReportData): string {
  const { summary } = data
  const quarterRows = [...summary.quarters, summary.totals]
    .map(
      (q) => `<tr class="${q.quarter === 'TOTAL' ? 'total' : ''}">
        <td>${q.quarter}</td>
        <td class="num">${euros(q.incomeBaseCents)}</td>
        <td class="num">${euros(q.vatChargedCents)}</td>
        <td class="num">${euros(q.expenseBaseCents)}</td>
        <td class="num">${euros(q.vatPaidCents)}</td>
        <td class="num">${euros(q.withholdingCents)}</td>
        <td class="num">${euros(q.vatReturnCents)}</td>
        <td class="num">${euros(q.estimatedIncomeTaxCents)}</td>
      </tr>`
    )
    .join('')

  const categoryRows = summary.expensesByCategory
    .map(
      (c) =>
        `<tr><td>${escapeHtml(c.category)}</td><td class="num">${euros(c.totalCents)}</td><td class="num">${c.count}</td></tr>`
    )
    .join('')

  const txRows = inRange(data)
    .map(
      (t) => `<tr>
        <td>${t.bookingDate}</td>
        <td>${escapeHtml(t.description).slice(0, 120)}</td>
        <td class="num ${t.amountCents < 0 ? 'neg' : 'pos'}">${euros(t.amountCents, t.currency)}</td>
        <td>${t.category ?? ''}</td>
        <td>${escapeHtml(invoiceLabel(data, t.matchedInvoiceId))}</td>
      </tr>`
    )
    .join('')

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>TaxHound — resumen fiscal</title>
<style>
  body { font: 11px/1.5 -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif; color: #1a1a2e; margin: 32px; }
  h1 { font-size: 20px; margin: 0 0 2px; } h2 { font-size: 13px; margin: 24px 0 6px; }
  .sub { color: #666; margin-bottom: 20px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid #e3e3ee; padding: 4px 8px; text-align: left; }
  th { background: #f4f4fb; font-weight: 600; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .neg { color: #b3261e; } .pos { color: #1b6e3c; }
  tr.total td { font-weight: 700; border-top: 2px solid #1a1a2e; }
  .disclaimer { margin-top: 28px; padding: 10px 12px; background: #fff8e6; border: 1px solid #eedc9a; border-radius: 6px; color: #6b5900; }
</style></head><body>
  <h1>TaxHound — resumen fiscal</h1>
  <div class="sub">Periodo ${summary.range.from} a ${summary.range.to} · régimen ${summary.regime} ·
    ${summary.transactionCount} movimientos, ${summary.matchedCount} conciliados con factura ·
    generado ${data.generatedAt.slice(0, 16).replace('T', ' ')}</div>

  <h2>Resumen por trimestre</h2>
  <table><thead><tr>
    <th>Trimestre</th><th class="num">Base ingresos</th><th class="num">IVA repercutido</th>
    <th class="num">Base gastos</th><th class="num">IVA soportado</th><th class="num">Retenciones IRPF</th>
    <th class="num">Resultado IVA (303)</th><th class="num">Pago fracc. est. (130)</th>
  </tr></thead><tbody>${quarterRows}</tbody></table>

  <h2>Gastos por categoría</h2>
  <table><thead><tr><th>Categoría</th><th class="num">Total</th><th class="num">Nº</th></tr></thead>
  <tbody>${categoryRows || '<tr><td colspan="3">Sin gastos en el periodo</td></tr>'}</tbody></table>

  ${
    summary.unreconciledInvoiceIds.length
      ? `<h2>Facturas sin conciliar (revisar)</h2><p>${summary.unreconciledInvoiceIds
          .map((id) => escapeHtml(invoiceLabel(data, id)))
          .join(' · ')}</p>`
      : ''
  }

  <h2>Movimientos</h2>
  <table><thead><tr><th>Fecha</th><th>Descripción</th><th class="num">Importe</th><th>Categoría</th><th>Factura</th></tr></thead>
  <tbody>${txRows || '<tr><td colspan="5">Sin movimientos en el periodo</td></tr>'}</tbody></table>

  <p class="disclaimer">Este documento es un resumen generado automáticamente a partir de tus facturas y
  movimientos bancarios. No constituye asesoramiento fiscal ni sustituye tus obligaciones de declaración —
  revísalo con tu gestor.</p>
</body></html>`
}

export async function writePdf(data: ReportData, outPath: string): Promise<void> {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent(buildReportHtml(data), { waitUntil: 'load' })
    await page.pdf({ path: outPath, format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '14mm', left: '10mm', right: '10mm' } })
  } finally {
    await browser.close()
  }
}
