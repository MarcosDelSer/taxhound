import path from 'path'
import { promises as fs } from 'fs'
import type { BankTransaction, DateRange, Invoice, ReportFormat } from '../model/types'
import type { PerfilFiscal } from '../tax/modelo130'
import { computeTaxSummary } from '../tax/engine'
import type { ReportData } from './format'
import { writeCsv } from './csv'
import { writeXlsx } from './xlsx'
import { writePdf, type RenderPdf } from './pdf'

export async function generateReport(opts: {
  transactions: BankTransaction[]
  invoices: Invoice[]
  range: DateRange
  format: ReportFormat
  outDir: string
  perfiles?: PerfilFiscal[]
  renderPdf?: RenderPdf
  regimeId?: string
}): Promise<string> {
  const summary = computeTaxSummary(opts.transactions, opts.invoices, opts.range, {
    perfiles: opts.perfiles,
    regimeId: opts.regimeId
  })
  const data: ReportData = {
    summary,
    transactions: opts.transactions,
    invoices: opts.invoices,
    generatedAt: new Date().toISOString()
  }

  await fs.mkdir(opts.outDir, { recursive: true })
  const base = `taxhound-${opts.range.from}-${opts.range.to}`
  const outPath = path.join(opts.outDir, `${base}.${opts.format}`)

  switch (opts.format) {
    case 'csv':
      await writeCsv(data, outPath)
      break
    case 'xlsx':
      await writeXlsx(data, outPath)
      break
    case 'pdf':
      if (!opts.renderPdf) throw new Error('PDF renderer missing')
      await writePdf(data, outPath, opts.renderPdf)
      break
    default:
      throw new Error(`Unknown report format: ${String(opts.format)}`)
  }
  return outPath
}
