import { describe, expect, it } from 'vitest'
import { mkdtempSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { computeTaxSummary } from '../src/core/tax/engine'
import { buildCsv } from '../src/core/report/csv'
import { buildReportHtml } from '../src/core/report/pdf'
import { writeXlsx } from '../src/core/report/xlsx'
import type { ReportData } from '../src/core/report/format'
import type { BankTransaction } from '../src/core/model/types'

const range = { from: '2026-01-01', to: '2026-03-31' }
const transactions: BankTransaction[] = [
  {
    id: 't1',
    accountId: 'acc',
    bookingDate: '2026-01-20',
    valueDate: '2026-01-20',
    amountCents: 121_000,
    currency: 'EUR',
    description: 'TRANSFERENCIA CLIENTE ACME',
    category: 'income'
  },
  {
    id: 't2',
    accountId: 'acc',
    bookingDate: '2026-02-05',
    valueDate: '2026-02-05',
    amountCents: -6050,
    currency: 'EUR',
    description: 'RECIBO ENDESA',
    category: 'utilities'
  }
]

const data: ReportData = {
  summary: computeTaxSummary(transactions, [], range),
  transactions,
  invoices: [],
  generatedAt: '2026-07-09T12:00:00.000Z'
}

describe('report generation', () => {
  it('builds a CSV with quarter summary and movements', () => {
    const csv = buildCsv(data)
    expect(csv).toContain('2026-Q1')
    expect(csv).toContain('RECIBO ENDESA')
    expect(csv).toContain('Resultado IVA (303)')
    // 121000 income at 21% → base 1000.00 € (es-ES doesn't group 4-digit numbers)
    expect(csv).toContain('1000,00')
  })

  it('builds printable HTML with summary, categories and disclaimer', () => {
    const html = buildReportHtml(data)
    expect(html).toContain('Resumen por trimestre')
    expect(html).toContain('utilities')
    expect(html).toContain('No constituye asesoramiento fiscal')
    expect(html).not.toContain('<script')
  })

  it('writes a real xlsx workbook', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'taxhound-'))
    const out = path.join(dir, 'report.xlsx')
    await writeXlsx(data, out)
    expect(existsSync(out)).toBe(true)
  })
})
