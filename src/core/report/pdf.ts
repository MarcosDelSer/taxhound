import { promises as fs } from 'fs'
import { AVISO, FILAS_130, lectura130, titulo130 } from './modelo130'
import { etiquetaFiscal, euros, inRange, invoiceLabel, ivaNeto, type ReportData } from './format'

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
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
        <td class="num">${ivaNeto(q.vatReturnCents)}</td>
        <td class="num">${q.pendingCount} · ${euros(q.pendingCents)}</td>
      </tr>`
    )
    .join('')

  const bloques130 = summary.modelo130
    .map((r) => {
      const filas = r.casillas
        ? `<table><tbody>${FILAS_130.map(
            (f) => `<tr class="${f.clave === 'c19' ? 'total' : ''}"><td>${escapeHtml(f.texto)}</td>
              <td class="num">${euros(r.casillas![f.clave])}</td></tr>`
          ).join('')}</tbody></table>`
        : ''
      const notas = [...r.motivos, ...(r.avisos ?? [])].map((m) => `<li>${escapeHtml(m)}</li>`).join('')
      const normas = (r.normas ?? [])
        .map((n) => `<a href="${escapeHtml(n.url)}">${escapeHtml(n.texto)}</a>`)
        .join(' · ')
      return `<h3>${titulo130(r)}: ${escapeHtml(lectura130(r))}</h3>${filas}${notas && `<ul>${notas}</ul>`}<p>${normas}</p>`
    })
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
        <td>${etiquetaFiscal(t)}</td>
        <td>${escapeHtml(invoiceLabel(data, t.matchedInvoiceId))}</td>
      </tr>`
    )
    .join('')

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>TaxHound — resumen fiscal</title>
<style>
  body { font: 11px/1.5 -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif; color: #1a1a2e; margin: 32px; }
  h1 { font-size: 20px; margin: 0 0 2px; } h2 { font-size: 13px; margin: 24px 0 6px; } h3 { font-size: 11px; margin: 14px 0 4px; }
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

  <p class="disclaimer">${AVISO}</p>
  ${summary.avisos.map((a) => `<p class="disclaimer">${escapeHtml(a)}</p>`).join('')}

  <h2>Resumen por trimestre</h2>
  <table><thead><tr>
    <th>Trimestre</th><th class="num">Base ingresos</th><th class="num">IVA repercutido</th>
    <th class="num">Base gastos</th><th class="num">IVA soportado</th><th class="num">Retenciones IRPF</th>
    <th class="num">IVA neto orientativo</th><th class="num">Por revisar</th>
  </tr></thead><tbody>${quarterRows}</tbody></table>

  <h2>IRPF, pago fraccionado (modelo 130)</h2>
  ${bloques130 || '<p>Sin trimestres en el periodo</p>'}

  <h2>Salidas por categoría</h2>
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
  <table><thead><tr><th>Fecha</th><th>Descripción</th><th class="num">Importe</th><th>Categoría</th><th>Clasificación</th><th>Factura</th></tr></thead>
  <tbody>${txRows || '<tr><td colspan="6">Sin movimientos en el periodo</td></tr>'}</tbody></table>

  <p class="disclaimer">${AVISO}</p>
</body></html>`
}

/** HTML → PDF. La aplicación usa Electron; así el PDF no depende de que haya otro navegador. */
export type RenderPdf = (html: string) => Promise<Uint8Array>

export async function writePdf(data: ReportData, outPath: string, render: RenderPdf): Promise<void> {
  await fs.writeFile(outPath, await render(buildReportHtml(data)))
}
