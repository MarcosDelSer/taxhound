import path from 'path'
import { existsSync, promises as fs } from 'fs'
import type { Page } from 'playwright'
import type { BankTransaction, DateRange, ProviderConfig } from '../../model/types'
import type { BankConnector, ConnectorContext, ExtractoLeido } from '../types'
import { newContextWithSession, saveSession } from '../types'
import { avisosDeSolape, parseNorma43, type Norma43Statement } from './norma43'
import { esFecha } from '../../model/fechas'

export function avisosDelExtracto(statements: Norma43Statement[], range?: DateRange): string[] {
  const avisos = avisosDeSolape(statements)
  for (const s of statements) {
    const raros = s.transactions.filter(
      (t) => (s.desde && t.bookingDate < s.desde) || (s.hasta && t.bookingDate > s.hasta)
    ).length
    if (raros > 0) {
      avisos.push(
        `${raros} de los movimientos tienen fecha fuera del periodo del propio extracto (${s.desde} a ${s.hasta}). Revísalos.`
      )
    }
  }
  if (!range || !esFecha(range.from) || !esFecha(range.to)) return avisos

  const fuera = statements
    .flatMap((s) => s.transactions)
    .filter((t) => t.bookingDate < range.from || t.bookingDate > range.to).length
  if (fuera > 0) {
    avisos.push(
      `${fuera} ${fuera === 1 ? 'movimiento cae' : 'movimientos caen'} fuera del periodo elegido (${range.from} a ${range.to}). ` +
        'También se han guardado: cambia las fechas para verlos.'
    )
  }
  for (const s of statements) {
    if ((s.desde && s.desde > range.from) || (s.hasta && s.hasta < range.to)) {
      avisos.push(
        `El extracto solo cubre del ${s.desde ?? '?'} al ${s.hasta ?? '?'}. Para el resto del periodo elegido hace falta otro.`
      )
    }
  }
  return avisos
}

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
  ): Promise<ExtractoLeido> {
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
      return this.leerExtracto(filePath, range)
    } finally {
      await context.close()
    }
  }

  /**
   * Parse a Norma 43 file (downloaded automatically, or manually by the user
   * from web banking: Cuentas → Movimientos → Exportar → Norma 43).
   *
   * Se guarda todo lo que trae el fichero, también lo que cae fuera del periodo de la pantalla:
   * descartarlo dejaría creer que «están todos». Lo que queda fuera se avisa.
   */
  async leerExtracto(filePath: string, range?: DateRange): Promise<ExtractoLeido> {
    const buffer = await fs.readFile(filePath)
    // Spanish banks emit Norma 43 in latin1 more often than utf8.
    const content = buffer.toString('latin1')
    const statements = parseNorma43(content)
    const transactions = statements.flatMap((s) => s.transactions)
    return { transactions, avisos: avisosDelExtracto(statements, range) }
  }

  async importStatementFile(filePath: string): Promise<BankTransaction[]> {
    return (await this.leerExtracto(filePath)).transactions
  }
}
