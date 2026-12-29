import type { Browser, BrowserContext } from 'playwright'
import type { BankTransaction, DateRange, Invoice, ProviderConfig } from '../model/types'

/**
 * Everything a connector needs from the host app. Connectors never touch
 * credentials directly: login is semi-attended — the user types credentials
 * into the real website in a visible browser window and approves any 2FA/SCA
 * challenge on their phone. We persist only Playwright's storageState
 * (cookies/localStorage) so subsequent syncs skip the login while the
 * session is alive.
 */
export interface ConnectorContext {
  browser: Browser
  /** Directory where this connector may store its session storageState. */
  sessionDir: string
  /** Directory where downloaded files (invoices, statements) must be saved. */
  downloadDir: string
  /** Report human-readable progress back to the UI. */
  onStatus: (message: string) => void
}

export interface ProviderConnector {
  /** Registry key, e.g. 'santander', 'generic'. */
  readonly key: string
  readonly displayName: string
  readonly kind: 'provider' | 'bank'

  /**
   * Open a headful window, let the user authenticate, persist storageState.
   * Resolves once the connector detects a logged-in landmark on the page.
   */
  login(ctx: ConnectorContext, config: ProviderConfig): Promise<void>

  /** True if a persisted session exists and still looks valid. */
  hasSession(ctx: ConnectorContext, config: ProviderConfig): Promise<boolean>
}

export interface InvoiceConnector extends ProviderConnector {
  kind: 'provider'
  fetchInvoices(ctx: ConnectorContext, config: ProviderConfig, range: DateRange): Promise<Invoice[]>
}

/** Movimientos leídos y lo que la persona debe saber de ellos. */
export interface ExtractoLeido {
  transactions: BankTransaction[]
  avisos: string[]
}

export interface BankConnector extends ProviderConnector {
  kind: 'bank'
  fetchTransactions(
    ctx: ConnectorContext,
    config: ProviderConfig,
    range: DateRange
  ): Promise<ExtractoLeido>
}

export type AnyConnector = InvoiceConnector | BankConnector

/** Persist/restore a Playwright session for a given provider. */
export async function newContextWithSession(
  ctx: ConnectorContext,
  providerId: string
): Promise<BrowserContext> {
  const { existsSync } = await import('fs')
  const path = await import('path')
  const statePath = path.join(ctx.sessionDir, `${providerId}.json`)
  return ctx.browser.newContext({
    storageState: existsSync(statePath) ? statePath : undefined,
    acceptDownloads: true,
    locale: 'es-ES'
  })
}

export async function saveSession(
  ctx: ConnectorContext,
  providerId: string,
  context: BrowserContext
): Promise<void> {
  const path = await import('path')
  const { promises: fs } = await import('fs')
  await fs.mkdir(ctx.sessionDir, { recursive: true })
  await context.storageState({ path: path.join(ctx.sessionDir, `${providerId}.json`) })
}
