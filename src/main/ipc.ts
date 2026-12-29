import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import path from 'path'
import type { Browser } from 'playwright'
import { Store } from '../core/model/store'
import type {
  ClasificacionFiscal,
  DateRange,
  ProviderConfig,
  ReportFormat,
  SyncResult
} from '../core/model/types'
import { getConnector } from '../core/connectors/registry'
import type { ConnectorContext } from '../core/connectors/types'
import { SantanderConnector } from '../core/connectors/santander'
import { matchInvoices } from '../core/reconcile/matcher'
import { computeTaxSummary } from '../core/tax/engine'
import { generateReport } from '../core/report/generate'
import type { PerfilFiscal } from '../core/tax/modelo130'
import { abrirNavegador } from './navegador'
import { renderPdf } from './pdf'

let _store: Store | null = null
// Lazy so app.getPath('userData') is only called once the app is ready.
const getStore = (): Store => (_store ??= new Store(path.join(app.getPath('userData'), 'data')))

let browser: Browser | null = null

async function connectorContext(): Promise<ConnectorContext> {
  // Headful on purpose: the user must be able to type credentials and
  // approve SCA challenges. Credentials are never seen or stored by the app.
  if (!browser?.isConnected()) browser = await abrirNavegador()
  return {
    browser,
    sessionDir: path.join(app.getPath('userData'), 'sessions'),
    downloadDir: path.join(app.getPath('userData'), 'downloads'),
    onStatus: (message) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('status', message)
      }
    }
  }
}

export function registerIpc(): void {
  ipcMain.handle('providers:list', () => getStore().getProviders())

  ipcMain.handle('providers:save', async (_e, providers: ProviderConfig[]) => {
    await getStore().saveProviders(providers)
    return getStore().getProviders()
  })

  ipcMain.handle('providers:connect', async (_e, providerId: string) => {
    const providers = await getStore().getProviders()
    const config = providers.find((p) => p.id === providerId)
    if (!config) throw new Error(`Unknown provider ${providerId}`)
    const ctx = await connectorContext()
    await getConnector(config.connector).login(ctx, config)
    return true
  })

  ipcMain.handle('providers:sync', async (_e, providerId: string, range: DateRange) => {
    const providers = await getStore().getProviders()
    const config = providers.find((p) => p.id === providerId)
    if (!config) throw new Error(`Unknown provider ${providerId}`)
    const ctx = await connectorContext()
    const connector = getConnector(config.connector)
    const result: SyncResult = { providerId, ok: true }
    try {
      if (connector.kind === 'bank') {
        const txs = await connector.fetchTransactions(ctx, config, range)
        result.transactions = await getStore().mergeTransactions(txs)
      } else {
        const invoices = await connector.fetchInvoices(ctx, config, range)
        result.invoices = await getStore().mergeInvoices(invoices)
      }
    } catch (err) {
      result.ok = false
      result.error = err instanceof Error ? err.message : String(err)
    }
    return result
  })

  ipcMain.handle('bank:import-file', async (_e, range?: DateRange) => {
    const picked = await dialog.showOpenDialog({
      title: 'Import Norma 43 statement',
      filters: [{ name: 'Norma 43', extensions: ['n43', 'q43', 'csb', 'txt'] }],
      properties: ['openFile']
    })
    if (picked.canceled || picked.filePaths.length === 0) return null
    const santander = new SantanderConnector()
    const txs = await santander.importStatementFile(picked.filePaths[0], range)
    return getStore().mergeTransactions(txs)
  })

  ipcMain.handle('data:get', async () => ({
    invoices: await getStore().getInvoices(),
    transactions: await getStore().getTransactions()
  }))

  ipcMain.handle('data:reconcile', async () => {
    const [transactions, invoices] = await Promise.all([
      getStore().getTransactions(),
      getStore().getInvoices()
    ])
    const { transactions: matched, matchedInvoiceIds } = matchInvoices(transactions, invoices)
    await getStore().saveTransactions(matched)
    return { matched: matchedInvoiceIds.size, transactions: matched }
  })

  ipcMain.handle(
    'data:clasificar',
    (_e, ids: string[], fiscal: ClasificacionFiscal | null) => getStore().clasificar(ids, fiscal)
  )

  ipcMain.handle('perfiles:list', () => getStore().getPerfiles())

  ipcMain.handle('perfiles:save', (_e, perfil: PerfilFiscal) => getStore().guardarPerfil(perfil))

  ipcMain.handle('report:summary', async (_e, range: DateRange) => {
    const [transactions, invoices] = await Promise.all([
      getStore().getTransactions(),
      getStore().getInvoices()
    ])
    return computeTaxSummary(transactions, invoices, range, {
      perfiles: await getStore().getPerfiles()
    })
  })

  ipcMain.handle('report:generate', async (_e, range: DateRange, format: ReportFormat) => {
    const [transactions, invoices] = await Promise.all([
      getStore().getTransactions(),
      getStore().getInvoices()
    ])
    const target = await dialog.showOpenDialog({
      title: 'Choose where to save the report',
      properties: ['openDirectory', 'createDirectory']
    })
    if (target.canceled || target.filePaths.length === 0) return null
    const outPath = await generateReport({
      transactions,
      invoices,
      range,
      format,
      perfiles: await getStore().getPerfiles(),
      renderPdf,
      outDir: target.filePaths[0]
    })
    shell.showItemInFolder(outPath)
    return outPath
  })
}

app.on('before-quit', () => {
  void browser?.close()
})
