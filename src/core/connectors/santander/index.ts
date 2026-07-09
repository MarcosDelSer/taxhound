import path from 'path'
import { existsSync, promises as fs } from 'fs'
import type { Page } from 'playwright'
import type { BankTransaction, DateRange, ProviderConfig } from '../../model/types'
import type { BankConnector, ConnectorContext } from '../types'
import { newContextWithSession, saveSession } from '../types'
import { parseNorma43 } from './norma43'

const LOGIN_URL = 'https://particulares.bancosantander.es/login/'

/**
 * Banco Santander (Spain, particulares) connector.
 *
 * Why scraping and not the official API: Santander's PSD2 account APIs are
 * legally restricted to licensed TPPs with eIDAS certificates, and the free
 * aggregator tier (Nordigen) is closed to new signups. So we automate the
 * same web banking the user already has access to.
 *
 * Login is semi-attended by design: PSD2 SCA means the user must type their
 * credentials and approve the push notification on their phone. We only
 * persist Playwright's storageState afterwards — never credentials.
 *
 * Movement data comes from the bank's own Norma 43 / export download, a
 * stable machine-readable spec — so even when the portal's DOM changes and
 * navigation selectors need fixing, the parsing layer keeps working. If
 * automated navigation fails, the user can download the file manually and
 * import it (importStatementFile), so the app never dead-ends.
 */
export class SantanderConnector implements BankConnector {
  readonly key = 'santander'
  readonly displayName = 'Banco Santander (ES)'
  readonly kind = 'bank' as const

  /** Signals that only appear once the user is inside online banking. */
  private loggedIn(page: Page): Promise<unknown> {
    return Promise.race([
      page.waitForURL(/(posicion|global-position|mi-dinero|dashboard)/i, { timeout: 5 * 60_000 }),
      page
        .locator('text=/cerrar sesión|salir/i')
        .first()
        .waitFor({ timeout: 5 * 60_000 })
    ])
  }

  async login(ctx: ConnectorContext, config: ProviderConfig): Promise<void> {
    const context = await newContextWithSession(ctx, config.id)
    const page = await context.newPage()
    ctx.onStatus(
      'Santander: log in in the browser window and approve the push notification on your phone'
    )
    await page.goto(LOGIN_URL)
    await this.loggedIn(page)
    await saveSession(ctx, config.id, context)
    await context.close()
    ctx.onStatus('Santander: session saved')
  }

  async hasSession(ctx: ConnectorContext, config: ProviderConfig): Promise<boolean> {
    return existsSync(path.join(ctx.sessionDir, `${config.id}.json`))
  }

  async fetchTransactions(
    ctx: ConnectorContext,
    config: ProviderConfig,
    range: DateRange
  ): Promise<BankTransaction[]> {
    const context = await newContextWithSession(ctx, config.id)
    const page = await context.newPage()
    try {
      ctx.onStatus('Santander: opening account movements')
      await page.goto(LOGIN_URL)
      const alive = await Promise.race([
        this.loggedIn(page).then(() => true),
        page.waitForTimeout(20_000).then(() => false)
      ])
      if (!alive) {
        throw new Error(
          'Santander: session expired — reconnect the bank (log in again) and retry'
        )
      }

      // NOTE: navigation selectors below are best-effort against the current
      // portal and are the part most likely to need adjustment when Santander
      // redesigns. The Norma 43 parsing underneath is a stable spec.
      await page
        .locator('a,button')
        .filter({ hasText: /cuentas/i })
        .first()
        .click()
      await page
        .locator('a,button')
        .filter({ hasText: /movimientos/i })
        .first()
        .click()
      await page
        .locator('a,button')
        .filter({ hasText: /exportar|descargar/i })
        .first()
        .click()

      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 60_000 }),
        page
          .locator('a,button,li')
          .filter({ hasText: /norma\s*43|q43|cuaderno/i })
          .first()
          .click()
      ])
      const filePath = path.join(ctx.downloadDir, config.id, `movimientos-${range.from}-${range.to}.n43`)
      await download.saveAs(filePath)
      await saveSession(ctx, config.id, context)
      ctx.onStatus('Santander: statement downloaded')
      return this.importStatementFile(filePath, range)
    } finally {
      await context.close()
    }
  }

  /**
   * Parse a Norma 43 file (downloaded automatically, or manually by the user
   * from web banking: Cuentas → Movimientos → Exportar → Norma 43).
   */
  async importStatementFile(filePath: string, range?: DateRange): Promise<BankTransaction[]> {
    const buffer = await fs.readFile(filePath)
    // Spanish banks emit Norma 43 in latin1 more often than utf8.
    const content = buffer.toString('latin1')
    const statements = parseNorma43(content)
    const transactions = statements.flatMap((s) => s.transactions)
    if (!range) return transactions
    return transactions.filter((t) => t.bookingDate >= range.from && t.bookingDate <= range.to)
  }
}
