import ExcelJS from 'exceljs'
import { AVISO, FILAS_130, lectura130, titulo130 } from './modelo130'
import { SIN_CIFRA, etiquetaFiscal, inRange, invoiceLabel, type ReportData } from './format'

const money = '#,##0.00 "€"'

export async function writeXlsx(data: ReportData, outPath: string): Promise<void> {
  const { summary } = data
  const wb = new ExcelJS.Workbook()
  wb.creator = 'TaxHound'
  wb.created = new Date(data.generatedAt)

  const resumen = wb.addWorksheet('Resumen')
  resumen.columns = [
    { header: 'Trimestre', key: 'q', width: 12 },
    { header: 'Base ingresos', key: 'ib', width: 16, style: { numFmt: money } },
    { header: 'IVA repercutido', key: 'vc', width: 16, style: { numFmt: money } },
    { header: 'Base gastos', key: 'eb', width: 16, style: { numFmt: money } },
    { header: 'IVA soportado', key: 'vp', width: 16, style: { numFmt: money } },
    { header: 'Retenciones IRPF', key: 'wh', width: 18, style: { numFmt: money } },
    { header: 'IVA neto orientativo', key: 'vr', width: 20, style: { numFmt: money } },
    { header: 'Movimientos por revisar', key: 'pn', width: 22 },
    { header: 'Importe por revisar', key: 'pc', width: 20, style: { numFmt: money } }
  ]
  for (const q of [...summary.quarters, summary.totals]) {
    resumen.addRow({
      q: q.quarter,
      ib: q.incomeBaseCents / 100,
      vc: q.vatChargedCents / 100,
      eb: q.expenseBaseCents / 100,
      vp: q.vatPaidCents / 100,
      wh: q.withholdingCents / 100,
      vr: q.vatReturnCents === undefined ? SIN_CIFRA : q.vatReturnCents / 100,
      pn: q.pendingCount,
      pc: q.pendingCents / 100
    })
  }
  resumen.getRow(1).font = { bold: true }
  resumen.lastRow!.font = { bold: true }
  resumen.addRow([])
  resumen.addRow([AVISO])
  for (const a of summary.avisos) resumen.addRow([a])

  const irpf = wb.addWorksheet('IRPF modelo 130')
  irpf.columns = [
    { header: 'Trimestre', key: 'q', width: 12 },
    { header: 'Casilla o motivo', key: 'c', width: 70 },
    { header: 'Importe', key: 'v', width: 16, style: { numFmt: money } }
  ]
  irpf.getRow(1).font = { bold: true }
  for (const r of summary.modelo130) {
    irpf.addRow({ q: titulo130(r), c: lectura130(r) }).font = { bold: true }
    if (r.casillas) {
      for (const f of FILAS_130) irpf.addRow({ c: f.texto, v: r.casillas[f.clave] / 100 })
    }
    for (const m of [...r.motivos, ...(r.avisos ?? [])]) irpf.addRow({ c: m })
    for (const n of r.normas ?? []) irpf.addRow({ c: `${n.texto} ${n.url}` })
  }
  irpf.addRow([])
  irpf.addRow({ c: AVISO })

  const movimientos = wb.addWorksheet('Movimientos')
  movimientos.columns = [
    { header: 'Fecha', key: 'd', width: 12 },
    { header: 'Fecha valor', key: 'v', width: 12 },
    { header: 'Descripción', key: 'desc', width: 50 },
    { header: 'Importe', key: 'a', width: 14, style: { numFmt: money } },
    { header: 'Categoría', key: 'c', width: 16 },
    { header: 'Clasificación fiscal', key: 'f', width: 20 },
    { header: 'Factura casada', key: 'm', width: 30 }
  ]
  for (const t of inRange(data)) {
    movimientos.addRow({
      d: t.bookingDate,
      v: t.valueDate,
      desc: t.description,
      a: t.amountCents / 100,
      c: t.category ?? '',
      f: etiquetaFiscal(t),
      m: invoiceLabel(data, t.matchedInvoiceId)
    })
  }
  movimientos.getRow(1).font = { bold: true }

  const gastos = wb.addWorksheet('Salidas por categoría')
  gastos.columns = [
    { header: 'Categoría', key: 'c', width: 20 },
    { header: 'Total', key: 't', width: 14, style: { numFmt: money } },
    { header: 'Nº movimientos', key: 'n', width: 16 }
  ]
  for (const c of summary.expensesByCategory) {
    gastos.addRow({ c: c.category, t: c.totalCents / 100, n: c.count })
  }
  gastos.getRow(1).font = { bold: true }

  const facturas = wb.addWorksheet('Facturas')
  facturas.columns = [
    { header: 'Proveedor', key: 'p', width: 24 },
    { header: 'Fecha', key: 'd', width: 12 },
    { header: 'Total', key: 't', width: 14, style: { numFmt: money } },
    { header: 'Conciliada', key: 'r', width: 12 },
    { header: 'Archivo', key: 'f', width: 60 }
  ]
  const unmatched = new Set(summary.unreconciledInvoiceIds)
  for (const i of data.invoices) {
    if (i.issueDate < summary.range.from || i.issueDate > summary.range.to) continue
    facturas.addRow({
      p: i.providerName,
      d: i.issueDate,
      t: i.totalCents / 100,
      r: unmatched.has(i.id) ? 'NO' : 'Sí',
      f: i.filePath ?? ''
    })
  }
  facturas.getRow(1).font = { bold: true }

  await wb.xlsx.writeFile(outPath)
}
