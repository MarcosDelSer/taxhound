import path from 'path'
import { createHash } from 'crypto'
import type { DateRange, Invoice, ProviderConfig } from '../../model/types'
import type { ConnectorContext, InvoiceConnector } from '../types'
import { esFecha } from '../../model/fechas'
import { newContextWithSession, saveSession } from '../types'

/**
 * Declarative selector template for simple provider portals. Community
 * templates live in providers/templates/*.json — the goal is that adding a
 * new utility/telecom provider is a JSON file, not code.
 */
export interface GenericTemplate {
  loginUrl: string
  /** Selector that only exists when the user is logged in. */
  loggedInSelector: string
  invoicesUrl: string
  /** Selector matching one row per invoice in the invoice list. */
  invoiceRowSelector: string
  /** Relative selectors inside each row. */
  dateSelector: string
  amountSelector: string
  downloadSelector: string
  /** How dates appear on the site, e.g. 'dd/mm/yyyy'. */
  dateFormat?: 'dd/mm/yyyy' | 'yyyy-mm-dd'
}

export function parseSiteDate(text: string, format: GenericTemplate['dateFormat']): string {
  const t = text.trim()
  const comprobada = (fecha: string): string => {
    if (!esFecha(fecha)) throw new Error(`Cannot parse date: "${text}"`)
    return fecha
  }
  if (format === 'yyyy-mm-dd' || /^\d{4}-\d{2}-\d{2}$/.test(t)) return comprobada(t.slice(0, 10))
  const m = t.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/)
  if (!m) throw new Error(`Cannot parse date: "${text}"`)
  return comprobada(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`)
}

/** "1.234,56 €" | "€1,234.56" | "-12,50" → cents. Spanish format wins on ambiguity. */
export function parseAmountToCents(text: string): number {
  if (!/\d/.test(text)) throw new Error(`Cannot parse amount: "${text}"`)
  let t = text.replace(/[^\d,.\-]/g, '')
  const negative = t.startsWith('-')
  t = t.replace(/^-/, '')
  const lastComma = t.lastIndexOf(',')
  const lastDot = t.lastIndexOf('.')
  let intPart: string
  let decPart: string
  if (lastComma > lastDot) {
    intPart = t.slice(0, lastComma).replace(/[.,]/g, '')
    decPart = t.slice(lastComma + 1)
  } else if (lastDot > lastComma) {
    intPart = t.slice(0, lastDot).replace(/[.,]/g, '')
    decPart = t.slice(lastDot + 1)
  } else {
    intPart = t
    decPart = ''
  }
  if (decPart.length > 2) {
    // "1.234" style thousands separator with no decimals
    intPart = intPart + decPart
    decPart = ''
  }
  const cents = parseInt(intPart || '0', 10) * 100 + parseInt(decPart.padEnd(2, '0') || '0', 10)
  return negative ? -cents : cents
}

export class GenericProviderConnector implements InvoiceConnector {
  readonly key = 'generic'
  readonly displayName = 'Generic provider (template)'
  readonly kind = 'provider' as const

  private template(config: ProviderConfig): GenericTemplate {
    const tpl = config.settings?.template as GenericTemplate | undefined
    if (!tpl) throw new Error(`Provider ${config.id} has no template in settings.template`)
    return tpl
  }

  async login(ctx: ConnectorContext, config: ProviderConfig): Promise<void> {
    const tpl = this.template(config)
    const context = await newContextWithSession(ctx, config.id)
    const page = await context.newPage()
    ctx.onStatus(`Opening ${config.name} — log in in the browser window`)
    await page.goto(tpl.loginUrl)
    // Semi-attended: the user types credentials on the real site.
    await page.waitForSelector(tpl.loggedInSelector, { timeout: 5 * 60_000 })
    await saveSession(ctx, config.id, context)
    await context.close()
    ctx.onStatus(`${config.name}: session saved`)
  }

  async hasSession(ctx: ConnectorContext, config: ProviderConfig): Promise<boolean> {
    const { existsSync } = await import('fs')
    return existsSync(path.join(ctx.sessionDir, `${config.id}.json`))
  }

  async fetchInvoices(
    ctx: ConnectorContext,
    config: ProviderConfig,
    range: DateRange
  ): Promise<Invoice[]> {
    const tpl = this.template(config)
    const context = await newContextWithSession(ctx, config.id)
    const page = await context.newPage()
    try {
      await page.goto(tpl.invoicesUrl)
      await page.waitForSelector(tpl.loggedInSelector, { timeout: 30_000 }).catch(() => {
        throw new Error(`${config.name}: session expired — reconnect the provider`)
      })
      await page.waitForSelector(tpl.invoiceRowSelector, { timeout: 30_000 })
      const rows = await page.locator(tpl.invoiceRowSelector).all()
      const invoices: Invoice[] = []
      for (const row of rows) {
        const dateText = await row.locator(tpl.dateSelector).innerText()
        const issueDate = parseSiteDate(dateText, tpl.dateFormat)
        if (issueDate < range.from || issueDate > range.to) continue
        const amountText = await row.locator(tpl.amountSelector).innerText()
        const totalCents = Math.abs(parseAmountToCents(amountText))
        const id = createHash('sha1')
          .update(`${config.id}|${issueDate}|${totalCents}`)
          .digest('hex')
          .slice(0, 16)
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: 60_000 }),
          row.locator(tpl.downloadSelector).click()
        ])
        const filePath = path.join(ctx.downloadDir, config.id, `${issueDate}-${id}.pdf`)
        await download.saveAs(filePath)
        invoices.push({
          id,
          providerId: config.id,
          providerName: config.name,
          issueDate,
          totalCents,
          currency: 'EUR',
          direction: 'received',
          filePath
        })
        ctx.onStatus(`${config.name}: downloaded invoice ${issueDate}`)
      }
      await saveSession(ctx, config.id, context)
      return invoices
    } finally {
      await context.close()
    }
  }
}
